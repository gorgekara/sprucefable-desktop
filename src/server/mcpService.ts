import { execFile, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type {
  DetectedCliMcpServer,
  McpOverviewResponse,
  McpScope,
  McpServerInput,
  McpServerRecord,
  McpTransport,
} from "../shared/types.js";
import type { HarnessDb } from "./db.js";
import type { AntigravityProvider } from "./providers/antigravity.js";
import type { CodexProvider } from "./providers/codex.js";
import type { AcpMcpServerParam } from "./providers/types.js";
import type { WsHub } from "./wsHub.js";

const execFileAsync = promisify(execFile);

function redactSecretsFromError(
  raw: string,
  envMap?: Record<string, string>,
  headerMap?: Record<string, string>
): string {
  let out = raw;
  const values = [
    ...Object.values(envMap ?? {}),
    ...Object.values(headerMap ?? {}),
  ].filter((v) => typeof v === "string" && v.trim().length >= 4);
  for (const secret of values) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]").slice(0, 320);
}

function slugifyMcpName(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!clean || !/^[a-z0-9]/.test(clean)) {
    throw new Error("MCP server name must start with a letter or number (letters, numbers, hyphens, underscores).");
  }
  return clean;
}

function sanitizeStringMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = String(k ?? "").trim();
    if (!cleanKey || /[\r\n\0]/.test(cleanKey)) continue;
    const cleanVal = String(v ?? "");
    if (/[\r\n\0]/.test(cleanVal)) continue;
    out[cleanKey] = cleanVal;
  }
  return out;
}

function tokenizeCliArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function parseSingleJsonServer(
  nameHint: string | undefined,
  obj: Record<string, unknown>,
  defaultScope: McpScope,
  defaultProjectId: string | null
): McpServerInput {
  const rawName = String(obj.name ?? nameHint ?? "").trim();
  const url = String(obj.url ?? obj.serverUrl ?? obj.httpUrl ?? "").trim();
  const command = String(obj.command ?? "").trim();
  const args = Array.isArray(obj.args)
    ? obj.args.map((a) => String(a ?? "").trim()).filter(Boolean)
    : [];
  const rawType = String(obj.transport ?? obj.type ?? "").toLowerCase().trim();
  const transport: McpTransport =
    rawType === "http" || rawType === "sse" || rawType === "streamable-http" || (url && !command)
      ? "http"
      : "stdio";
  const env = sanitizeStringMap(obj.env);
  const headers = sanitizeStringMap(obj.headers);
  const scope: McpScope =
    obj.scope === "project" ? "project" : obj.scope === "global" ? "global" : defaultScope;
  const projectId =
    scope === "project"
      ? typeof obj.projectId === "string" && obj.projectId.trim()
        ? obj.projectId.trim()
        : defaultProjectId
      : null;

  return {
    name: rawName,
    transport,
    command,
    args,
    url,
    env,
    headers,
    scope,
    projectId,
    enabled: obj.disabled === true ? false : obj.enabled !== false,
  };
}

export function parseMcpTextInput(
  rawInput: string,
  defaultScope: McpScope = "global",
  defaultProjectId: string | null = null
): McpServerInput[] {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("Provide an MCP server command, URL, or JSON snippet.");
  }

  // Strip optional markdown code fences around pasted JSON
  const unfenced = trimmed
    .replace(/^```(?:json|jsonc|bldy-mcp)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  // 1. Try JSON config formats (Claude Desktop / Cursor / Windsurf / single object / array)
  if (unfenced.startsWith("{") || unfenced.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(unfenced);
    } catch (err) {
      throw new Error(
        `Invalid MCP JSON: ${err instanceof Error ? err.message : "check syntax and quotes."}`
      );
    }
    if (Array.isArray(parsed)) {
      const items = parsed
        .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
        .map((x) => parseSingleJsonServer(undefined, x, defaultScope, defaultProjectId));
      if (items.length === 0) throw new Error("No MCP server objects found in JSON array.");
      return items;
    }
    if (parsed && typeof parsed === "object") {
      const rec = parsed as Record<string, unknown>;
      // Standard wrapper: { "mcpServers": { "name": { ... } } } or { "servers": { ... } }
      const mapObj =
        (rec.mcpServers && typeof rec.mcpServers === "object" && !Array.isArray(rec.mcpServers)
          ? (rec.mcpServers as Record<string, unknown>)
          : null) ??
        (rec.servers && typeof rec.servers === "object" && !Array.isArray(rec.servers)
          ? (rec.servers as Record<string, unknown>)
          : null);
      if (mapObj) {
        const items: McpServerInput[] = [];
        for (const [key, val] of Object.entries(mapObj)) {
          if (val && typeof val === "object" && !Array.isArray(val)) {
            items.push(
              parseSingleJsonServer(key, val as Record<string, unknown>, defaultScope, defaultProjectId)
            );
          }
        }
        if (items.length === 0) throw new Error("No server definitions found inside mcpServers.");
        return items;
      }

      // Single server object with command or url
      if ("command" in rec || "url" in rec || "serverUrl" in rec || "httpUrl" in rec) {
        return [parseSingleJsonServer(undefined, rec, defaultScope, defaultProjectId)];
      }

      // Bare map: { "github": { "command": "npx", "args": [...] } }
      const entries = Object.entries(rec).filter(
        ([, val]) => Boolean(val) && typeof val === "object" && !Array.isArray(val)
      );
      if (entries.length > 0) {
        return entries.map(([key, val]) =>
          parseSingleJsonServer(key, val as Record<string, unknown>, defaultScope, defaultProjectId)
        );
      }
    }
    throw new Error("Could not recognize MCP server fields in the JSON snippet.");
  }

  // 2. CLI / Slash syntax:
  // Supports:
  //   /mcp add stripe https://mcp.stripe.com
  //   agy mcp add --header "Authorization: Bearer tok" api https://example.com/mcp
  //   codex mcp add github --env GITHUB_TOKEN=xxx -- npx -y @modelcontextprotocol/server-github
  //   github npx -y @modelcontextprotocol/server-github
  const tokens = tokenizeCliArgs(unfenced);
  let idx = 0;
  if (tokens[idx] && /^(?:\/mcp|agy|codex|claude)$/i.test(tokens[idx])) {
    idx++;
    if (tokens[idx] && /^mcp$/i.test(tokens[idx])) idx++;
  }
  if (tokens[idx] && /^add$/i.test(tokens[idx])) idx++;

  const env: Record<string, string> = {};
  const headers: Record<string, string> = {};
  let explicitType: McpTransport | null = null;
  let explicitUrl = "";
  let explicitScope: McpScope = defaultScope;
  const positional: string[] = [];
  let afterDoubleDash = false;

  while (idx < tokens.length) {
    const tok = tokens[idx];
    // Once we have parsed <name> and <command> for a stdio server, all remaining flags belong to the command's args
    const inCommandArgs =
      afterDoubleDash ||
      (positional.length >= 2 &&
        !explicitUrl &&
        explicitType !== "http" &&
        !/^https?:\/\//i.test(positional[1] ?? ""));

    if (!inCommandArgs && tok === "--") {
      afterDoubleDash = true;
      idx++;
      continue;
    }
    if (!inCommandArgs && (tok === "-e" || tok === "--env") && idx + 1 < tokens.length) {
      const pair = tokens[idx + 1];
      const eq = pair.indexOf("=");
      if (eq > 0) {
        env[pair.slice(0, eq).trim()] = pair.slice(eq + 1);
      }
      idx += 2;
      continue;
    }
    if (!inCommandArgs && (tok === "-H" || tok === "--header") && idx + 1 < tokens.length) {
      const rawH = tokens[idx + 1];
      const colon = rawH.indexOf(":");
      if (colon > 0) {
        headers[rawH.slice(0, colon).trim()] = rawH.slice(colon + 1).trim();
      }
      idx += 2;
      continue;
    }
    if (!inCommandArgs && (tok === "-t" || tok === "--type" || tok === "--transport") && idx + 1 < tokens.length) {
      const tVal = tokens[idx + 1].toLowerCase();
      explicitType = tVal === "http" || tVal === "sse" ? "http" : "stdio";
      idx += 2;
      continue;
    }
    if (!inCommandArgs && tok === "--url" && idx + 1 < tokens.length) {
      explicitUrl = tokens[idx + 1].trim();
      explicitType = "http";
      idx += 2;
      continue;
    }
    if (!inCommandArgs && tok === "--scope" && idx + 1 < tokens.length) {
      explicitScope = tokens[idx + 1].toLowerCase() === "project" ? "project" : "global";
      idx += 2;
      continue;
    }
    if (!inCommandArgs && tok === "--project") {
      explicitScope = "project";
      idx++;
      continue;
    }
    positional.push(tok);
    idx++;
  }

  if (positional.length === 0) {
    throw new Error('Usage: /mcp add <name> <url-or-command> [args...] (or paste JSON).');
  }

  // If user pasted ONLY a URL like `/mcp add https://mcp.stripe.com`, derive a clean name from host
  if (positional.length === 1 && /^https?:\/\//i.test(positional[0])) {
    const u = new URL(positional[0]);
    const derivedName = u.hostname.replace(/^mcp\./i, "").split(".")[0] || "mcp-server";
    return [
      {
        name: derivedName,
        transport: "http",
        url: positional[0],
        headers,
        scope: explicitScope,
        projectId: explicitScope === "project" ? defaultProjectId : null,
        enabled: true,
      },
    ];
  }

  const name = positional[0];
  if (explicitUrl) {
    return [
      {
        name,
        transport: "http",
        url: explicitUrl,
        headers,
        scope: explicitScope,
        projectId: explicitScope === "project" ? defaultProjectId : null,
        enabled: true,
      },
    ];
  }

  const target = positional[1];
  if (!target) {
    throw new Error(`Missing URL or command for MCP server "${name}".`);
  }

  const isUrl = explicitType === "http" || /^https?:\/\//i.test(target);
  if (isUrl) {
    return [
      {
        name,
        transport: "http",
        url: target,
        headers,
        scope: explicitScope,
        projectId: explicitScope === "project" ? defaultProjectId : null,
        enabled: true,
      },
    ];
  }

  return [
    {
      name,
      transport: "stdio",
      command: target,
      args: positional.slice(2),
      env,
      scope: explicitScope,
      projectId: explicitScope === "project" ? defaultProjectId : null,
      enabled: true,
    },
  ];
}

function findExecutableOnPath(cmd: string): string | null {
  const trimmed = cmd.trim();
  if (!trimmed) return null;
  if (path.isAbsolute(trimmed) || trimmed.includes("/") || trimmed.includes("\\")) {
    try {
      fs.accessSync(trimmed, fs.constants.X_OK);
      return trimmed;
    } catch {
      return null;
    }
  }
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, trimmed);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // continue
    }
  }
  return null;
}

export class McpService {
  private detectedCache: { at: number; items: DetectedCliMcpServer[] } | null = null;
  private activeProbeChildren = new Set<ChildProcess>();

  public shutdown(): void {
    for (const child of this.activeProbeChildren) {
      try {
        if (child.pid && process.platform !== "win32") {
          process.kill(-child.pid, "SIGKILL");
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        // already exited
      }
    }
    this.activeProbeChildren.clear();
  }

  constructor(
    private readonly deps: {
      db: HarnessDb;
      antigravityProvider: AntigravityProvider;
      codexProvider: CodexProvider;
      wsHub: WsHub;
    }
  ) {}

  public async getOverview(opts?: {
    projectId?: string;
    refreshDetected?: boolean;
  }): Promise<McpOverviewResponse> {
    const servers = this.deps.db.listMcpServers({
      projectId: opts?.projectId,
      includeSecrets: false,
    });
    const detectedCliServers = await this.detectLocalCliServers(Boolean(opts?.refreshDetected));
    return { servers, detectedCliServers };
  }

  public getAcpMcpServersForProject(projectId: string): AcpMcpServerParam[] {
    const rows = this.deps.db.listMcpServers({ projectId, includeSecrets: true });
    const out: AcpMcpServerParam[] = [];
    for (const srv of rows) {
      if (!srv.enabled) continue;
      if (srv.transport === "http") {
        if (!srv.url) continue;
        out.push({
          type: "http",
          name: srv.name,
          url: srv.url,
          headers: Object.entries(srv.headers ?? {}).map(([name, value]) => ({ name, value })),
        });
      } else {
        if (!srv.command) continue;
        out.push({
          name: srv.name,
          command: srv.command,
          args: srv.args ?? [],
          env: Object.entries(srv.env ?? {}).map(([name, value]) => ({ name, value })),
        });
      }
    }
    return out;
  }

  public getServerById(id: string): McpServerRecord | null {
    return this.deps.db.getMcpServer(id, true);
  }

  public async addOrUpdateServer(
    input: McpServerInput,
    existingId?: string
  ): Promise<McpServerRecord> {
    const requestedScope: McpScope = input.scope === "project" ? "project" : "global";
    const existing = existingId
      ? this.deps.db.getMcpServer(existingId, true)
      : this.deps.db.findMcpServerByName(
          slugifyMcpName(input.name),
          requestedScope === "project" ? (input.projectId ?? null) : null,
          true,
          requestedScope
        );
    if (existingId && !existing) {
      throw new Error("MCP server not found.");
    }

    const name = slugifyMcpName(input.name);
    const scope: McpScope = input.scope === "project" ? "project" : "global";
    const projectId = scope === "project" ? input.projectId ?? existing?.projectId ?? null : null;
    if (scope === "project") {
      if (!projectId) {
        throw new Error("Project-scoped MCP servers require an active project.");
      }
      const proj = this.deps.db.getProject(projectId);
      if (!proj || proj.archivedAt) {
        throw new Error("Target project not found or is archived.");
      }
    }

    const transport: McpTransport =
      input.transport === "http" || (!input.command && Boolean(input.url)) ? "http" : "stdio";
    let command = "";
    let args: string[] = [];
    let url = "";

    if (transport === "http") {
      const rawUrl = String(input.url ?? "").trim();
      if (!rawUrl) {
        throw new Error("HTTP MCP server URL is required.");
      }
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        throw new Error("Enter a valid http:// or https:// URL for the MCP server.");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("MCP server URL must start with http:// or https://.");
      }
      url = parsed.toString();
    } else {
      command = String(input.command ?? "").trim();
      if (!command || /[\r\n\0]/.test(command)) {
        throw new Error("Stdio MCP server command is required (for example: npx).");
      }
      args = Array.isArray(input.args)
        ? input.args.map((a) => String(a ?? "").trim()).filter((a) => a.length > 0 && !/[\r\n\0]/.test(a))
        : [];
    }

    // Preserve existing secrets on edit unless explicitly overwritten
    const env =
      input.env !== undefined
        ? this.mergeSecrets(existing?.env ?? {}, sanitizeStringMap(input.env))
        : (existing?.env ?? {});
    const headers =
      input.headers !== undefined
        ? this.mergeSecrets(existing?.headers ?? {}, sanitizeStringMap(input.headers))
        : (existing?.headers ?? {});

    const enabled = input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled ?? true;
    const now = new Date().toISOString();

    // If demoting an existing global server to project scope, remove its global CLI registrations
    if (existing && existing.scope === "global" && scope === "project") {
      await this.removeFromClis(existing.name).catch(() => undefined);
    }

    // Sync to local Antigravity and Codex CLIs when global; project scope injects directly via ACP
    const syncRes =
      scope === "global"
        ? await this.syncGlobalServerToClis({
            previousName: existing && existing.scope === "global" && existing.name !== name ? existing.name : null,
            name,
            transport,
            command,
            args,
            url,
            env,
            headers,
            enabled,
          })
        : { syncedProviders: ["antigravity (project)"], warnings: [] as string[] };

    const saved = this.deps.db.upsertMcpServer({
      id: existing?.id ?? crypto.randomUUID(),
      name,
      transport,
      command,
      args,
      url,
      env,
      headers,
      scope,
      projectId,
      enabled,
      syncedProviders: syncRes.syncedProviders,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    this.invalidateIdleThreadSessions(scope === "project" ? projectId : null);
    this.detectedCache = null;
    this.deps.wsHub.broadcast({ type: "mcp.updated" });

    return {
      ...saved,
      syncWarnings: syncRes.warnings.length > 0 ? syncRes.warnings : undefined,
    };
  }

  public async importFromText(
    rawText: string,
    defaultScope: McpScope = "global",
    defaultProjectId: string | null = null
  ): Promise<McpServerRecord[]> {
    const specs = parseMcpTextInput(rawText, defaultScope, defaultProjectId);
    const saved: McpServerRecord[] = [];
    for (const spec of specs) {
      const rec = await this.addOrUpdateServer(spec);
      saved.push(rec);
    }
    return saved;
  }

  public async setEnabled(id: string, enabled: boolean): Promise<McpServerRecord> {
    const existing = this.deps.db.getMcpServer(id, true);
    if (!existing) {
      throw new Error("MCP server not found.");
    }
    return this.addOrUpdateServer(
      {
        name: existing.name,
        transport: existing.transport,
        command: existing.command,
        args: existing.args,
        url: existing.url,
        scope: existing.scope,
        projectId: existing.projectId,
        enabled,
      },
      existing.id
    );
  }

  public async removeServer(idOrName: string, projectId?: string | null): Promise<boolean> {
    const existing =
      this.deps.db.getMcpServer(idOrName, false) ??
      this.deps.db.findMcpServerByName(idOrName, projectId ?? null, false);
    if (!existing) return false;

    if (existing.scope === "global") {
      await this.removeFromClis(existing.name);
    }
    const ok = this.deps.db.deleteMcpServer(existing.id);
    if (ok) {
      this.invalidateIdleThreadSessions(existing.scope === "project" ? existing.projectId : null);
      this.detectedCache = null;
      this.deps.wsHub.broadcast({ type: "mcp.updated" });
    }
    return ok;
  }

  public async testServer(id: string): Promise<{ ok: boolean; latencyMs: number; detail: string }> {
    const server = this.deps.db.getMcpServer(id, true);
    if (!server) {
      throw new Error("MCP server not found.");
    }
    const t0 = Date.now();
    if (server.transport === "stdio") {
      const resolved = findExecutableOnPath(server.command);
      if (!resolved) {
        return {
          ok: false,
          latencyMs: Date.now() - t0,
          detail: `Command "${server.command}" was not found on PATH or at that path.`,
        };
      }
      // Run a live JSON-RPC `initialize` handshake against the stdio MCP server with a 5s timeout
      const probe = await new Promise<{ ok: boolean; detail: string }>((resolve) => {
        let settled = false;
        let child: ChildProcess | null = null;
        const finish = (ok: boolean, detail: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (child) this.activeProbeChildren.delete(child);
          try {
            if (child?.pid && process.platform !== "win32") {
              process.kill(-child.pid, "SIGKILL");
            } else {
              child?.kill("SIGKILL");
            }
          } catch {
            // already exited
          }
          resolve({ ok, detail });
        };

        try {
          child = spawn(resolved, server.args ?? [], {
            env: { ...process.env, ...(server.env ?? {}) },
            detached: process.platform !== "win32",
            stdio: ["pipe", "pipe", "pipe"],
          });
          this.activeProbeChildren.add(child);
        } catch (err) {
          resolve({
            ok: false,
            detail: redactSecretsFromError(
              err instanceof Error ? err.message : String(err),
              server.env,
              server.headers
            ),
          });
          return;
        }

        let stdoutBuf = "";
        let stderrBuf = "";
        const timer = setTimeout(() => {
          // Executable spawned cleanly and stayed alive waiting for MCP client even if slow to init
          finish(
            true,
            `Executable verified at ${resolved} (process started; initialize did not reply within 4.5s)`
          );
        }, 4500);

        child.stdout?.on("data", (chunk: Buffer) => {
          stdoutBuf = (stdoutBuf + chunk.toString("utf8")).slice(-65_536);
          const lines = stdoutBuf.split(/\r?\n/);
          stdoutBuf = lines.pop() ?? "";
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith("{")) continue;
            try {
              const parsed = JSON.parse(line) as {
                id?: unknown;
                result?: { serverInfo?: { name?: string; version?: string } };
                error?: { message?: string };
              };
              if (parsed.id === 1 && parsed.result) {
                const sName = parsed.result.serverInfo?.name;
                const sVer = parsed.result.serverInfo?.version;
                const info = sName ? `${sName}${sVer ? ` v${sVer}` : ""}` : resolved;
                finish(true, `MCP stdio handshake OK (${info})`);
                return;
              }
              if (parsed.id === 1 && parsed.error) {
                finish(
                  false,
                  redactSecretsFromError(
                    `MCP initialize error: ${parsed.error.message || "rejected"}`,
                    server.env,
                    server.headers
                  )
                );
                return;
              }
            } catch {
              // ignore non-JSON log lines
            }
          }
        });

        child.stderr?.on("data", (chunk: Buffer) => {
          stderrBuf = (stderrBuf + chunk.toString("utf8")).slice(-400);
        });

        child.on("error", (err) => {
          finish(
            false,
            redactSecretsFromError(err.message, server.env, server.headers)
          );
        });

        child.on("exit", (code) => {
          if (settled) return;
          const tail = redactSecretsFromError(stderrBuf.trim(), server.env, server.headers);
          finish(
            false,
            `Process exited immediately (code ${code ?? "null"})${tail ? `: ${tail.slice(0, 180)}` : ""}`
          );
        });

        child.stdin?.on("error", () => {
          // Ignore EPIPE when child exits before stdin write finishes
        });

        try {
          const initMsg =
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "initialize",
              params: {
                protocolVersion: "2024-11-05",
                capabilities: {},
                clientInfo: { name: "SpruceFable", version: "0.1.0" },
              },
            }) + "\n";
          child.stdin?.write(initMsg);
        } catch {
          // exit handler will capture error
        }
      });

      return {
        ok: probe.ok,
        latencyMs: Date.now() - t0,
        detail: probe.detail,
      };
    }

    // HTTP MCP connectivity probe (JSON-RPC initialize with 6s timeout)
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 6000);
    try {
      const res = await fetch(server.url, {
        method: "POST",
        signal: ac.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...(server.headers ?? {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "SpruceFable", version: "0.1.0" },
          },
        }),
      });
      const latencyMs = Date.now() - t0;
      const ct = (res.headers.get("content-type") ?? "").toLowerCase();
      if (res.ok) {
        const bodyText = await res.text().catch(() => "");
        if (ct.includes("text/html") || /^\s*<!doctype\s+html|^\s*<html/i.test(bodyText)) {
          return {
            ok: false,
            latencyMs,
            detail: `Endpoint returned HTML instead of MCP JSON-RPC/SSE (HTTP ${res.status}). Check the server URL.`,
          };
        }
        if (ct.includes("application/json")) {
          try {
            const parsed = JSON.parse(bodyText) as {
              jsonrpc?: string;
              result?: { serverInfo?: { name?: string; version?: string } };
              error?: { message?: string };
            };
            if (parsed.error) {
              return {
                ok: false,
                latencyMs,
                detail: redactSecretsFromError(
                  `MCP error: ${parsed.error.message || "initialize failed"}`,
                  server.env,
                  server.headers
                ),
              };
            }
            const sName = parsed.result?.serverInfo?.name;
            if (sName) {
              return {
                ok: true,
                latencyMs,
                detail: `MCP HTTP handshake OK (${sName}, HTTP ${res.status})`,
              };
            }
          } catch {
            // fall through to generic ok
          }
        }
        return { ok: true, latencyMs, detail: `Connected (HTTP ${res.status})` };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          latencyMs,
          detail: `Server reachable, but rejected auth (HTTP ${res.status}). Check Authorization header.`,
        };
      }
      return {
        ok: false,
        latencyMs,
        detail: `Server rejected MCP initialize (HTTP ${res.status}). Verify URL and transport.`,
      };
    } catch (err) {
      const latencyMs = Date.now() - t0;
      const msg =
        err instanceof Error && err.name === "AbortError"
          ? "Connection timed out after 6s."
          : err instanceof Error
            ? err.message
            : "Could not reach MCP endpoint.";
      return { ok: false, latencyMs, detail: msg };
    } finally {
      clearTimeout(timer);
    }
  }

  private mergeSecrets(
    existing: Record<string, string>,
    incoming: Record<string, string>
  ): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(incoming)) {
      // Special sentinel preserves an untouched secret value when editing in UI
      if (v === "__KEEP_EXISTING__" && k in existing) {
        out[k] = existing[k];
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  private invalidateIdleThreadSessions(projectId: string | null): void {
    const threads = projectId
      ? this.deps.db.listThreads(projectId, false)
      : this.deps.db.listThreads(undefined, false);
    for (const t of threads) {
      if (!t.isRunning && t.providerSessionId) {
        this.deps.db.updateThread(t.id, { providerSessionId: null }, { touchUpdatedAt: false });
      }
    }
  }

  private async syncGlobalServerToClis(opts: {
    previousName: string | null;
    name: string;
    transport: McpTransport;
    command: string;
    args: string[];
    url: string;
    env: Record<string, string>;
    headers: Record<string, string>;
    enabled: boolean;
  }): Promise<{ syncedProviders: string[]; warnings: string[] }> {
    const syncedProviders: string[] = [];
    const warnings: string[] = [];

    if (opts.previousName) {
      await this.removeFromClis(opts.previousName);
    }

    // 1. Sync with Antigravity CLI (`agy mcp`)
    const agyBin = this.deps.antigravityProvider.detectBinaryPath();
    if (agyBin) {
      try {
        const argv: string[] = ["mcp", "add", "--type", opts.transport];
        if (opts.transport === "http") {
          for (const [k, v] of Object.entries(opts.headers)) {
            argv.push("--header", `${k}: ${v}`);
          }
          argv.push(opts.name, opts.url);
        } else {
          for (const [k, v] of Object.entries(opts.env)) {
            argv.push("--env", `${k}=${v}`);
          }
          argv.push(opts.name, "--", opts.command, ...opts.args);
        }
        await execFileAsync(agyBin, argv, { timeout: 10000 });
        await execFileAsync(agyBin, ["mcp", opts.enabled ? "enable" : "disable", opts.name], {
          timeout: 8000,
        }).catch(() => undefined);
        syncedProviders.push("antigravity");
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err);
        const safeErr = redactSecretsFromError(rawErr, opts.env, opts.headers);
        warnings.push(`Antigravity sync warning: ${safeErr}`);
      }
    }

    // 2. Sync with Codex CLI (`codex mcp`)
    const codexBin = this.deps.codexProvider.detectBinaryPath();
    if (codexBin) {
      try {
        // Remove previous registration first so updates are clean and idempotent
        await execFileAsync(codexBin, ["mcp", "remove", opts.name], { timeout: 8000 }).catch(
          () => undefined
        );
        if (opts.enabled) {
          const argv: string[] = ["mcp", "add"];
          if (opts.transport === "http") {
            argv.push(opts.name, "--url", opts.url);
          } else {
            for (const [k, v] of Object.entries(opts.env)) {
              argv.push("--env", `${k}=${v}`);
            }
            argv.push(opts.name, "--", opts.command, ...opts.args);
          }
          await execFileAsync(codexBin, argv, { timeout: 10000 });
          if (opts.transport === "http" && Object.keys(opts.headers).length > 0) {
            warnings.push(
              "Codex CLI synced URL only (custom HTTP headers are injected automatically on Antigravity)."
            );
          }
        }
        syncedProviders.push("codex");
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err);
        const safeErr = redactSecretsFromError(rawErr, opts.env, opts.headers);
        warnings.push(`Codex sync warning: ${safeErr}`);
      }
    }

    return { syncedProviders, warnings };
  }

  private async removeFromClis(name: string): Promise<void> {
    const agyBin = this.deps.antigravityProvider.detectBinaryPath();
    if (agyBin) {
      await execFileAsync(agyBin, ["mcp", "remove", name], { timeout: 8000 }).catch(() => undefined);
    }
    const codexBin = this.deps.codexProvider.detectBinaryPath();
    if (codexBin) {
      await execFileAsync(codexBin, ["mcp", "remove", name], { timeout: 8000 }).catch(() => undefined);
    }
  }

  private async detectLocalCliServers(forceRefresh = false): Promise<DetectedCliMcpServer[]> {
    if (!forceRefresh && this.detectedCache && Date.now() - this.detectedCache.at < 10_000) {
      return this.detectedCache.items;
    }

    const items: DetectedCliMcpServer[] = [];
    const agyBin = this.deps.antigravityProvider.detectBinaryPath();
    const codexBin = this.deps.codexProvider.detectBinaryPath();

    const [agyRes, codexRes] = await Promise.allSettled([
      agyBin ? execFileAsync(agyBin, ["mcp", "list"], { timeout: 6000 }) : Promise.resolve(null),
      codexBin
        ? execFileAsync(codexBin, ["mcp", "list", "--json"], { timeout: 6000 })
        : Promise.resolve(null),
    ]);

    if (agyRes.status === "fulfilled" && agyRes.value?.stdout) {
      const lines = agyRes.value.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        if (/^NAME\s+TYPE/i.test(line) || /^No MCP/i.test(line)) continue;
        const m = line.match(/^(\S+)\s+(stdio|http|sse)\s+(enabled|disabled)\s+(.+)$/i);
        if (!m) continue;
        items.push({
          providerId: "antigravity",
          name: m[1],
          transport: m[2].toLowerCase() === "stdio" ? "stdio" : "http",
          enabled: m[3].toLowerCase() === "enabled",
          target: m[4].trim(),
        });
      }
    }

    if (codexRes.status === "fulfilled" && codexRes.value?.stdout) {
      try {
        const parsed = JSON.parse(codexRes.value.stdout) as Array<Record<string, unknown>>;
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            const name = String(entry.name ?? "").trim();
            if (!name) continue;
            // Skip internal bundled Codex app runtime helpers
            if (["codex_app", "computer-use", "cua_repl", "node_repl"].includes(name)) continue;
            const transportObj = entry.transport as Record<string, unknown> | undefined;
            const tType = String(transportObj?.type ?? "").toLowerCase();
            const isHttp = tType.includes("http") || Boolean(transportObj?.url);
            const target = isHttp
              ? String(transportObj?.url ?? "")
              : [
                  String(transportObj?.command ?? ""),
                  ...(Array.isArray(transportObj?.args) ? transportObj.args.map(String) : []),
                ]
                  .filter(Boolean)
                  .join(" ");
            items.push({
              providerId: "codex",
              name,
              transport: isHttp ? "http" : "stdio",
              enabled: entry.enabled !== false,
              target,
            });
          }
        }
      } catch {
        // ignore JSON parse issues
      }
    }

    this.detectedCache = { at: Date.now(), items };
    return items;
  }
}
