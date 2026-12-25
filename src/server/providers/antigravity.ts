import { ChildProcess, ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";
import type {
  PendingPermission,
  PermissionOption,
  ProviderOption,
  ProviderStatus,
  QuotaGroup,
  SlashCommand,
  ToolCallRecord,
  TurnUsage,
} from "../../shared/types.js";
import { saveUploadedAttachment } from "../attachments.js";
import { normalizeExternalPlanSteps } from "../turnPlanService.js";
import type {
  AcpContentBlock,
  AgentProvider,
  HeadlessPromptOptions,
  ProviderPromptCallbacks,
  ProviderTurnInput,
  ProviderTurnResult,
  StructuredPromptOptions,
} from "./types.js";

const execFileAsync = promisify(execFile);

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

interface ActiveTurnContext {
  threadId: string;
  sessionId: string;
  cwd: string;
  text: string;
  thoughts: string;
  toolCalls: Map<string, ToolCallRecord>;
  seenImageKeys: Set<string>;
  usage: TurnUsage | null;
  callbacks: ProviderPromptCallbacks;
  pendingPermissionCount: number;
  resetInactivityTimer?: () => void;
  pauseInactivityTimer?: () => void;
}

interface PendingManualLogin {
  proc: ChildProcessWithoutNullStreams;
  startedAt: number;
}

export class AntigravityProvider implements AgentProvider {
  public readonly id = "antigravity";
  public readonly name = "Antigravity";

  private customBinaryPath: string | null = null;
  private acpProc: ChildProcessWithoutNullStreams | null = null;
  private acpBuffer = "";
  private nextRpcId = 1;
  private pendingRpc = new Map<
    number,
    {
      resolve: (value: Record<string, unknown>) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private acpReadyPromise: Promise<void> | null = null;
  private acpInitialized = false;
  private activeSessionsById = new Map<string, ActiveTurnContext>();
  private activeSessionByThread = new Map<string, string>();
  private knownAcpSessions = new Set<string>();
  private cachedStatus: ProviderStatus | null = null;
  private cachedStatusAt = 0;
  private statusInFlight: Promise<ProviderStatus> | null = null;
  private cachedCommands: SlashCommand[] = [];
  private pendingManualLogin: PendingManualLogin | null = null;
  private acpStderrTail = "";
  private activeHeadlessProcs = new Set<ChildProcess>();

  constructor(initialBinaryPath?: string | null) {
    this.customBinaryPath = initialBinaryPath ?? null;
  }

  private isExecutableFile(candidate: string): boolean {
    try {
      if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
        return false;
      }
      if (process.platform !== "win32") {
        fs.accessSync(candidate, fs.constants.X_OK);
      }
      return true;
    } catch {
      return false;
    }
  }

  public detectBinaryPath(): string | null {
    const candidates: string[] = [];
    if (this.customBinaryPath && this.customBinaryPath.trim()) {
      const expanded = this.customBinaryPath.trim().replace(/^~(?=$|[\\/])/, os.homedir());
      candidates.push(path.resolve(expanded));
    }
    const localBin = path.join(os.homedir(), ".local", "bin");
    if (process.platform === "win32") {
      candidates.push(
        path.join(localBin, "agy.exe"),
        path.join(localBin, "agy.cmd"),
        path.join(localBin, "agy.bat")
      );
    } else {
      candidates.push(
        path.join(localBin, "agy"),
        "/usr/local/bin/agy",
        "/opt/homebrew/bin/agy"
      );
    }
    const envPath = process.env.PATH ?? "";
    for (const dir of envPath.split(path.delimiter)) {
      if (!dir) continue;
      if (process.platform === "win32") {
        candidates.push(
          path.join(dir, "agy.exe"),
          path.join(dir, "agy.cmd"),
          path.join(dir, "agy.bat")
        );
      } else {
        candidates.push(path.join(dir, "agy"));
      }
    }

    for (const candidate of candidates) {
      if (this.isExecutableFile(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  public async setBinaryPath(binaryPath: string | null): Promise<ProviderStatus> {
    if (binaryPath && binaryPath.trim()) {
      const expanded = path.resolve(binaryPath.trim().replace(/^~(?=$|[\\/])/, os.homedir()));
      if (!fs.existsSync(expanded)) {
        throw new Error(`Binary file does not exist: ${expanded}`);
      }
      if (!fs.statSync(expanded).isFile()) {
        throw new Error(`Path is not a file: ${expanded}`);
      }
      if (!this.isExecutableFile(expanded)) {
        throw new Error(`File is not executable: ${expanded}`);
      }
      this.customBinaryPath = expanded;
    } else {
      this.customBinaryPath = null;
    }
    this.stopAcp();
    this.cachedStatus = null;
    this.cachedStatusAt = 0;
    return this.getStatus({ forceRefresh: true });
  }

  public getCachedStatus(): ProviderStatus | null {
    return this.cachedStatus;
  }

  public async getStatus(options?: { forceRefresh?: boolean }): Promise<ProviderStatus> {
    const cacheTtlMs = this.acpInitialized ? 60000 : 15000;
    const cacheFresh =
      this.cachedStatus &&
      !options?.forceRefresh &&
      Date.now() - this.cachedStatusAt < cacheTtlMs;
    if (cacheFresh && this.cachedStatus) {
      return this.cachedStatus;
    }
    if (this.statusInFlight) {
      return this.statusInFlight;
    }

    const run = this.probeStatus().finally(() => {
      if (this.statusInFlight === run) {
        this.statusInFlight = null;
      }
    });
    this.statusInFlight = run;
    return run;
  }

  private async probeStatus(): Promise<ProviderStatus> {

    const binaryPath = this.detectBinaryPath();
    const base: ProviderStatus = {
      providerId: this.id,
      providerName: this.name,
      installed: Boolean(binaryPath),
      binaryPath,
      version: null,
      authenticated: false,
      accountSummary: null,
      tierName: null,
      acpConnected: false,
      models: [],
      thoughtLevels: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
        { value: "xhigh", name: "Extra" },
      ],
      modes: [
        { id: "default", value: "default", name: "Default", description: "Ask before edits and commands." } as unknown as ProviderOption,
      ],
      defaultModel: null,
      defaultThoughtLevel: "high",
      defaultMode: "default",
      authMethods: [],
      quotaGroups: [],
      commands: this.cachedCommands,
      lastError: null,
    };
    base.modes = [
      { value: "default", name: "Default", description: "Ask before edits and commands." },
      { value: "accept-edits", name: "Accept edits", description: "Approve workspace file edits automatically." },
      { value: "plan", name: "Plan", description: "Plan carefully before editing files." },
    ];

    if (!binaryPath) {
      base.lastError = "Antigravity CLI (agy) was not found on PATH or ~/.local/bin/agy.";
      this.cachedStatus = base;
      return base;
    }

    const [versionResult, loginResult, usageResult] = await Promise.allSettled([
      execFileAsync(binaryPath, ["--version"], { timeout: 6000 }),
      execFileAsync(binaryPath, ["login", "--status"], { timeout: 6000 }),
      execFileAsync(binaryPath, ["usage", "--json"], { timeout: 10000 }),
    ]);

    if (versionResult.status === "fulfilled") {
      base.version = versionResult.value.stdout.trim() || null;
    }

    if (loginResult.status === "fulfilled") {
      base.authenticated = true;
      base.accountSummary = loginResult.value.stdout.trim() || "Signed in";
    } else {
      const reason = loginResult.reason as { killed?: boolean; code?: string | number } | undefined;
      const isTransientTimeout = Boolean(reason?.killed) || reason?.code === "ETIMEDOUT";
      if (isTransientTimeout && (this.acpInitialized || this.activeSessionsById.size > 0)) {
        // Do not kill an active ACP connection when login --status merely timed out
        base.authenticated = true;
        base.accountSummary = this.cachedStatus?.accountSummary ?? "Signed in";
        base.lastError = "Status check timed out; keeping active Antigravity session alive.";
      } else {
        base.authenticated = false;
        base.accountSummary = null;
        if (this.activeSessionsById.size === 0) {
          this.stopAcp();
        }
      }
    }

    if (usageResult.status === "fulfilled") {
      const parsed = parseUsageJson(usageResult.value.stdout);
      base.quotaGroups = parsed.length > 0 ? parsed : (this.cachedStatus?.quotaGroups ?? []);
    } else if (base.authenticated && this.cachedStatus?.quotaGroups?.length) {
      // Preserve last known quota buckets on transient usage probe errors
      base.quotaGroups = this.cachedStatus.quotaGroups;
    }

    if (base.authenticated) {
      try {
        const initInfo = await this.ensureAcpConnected();
        base.acpConnected = true;
        base.authMethods = initInfo.authMethods;

        // Probe a lightweight session once to read exact available models, thinking levels, modes, and tier.
        const probeDir = path.join(os.tmpdir(), "bldy-acp-probe");
        fs.mkdirSync(probeDir, { recursive: true });
        const probeSession = await this.rpcCall("session/new", {
          cwd: probeDir,
          mcpServers: [],
        });

        this.applySessionCatalogToStatus(base, probeSession);
        // Give ACP a brief tick to flush available_commands_update from the probe session
        await new Promise((r) => setTimeout(r, 150));
        base.commands = this.cachedCommands;
        const probeId = typeof probeSession.sessionId === "string" ? probeSession.sessionId : null;
        if (probeId) {
          this.rpcCall("session/close", { sessionId: probeId }).catch(() => undefined);
        }
      } catch (err) {
        base.acpConnected = false;
        base.lastError = err instanceof Error ? err.message : String(err);
      }
    }

    // Fallback to parsing `agy models` if ACP didn't populate models
    if (base.authenticated && base.models.length === 0) {
      try {
        const { stdout } = await execFileAsync(binaryPath, ["models"], { timeout: 12000 });
        base.models = parseAgyModelsOutput(stdout);
        base.defaultModel = base.models[0]?.value ?? null;
      } catch {
        // Keep empty list
      }
    }

    this.cachedStatus = base;
    this.cachedStatusAt = Date.now();
    return base;
  }

  public async logout(): Promise<ProviderStatus> {
    const binaryPath = this.detectBinaryPath();
    this.stopAcp();
    this.cachedStatus = null;
    this.cachedStatusAt = 0;
    if (binaryPath) {
      try {
        await execFileAsync(binaryPath, ["logout"], { timeout: 10000 });
      } catch {
        // Ignore if already signed out
      }
    }
    return this.getStatus({ forceRefresh: true });
  }

  public async reconnect(): Promise<ProviderStatus> {
    this.stopAcp();
    this.cachedStatus = null;
    this.cachedStatusAt = 0;
    return this.getStatus({ forceRefresh: true });
  }

  public async startBrowserLogin(
    onComplete?: (status: ProviderStatus) => void
  ): Promise<{ started: boolean; message: string }> {
    const binaryPath = this.detectBinaryPath();
    if (!binaryPath) {
      throw new Error("Antigravity CLI (agy) is not installed.");
    }
    const child = spawn(binaryPath, ["login"], {
      stdio: "ignore",
      detached: false,
    });
    child.on("error", () => {
      // Prevent uncaught error event from crashing the local server
    });
    child.once("exit", () => {
      this.stopAcp();
      this.cachedStatus = null;
      this.cachedStatusAt = 0;
      void this.getStatus({ forceRefresh: true })
        .then((status) => onComplete?.(status))
        .catch(() => undefined);
    });
    return {
      started: true,
      message:
        "Opened browser sign-in via agy login. Complete login in your browser and SpruceFable will detect it automatically (or click Refresh).",
    };
  }

  public async startManualLogin(): Promise<{ authUrl: string; message: string }> {
    const binaryPath = this.detectBinaryPath();
    if (!binaryPath) {
      throw new Error("Antigravity CLI (agy) is not installed.");
    }
    if (this.pendingManualLogin) {
      try {
        this.pendingManualLogin.proc.kill();
      } catch {
        // ignore
      }
      this.pendingManualLogin = null;
    }

    const proc = spawn(binaryPath, ["login", "--no-browser"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.pendingManualLogin = { proc, startedAt: Date.now() };

    return new Promise((resolve, reject) => {
      let combined = "";
      let resolved = false;
      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          try {
            proc.kill();
          } catch {
            // ignore
          }
          if (this.pendingManualLogin?.proc === proc) {
            this.pendingManualLogin = null;
          }
          reject(new Error("Timed out waiting for sign-in URL from agy login --no-browser."));
        }
      }, 15000);

      proc.on("error", (err) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          if (this.pendingManualLogin?.proc === proc) {
            this.pendingManualLogin = null;
          }
          reject(new Error(`Failed to launch agy: ${err.message}`));
        }
      });

      const handleChunk = (chunk: Buffer) => {
        combined += stripAnsi(chunk.toString("utf8"));
        const urlMatch = combined.match(/https:\/\/[^\s"'<>]+/);
        if (urlMatch && !resolved) {
          resolved = true;
          clearTimeout(timer);
          resolve({
            authUrl: urlMatch[0],
            message: "Open the link, sign in with Google, and paste the authorization code below.",
          });
        }
      };

      proc.stdout.on("data", handleChunk);
      proc.stderr.on("data", handleChunk);
      proc.on("exit", (code) => {
        if (this.pendingManualLogin?.proc === proc) {
          this.pendingManualLogin = null;
        }
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          reject(new Error(`agy login --no-browser exited early (code ${code ?? "unknown"}).`));
        }
      });
    });
  }

  public async submitManualLoginCode(
    code: string
  ): Promise<{ authenticated: boolean; message: string; status: ProviderStatus }> {
    const pending = this.pendingManualLogin;
    if (!pending) {
      throw new Error("No manual login session is active. Start manual sign-in first.");
    }
    const cleanCode = code.trim();
    if (!cleanCode) {
      throw new Error("Authorization code cannot be empty.");
    }

    return new Promise((resolve, reject) => {
      let output = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          pending.proc.kill();
        } catch {
          // ignore
        }
        if (this.pendingManualLogin?.proc === pending.proc) {
          this.pendingManualLogin = null;
        }
        reject(new Error("Timed out confirming authorization code."));
      }, 20000);

      const onData = (chunk: Buffer) => {
        output += stripAnsi(chunk.toString("utf8"));
      };
      pending.proc.stdout.on("data", onData);
      pending.proc.stderr.on("data", onData);
      pending.proc.once("exit", async (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.pendingManualLogin?.proc === pending.proc) {
          this.pendingManualLogin = null;
        }
        if (exitCode === 0) {
          this.stopAcp();
          this.cachedStatus = null;
          this.cachedStatusAt = 0;
          const status = await this.getStatus({ forceRefresh: true });
          resolve({
            authenticated: status.authenticated,
            message: status.accountSummary ?? "Signed in to Antigravity.",
            status,
          });
        } else {
          reject(
            new Error(output.trim() || `Sign-in failed with exit code ${exitCode ?? "unknown"}.`)
          );
        }
      });

      pending.proc.stdin.write(`${cleanCode}\n`);
    });
  }

  public async runTurn(
    input: ProviderTurnInput,
    callbacks: ProviderPromptCallbacks
  ): Promise<ProviderTurnResult> {
    input.signal?.throwIfAborted();
    await this.ensureAcpConnected();
    input.signal?.throwIfAborted();

    let sessionId = input.sessionId ?? null;
    const mcpServers = input.mcpServers ?? [];
    if (sessionId && !this.knownAcpSessions.has(sessionId)) {
      try {
        await this.rpcCall("session/load", {
          sessionId,
          cwd: input.cwd,
          mcpServers,
        });
        this.knownAcpSessions.add(sessionId);
      } catch {
        sessionId = null;
      }
    }

    input.signal?.throwIfAborted();
    if (!sessionId) {
      const params: Record<string, unknown> = {
        cwd: input.cwd,
        mcpServers,
      };
      if (input.additionalDirs && input.additionalDirs.length > 0) {
        params.additionalDirectories = input.additionalDirs;
      }
      if (input.systemPromptAppend && input.systemPromptAppend.trim()) {
        params._meta = {
          antigravity: {
            systemPrompt: {
              append: input.systemPromptAppend.trim(),
            },
          },
        };
      }
      const created = await this.rpcCall("session/new", params);
      sessionId = String(created.sessionId ?? "");
      if (!sessionId) {
        throw new Error("Antigravity ACP did not return a sessionId.");
      }
      this.knownAcpSessions.add(sessionId);
      if (this.cachedStatus) {
        this.applySessionCatalogToStatus(this.cachedStatus, created);
      }
    }

    input.signal?.throwIfAborted();
    callbacks.onSessionId?.(sessionId);
    input.signal?.throwIfAborted();

    // Apply model, thinking level, and mode cleanly if specified.
    if (input.model) {
      await this.rpcCall("session/set_config_option", {
        sessionId,
        configId: "model",
        value: input.model,
      }).catch((err) => {
        console.warn(`[antigravity] Could not set model=${input.model}:`, err instanceof Error ? err.message : err);
      });
    }
    input.signal?.throwIfAborted();
    if (input.thoughtLevel) {
      await this.rpcCall("session/set_config_option", {
        sessionId,
        configId: "thought_level",
        value: input.thoughtLevel,
      }).catch((err) => {
        console.warn(`[antigravity] Could not set thought_level=${input.thoughtLevel}:`, err instanceof Error ? err.message : err);
      });
    }
    input.signal?.throwIfAborted();
    if (input.mode) {
      await this.rpcCall("session/set_config_option", {
        sessionId,
        configId: "mode",
        value: input.mode,
      });
    }
    // A reused session may still have broader permissions if setting the mode failed.
    input.signal?.throwIfAborted();

    const ctx: ActiveTurnContext = {
      threadId: input.threadId,
      sessionId,
      cwd: input.cwd,
      text: "",
      thoughts: "",
      toolCalls: new Map(),
      seenImageKeys: new Set(),
      usage: null,
      callbacks,
      pendingPermissionCount: 0,
    };

    this.activeSessionsById.set(sessionId, ctx);
    this.activeSessionByThread.set(input.threadId, sessionId);

    const promptBlocks: AcpContentBlock[] = [
      ...(input.contentBlocks ?? []),
      { type: "text", text: input.prompt },
    ];

    try {
      const result = await this.rpcCallWithInactivityTimeout(
        "session/prompt",
        {
          sessionId,
          prompt: promptBlocks,
        },
        ctx,
        5 * 60 * 1000
      );

      if (result.usage && typeof result.usage === "object") {
        ctx.usage = mapUsageObject(result.usage as Record<string, unknown>);
        callbacks.onUsage?.(ctx.usage);
      }

      return {
        sessionId,
        text: ctx.text,
        thoughts: ctx.thoughts,
        toolCalls: Array.from(ctx.toolCalls.values()),
        usage: ctx.usage,
        stopReason: String(result.stopReason ?? "end_turn"),
      };
    } finally {
      ctx.pauseInactivityTimer?.();
      if (this.activeSessionsById.get(sessionId) === ctx) {
        this.activeSessionsById.delete(sessionId);
      }
      if (this.activeSessionByThread.get(input.threadId) === sessionId) {
        this.activeSessionByThread.delete(input.threadId);
      }
    }
  }

  public async steerTurn(
    threadId: string,
    prompt: string,
    contentBlocks?: AcpContentBlock[]
  ): Promise<boolean> {
    const sessionId = this.activeSessionByThread.get(threadId);
    if (!sessionId || !this.acpProc || this.acpProc.killed) return false;
    const blocks: AcpContentBlock[] = [
      ...(contentBlocks ?? []),
      { type: "text", text: prompt },
    ];
    try {
      await this.rpcCall("session/prompt", { sessionId, prompt: blocks }, 15000);
      return true;
    } catch {
      return false;
    }
  }

  public async cancelTurn(threadId: string): Promise<void> {
    const sessionId = this.activeSessionByThread.get(threadId);
    if (!sessionId || !this.acpProc) return;
    this.sendRpcNotification("session/cancel", { sessionId });
  }

  public async runStructuredPrompt<T>(options: StructuredPromptOptions): Promise<T> {
    const binaryPath = this.detectBinaryPath();
    if (!binaryPath) {
      throw new Error("Antigravity CLI (agy) is not installed.");
    }
    if (options.signal?.aborted) {
      throw new Error("Structured prompt was aborted.");
    }

    const schemaFile = path.join(os.tmpdir(), `bldy-schema-${crypto.randomUUID()}.json`);
    fs.writeFileSync(schemaFile, JSON.stringify(options.jsonSchema), "utf8");

    const { model, effort } = normalizeHeadlessModel(options.model, options.effort);
    const args: string[] = [
      "--model",
      model,
      ...(effort ? ["--effort", effort] : []),
      "--mode",
      "plan",
      "--output-format",
      "json",
      "--json-schema",
      schemaFile,
      "--disable-slash-commands",
      `-p=${options.prompt}`,
    ];

    try {
      const stdout = await this.spawnHeadlessAgy(binaryPath, args, {
        cwd: options.cwd,
        timeoutMs: options.timeoutMs ?? 90000,
        signal: options.signal,
      });

      const parsed = extractLastJsonObject(stdout) as {
        status?: string;
        structured_output?: T;
        response?: string;
        error?: string;
      } | null;

      if (!parsed) {
        throw new Error("Structured prompt did not return valid JSON.");
      }
      if (parsed.status && parsed.status !== "SUCCESS") {
        throw new Error(parsed.error || `Antigravity returned status ${parsed.status}`);
      }
      if (parsed.structured_output !== undefined) {
        return parsed.structured_output;
      }
      if (parsed.response) {
        const inner = extractLastJsonObject(parsed.response);
        if (inner !== null) return inner as T;
        return JSON.parse(parsed.response) as T;
      }
      throw new Error("Structured prompt returned no output.");
    } finally {
      fs.rmSync(schemaFile, { force: true });
    }
  }

  public async runHeadlessPrompt(options: HeadlessPromptOptions): Promise<{
    text: string;
    usage: TurnUsage | null;
  }> {
    const binaryPath = this.detectBinaryPath();
    if (!binaryPath) {
      throw new Error("Antigravity CLI (agy) is not installed.");
    }
    if (options.signal?.aborted) {
      throw new Error("Headless prompt was aborted.");
    }

    if (options.images?.length) {
      // The CLI prompt flag only accepts text. Use an isolated ACP turn for image inputs.
      const threadId = crypto.randomUUID();
      const startup = new AbortController();
      const cancel = () => {
        startup.abort();
        void this.cancelTurn(threadId).catch(() => undefined);
      };
      const timer = setTimeout(cancel, options.timeoutMs ?? 120000);
      options.signal?.addEventListener("abort", cancel, { once: true });
      try {
        return await this.runTurn({
          threadId, cwd: options.cwd, prompt: options.prompt, signal: startup.signal,
          contentBlocks: options.images, mode: "plan", model: options.model,
        }, { onPermissionRequest: async () => null });
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", cancel);
      }
    }
    const { model, effort } = normalizeHeadlessModel(options.model, options.effort);
    const args: string[] = [
      "--model",
      model,
      ...(effort ? ["--effort", effort] : []),
      "--mode",
      "plan",
      "--output-format",
      "json",
      "--disable-slash-commands",
      `-p=${options.prompt}`,
    ];

    const stdout = await this.spawnHeadlessAgy(binaryPath, args, {
      cwd: options.cwd,
      timeoutMs: options.timeoutMs ?? 120000,
      signal: options.signal,
    });

    const parsed = extractLastJsonObject(stdout) as {
      status?: string;
      response?: string;
      error?: string;
      usage?: Record<string, unknown>;
    } | null;

    if (!parsed) {
      throw new Error("Headless prompt did not return valid JSON.");
    }
    if (parsed.status && parsed.status !== "SUCCESS") {
      throw new Error(parsed.error || `Antigravity returned status ${parsed.status}`);
    }

    return {
      text: parsed.response ?? "",
      usage: parsed.usage ? mapUsageObject(parsed.usage) : null,
    };
  }

  private spawnHeadlessAgy(
    binaryPath: string,
    args: string[],
    opts: { cwd: string; timeoutMs: number; signal?: AbortSignal }
  ): Promise<string> {
    const needsWinShell =
      process.platform === "win32" && /\.(cmd|bat)$/i.test(binaryPath);
    const proc = spawn(binaryPath, args, {
      cwd: opts.cwd,
      shell: needsWinShell,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.activeHeadlessProcs.add(proc);

    return new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      let settled = false;
      const maxBytes = 8 * 1024 * 1024;

      const finish = (err: Error | null, out = "") => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (opts.signal) {
          opts.signal.removeEventListener("abort", onAbort);
        }
        this.activeHeadlessProcs.delete(proc);
        if (err) reject(err);
        else resolve(out);
      };

      const killChild = () => {
        try {
          proc.kill("SIGTERM");
        } catch {
          // ignore
        }
        setTimeout(() => {
          try {
            proc.kill("SIGKILL");
          } catch {
            // ignore
          }
        }, 1500).unref();
      };

      const onAbort = () => {
        killChild();
        finish(new Error("Operation cancelled."));
      };
      if (opts.signal) {
        if (opts.signal.aborted) {
          onAbort();
          return;
        }
        opts.signal.addEventListener("abort", onAbort, { once: true });
      }

      const timer = setTimeout(() => {
        killChild();
        finish(new Error(`Antigravity CLI timed out after ${Math.round(opts.timeoutMs / 1000)}s.`));
      }, opts.timeoutMs);

      const outDecoder = new StringDecoder("utf8");
      const errDecoder = new StringDecoder("utf8");
      proc.stdout?.on("data", (buf: Buffer) => {
        if (stdout.length < maxBytes) {
          stdout += outDecoder.write(buf);
        }
      });
      proc.stderr?.on("data", (buf: Buffer) => {
        if (stderr.length < 32 * 1024) {
          stderr += errDecoder.write(buf);
        }
      });
      proc.on("error", (err) => {
        finish(new Error(`Failed to run agy: ${err.message}`));
      });
      proc.on("close", (code) => {
        stdout += outDecoder.end();
        stderr += errDecoder.end();
        if (code === 0) {
          finish(null, stdout);
        } else {
          const detail = stripAnsi(stderr || stdout).trim().slice(-400);
          finish(new Error(detail || `agy exited with code ${code ?? "unknown"}.`));
        }
      });
    });
  }

  public shutdown(): void {
    this.stopAcp();
    for (const proc of Array.from(this.activeHeadlessProcs)) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    this.activeHeadlessProcs.clear();
    if (this.pendingManualLogin) {
      try {
        this.pendingManualLogin.proc.kill();
      } catch {
        // ignore
      }
      this.pendingManualLogin = null;
    }
  }

  private lastAuthMethods: Array<{ id: string; name: string; description?: string }> = [];

  private async ensureAcpConnected(): Promise<{
    authMethods: Array<{ id: string; name: string; description?: string }>;
  }> {
    if (this.acpInitialized && this.acpProc && !this.acpProc.killed) {
      return { authMethods: this.lastAuthMethods };
    }
    if (this.acpReadyPromise) {
      await this.acpReadyPromise;
      return { authMethods: this.lastAuthMethods };
    }

    const binaryPath = this.detectBinaryPath();
    if (!binaryPath) {
      throw new Error("Antigravity CLI (agy) is not installed.");
    }

    this.acpReadyPromise = (async () => {
      const proc = spawn(binaryPath, ["acp", "--stdio"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.acpProc = proc;
      this.acpBuffer = "";
      this.knownAcpSessions.clear();

      const stdoutDecoder = new StringDecoder("utf8");
      proc.stdout.on("data", (chunk: Buffer) => {
        this.acpBuffer += stdoutDecoder.write(chunk);
        const lines = this.acpBuffer.split("\n");
        this.acpBuffer = lines.pop() ?? "";
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as JsonRpcRequest;
            void this.handleRpcMessage(msg).catch(() => undefined);
          } catch {
            // Ignore non-JSON diagnostic noise
          }
        }
      });

      proc.stdin.on("error", () => {
        // Prevent uncaught EPIPE if ACP exits mid-write
      });

      this.acpStderrTail = "";
      proc.stderr.on("data", (chunk: Buffer) => {
        const text = stripAnsi(chunk.toString("utf8"));
        this.acpStderrTail = (this.acpStderrTail + text).slice(-2000);
      });

      proc.on("error", (err) => {
        if (this.acpProc !== proc) return;
        this.acpInitialized = false;
        this.acpProc = null;
        this.acpReadyPromise = null;
        this.knownAcpSessions.clear();
        if (this.cachedStatus) {
          this.cachedStatus.acpConnected = false;
        }
        this.cachedStatusAt = 0;
        for (const [, pending] of this.pendingRpc) {
          clearTimeout(pending.timer);
          pending.reject(new Error(`Antigravity ACP launch error: ${err.message}`));
        }
        this.pendingRpc.clear();
      });

      proc.on("exit", (code, signal) => {
        if (this.acpProc !== proc) return;
        this.acpInitialized = false;
        this.acpProc = null;
        this.acpReadyPromise = null;
        this.knownAcpSessions.clear();
        if (this.cachedStatus) {
          this.cachedStatus.acpConnected = false;
        }
        this.cachedStatusAt = 0;
        const detail = this.acpStderrTail.trim().slice(-240);
        const exitMsg = detail
          ? `Antigravity ACP process exited (${signal ?? code ?? "unknown"}): ${detail}`
          : `Antigravity ACP process exited unexpectedly (${signal ?? code ?? "unknown"}).`;
        for (const [, pending] of this.pendingRpc) {
          clearTimeout(pending.timer);
          pending.reject(new Error(exitMsg));
        }
        this.pendingRpc.clear();
      });

      const initRes = await this.rpcCall("initialize", {
        protocolVersion: 1,
        clientInfo: { name: "sprucefable", version: "0.1.0" },
        clientCapabilities: {},
      });

      const authMethods = Array.isArray(initRes.authMethods)
        ? (initRes.authMethods as Array<{ id: string; name: string; description?: string }>)
        : [];
      this.lastAuthMethods = authMethods;
      this.acpInitialized = true;
    })();

    try {
      await this.acpReadyPromise;
      return { authMethods: this.lastAuthMethods };
    } catch (err) {
      this.stopAcp();
      throw err;
    } finally {
      this.acpReadyPromise = null;
    }
  }

  private stopAcp(): void {
    this.acpInitialized = false;
    this.acpReadyPromise = null;
    this.knownAcpSessions.clear();
    if (this.acpProc) {
      try {
        this.acpProc.kill();
      } catch {
        // ignore
      }
      this.acpProc = null;
    }
    for (const [, pending] of this.pendingRpc) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Antigravity ACP connection reset."));
    }
    this.pendingRpc.clear();
  }

  private rpcCall(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 30000
  ): Promise<Record<string, unknown>> {
    if (!this.acpProc || this.acpProc.killed) {
      return Promise.reject(new Error("Antigravity ACP process is not running."));
    }
    const id = this.nextRpcId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpc.delete(id);
        reject(new Error(`ACP RPC timeout waiting for ${method}`));
      }, timeoutMs);

      this.pendingRpc.set(id, { resolve, reject, timer });
      try {
        this.acpProc!.stdin.write(payload);
      } catch (err) {
        clearTimeout(timer);
        this.pendingRpc.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private rpcCallWithInactivityTimeout(
    method: string,
    params: Record<string, unknown>,
    ctx: ActiveTurnContext,
    inactivityMs = 5 * 60 * 1000
  ): Promise<Record<string, unknown>> {
    if (!this.acpProc || this.acpProc.killed) {
      return Promise.reject(new Error("Antigravity ACP process is not running."));
    }
    const id = this.nextRpcId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

    return new Promise((resolve, reject) => {
      const onTimeout = () => {
        this.pendingRpc.delete(id);
        this.sendRpcNotification("session/cancel", { sessionId: ctx.sessionId });
        reject(
          new Error(
            `Antigravity stopped responding after ${Math.round(inactivityMs / 60000)} minutes of inactivity.`
          )
        );
      };

      const entry = {
        resolve,
        reject,
        timer: setTimeout(onTimeout, inactivityMs),
      };

      ctx.pauseInactivityTimer = () => {
        clearTimeout(entry.timer);
      };
      ctx.resetInactivityTimer = () => {
        clearTimeout(entry.timer);
        if (ctx.pendingPermissionCount > 0 || !this.pendingRpc.has(id)) return;
        entry.timer = setTimeout(onTimeout, inactivityMs);
      };

      this.pendingRpc.set(id, entry);
      try {
        this.acpProc!.stdin.write(payload);
      } catch (err) {
        clearTimeout(entry.timer);
        this.pendingRpc.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private sendRpcNotification(method: string, params: Record<string, unknown>): void {
    if (!this.acpProc || this.acpProc.killed) return;
    try {
      this.acpProc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
    } catch {
      // ignore closed pipe
    }
  }

  private sendRpcResponse(id: number | string, result: Record<string, unknown>): void {
    if (!this.acpProc || this.acpProc.killed) return;
    try {
      this.acpProc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
    } catch {
      // ignore closed pipe
    }
  }

  private async handleRpcMessage(msg: JsonRpcRequest): Promise<void> {
    // 1. Response to one of our outgoing RPC calls
    if (msg.id !== undefined && msg.method === undefined) {
      const numId = typeof msg.id === "number" ? msg.id : Number(msg.id);
      const pending = this.pendingRpc.get(numId);
      if (!pending) return;
      this.pendingRpc.delete(numId);
      clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(new Error(msg.error.message || `ACP error ${msg.error.code}`));
      } else {
        pending.resolve(msg.result ?? {});
      }
      return;
    }

    // 2. Incoming request from ACP agent (e.g. session/request_permission)
    if (msg.id !== undefined && msg.method) {
      if (msg.method === "session/request_permission") {
        await this.handlePermissionRequest(msg.id, msg.params ?? {});
        return;
      }
      // Respond cleanly to unsupported host requests
      try {
        this.acpProc?.stdin.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32601, message: `Unsupported client method: ${msg.method}` },
          }) + "\n"
        );
      } catch {
        // ignore broken pipe on shutdown
      }
      return;
    }

    // 3. Incoming notification from ACP agent (e.g. session/update)
    if (msg.method === "session/update" && msg.params) {
      this.handleSessionUpdate(msg.params);
    }
  }

  private async handlePermissionRequest(
    rpcId: number | string,
    params: Record<string, unknown>
  ): Promise<void> {
    const sessionId = String(params.sessionId ?? "");
    const ctx = this.activeSessionsById.get(sessionId);
    const toolCall = (params.toolCall ?? {}) as Record<string, unknown>;
    const rawOptions = Array.isArray(params.options)
      ? (params.options as Array<Record<string, unknown>>)
      : [];

    const options: PermissionOption[] = rawOptions.map((opt) => ({
      optionId: String(opt.optionId ?? ""),
      name: String(opt.name ?? "Allow"),
      kind: String(opt.kind ?? "allow_once"),
    }));

    if (!ctx?.callbacks.onPermissionRequest) {
      // Fail closed: never auto-approve tool permissions when no active UI handler is attached
      this.sendRpcResponse(rpcId, { outcome: { outcome: "cancelled" } });
      return;
    }

    const permission: PendingPermission = {
      requestId: crypto.randomUUID(),
      threadId: ctx.threadId,
      toolCallId: String(toolCall.toolCallId ?? crypto.randomUUID()),
      title: String(toolCall.title ?? "Tool action requires permission"),
      kind: String(toolCall.kind ?? "other"),
      rawInput: toolCall.rawInput,
      options,
      createdAt: new Date().toISOString(),
    };

    ctx.pendingPermissionCount++;
    ctx.pauseInactivityTimer?.();
    try {
      const selectedOptionId = await ctx.callbacks.onPermissionRequest(permission);
      if (selectedOptionId && this.activeSessionsById.get(sessionId) === ctx) {
        this.sendRpcResponse(rpcId, {
          outcome: { outcome: "selected", optionId: selectedOptionId },
        });
      } else {
        this.sendRpcResponse(rpcId, { outcome: { outcome: "cancelled" } });
      }
    } catch {
      this.sendRpcResponse(rpcId, { outcome: { outcome: "cancelled" } });
    } finally {
      ctx.pendingPermissionCount = Math.max(0, ctx.pendingPermissionCount - 1);
      ctx.resetInactivityTimer?.();
    }
  }

  private handleSessionUpdate(params: Record<string, unknown>): void {
    const sessionId = String(params.sessionId ?? "");
    const update = (params.update ?? {}) as Record<string, unknown>;
    const kind = String(update.sessionUpdate ?? update.type ?? "");

    if (kind === "available_commands_update" && Array.isArray(update.availableCommands)) {
      const parsed: SlashCommand[] = (
        update.availableCommands as Array<{ name?: string; description?: string }>
      )
        .filter((c) => typeof c.name === "string" && c.name.trim())
        .map((c) => ({
          name: String(c.name).trim(),
          description: String(c.description ?? "").trim(),
        }));
      if (parsed.length > 0) {
        this.cachedCommands = sortSlashCommands(parsed);
        if (this.cachedStatus) {
          this.cachedStatus.commands = this.cachedCommands;
        }
        const activeCtx = this.activeSessionsById.get(sessionId);
        activeCtx?.callbacks.onCommands?.(this.cachedCommands);
      }
      return;
    }

    const ctx = this.activeSessionsById.get(sessionId);
    if (!ctx) return;
    ctx.resetInactivityTimer?.();

    if (kind === "agent_message_chunk") {
      const content = (update.content ?? {}) as Record<string, unknown>;
      const text = typeof content.text === "string" ? content.text : "";
      if (text) {
        ctx.text += text;
        ctx.callbacks.onTextDelta?.(text);
      }
      return;
    }

    if (kind === "agent_thought_chunk") {
      const content = (update.content ?? {}) as Record<string, unknown>;
      const text = typeof content.text === "string" ? content.text : "";
      if (text) {
        ctx.thoughts += text;
        ctx.callbacks.onThoughtDelta?.(text);
      }
      return;
    }

    if (kind === "plan") {
      const entries = update.entries ?? update.steps ?? update.plan;
      const steps = normalizeExternalPlanSteps(entries);
      if (steps.length > 0) {
        const focus =
          typeof update.explanation === "string" && update.explanation.trim()
            ? update.explanation.trim()
            : typeof update.focus === "string" && update.focus.trim()
              ? update.focus.trim()
              : undefined;
        ctx.callbacks.onPlanUpdate?.({ steps, ...(focus ? { focus } : {}) });
      }
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      const toolCallId = String(update.toolCallId ?? crypto.randomUUID());
      const prev = ctx.toolCalls.get(toolCallId);
      const statusRaw = String(update.status ?? prev?.status ?? "in_progress");
      const status = (
        ["pending", "in_progress", "completed", "failed"].includes(statusRaw)
          ? statusRaw
          : "in_progress"
      ) as ToolCallRecord["status"];

      const locations = Array.isArray(update.locations)
        ? (update.locations as Array<{ path?: string }>)
            .map((l) => l.path)
            .filter((p): p is string => Boolean(p))
        : prev?.locations;

      let diffText = prev?.diffText;
      const diffParts: string[] = [];
      const textParts: string[] = [];
      const images: Array<{ url: string; name: string }> = [...(prev?.images ?? [])];
      const videos: Array<{
        url: string;
        name: string;
        mimeType?: string;
        posterUrl?: string;
        durationSec?: number;
      }> = [...(prev?.videos ?? [])];

      if (Array.isArray(update.content)) {
        for (const item of update.content as Array<Record<string, unknown>>) {
          if (item.type === "diff") {
            const p = String(item.path ?? "");
            const oldText = String(item.oldText ?? "");
            const newText = String(item.newText ?? "");
            diffParts.push(formatUnifiedDiff(p, oldText, newText));
          } else if (item.type === "content" && item.content && typeof item.content === "object") {
            const inner = item.content as Record<string, unknown>;
            if (inner.type === "text" && typeof inner.text === "string" && inner.text.trim()) {
              textParts.push(stripAnsi(inner.text));
            } else if (
              inner.type === "image" &&
              typeof inner.data === "string" &&
              inner.data.length > 0
            ) {
              try {
                const imgHash = crypto
                  .createHash("sha256")
                  .update(inner.data.slice(0, 8192))
                  .update(String(inner.data.length))
                  .digest("hex");
                const dedupKey = `${toolCallId}:b64:${imgHash}`;
                if (!ctx.seenImageKeys.has(dedupKey)) {
                  ctx.seenImageKeys.add(dedupKey);
                  const mime = typeof inner.mimeType === "string" ? inner.mimeType : "image/png";
                  const ext = mime.includes("jpeg") ? ".jpg" : mime.includes("webp") ? ".webp" : ".png";
                  const saved = saveUploadedAttachment(
                    Buffer.from(inner.data, "base64"),
                    `browser-capture-${toolCallId.slice(-6)}${ext}`,
                    mime
                  );
                  images.push({ url: saved.url, name: saved.name });
                }
              } catch {
                // Ignore malformed image block
              }
            }
          }
        }
      }
      if (diffParts.length > 0) {
        diffText = diffParts.join("\n\n");
      }

      const rawOutput = update.rawOutput !== undefined ? update.rawOutput : prev?.rawOutput;
      let exitCode: number | null | undefined = prev?.exitCode;
      let outputText = prev?.outputText;

      if (rawOutput && typeof rawOutput === "object") {
        const ro = rawOutput as Record<string, unknown>;
        if (typeof ro.exit_code === "number") exitCode = ro.exit_code;
        else if (typeof ro.exitCode === "number") exitCode = ro.exitCode;
        if (typeof ro.output === "string" && ro.output.trim()) {
          outputText = stripAnsi(ro.output).trim();
        }
      } else if (typeof rawOutput === "string" && rawOutput.trim()) {
        outputText = stripAnsi(rawOutput).trim();
      }

      if (textParts.length > 0) {
        outputText = textParts.join("\n").trim();
      }

      // Detect saved local screenshot image paths referenced by browser/Playwright tools (including failed test screenshots)
      if (
        outputText &&
        (status === "completed" || status === "failed") &&
        images.length < 12
      ) {
        const candidatePaths = extractScreenshotCandidates(outputText, ctx.cwd);
        for (const imgPath of candidatePaths) {
          if (images.length >= 12) break;
          try {
            if (!fs.existsSync(imgPath)) continue;
            const realImg = fs.realpathSync(imgPath);
            if (!isAllowedScreenshotPath(realImg, ctx.cwd)) continue;
            const stat = fs.statSync(realImg);
            if (!stat.isFile() || stat.size <= 0 || stat.size > 10 * 1024 * 1024) continue;
            const dedupKey = `${toolCallId}:file:${realImg}:${stat.mtimeMs}`;
            if (ctx.seenImageKeys.has(dedupKey)) continue;
            ctx.seenImageKeys.add(dedupKey);
            const ext = path.extname(realImg).toLowerCase();
            const mime =
              ext === ".jpg" || ext === ".jpeg"
                ? "image/jpeg"
                : ext === ".webp"
                  ? "image/webp"
                  : "image/png";
            const saved = saveUploadedAttachment(
              fs.readFileSync(realImg),
              path.basename(realImg),
              mime
            );
            images.push({ url: saved.url, name: saved.name });
          } catch {
            // Skip unreadable image paths
          }
        }
      }

      // Detect saved local video paths (e.g., Playwright recordVideo .webm or ffmpeg .mp4)
      // Skip responses from /api/uat/compose because those already attach a rich QA UAT card directly to the message
      const isUatComposerOutput =
        Boolean(outputText) &&
        outputText!.includes('"attachedToMessageId"') &&
        outputText!.includes('"/api/attachments/');
      if (
        outputText &&
        !isUatComposerOutput &&
        (status === "completed" || status === "failed") &&
        videos.length < 2
      ) {
        const videoPaths = extractVideoCandidates(outputText, ctx.cwd);
        for (const vidPath of videoPaths) {
          if (videos.length >= 2) break;
          try {
            if (!fs.existsSync(vidPath)) continue;
            const realVid = fs.realpathSync(vidPath);
            if (!isAllowedScreenshotPath(realVid, ctx.cwd)) continue;
            const stat = fs.statSync(realVid);
            if (!stat.isFile() || stat.size <= 0 || stat.size > 60 * 1024 * 1024) continue;
            const dedupKey = `${toolCallId}:video:${realVid}:${stat.mtimeMs}`;
            if (ctx.seenImageKeys.has(dedupKey)) continue;
            ctx.seenImageKeys.add(dedupKey);
            const ext = path.extname(realVid).toLowerCase();
            const mime = ext === ".webm" ? "video/webm" : "video/mp4";
            const saved = saveUploadedAttachment(
              fs.readFileSync(realVid),
              path.basename(realVid),
              mime
            );
            videos.push({ url: saved.url, name: saved.name, mimeType: mime });
          } catch {
            // Skip unreadable video paths
          }
        }
      }

      const record: ToolCallRecord = {
        toolCallId,
        name: typeof update.name === "string" ? update.name : prev?.name,
        title: String(update.title ?? prev?.title ?? "Tool call"),
        kind: String(update.kind ?? prev?.kind ?? "other"),
        status,
        rawInput: update.rawInput !== undefined ? update.rawInput : prev?.rawInput,
        rawOutput,
        outputText,
        exitCode,
        images: images.length > 0 ? images : undefined,
        videos: videos.length > 0 ? videos : undefined,
        diffText,
        locations,
      };
      ctx.toolCalls.set(toolCallId, record);
      ctx.callbacks.onToolCall?.(record);

      // Extract native agent checklist / focus updates emitted via tool calls
      const toolNameLower = (record.name ?? record.title ?? "").toLowerCase();
      if (record.rawInput && typeof record.rawInput === "object") {
        const rawIn = record.rawInput as Record<string, unknown>;
        if (/\b(update_steps|todo_write|todowrite|write_todos|update_plan)\b/.test(toolNameLower)) {
          const steps = normalizeExternalPlanSteps(rawIn.steps ?? rawIn.todos ?? rawIn.plan);
          if (steps.length > 0) {
            ctx.callbacks.onPlanUpdate?.({ steps });
          }
        } else if (/\bupdate_focus\b/.test(toolNameLower) && typeof rawIn.focus === "string" && rawIn.focus.trim()) {
          ctx.callbacks.onPlanUpdate?.({ focus: rawIn.focus.trim() });
        }
      }
      return;
    }

    if (kind === "usage_update") {
      const meta = (update._meta as Record<string, unknown> | undefined)?.antigravity as
        | Record<string, unknown>
        | undefined;
      const turnUsage = meta?.turnUsage as Record<string, unknown> | undefined;
      if (turnUsage) {
        ctx.usage = mapUsageObject(turnUsage);
        ctx.callbacks.onUsage?.(ctx.usage);
      }
    }
  }

  private applySessionCatalogToStatus(
    status: ProviderStatus,
    sessionResult: Record<string, unknown>
  ): void {
    const configOptions = Array.isArray(sessionResult.configOptions)
      ? (sessionResult.configOptions as Array<Record<string, unknown>>)
      : [];

    for (const opt of configOptions) {
      const id = String(opt.id ?? "");
      const opts = Array.isArray(opt.options)
        ? (opt.options as Array<Record<string, unknown>>).map((o) => ({
            value: String(o.value ?? ""),
            name: String(o.name ?? o.value ?? ""),
            description: o.description ? String(o.description) : undefined,
          }))
        : [];
      const current = opt.currentValue ? String(opt.currentValue) : null;

      if (id === "model" && opts.length > 0) {
        status.models = opts;
        status.defaultModel = current ?? opts[0].value;
      } else if (id === "thought_level" && opts.length > 0) {
        status.thoughtLevels = opts;
        status.defaultThoughtLevel = current ?? opts[0].value;
      } else if (id === "mode" && opts.length > 0) {
        status.modes = opts;
        status.defaultMode = current ?? opts[0].value;
      }
    }

    if (status.models.length === 0) {
      const modelsBlock = sessionResult.models as Record<string, unknown> | undefined;
      if (modelsBlock && Array.isArray(modelsBlock.availableModels)) {
        status.models = (modelsBlock.availableModels as Array<Record<string, unknown>>).map(
          (m) => ({
            value: String(m.modelId ?? ""),
            name: String(m.name ?? m.modelId ?? ""),
          })
        );
        status.defaultModel = modelsBlock.currentModelId
          ? String(modelsBlock.currentModelId)
          : status.models[0]?.value ?? null;
      }
    }

    const meta = (sessionResult._meta as Record<string, unknown> | undefined)?.antigravity as
      | Record<string, unknown>
      | undefined;
    const tier = meta?.tier as Record<string, unknown> | undefined;
    if (tier?.name) {
      status.tierName = String(tier.name);
    }
  }
}

function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\x1B\[[0-9;]*[a-zA-Z]|\r/g, "");
}

function parseAgyModelsOutput(raw: string): ProviderOption[] {
  const clean = stripAnsi(raw);
  const options: ProviderOption[] = [];
  for (const line of clean.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.includes("Fetching available models")) continue;
    const match = trimmed.match(/^([a-z0-9._-]+)\s{2,}(.+)$/i);
    if (match) {
      options.push({ value: match[1], name: match[2].trim() });
    }
  }
  return options;
}

function parseUsageJson(raw: string): QuotaGroup[] {
  try {
    const parsed = JSON.parse(raw.trim()) as {
      command?: {
        data?: {
          groups?: Array<{
            name?: string;
            description?: string;
            buckets?: Array<{
              id?: string;
              name?: string;
              window?: string;
              remaining_fraction?: number;
              reset_time?: string;
            }>;
          }>;
        };
      };
    };
    const groups = parsed.command?.data?.groups ?? [];
    return groups.map((g) => ({
      name: String(g.name ?? "Models"),
      description: String(g.description ?? ""),
      buckets: (g.buckets ?? []).filter(b => Number.isFinite(b.remaining_fraction)).map((b) => ({
        id: String(b.id ?? ""),
        name: String(b.name ?? ""),
        window: String(b.window ?? ""),
        remainingFraction: b.remaining_fraction!,
        resetTime: b.reset_time ? String(b.reset_time) : null,
      })),
    })).filter(group => group.buckets.length > 0);
  } catch {
    return [];
  }
}

function mapUsageObject(obj: Record<string, unknown>): TurnUsage {
  const inputTokens = Number(obj.inputTokens ?? obj.input_tokens ?? 0) || 0;
  const outputTokens = Number(obj.outputTokens ?? obj.output_tokens ?? 0) || 0;
  const thoughtTokens = Number(obj.thoughtTokens ?? obj.thinking_tokens ?? 0) || 0;
  const cachedReadTokens = Number(obj.cachedReadTokens ?? obj.cache_read_tokens ?? 0) || 0;
  const rawTotal = Number(obj.totalTokens ?? obj.total_tokens ?? 0) || 0;
  const totalTokens = rawTotal > 0 ? rawTotal : inputTokens + outputTokens + thoughtTokens;
  return {
    inputTokens,
    outputTokens,
    thoughtTokens,
    cachedReadTokens,
    totalTokens,
  };
}

function normalizeHeadlessModel(
  rawModel?: string,
  rawEffort?: string
): { model: string; effort?: string } {
  let base = (rawModel || "gemini-4-hydrogen-low").trim();
  // Guard against Codex-only model IDs saved on an expert when running headless under Antigravity
  if (/^(?:gpt-|o[134](?:-|$)|codex-)/i.test(base)) {
    base = "gemini-4-hydrogen-low";
  }
  const validEfforts = new Set(["none", "low", "medium", "high", "xhigh", "max"]);
  const cleanEffort = rawEffort && validEfforts.has(rawEffort.toLowerCase())
    ? rawEffort.toLowerCase()
    : undefined;
  const suffixMatch = base.match(/-(low|medium|high|xhigh)$/i);
  if (suffixMatch && cleanEffort) {
    // If an explicit effort differs from the default -low suffix, strip the suffix and pass --effort cleanly
    if (suffixMatch[1].toLowerCase() === cleanEffort) {
      return { model: base, effort: undefined };
    }
    return { model: base.slice(0, -suffixMatch[0].length), effort: cleanEffort };
  }
  return { model: base, effort: cleanEffort };
}

function extractLastJsonObject(raw: string): Record<string, unknown> | null {
  const clean = stripAnsi(raw).trim();
  if (!clean) return null;
  try {
    const direct = JSON.parse(clean);
    if (direct && typeof direct === "object") return direct as Record<string, unknown>;
  } catch {
    // Fall through to scanning embedded JSON lines/blocks
  }
  const lines = clean.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const candidate = lines[i].trim();
    if (!candidate.startsWith("{") || !candidate.endsWith("}")) continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      // keep scanning
    }
  }
  const firstBrace = clean.indexOf("{");
  const lastBrace = clean.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(clean.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      // ignore
    }
  }
  return null;
}

function extractScreenshotCandidates(outputText: string, cwd: string): string[] {
  const found = new Set<string>();
  // Absolute POSIX paths (macOS + Linux) and Windows paths
  const absPatterns = [
    /(\/(?:Users|home|tmp|var|private\/tmp)[^\s"'<>|]+\.(?:png|jpg|jpeg|webp))/gi,
    /([A-Z]:\\[^\s"'<>|]+\.(?:png|jpg|jpeg|webp))/gi,
  ];
  for (const rx of absPatterns) {
    for (const m of outputText.matchAll(rx)) {
      found.add(m[1]);
    }
  }
  // Relative Playwright / screenshot paths inside project workspace
  const relRx = /\b((?:test-results|playwright-report|screenshots|\.playwright)[^\s"'<>|]*\.(?:png|jpg|jpeg|webp))/gi;
  for (const m of outputText.matchAll(relRx)) {
    found.add(path.resolve(cwd, m[1]));
  }
  return Array.from(found);
}

function extractVideoCandidates(outputText: string, cwd: string): string[] {
  const found = new Set<string>();
  const absPatterns = [
    /(\/(?:Users|home|tmp|var|private\/tmp)[^\s"'<>|]+\.(?:mp4|webm))/gi,
    /([A-Z]:\\[^\s"'<>|]+\.(?:mp4|webm))/gi,
  ];
  for (const rx of absPatterns) {
    for (const m of outputText.matchAll(rx)) {
      found.add(m[1]);
    }
  }
  const relRx = /\b((?:test-results|playwright-report|videos|uat|\.playwright)[^\s"'<>|]*\.(?:mp4|webm))/gi;
  for (const m of outputText.matchAll(relRx)) {
    found.add(path.resolve(cwd, m[1]));
  }
  return Array.from(found);
}

function isAllowedScreenshotPath(realPath: string, cwd: string): boolean {
  const allowedRoots: string[] = [];
  for (const root of [cwd, os.tmpdir()]) {
    try {
      allowedRoots.push(fs.realpathSync(path.resolve(root)));
    } catch {
      allowedRoots.push(path.resolve(root));
    }
  }
  return allowedRoots.some(
    (root) => realPath === root || realPath.startsWith(root + path.sep)
  );
}

function formatUnifiedDiff(filePath: string, oldText: string, newText: string): string {
  const header = [`--- a/${filePath}`, `+++ b/${filePath}`];
  const oldLines = oldText ? oldText.replace(/\r\n/g, "\n").split("\n") : [];
  const newLines = newText ? newText.replace(/\r\n/g, "\n").split("\n") : [];

  if (oldLines.length === 0 && newLines.length === 0) {
    return header.join("\n");
  }
  if (oldLines.length === 0) {
    const slice = newLines.slice(0, 120);
    const out = [...header, `@@ -0,0 +1,${slice.length} @@`];
    for (const l of slice) out.push(`+${l}`);
    if (newLines.length > 120) out.push(`... (+${newLines.length - 120} more lines)`);
    return out.join("\n");
  }
  if (newLines.length === 0) {
    const slice = oldLines.slice(0, 120);
    const out = [...header, `@@ -1,${slice.length} +0,0 @@`];
    for (const l of slice) out.push(`-${l}`);
    if (oldLines.length > 120) out.push(`... (-${oldLines.length - 120} more lines)`);
    return out.join("\n");
  }

  // Trim identical prefix and suffix to keep LCS fast even on large files
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= prefix && newEnd >= prefix && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const midOld = oldLines.slice(prefix, oldEnd + 1);
  const midNew = newLines.slice(prefix, newEnd + 1);

  if (midOld.length === 0 && midNew.length === 0) {
    return [...header, "(No line changes)"].join("\n");
  }

  // Build op list via LCS when mid section is reasonable, else direct changed hunk
  type DiffOp = { type: " " | "-" | "+"; line: string; oldNum: number; newNum: number };
  const ops: DiffOp[] = [];
  const contextRadius = 3;

  const ctxBeforeStart = Math.max(0, prefix - contextRadius);
  for (let i = ctxBeforeStart; i < prefix; i++) {
    ops.push({ type: " ", line: oldLines[i], oldNum: i + 1, newNum: i + 1 });
  }

  if (midOld.length * midNew.length <= 250_000) {
    const n = midOld.length;
    const m = midNew.length;
    const dp = new Uint32Array((n + 1) * (m + 1));
    const stride = m + 1;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midOld[i] === midNew[j]) {
        ops.push({ type: " ", line: midOld[i], oldNum: prefix + i + 1, newNum: prefix + j + 1 });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        ops.push({ type: "-", line: midOld[i], oldNum: prefix + i + 1, newNum: prefix + j + 1 });
        i++;
      } else {
        ops.push({ type: "+", line: midNew[j], oldNum: prefix + i + 1, newNum: prefix + j + 1 });
        j++;
      }
    }
    while (i < n) {
      ops.push({ type: "-", line: midOld[i], oldNum: prefix + i + 1, newNum: prefix + j + 1 });
      i++;
    }
    while (j < m) {
      ops.push({ type: "+", line: midNew[j], oldNum: prefix + i + 1, newNum: prefix + j + 1 });
      j++;
    }
  } else {
    for (let i = 0; i < Math.min(midOld.length, 80); i++) {
      ops.push({ type: "-", line: midOld[i], oldNum: prefix + i + 1, newNum: prefix + 1 });
    }
    for (let j = 0; j < Math.min(midNew.length, 80); j++) {
      ops.push({ type: "+", line: midNew[j], oldNum: prefix + 1, newNum: prefix + j + 1 });
    }
  }

  const ctxAfterEnd = Math.min(oldLines.length, oldEnd + 1 + contextRadius);
  for (let i = oldEnd + 1; i < ctxAfterEnd; i++) {
    const newIdx = newEnd + 1 + (i - (oldEnd + 1));
    ops.push({ type: " ", line: oldLines[i], oldNum: i + 1, newNum: newIdx + 1 });
  }

  // Group into unified hunks around changed ops
  const changedIndices: number[] = [];
  for (let k = 0; k < ops.length; k++) {
    if (ops[k].type !== " ") changedIndices.push(k);
  }
  if (changedIndices.length === 0) return [...header, "(No line changes)"].join("\n");

  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextRadius);
    const end = Math.min(ops.length - 1, idx + contextRadius);
    const last = hunks[hunks.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const out = [...header];
  let emittedLines = 0;
  for (const h of hunks) {
    if (emittedLines > 220) {
      out.push("... (additional hunks truncated)");
      break;
    }
    const slice = ops.slice(h.start, h.end + 1);
    const oldStart = slice[0].oldNum;
    const newStart = slice[0].newNum;
    const oldCount = slice.filter((o) => o.type !== "+").length;
    const newCount = slice.filter((o) => o.type !== "-").length;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      out.push(`${op.type}${op.line}`);
      emittedLines++;
    }
  }
  return out.join("\n");
}

const PINNED_COMMANDS = new Map<string, number>([
  ["plan", 0],
  ["goal", 1],
  ["grill-me", 2],
  ["compact", 3],
  ["browser", 4],
  ["learn", 5],
  ["schedule", 6],
  ["boost", 7],
  ["teamwork", 8],
  ["ship", 9],
]);

function sortSlashCommands(commands: SlashCommand[]): SlashCommand[] {
  const dedup = new Map<string, SlashCommand>();
  for (const c of commands) {
    if (!dedup.has(c.name)) dedup.set(c.name, c);
  }
  return Array.from(dedup.values()).sort((a, b) => {
    const pa = PINNED_COMMANDS.get(a.name) ?? 999;
    const pb = PINNED_COMMANDS.get(b.name) ?? 999;
    if (pa !== pb) return pa - pb;
    return a.name.localeCompare(b.name);
  });
}
