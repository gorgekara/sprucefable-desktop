import { ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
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
  QuotaBucket,
  QuotaGroup,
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

interface RpcWireMessage {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

interface ActiveCodexTurn {
  bldyThreadId: string;
  codexThreadId: string;
  turnId: string | null;
  cwd: string;
  text: string;
  thoughts: string;
  toolCalls: Map<string, ToolCallRecord>;
  seenMediaKeys: Set<string>;
  usage: TurnUsage | null;
  callbacks: ProviderPromptCallbacks;
  pendingApprovalCount: number;
  resolve: (result: ProviderTurnResult) => void;
  reject: (err: Error) => void;
  resetInactivityTimer: () => void;
  pauseInactivityTimer: () => void;
  settled: boolean;
  cancelRequested?: boolean;
}

export class CodexProvider implements AgentProvider {
  public readonly id = "codex";
  public readonly name = "Codex / ChatGPT";

  private customBinaryPath: string | null = null;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuf = "";
  private stderrTail = "";
  private nextRpcId = 1;
  private initialized = false;
  private readyPromise: Promise<void> | null = null;
  private pendingRpc = new Map<
    number,
    {
      resolve: (val: Record<string, unknown>) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();

  private activeTurnByCodexThread = new Map<string, ActiveCodexTurn>();
  private activeCodexThreadByBldyThread = new Map<string, string>();
  private loadedCodexThreads = new Set<string>();
  private cachedStatus: ProviderStatus | null = null;
  private cachedStatusAt = 0;
  private statusInFlight: Promise<ProviderStatus> | null = null;
  private pendingLoginCallbacks: Array<(status: ProviderStatus) => void> = [];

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

    if (process.platform === "darwin") {
      candidates.push(
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex",
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        "/Applications/Codex.app/Contents/Resources/codex",
        "/Applications/Codex.app/Contents/Resources/codex-cli/bin/codex",
        path.join(os.homedir(), "Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"),
        path.join(os.homedir(), "Applications/Codex.app/Contents/Resources/codex")
      );
    }

    const home = os.homedir();
    const binName = process.platform === "win32" ? "codex.exe" : "codex";
    candidates.push(
      path.join(home, ".local", "bin", binName),
      path.join(home, ".npm-global", "bin", binName),
      path.join(home, ".bun", "bin", binName),
      path.join(home, ".cargo", "bin", binName),
      "/opt/homebrew/bin/codex",
      "/usr/local/bin/codex"
    );

    const pathEnv = process.env.PATH ?? "";
    for (const dir of pathEnv.split(path.delimiter)) {
      if (!dir) continue;
      candidates.push(path.join(dir, binName));
      if (process.platform === "win32") {
        candidates.push(path.join(dir, "codex.cmd"));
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
      const expanded = binaryPath.trim().replace(/^~(?=$|[\\/])/, os.homedir());
      const resolved = path.resolve(expanded);
      if (!this.isExecutableFile(resolved)) {
        throw new Error(`Binary not found or not executable at: ${resolved}`);
      }
      this.customBinaryPath = resolved;
    } else {
      this.customBinaryPath = null;
    }
    this.stopServer();
    return this.getStatus({ forceRefresh: true });
  }

  public getCachedStatus(): ProviderStatus | null {
    return this.cachedStatus;
  }

  public async getStatus(options?: { forceRefresh?: boolean }): Promise<ProviderStatus> {
    const force = Boolean(options?.forceRefresh);
    const liveProcessValid =
      !this.cachedStatus?.acpConnected || (this.initialized && Boolean(this.proc && !this.proc.killed));
    const cacheTtlMs = this.initialized ? 60000 : 15000;
    if (!force && this.cachedStatus && liveProcessValid && Date.now() - this.cachedStatusAt < cacheTtlMs) {
      return this.cachedStatus;
    }
    if (!force && this.statusInFlight) {
      return this.statusInFlight;
    }
    const p = this.computeStatus().finally(() => {
      if (this.statusInFlight === p) this.statusInFlight = null;
    });
    this.statusInFlight = p;
    return p;
  }

  private async computeStatus(): Promise<ProviderStatus> {
    const binaryPath = this.detectBinaryPath();
    if (!binaryPath) {
      const status: ProviderStatus = {
        providerId: this.id,
        providerName: this.name,
        installed: false,
        binaryPath: null,
        version: null,
        authenticated: false,
        accountSummary: null,
        tierName: null,
        acpConnected: false,
        models: [],
        thoughtLevels: defaultCodexEfforts(),
        modes: defaultCodexModes(),
        defaultModel: null,
        defaultThoughtLevel: "medium",
        defaultMode: "default",
        authMethods: [
          { id: "chatgpt", name: "Sign in with ChatGPT", description: "Use your ChatGPT subscription" },
          { id: "chatgptDeviceCode", name: "Device code or API key", description: "Sign in via browser code or OpenAI API key" },
        ],
        quotaGroups: [],
        commands: [],
        lastError:
          "Codex CLI not found. Install ChatGPT desktop app or run `npm install -g @openai/codex`.",
      };
      this.cachedStatus = status;
      this.cachedStatusAt = Date.now();
      return status;
    }

    let version: string | null = null;
    try {
      const { stdout } = await execFileAsync(binaryPath, ["--version"], { timeout: 5000 });
      const m = stdout.trim().match(/([0-9]+\.[0-9]+\.[0-9]+[^\s]*)/);
      version = m ? m[1] : stdout.trim().slice(0, 40) || null;
    } catch {
      version = null;
    }

    try {
      await this.ensureServer();
    } catch (err) {
      const status: ProviderStatus = {
        providerId: this.id,
        providerName: this.name,
        installed: true,
        binaryPath,
        version,
        authenticated: false,
        accountSummary: null,
        tierName: null,
        acpConnected: false,
        models: [],
        thoughtLevels: defaultCodexEfforts(),
        modes: defaultCodexModes(),
        defaultModel: null,
        defaultThoughtLevel: "medium",
        defaultMode: "default",
        authMethods: [
          { id: "chatgpt", name: "Sign in with ChatGPT", description: "Use your ChatGPT subscription" },
          { id: "chatgptDeviceCode", name: "Device code or API key", description: "Sign in via browser code or OpenAI API key" },
        ],
        quotaGroups: [],
        commands: [],
        lastError: err instanceof Error ? err.message : String(err),
      };
      this.cachedStatus = status;
      this.cachedStatusAt = Date.now();
      return status;
    }

    let authenticated = false;
    let accountSummary: string | null = null;
    let tierName: string | null = null;
    let lastError: string | null = null;

    try {
      const acctRes = await this.rpcCall("account/read", { refreshToken: false }, 10000);
      const acct = acctRes.account as Record<string, unknown> | null | undefined;
      const requiresAuth = acctRes.requiresOpenaiAuth !== false;
      if (acct && typeof acct === "object") {
        authenticated = true;
        const acctType = String(acct.type ?? "");
        const email = typeof acct.email === "string" && acct.email.trim() ? acct.email.trim() : null;
        const planRaw = typeof acct.planType === "string" ? acct.planType.trim() : "";
        if (acctType === "chatgpt") {
          accountSummary = email ? `Signed in as ${email}` : "Signed in with ChatGPT";
          tierName = formatChatGptPlanName(planRaw);
        } else if (acctType === "apiKey") {
          accountSummary = "Signed in with OpenAI API key";
          tierName = "API Key";
        } else {
          accountSummary = email ? `Signed in as ${email}` : "Signed in";
          tierName = planRaw ? formatChatGptPlanName(planRaw) : null;
        }
      } else if (!requiresAuth) {
        authenticated = true;
        accountSummary = "Local Codex runtime ready";
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    const models: ProviderOption[] = [];
    let defaultModel: string | null = null;
    let defaultThoughtLevel: string | null = "medium";
    let thoughtLevels: ProviderOption[] = defaultCodexEfforts();

    if (authenticated) {
      try {
        const modelRes = await this.rpcCall("model/list", { limit: 30 }, 10000);
        const list = Array.isArray(modelRes.data)
          ? (modelRes.data as Array<Record<string, unknown>>)
          : [];
        for (const m of list) {
          if (m.hidden === true) continue;
          const val = String(m.model ?? m.id ?? "").trim();
          if (!val) continue;
          const displayName = String(m.displayName ?? val).trim();
          const desc = typeof m.description === "string" ? m.description.trim() : undefined;
          models.push({ value: val, name: displayName, description: desc });
          if (m.isDefault === true && !defaultModel) {
            defaultModel = val;
            if (typeof m.defaultReasoningEffort === "string" && m.defaultReasoningEffort.trim()) {
              defaultThoughtLevel = m.defaultReasoningEffort.trim();
            }
            if (Array.isArray(m.supportedReasoningEfforts) && m.supportedReasoningEfforts.length > 0) {
              const mapped: ProviderOption[] = [];
              for (const eff of m.supportedReasoningEfforts as Array<Record<string, unknown>>) {
                const ev = String(eff.reasoningEffort ?? "").trim();
                if (!ev) continue;
                mapped.push({
                  value: ev,
                  name: formatEffortLabel(ev),
                  description: typeof eff.description === "string" ? eff.description : undefined,
                });
              }
              if (mapped.length > 0) thoughtLevels = mapped;
            }
          }
        }
        if (!defaultModel && models.length > 0) {
          defaultModel = models[0].value;
        }
      } catch {
        // Model list may be unavailable until signed in
      }
    }

    const quotaGroups: QuotaGroup[] = [];
    if (authenticated) {
      try {
        const limitsRes = await this.rpcCall("account/rateLimits/read", {}, 10000);
        const parsedGroups = parseCodexRateLimits(limitsRes);
        quotaGroups.push(...parsedGroups);
      } catch {
        // Preserve previous quota groups on transient rate-limit read errors
        if (this.cachedStatus?.quotaGroups?.length) {
          quotaGroups.push(...this.cachedStatus.quotaGroups);
        }
      }
    }

    const status: ProviderStatus = {
      providerId: this.id,
      providerName: this.name,
      installed: true,
      binaryPath,
      version,
      authenticated,
      accountSummary,
      tierName,
      acpConnected: this.initialized && Boolean(this.proc && !this.proc.killed),
      models,
      thoughtLevels,
      modes: defaultCodexModes(),
      defaultModel,
      defaultThoughtLevel,
      defaultMode: "default",
      authMethods: [
        { id: "chatgpt", name: "Sign in with ChatGPT", description: "Use your ChatGPT subscription" },
        { id: "chatgptDeviceCode", name: "Device code or API key", description: "Sign in via browser code or OpenAI API key" },
      ],
      quotaGroups,
      commands: [],
      lastError,
    };
    this.cachedStatus = status;
    this.cachedStatusAt = Date.now();
    return status;
  }

  public async startBrowserLogin(
    onComplete?: (status: ProviderStatus) => void
  ): Promise<{ started: boolean; message: string }> {
    await this.ensureServer();
    if (onComplete) {
      this.pendingLoginCallbacks.push(onComplete);
    }
    const res = await this.rpcCall("account/login/start", { type: "chatgpt" }, 20000);
    const authUrl = typeof res.authUrl === "string" ? res.authUrl.trim() : "";
    if (!authUrl) {
      throw new Error("Codex did not return a ChatGPT sign-in URL.");
    }
    await openUrlInSystemBrowser(authUrl);
    return {
      started: true,
      message: "Opened ChatGPT sign-in in your browser. Complete sign-in there to connect Codex.",
    };
  }

  public async startManualLogin(): Promise<{ authUrl: string; message: string }> {
    await this.ensureServer();
    const res = await this.rpcCall("account/login/start", { type: "chatgptDeviceCode" }, 20000);
    const verificationUrl =
      typeof res.verificationUrl === "string" && res.verificationUrl.trim()
        ? res.verificationUrl.trim()
        : "https://auth.openai.com/codex/device";
    const userCode = typeof res.userCode === "string" ? res.userCode.trim() : "";
    return {
      authUrl: verificationUrl,
      message: userCode
        ? `Open the ChatGPT verification link and enter code ${userCode}, then click Verify (or paste an OpenAI API key below).`
        : "Complete ChatGPT device sign-in in the link above and click Verify (or paste an OpenAI API key below).",
    };
  }

  public async submitManualLoginCode(
    code: string
  ): Promise<{ authenticated: boolean; message: string; status: ProviderStatus }> {
    await this.ensureServer();
    const trimmed = code.trim();
    if (trimmed.startsWith("sk-") && trimmed.length >= 20) {
      await this.rpcCall("account/login/start", { type: "apiKey", apiKey: trimmed }, 15000);
      const status = await this.getStatus({ forceRefresh: true });
      return {
        authenticated: status.authenticated,
        message: status.authenticated
          ? "Connected Codex with your OpenAI API key."
          : "API key submitted, but Codex did not confirm authentication.",
        status,
      };
    }

    const status = await this.getStatus({ forceRefresh: true });
    if (!status.authenticated) {
      throw new Error(
        "Sign-in is not complete yet. Finish authorizing the device code in your browser (or paste an OpenAI API key starting with sk-) and try again."
      );
    }
    return {
      authenticated: true,
      message: "Connected to ChatGPT / Codex.",
      status,
    };
  }

  public async logout(): Promise<ProviderStatus> {
    try {
      await this.ensureServer();
      await this.rpcCall("account/logout", {}, 10000);
    } catch {
      // ignore if not signed in
    }
    return this.getStatus({ forceRefresh: true });
  }

  public async reconnect(): Promise<ProviderStatus> {
    this.stopServer();
    return this.getStatus({ forceRefresh: true });
  }

  public async runTurn(
    input: ProviderTurnInput,
    callbacks: ProviderPromptCallbacks
  ): Promise<ProviderTurnResult> {
    input.signal?.throwIfAborted();
    await this.ensureServer();
    input.signal?.throwIfAborted();

    const { approvalPolicy, sandbox, sandboxPolicy } = mapBldyModeToCodex(
      input.mode,
      input.cwd,
      input.additionalDirs
    );
    const resolvedModel = this.resolveCodexModel(input.model);
    const resolvedEffort = normalizeCodexEffort(input.thoughtLevel);

    let codexThreadId = input.sessionId?.trim() || null;
    if (codexThreadId && !this.loadedCodexThreads.has(codexThreadId)) {
      try {
        await this.rpcCall(
          "thread/resume",
          {
            threadId: codexThreadId,
            cwd: input.cwd,
            model: resolvedModel,
            approvalPolicy,
            sandbox,
            developerInstructions: input.systemPromptAppend || undefined,
            excludeTurns: true,
          },
          30000
        );
        this.loadedCodexThreads.add(codexThreadId);
      } catch {
        codexThreadId = null;
      }
    }

    input.signal?.throwIfAborted();
    if (!codexThreadId) {
      const startRes = await this.rpcCall(
        "thread/start",
        {
          cwd: input.cwd,
          model: resolvedModel,
          approvalPolicy,
          sandbox,
          developerInstructions: input.systemPromptAppend || undefined,
        },
        30000
      );
      const threadObj = startRes.thread as Record<string, unknown> | undefined;
      codexThreadId = String(threadObj?.id ?? startRes.threadId ?? "").trim();
      if (!codexThreadId) {
        throw new Error("Codex app-server did not return a thread ID.");
      }
      this.loadedCodexThreads.add(codexThreadId);
    }

    input.signal?.throwIfAborted();
    callbacks.onSessionId?.(codexThreadId);
    input.signal?.throwIfAborted();

    const { userInputs, tempFiles } = prepareCodexUserInputs(input.prompt, input.contentBlocks);

    return new Promise<ProviderTurnResult>((resolve, reject) => {
      let inactivityTimer: NodeJS.Timeout | null = null;
      const inactivityMs = 5 * 60 * 1000;

      const cleanup = () => {
        if (inactivityTimer) {
          clearTimeout(inactivityTimer);
          inactivityTimer = null;
        }
        if (this.activeTurnByCodexThread.get(codexThreadId!) === turnCtx) {
          this.activeTurnByCodexThread.delete(codexThreadId!);
        }
        if (this.activeCodexThreadByBldyThread.get(input.threadId) === codexThreadId) {
          this.activeCodexThreadByBldyThread.delete(input.threadId);
        }
        for (const f of tempFiles) {
          try {
            fs.rmSync(f, { force: true });
          } catch {
            // ignore
          }
        }
      };

      const turnCtx: ActiveCodexTurn = {
        bldyThreadId: input.threadId,
        codexThreadId: codexThreadId!,
        turnId: null,
        cwd: input.cwd,
        text: "",
        thoughts: "",
        toolCalls: new Map(),
        seenMediaKeys: new Set(),
        usage: null,
        callbacks,
        pendingApprovalCount: 0,
        settled: false,
        resolve: (res) => {
          if (turnCtx.settled) return;
          turnCtx.settled = true;
          cleanup();
          resolve(res);
        },
        reject: (err) => {
          if (turnCtx.settled) return;
          turnCtx.settled = true;
          cleanup();
          reject(err);
        },
        pauseInactivityTimer: () => {
          if (inactivityTimer) {
            clearTimeout(inactivityTimer);
            inactivityTimer = null;
          }
        },
        resetInactivityTimer: () => {
          if (inactivityTimer) clearTimeout(inactivityTimer);
          if (turnCtx.pendingApprovalCount > 0 || turnCtx.settled) return;
          inactivityTimer = setTimeout(() => {
            if (turnCtx.turnId) {
              void this.rpcCall(
                "turn/interrupt",
                { threadId: codexThreadId!, turnId: turnCtx.turnId },
                5000
              ).catch(() => undefined);
            }
            turnCtx.reject(new Error("Codex stopped responding after 5 minutes of inactivity."));
          }, inactivityMs);
        },
      };

      this.activeTurnByCodexThread.set(codexThreadId!, turnCtx);
      this.activeCodexThreadByBldyThread.set(input.threadId, codexThreadId!);
      turnCtx.resetInactivityTimer();

      void this.rpcCall(
        "turn/start",
        {
          threadId: codexThreadId!,
          input: userInputs,
          cwd: input.cwd,
          model: resolvedModel,
          effort: resolvedEffort,
          approvalPolicy,
          sandboxPolicy,
        },
        30000
      )
        .then((res) => {
          const turnObj = res.turn as Record<string, unknown> | undefined;
          const tid = String(turnObj?.id ?? res.turnId ?? "").trim();
          if (tid && !turnCtx.turnId) {
            turnCtx.turnId = tid;
          }
          if (turnCtx.cancelRequested && turnCtx.turnId) {
            void this.rpcCall(
              "turn/interrupt",
              { threadId: codexThreadId!, turnId: turnCtx.turnId },
              8000
            ).catch(() => undefined);
          }
        })
        .catch((err) => {
          turnCtx.reject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }

  public async steerTurn(
    threadId: string,
    prompt: string,
    contentBlocks?: AcpContentBlock[]
  ): Promise<boolean> {
    const codexThreadId = this.activeCodexThreadByBldyThread.get(threadId);
    if (!codexThreadId) return false;
    const ctx = this.activeTurnByCodexThread.get(codexThreadId);
    if (!ctx || !ctx.turnId || ctx.settled) return false;

    const { userInputs, tempFiles } = prepareCodexUserInputs(prompt, contentBlocks);
    try {
      await this.rpcCall(
        "turn/steer",
        {
          threadId: codexThreadId,
          expectedTurnId: ctx.turnId,
          input: userInputs,
        },
        15000
      );
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => {
        for (const f of tempFiles) {
          try {
            fs.rmSync(f, { force: true });
          } catch {
            // ignore
          }
        }
      }, 30000).unref();
    }
  }

  public async cancelTurn(threadId: string): Promise<void> {
    const codexThreadId = this.activeCodexThreadByBldyThread.get(threadId);
    if (!codexThreadId) return;
    const ctx = this.activeTurnByCodexThread.get(codexThreadId);
    if (!ctx) return;
    ctx.cancelRequested = true;

    if (ctx.turnId) {
      await this.rpcCall(
        "turn/interrupt",
        { threadId: codexThreadId, turnId: ctx.turnId },
        8000
      ).catch(() => undefined);
    }
    ctx.resolve({
      sessionId: codexThreadId,
      text: ctx.text,
      thoughts: ctx.thoughts,
      toolCalls: Array.from(ctx.toolCalls.values()),
      usage: ctx.usage,
      stopReason: "cancelled",
    });
  }

  public async runStructuredPrompt<T>(options: StructuredPromptOptions): Promise<T> {
    const res = await this.runEphemeralTurn({
      cwd: options.cwd,
      prompt: options.prompt,
      model: options.model,
      effort: options.effort ?? "low",
      outputSchema: options.jsonSchema,
      timeoutMs: options.timeoutMs ?? 90000,
      signal: options.signal,
    });
    const extracted = extractLastJsonObject(res.text);
    if (extracted !== null) return extracted as T;
    const cleaned = res.text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    return JSON.parse(cleaned) as T;
  }

  public async runHeadlessPrompt(options: HeadlessPromptOptions): Promise<{
    text: string;
    usage: TurnUsage | null;
  }> {
    const res = await this.runEphemeralTurn({
      cwd: options.cwd,
      images: options.images,
      prompt: options.prompt,
      model: options.model,
      effort: options.effort ?? "low",
      timeoutMs: options.timeoutMs ?? 120000,
      signal: options.signal,
    });
    return { text: res.text, usage: res.usage };
  }

  private async runEphemeralTurn(opts: {
    images?: HeadlessPromptOptions["images"];
    cwd: string;
    prompt: string;
    model?: string;
    effort?: string;
    outputSchema?: Record<string, unknown>;
    timeoutMs: number;
    signal?: AbortSignal;
  }): Promise<ProviderTurnResult> {
    if (opts.signal?.aborted) {
      throw new Error("Operation cancelled.");
    }
    await this.ensureServer();
    opts.signal?.throwIfAborted();

    const resolvedModel = this.resolveCodexModel(opts.model);
    const resolvedEffort = normalizeCodexEffort(opts.effort) ?? "low";
    const startRes = await this.rpcCall(
      "thread/start",
      {
        cwd: opts.cwd,
        model: resolvedModel,
        approvalPolicy: "never",
        sandbox: "read-only",
        ephemeral: true,
      },
      25000
    );
    opts.signal?.throwIfAborted();
    const threadObj = startRes.thread as Record<string, unknown> | undefined;
    const codexThreadId = String(threadObj?.id ?? startRes.threadId ?? "").trim();
    if (!codexThreadId) {
      throw new Error("Codex app-server failed to create ephemeral thread.");
    }

    return new Promise<ProviderTurnResult>((resolve, reject) => {
      let timer: NodeJS.Timeout | null = null;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (opts.signal) opts.signal.removeEventListener("abort", onAbort);
        this.activeTurnByCodexThread.delete(codexThreadId);
      };

      const turnCtx: ActiveCodexTurn = {
        bldyThreadId: `ephemeral-${codexThreadId}`,
        codexThreadId,
        turnId: null,
        cwd: opts.cwd,
        text: "",
        thoughts: "",
        toolCalls: new Map(),
        seenMediaKeys: new Set(),
        usage: null,
        callbacks: {},
        pendingApprovalCount: 0,
        settled: false,
        resolve: (r) => {
          if (turnCtx.settled) return;
          turnCtx.settled = true;
          cleanup();
          resolve(r);
        },
        reject: (err) => {
          if (turnCtx.settled) return;
          turnCtx.settled = true;
          cleanup();
          reject(err);
        },
        pauseInactivityTimer: () => undefined,
        resetInactivityTimer: () => undefined,
      };

      const onAbort = () => {
        turnCtx.cancelRequested = true;
        if (turnCtx.turnId) {
          void this.rpcCall(
            "turn/interrupt",
            { threadId: codexThreadId, turnId: turnCtx.turnId },
            5000
          ).catch(() => undefined);
        }
        turnCtx.reject(new Error("Operation cancelled."));
      };

      if (opts.signal) {
        opts.signal.addEventListener("abort", onAbort, { once: true });
      }
      timer = setTimeout(() => {
        onAbort();
      }, opts.timeoutMs);

      this.activeTurnByCodexThread.set(codexThreadId, turnCtx);

      void this.rpcCall(
        "turn/start",
        {
          threadId: codexThreadId,
          input: [
            { type: "text", text: opts.prompt, text_elements: [] },
            ...(opts.images ?? []).map(image => ({ type: "image", url: `data:${image.mimeType};base64,${image.data}` })),
          ],
          cwd: opts.cwd,
          model: resolvedModel,
          effort: resolvedEffort,
          approvalPolicy: "never",
          sandboxPolicy: { type: "readOnly", networkAccess: false },
          ...(opts.outputSchema ? { outputSchema: opts.outputSchema } : {}),
        },
        25000
      )
        .then((res) => {
          const turnObj = res.turn as Record<string, unknown> | undefined;
          const tid = String(turnObj?.id ?? res.turnId ?? "").trim();
          if (tid && !turnCtx.turnId) turnCtx.turnId = tid;
          if (turnCtx.cancelRequested && turnCtx.turnId) {
            void this.rpcCall(
              "turn/interrupt",
              { threadId: codexThreadId, turnId: turnCtx.turnId },
              5000
            ).catch(() => undefined);
          }
        })
        .catch((err) => {
          turnCtx.reject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }

  public shutdown(): void {
    this.stopServer();
  }

  private resolveCodexModel(requested?: string | null): string | undefined {
    const trimmed = requested?.trim();
    if (trimmed) {
      // Ignore Antigravity-only model slugs (e.g. gemini-*, claude-*) when routing to Codex
      if (/^(?:gemini|claude)[-_]/i.test(trimmed)) {
        return this.cachedStatus?.defaultModel ?? undefined;
      }
      if (this.cachedStatus?.models.length) {
        const known = this.cachedStatus.models.some((m) => m.value === trimmed);
        if (known) return trimmed;
      } else {
        return trimmed;
      }
    }
    return this.cachedStatus?.defaultModel ?? undefined;
  }

  private async ensureServer(): Promise<void> {
    if (this.initialized && this.proc && !this.proc.killed) return;
    if (this.readyPromise) {
      await this.readyPromise;
      return;
    }

    const binaryPath = this.detectBinaryPath();
    if (!binaryPath) {
      throw new Error(
        "Codex CLI not found. Install ChatGPT desktop app or run `npm install -g @openai/codex`."
      );
    }

    this.readyPromise = (async () => {
      const proc = spawn(binaryPath, ["app-server", "--listen", "stdio://"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.proc = proc;
      this.stdoutBuf = "";
      this.stderrTail = "";
      this.loadedCodexThreads.clear();

      const stdoutDecoder = new StringDecoder("utf8");
      proc.stdout.on("data", (chunk: Buffer) => {
        this.stdoutBuf += stdoutDecoder.write(chunk);
        const lines = this.stdoutBuf.split("\n");
        this.stdoutBuf = lines.pop() ?? "";
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as RpcWireMessage;
            void this.handleWireMessage(msg);
          } catch {
            // ignore non-JSON diagnostics
          }
        }
      });

      proc.stdin.on("error", () => {
        // ignore closed pipe
      });

      proc.stderr.on("data", (chunk: Buffer) => {
        this.stderrTail = (this.stderrTail + stripAnsi(chunk.toString("utf8"))).slice(-2000);
      });

      const failActive = (reason: string) => {
        this.initialized = false;
        this.proc = null;
        this.readyPromise = null;
        this.loadedCodexThreads.clear();
        if (this.cachedStatus) {
          this.cachedStatus.acpConnected = false;
        }
        this.cachedStatusAt = 0;
        for (const [, pending] of this.pendingRpc) {
          clearTimeout(pending.timer);
          pending.reject(new Error(reason));
        }
        this.pendingRpc.clear();
        for (const [, ctx] of this.activeTurnByCodexThread) {
          ctx.reject(new Error(reason));
        }
        this.activeTurnByCodexThread.clear();
      };

      proc.on("error", (err) => {
        if (this.proc !== proc) return;
        failActive(`Codex app-server launch error: ${err.message}`);
      });

      proc.on("exit", (code, signal) => {
        if (this.proc !== proc) return;
        const tail = this.stderrTail.trim().slice(-240);
        failActive(
          tail
            ? `Codex app-server exited (${signal ?? code ?? "unknown"}): ${tail}`
            : `Codex app-server exited unexpectedly (${signal ?? code ?? "unknown"}).`
        );
      });

      await this.rpcCall(
        "initialize",
        {
          clientInfo: { name: "sprucefable", title: "SpruceFable", version: "0.1.0" },
        },
        20000
      );
      this.sendRpcNotification("initialized", {});
      this.initialized = true;
    })();

    try {
      await this.readyPromise;
    } catch (err) {
      this.stopServer();
      throw err;
    } finally {
      this.readyPromise = null;
    }
  }

  private stopServer(): void {
    this.initialized = false;
    this.readyPromise = null;
    this.loadedCodexThreads.clear();
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
    for (const [, pending] of this.pendingRpc) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Codex app-server connection reset."));
    }
    this.pendingRpc.clear();
    for (const [, ctx] of this.activeTurnByCodexThread) {
      ctx.reject(new Error("Codex app-server connection reset."));
    }
    this.activeTurnByCodexThread.clear();
  }

  private rpcCall(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 30000
  ): Promise<Record<string, unknown>> {
    if (!this.proc || this.proc.killed) {
      return Promise.reject(new Error("Codex app-server is not running."));
    }
    const id = this.nextRpcId++;
    const payload = JSON.stringify({ id, method, params }) + "\n";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpc.delete(id);
        reject(new Error(`Codex RPC timeout waiting for ${method}`));
      }, timeoutMs);
      this.pendingRpc.set(id, { resolve, reject, timer });
      try {
        this.proc!.stdin.write(payload);
      } catch (err) {
        clearTimeout(timer);
        this.pendingRpc.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private sendRpcNotification(method: string, params: Record<string, unknown>): void {
    if (!this.proc || this.proc.killed) return;
    try {
      this.proc.stdin.write(JSON.stringify({ method, params }) + "\n");
    } catch {
      // ignore
    }
  }

  private sendRpcResponse(id: number | string, result: Record<string, unknown>): void {
    if (!this.proc || this.proc.killed) return;
    try {
      this.proc.stdin.write(JSON.stringify({ id, result }) + "\n");
    } catch {
      // ignore
    }
  }

  private async handleWireMessage(msg: RpcWireMessage): Promise<void> {
    // 1. Response to outgoing RPC call
    if (msg.id !== undefined && msg.method === undefined) {
      const numId = typeof msg.id === "number" ? msg.id : Number(msg.id);
      const pending = this.pendingRpc.get(numId);
      if (!pending) return;
      this.pendingRpc.delete(numId);
      clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(
          new Error(msg.error.message || `Codex error ${msg.error.code ?? "unknown"}`)
        );
      } else {
        pending.resolve(msg.result ?? {});
      }
      return;
    }

    // 2. Incoming request from Codex app-server (approvals / user prompts)
    if (msg.id !== undefined && typeof msg.method === "string") {
      await this.handleServerRequest(msg.id, msg.method, msg.params ?? {});
      return;
    }

    // 3. Incoming server notification
    if (typeof msg.method === "string") {
      this.handleNotification(msg.method, msg.params ?? {});
    }
  }

  private async handleServerRequest(
    rpcId: number | string,
    method: string,
    params: Record<string, unknown>
  ): Promise<void> {
    if (
      method === "item/commandExecution/requestApproval" ||
      method === "item/fileChange/requestApproval" ||
      method === "execCommandApproval" ||
      method === "applyPatchApproval"
    ) {
      const codexThreadId = String(params.threadId ?? params.conversationId ?? "");
      const ctx = this.activeTurnByCodexThread.get(codexThreadId);
      if (!ctx?.callbacks.onPermissionRequest || ctx.cancelRequested || (params.turnId && params.turnId !== ctx.turnId)) {
        this.sendRpcResponse(rpcId, { decision: "decline" });
        return;
      }

      const isCommand =
        method === "item/commandExecution/requestApproval" || method === "execCommandApproval";
      const command =
        typeof params.command === "string"
          ? params.command
          : Array.isArray(params.command)
            ? (params.command as string[]).join(" ")
            : "";
      const reason = typeof params.reason === "string" ? params.reason : "";
      const title = isCommand
        ? command
          ? `Run command: ${command}`
          : reason || "Command execution approval"
        : reason || "Approve file edits";

      const options: PermissionOption[] = [
        { optionId: "accept", name: "Allow", kind: "allow_once" },
        { optionId: "acceptForSession", name: "Allow for session", kind: "allow_always" },
        { optionId: "decline", name: "Deny", kind: "reject_once" },
      ];

      const permission: PendingPermission = {
        requestId: crypto.randomUUID(),
        threadId: ctx.bldyThreadId,
        toolCallId: String(params.itemId ?? params.callId ?? crypto.randomUUID()),
        title,
        kind: isCommand ? "execute" : "edit",
        rawInput: isCommand
          ? { command, cwd: params.cwd, reason }
          : { reason, grantRoot: params.grantRoot },
        options,
        createdAt: new Date().toISOString(),
      };

      ctx.pendingApprovalCount++;
      ctx.pauseInactivityTimer();
      try {
        const chosen = await ctx.callbacks.onPermissionRequest(permission);
        const decision = ctx.cancelRequested || ctx.settled ? "cancel" :
          chosen === "accept" || chosen === "acceptForSession" || chosen === "decline"
            ? chosen
            : "cancel";
        this.sendRpcResponse(rpcId, { decision });
      } catch {
        this.sendRpcResponse(rpcId, { decision: "cancel" });
      } finally {
        ctx.pendingApprovalCount = Math.max(0, ctx.pendingApprovalCount - 1);
        ctx.resetInactivityTimer();
      }
      return;
    }

    // Unsupported server request -> clean JSON-RPC error
    try {
      this.proc?.stdin.write(
        JSON.stringify({
          id: rpcId,
          error: { code: -32601, message: `Unsupported client method: ${method}` },
        }) + "\n"
      );
    } catch {
      // ignore broken pipe on shutdown
    }
  }

  private handleNotification(method: string, params: Record<string, unknown>): void {
    if (method === "account/login/completed" || method === "account/updated") {
      if (this.pendingLoginCallbacks.length > 0) {
        const cbs = this.pendingLoginCallbacks.splice(0);
        void this.getStatus({ forceRefresh: true })
          .then((status) => {
            for (const cb of cbs) cb(status);
          })
          .catch(() => undefined);
      }
      return;
    }

    const codexThreadId = String(params.threadId ?? "");
    const ctx = codexThreadId ? this.activeTurnByCodexThread.get(codexThreadId) : undefined;
    if (!ctx) return;
    const incomingTurnObj = params.turn as Record<string, unknown> | undefined;
    const incomingTurnId = String(incomingTurnObj?.id ?? params.turnId ?? "").trim();
    // Ignore stale events from a previously cancelled turn when a newer turn is already active
    if (
      ctx.turnId &&
      incomingTurnId &&
      incomingTurnId !== ctx.turnId
    ) {
      return;
    }
    ctx.resetInactivityTimer();

    if (method === "turn/started") {
      const turn = params.turn as Record<string, unknown> | undefined;
      const tid = String(turn?.id ?? params.turnId ?? "").trim();
      if (tid) {
        ctx.turnId = tid;
        if (ctx.cancelRequested) {
          void this.rpcCall(
            "turn/interrupt",
            { threadId: codexThreadId, turnId: tid },
            5000
          ).catch(() => undefined);
        }
      }
      return;
    }

    if (method === "turn/plan/updated") {
      const steps = normalizeExternalPlanSteps(params.plan ?? params.steps);
      const explanation =
        typeof params.explanation === "string" && params.explanation.trim()
          ? params.explanation.trim()
          : undefined;
      if (steps.length > 0 || explanation) {
        ctx.callbacks.onPlanUpdate?.({
          ...(steps.length > 0 ? { steps } : {}),
          ...(explanation ? { focus: explanation } : {}),
        });
      }
      return;
    }

    if (method === "item/agentMessage/delta") {
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (delta) {
        ctx.text += delta;
        ctx.callbacks.onTextDelta?.(delta);
      }
      return;
    }

    if (method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") {
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (delta) {
        ctx.thoughts += delta;
        ctx.callbacks.onThoughtDelta?.(delta);
      }
      return;
    }

    if (method === "item/commandExecution/outputDelta" || method === "item/fileChange/outputDelta") {
      const itemId = String(params.itemId ?? "");
      const delta = typeof params.delta === "string" ? stripAnsi(params.delta) : "";
      if (itemId && delta) {
        const prev = ctx.toolCalls.get(itemId);
        if (prev) {
          const updated: ToolCallRecord = {
            ...prev,
            outputText: `${prev.outputText ?? ""}${delta}`.slice(-24000),
          };
          ctx.toolCalls.set(itemId, updated);
          ctx.callbacks.onToolCall?.(updated);
        }
      }
      return;
    }

    if (method === "item/started" || method === "item/completed") {
      const item = (params.item ?? {}) as Record<string, unknown>;
      const itemType = String(item.type ?? "");
      const itemId = String(item.id ?? crypto.randomUUID());
      const isCompleted = method === "item/completed";

      if (itemType === "agentMessage") {
        if (!isCompleted && ctx.text.trim().length > 0 && !ctx.text.endsWith("\n\n")) {
          const sep = ctx.text.endsWith("\n") ? "\n" : "\n\n";
          ctx.text += sep;
          ctx.callbacks.onTextDelta?.(sep);
        }
        if (isCompleted && typeof item.text === "string" && item.text.trim()) {
          const finalSegment = item.text;
          if (!ctx.text) {
            ctx.text = finalSegment;
            ctx.callbacks.onTextDelta?.(finalSegment);
          } else if (!ctx.text.includes(finalSegment.trim().slice(0, 60))) {
            const sep = ctx.text.endsWith("\n\n") ? "" : "\n\n";
            ctx.text += `${sep}${finalSegment}`;
            ctx.callbacks.onTextDelta?.(`${sep}${finalSegment}`);
          }
        }
        return;
      }

      if (itemType === "reasoning") {
        if (isCompleted && !ctx.thoughts) {
          const summaryArr = Array.isArray(item.summary) ? (item.summary as string[]) : [];
          const summaryText = summaryArr.filter(Boolean).join("\n").trim();
          if (summaryText) {
            ctx.thoughts = summaryText;
            ctx.callbacks.onThoughtDelta?.(summaryText);
          }
        }
        return;
      }

      if (itemType === "userMessage") {
        return;
      }

      const prev = ctx.toolCalls.get(itemId);
      const record = mapCodexItemToToolCall(item, prev, isCompleted, ctx.cwd, ctx.seenMediaKeys);
      if (record) {
        ctx.toolCalls.set(itemId, record);
        ctx.callbacks.onToolCall?.(record);
        const toolNameLower = (record.name ?? record.title ?? "").toLowerCase();
        if (
          record.rawInput &&
          typeof record.rawInput === "object" &&
          /\b(update_plan|update_steps|todo_write|todowrite)\b/.test(toolNameLower)
        ) {
          const rawIn = record.rawInput as Record<string, unknown>;
          const steps = normalizeExternalPlanSteps(rawIn.plan ?? rawIn.steps ?? rawIn.todos);
          if (steps.length > 0) {
            ctx.callbacks.onPlanUpdate?.({ steps });
          }
        }
      }
      return;
    }

    if (method === "thread/tokenUsage/updated") {
      const tu = (params.tokenUsage ?? {}) as Record<string, unknown>;
      const last = (tu.last ?? tu.total ?? {}) as Record<string, unknown>;
      const inputTokens = Number(last.inputTokens ?? last.input_tokens ?? 0);
      const outputTokens = Number(last.outputTokens ?? last.output_tokens ?? 0);
      const thoughtTokens = Number(last.reasoningOutputTokens ?? last.reasoning_output_tokens ?? 0);
      const cachedReadTokens = Number(last.cachedInputTokens ?? last.cached_input_tokens ?? 0);
      const totalTokens =
        Number(last.totalTokens ?? last.total_tokens ?? 0) ||
        inputTokens + outputTokens;
      ctx.usage = {
        inputTokens,
        outputTokens,
        thoughtTokens,
        cachedReadTokens,
        totalTokens,
      };
      ctx.callbacks.onUsage?.(ctx.usage);
      return;
    }

    if (method === "turn/completed") {
      const turn = (params.turn ?? {}) as Record<string, unknown>;
      const statusStr = String(turn.status ?? "completed").toLowerCase();
      if (statusStr === "failed") {
        const errObj = turn.error as Record<string, unknown> | null | undefined;
        const msg =
          typeof errObj?.message === "string" && errObj.message.trim()
            ? errObj.message.trim()
            : "Codex turn failed.";
        ctx.reject(new Error(msg));
        return;
      }
      ctx.resolve({
        sessionId: codexThreadId,
        text: ctx.text,
        thoughts: ctx.thoughts,
        toolCalls: Array.from(ctx.toolCalls.values()),
        usage: ctx.usage,
        stopReason: statusStr === "interrupted" ? "cancelled" : "end_turn",
      });
    }
  }
}

function mapCodexItemToToolCall(
  item: Record<string, unknown>,
  prev: ToolCallRecord | undefined,
  isCompleted: boolean,
  cwd: string,
  seenMediaKeys: Set<string>
): ToolCallRecord | null {
  const itemType = String(item.type ?? "");
  const toolCallId = String(item.id ?? prev?.toolCallId ?? crypto.randomUUID());
  const rawStatus = String(item.status ?? "").toLowerCase();
  const status: ToolCallRecord["status"] =
    rawStatus === "failed" || rawStatus === "declined"
      ? "failed"
      : isCompleted || rawStatus === "completed"
        ? "completed"
        : "in_progress";

  if (itemType === "imageGeneration") {
    const images = [...(prev?.images ?? [])];
    if (isCompleted && status === "completed" && !images.length && typeof item.savedPath === "string" &&
        /\.(png|jpe?g|webp)$/i.test(item.savedPath)) {
      const generated = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "generated_images");
      const saved = captureAllowedMediaFile(item.savedPath, cwd, seenMediaKeys, toolCallId, 10 * 1024 * 1024, generated);
      if (saved) images.push(saved);
    }
    return { toolCallId, name: "image_generation", title: "Generate image", kind: "tool", status, images };
  }

  if (itemType === "commandExecution") {
    const command =
      typeof item.command === "string"
        ? item.command
        : Array.isArray(item.command)
          ? (item.command as string[]).join(" ")
          : prev?.title ?? "Run command";
    const outputText =
      typeof item.aggregatedOutput === "string" && item.aggregatedOutput.trim()
        ? stripAnsi(item.aggregatedOutput).trim()
        : prev?.outputText;
    const exitCode =
      typeof item.exitCode === "number" ? item.exitCode : prev?.exitCode ?? undefined;

    const images = [...(prev?.images ?? [])];
    const videos = [...(prev?.videos ?? [])];
    if (outputText && isCompleted && images.length + videos.length < 12) {
      for (const mediaPath of extractLocalImagePaths(outputText, cwd)) {
        if (images.length + videos.length >= 12) break;
        const isVideo = /\.(?:mp4|webm|mov)$/i.test(mediaPath);
        const saved = captureAllowedMediaFile(
          mediaPath,
          cwd,
          seenMediaKeys,
          toolCallId,
          isVideo ? 25 * 1024 * 1024 : 10 * 1024 * 1024
        );
        if (saved) {
          if (isVideo) videos.push({ url: saved.url, name: saved.name });
          else images.push({ url: saved.url, name: saved.name });
        }
      }
    }

    return {
      toolCallId,
      name: "run_command",
      title: command,
      kind: "execute",
      status: typeof exitCode === "number" && exitCode !== 0 ? "failed" : status,
      rawInput: { CommandLine: command, cwd: item.cwd },
      outputText,
      exitCode,
      images: images.length > 0 ? images : undefined,
      videos: videos.length > 0 ? videos : undefined,
    };
  }

  if (itemType === "fileChange") {
    const changes = Array.isArray(item.changes)
      ? (item.changes as Array<Record<string, unknown>>)
      : [];
    const locations = changes
      .map((c) => String(c.path ?? "").trim())
      .filter(Boolean);
    const diffParts = changes
      .map((c) => {
        const p = String(c.path ?? "");
        const d = typeof c.diff === "string" ? c.diff : "";
        return d ? `--- ${p}\n${d}` : "";
      })
      .filter(Boolean);
    return {
      toolCallId,
      name: "file_change",
      title:
        locations.length === 1
          ? `Edit ${path.basename(locations[0])}`
          : locations.length > 1
            ? `Edit ${locations.length} files`
            : prev?.title ?? "Edit files",
      kind: "edit",
      status,
      locations: locations.length > 0 ? locations : prev?.locations,
      diffText: diffParts.length > 0 ? diffParts.join("\n\n") : prev?.diffText,
      outputText: prev?.outputText,
    };
  }

  if (itemType === "mcpToolCall") {
    const server = String(item.server ?? "mcp");
    const tool = String(item.tool ?? "tool");
    const resultObj = item.result as Record<string, unknown> | undefined;
    const outputText =
      resultObj !== undefined
        ? JSON.stringify(resultObj, null, 2).slice(0, 8000)
        : prev?.outputText;
    return {
      toolCallId,
      name: `${server}:${tool}`,
      title: `MCP ${server} / ${tool}`,
      kind: "mcp",
      status,
      rawInput: item.arguments,
      outputText,
    };
  }

  if (itemType === "webSearch") {
    const query = String(item.query ?? prev?.title ?? "Web search");
    return {
      toolCallId,
      name: "web_search",
      title: `Search: ${query}`,
      kind: "search",
      status,
      rawInput: { query },
      outputText: prev?.outputText,
    };
  }

  return null;
}

function mapBldyModeToCodex(
  mode: string | null | undefined,
  cwd: string,
  additionalDirs?: string[]
): {
  approvalPolicy: "on-request" | "never";
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
  sandboxPolicy: Record<string, unknown>;
} {
  const m = (mode ?? "default").toLowerCase();
  if (m === "plan" || m === "read-only") {
    return {
      approvalPolicy: "on-request",
      sandbox: "read-only",
      sandboxPolicy: { type: "readOnly", networkAccess: false },
    };
  }
  if (m === "bypass" || m === "auto") {
    return {
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      sandboxPolicy: { type: "dangerFullAccess" },
    };
  }
  const writableRoots = [cwd, ...(additionalDirs ?? [])].filter(Boolean);
  return {
    approvalPolicy: "on-request",
    sandbox: "workspace-write",
    sandboxPolicy: {
      type: "workspaceWrite",
      writableRoots,
      networkAccess: true,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    },
  };
}

function prepareCodexUserInputs(
  prompt: string,
  contentBlocks?: AcpContentBlock[]
): { userInputs: Array<Record<string, unknown>>; tempFiles: string[] } {
  const textParts: string[] = [prompt];
  const mediaInputs: Array<Record<string, unknown>> = [];
  const tempFiles: string[] = [];

  for (const block of contentBlocks ?? []) {
    if (block.type === "text" && block.text.trim()) {
      textParts.push(block.text);
    } else if (block.type === "resource" && block.resource?.text) {
      const resourceLabel =
        block.resource.text.startsWith("[File:")
          ? block.resource.text
          : `[File: ${block.resource.uri}]\n${block.resource.text}`;
      textParts.push(resourceLabel);
    } else if (block.type === "audio") {
      // Codex app-server does not ingest inline base64 audio blocks; surface a clear note so audio is not silently dropped
      const approxKb = block.data ? Math.round((block.data.length * 3) / 4 / 1024) : 0;
      textParts.push(
        `[Attached audio file (${block.mimeType || "audio"}, ~${approxKb} KB). Inspect the local path note if transcription or ffmpeg inspection is needed.]`
      );
    } else if (block.type === "image" && block.data) {
      try {
        const ext = block.mimeType.includes("jpeg")
          ? ".jpg"
          : block.mimeType.includes("webp")
            ? ".webp"
            : block.mimeType.includes("gif")
              ? ".gif"
              : ".png";
        const tmpFile = path.join(os.tmpdir(), `bldy-codex-img-${crypto.randomUUID()}${ext}`);
        fs.writeFileSync(tmpFile, Buffer.from(block.data, "base64"));
        tempFiles.push(tmpFile);
        mediaInputs.push({ type: "localImage", path: tmpFile });
      } catch {
        // ignore invalid image block
      }
    }
  }

  const userInputs: Array<Record<string, unknown>> = [
    { type: "text", text: textParts.filter(Boolean).join("\n\n"), text_elements: [] },
    ...mediaInputs,
  ];
  return { userInputs, tempFiles };
}

function parseCodexRateLimits(res: Record<string, unknown>): QuotaGroup[] {
  const groups: QuotaGroup[] = [];
  const byId = (res.rateLimitsByLimitId ?? {}) as Record<string, Record<string, unknown>>;
  const entries: Array<[string, Record<string, unknown>]> =
    Object.keys(byId).length > 0
      ? Object.entries(byId)
      : res.rateLimits
        ? [["codex", res.rateLimits as Record<string, unknown>]]
        : [];

  for (const [id, rl] of entries) {
    if (!rl || typeof rl !== "object") continue;
    const buckets: QuotaBucket[] = [];
    for (const slotKey of ["primary", "secondary"] as const) {
      const slot = rl[slotKey] as Record<string, unknown> | null | undefined;
      if (!slot || typeof slot !== "object") continue;
      if (slot.usedPercent == null || slot.usedPercent === "") continue;
      const usedPct = Number(slot.usedPercent);
      if (!Number.isFinite(usedPct)) continue;
      const remainingFraction = Math.max(0, Math.min(1, 1 - usedPct / 100));
      const windowMins = Number(slot.windowDurationMins ?? 0);
      const windowLabel = formatWindowMinutes(windowMins);
      const resetsAtSec = Number(slot.resetsAt ?? 0);
      const resetTime =
        Number.isFinite(resetsAtSec) && resetsAtSec > 0
          ? new Date(resetsAtSec * 1000).toISOString()
          : null;
      buckets.push({
        id: `${id}:${slotKey}`,
        name: slotKey === "primary" ? "Primary window" : "Secondary window",
        window: windowLabel,
        remainingFraction,
        resetTime,
      });
    }
    if (buckets.length > 0) {
      const planRaw = typeof rl.planType === "string" ? formatChatGptPlanName(rl.planType) : null;
      const label =
        typeof rl.limitName === "string" && rl.limitName.trim()
          ? rl.limitName.trim()
          : id === "codex"
            ? "Codex / ChatGPT"
            : id;
      groups.push({
        name: label,
        description: planRaw ? `${planRaw} subscription usage window` : "ChatGPT Codex rate limit",
        buckets,
      });
    }
  }
  return groups;
}

function formatWindowMinutes(mins: number): string {
  if (!mins || mins <= 0) return "Active";
  if (mins >= 10080) return "7d";
  if (mins >= 1440) return `${Math.round(mins / 1440)}d`;
  if (mins >= 60) return `${Math.round(mins / 60)}h`;
  return `${mins}m`;
}

function formatChatGptPlanName(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower === "prolite") return "ChatGPT Pro Lite";
  if (lower === "pro") return "ChatGPT Pro";
  if (lower === "plus") return "ChatGPT Plus";
  if (lower === "team") return "ChatGPT Team";
  if (lower === "enterprise") return "ChatGPT Enterprise";
  if (lower === "free") return "ChatGPT Free";
  if (!raw) return "ChatGPT";
  return `ChatGPT ${raw.charAt(0).toUpperCase()}${raw.slice(1)}`;
}

function formatEffortLabel(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower === "xhigh") return "Extra High";
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function normalizeCodexEffort(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  if (["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(lower)) {
    return lower;
  }
  return undefined;
}

function defaultCodexEfforts(): ProviderOption[] {
  return [
    { value: "low", name: "Low" },
    { value: "medium", name: "Medium" },
    { value: "high", name: "High" },
    { value: "xhigh", name: "Extra High" },
  ];
}

function defaultCodexModes(): ProviderOption[] {
  return [
    { value: "default", name: "Ask permissions" },
    { value: "bypass", name: "Full access" },
    { value: "plan", name: "Read-only" },
  ];
}

async function openUrlInSystemBrowser(url: string): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Refusing to open non-HTTP login URL.");
  }
  if (process.platform === "darwin") {
    await execFileAsync("open", [parsed.toString()], { timeout: 5000 });
  } else if (process.platform === "win32") {
    await execFileAsync("cmd", ["/c", "start", "", parsed.toString()], { timeout: 5000 });
  } else {
    await execFileAsync("xdg-open", [parsed.toString()], { timeout: 5000 });
  }
}

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*[a-zA-Z]/g, "");
}

function extractLastJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // scan for embedded JSON object
  }
  const fenceMatches = Array.from(trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
  for (let i = fenceMatches.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(fenceMatches[i][1].trim());
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try earlier fence
    }
  }
  const lastClose = trimmed.lastIndexOf("}");
  if (lastClose === -1) return null;
  for (let start = trimmed.indexOf("{"); start !== -1 && start < lastClose; start = trimmed.indexOf("{", start + 1)) {
    const slice = trimmed.slice(start, lastClose + 1);
    try {
      const parsed = JSON.parse(slice);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // keep scanning
    }
  }
  return null;
}

function extractLocalImagePaths(outputText: string, cwd: string): string[] {
  const found = new Set<string>();
  const absPatterns = [
    /(\/(?:Users|home|tmp|var|private\/tmp)[^\s"'<>|]+\.(?:png|jpg|jpeg|webp|mp4|webm))/gi,
    /([A-Z]:\\[^\s"'<>|]+\.(?:png|jpg|jpeg|webp|mp4|webm))/gi,
  ];
  for (const rx of absPatterns) {
    for (const m of outputText.matchAll(rx)) found.add(m[1]);
  }
  const relRx = /\b((?:test-results|playwright-report|screenshots|\.playwright)[^\s"'<>|]*\.(?:png|jpg|jpeg|webp|mp4|webm))/gi;
  for (const m of outputText.matchAll(relRx)) found.add(path.resolve(cwd, m[1]));
  return Array.from(found);
}

function captureAllowedMediaFile(
  candidatePath: string,
  cwd: string,
  seenKeys: Set<string>,
  toolCallId: string,
  maxBytes: number,
  generatedRoot?: string
): { url: string; name: string } | null {
  try {
    if (!fs.existsSync(candidatePath)) return null;
    const real = fs.realpathSync(candidatePath);
    if (generatedRoot && !/\.(png|jpe?g|webp)$/i.test(real)) return null;
    const allowedRoots = (generatedRoot ? [cwd, generatedRoot] : [cwd, os.tmpdir()]).map((r) => {
      try {
        return fs.realpathSync(path.resolve(r));
      } catch {
        return path.resolve(r);
      }
    });
    if (!allowedRoots.some((root) => real === root || real.startsWith(root + path.sep))) {
      return null;
    }
    const stat = fs.statSync(real);
    if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) return null;
    const key = `${toolCallId}:${real}:${stat.mtimeMs}`;
    if (seenKeys.has(key)) return null;
    seenKeys.add(key);
    const ext = path.extname(real).toLowerCase();
    const mime =
      ext === ".jpg" || ext === ".jpeg"
        ? "image/jpeg"
        : ext === ".webp"
          ? "image/webp"
          : ext === ".mp4"
            ? "video/mp4"
            : ext === ".webm"
              ? "video/webm"
              : "image/png";
    const saved = saveUploadedAttachment(fs.readFileSync(real), path.basename(real), mime);
    return { url: saved.url, name: saved.name };
  } catch {
    return null;
  }
}
