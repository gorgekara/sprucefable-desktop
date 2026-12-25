import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Message, Project, RunningServerItem, Thread } from "../shared/types.js";
import type { LocalTerminalService } from "./terminalService.js";

const execFileAsync = promisify(execFile);

const EXCLUDED_PORTS = new Set([
  22,
  53,
  80,
  443,
  3306,
  5000, // macOS AirPlay Receiver
  5432, // Postgres
  6379, // Redis
  7000, // macOS ControlCenter AirPlay
  27017, // MongoDB
]);

const EXCLUDED_BINARIES = new Set([
  "controlcenter",
  "rapportd",
  "sharingd",
  "airplayxpchelper",
  "identityservicesd",
  "postgres",
  "redis-server",
  "mysqld",
  "mongod",
  "docker",
  "com.docker.backend",
  "antigravity",
  "antigravity helper",
  "agy",
  "codex",
  "claude",
  "code",
  "cursor",
  "bldy",
  "sprucefable",
  "google",
  "google chrome",
  "chrome",
  "safari",
  "firefox",
  "spotlight",
  "mds",
  "ollama",
  "launchd",
]);

const DEV_RUNTIME_HINTS =
  /\b(node|bun|deno|vite|next|nuxt|astro|svelte|remix|wrangler|webpack|parcel|esbuild|turbopack|tsx|ts-node|nodemon|python|python3|uvicorn|gunicorn|flask|django|ruby|rails|puma|go|cargo|php|artisan|java|gradle|mvn|hugo|jekyll|mkdocs|caddy|http-server|serve|expo|metro|storybook)\b/i;

const WEB_FRAMEWORK_HINTS =
  /\b(vite|next|nuxt|astro|svelte|remix|react-router|webpack|parcel|turbopack|http-server|http\.server|serve\b|hugo|eleventy|gatsby|storybook|docusaurus|jekyll|mkdocs|expo|metro|wrangler|flask|django|rails|puma|php\s+-S|live-server|browser-sync)\b/i;

const HELPER_COMMAND_EXCLUDE =
  /(--service=.*--ping|chrome-devtools-mcp|language_server|typescript-language-server|eslint_d|prettierd|playwright.*run-driver|mcp-server|\bagy\b.*\bacp\b|\bcodex\b.*app-server|--remote-debugging-port)/i;

const SPRUCEFABLE_SELF_COMMAND_RX =
  /(SpruceFable\.app\/Contents\/|\/bldy\/dist\/server\/server\/index\.js\b|\/bldy\/src\/server\/index\.ts\b|\bdist\/server\/server\/index\.js\b)/i;

function isSpruceFableServerProcess(command: string, cwd: string | null): boolean {
  if (SPRUCEFABLE_SELF_COMMAND_RX.test(command)) {
    // Allow a project that IS the SpruceFable/bldy repo itself? No, the user's own SpruceFable host server should never show a Stop button for itself.
    if (command.includes("SpruceFable.app/Contents/")) return true;
    const normalizedCwd = (cwd ?? "").toLowerCase();
    if (
      normalizedCwd.endsWith("/bldy") ||
      normalizedCwd.endsWith("/sprucefable") ||
      command.toLowerCase().includes("/bldy/") ||
      command.toLowerCase().includes("/sprucefable/")
    ) {
      return true;
    }
  }
  return false;
}

function isForeignWorkspaceCwd(cwd: string | null, canonicalRoots: string[]): boolean {
  if (!cwd) return false;
  const resolved = canonicalizePath(cwd) ?? path.resolve(cwd);
  if (isPathInside(resolved, canonicalRoots)) return false;
  const home = canonicalizePath(os.homedir()) ?? path.resolve(os.homedir());
  const tmp = canonicalizePath(os.tmpdir()) ?? path.resolve(os.tmpdir());
  // Generic neutral directories (/, /tmp, $HOME) are not foreign workspaces
  if (resolved === "/" || resolved === home || resolved === tmp || resolved === "/tmp") {
    return false;
  }
  return true;
}

function getBldyPort(): number {
  const raw = Number(process.env.SPRUCEFABLE_PORT ?? process.env.BLDY_PORT ?? 4317);
  return Number.isInteger(raw) && raw >= 1 && raw <= 65535 ? raw : 4317;
}

function canonicalizePath(p: string): string | null {
  try {
    if (!p || !fs.existsSync(p)) return null;
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function isPathInside(candidate: string | null, roots: string[]): boolean {
  if (!candidate) return false;
  const resolved = canonicalizePath(candidate) ?? path.resolve(candidate);
  for (const root of roots) {
    if (resolved === root || resolved.startsWith(root + path.sep)) {
      return true;
    }
  }
  return false;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function commandMentionsRoot(command: string, roots: string[]): boolean {
  if (!command) return false;
  for (const root of roots) {
    if (!root) continue;
    const rx = new RegExp(`(?:^|[\\s"'=:])${escapeRegExp(root)}(?:$|[\\s"'/:\\\\])`);
    if (rx.test(command)) {
      return true;
    }
  }
  return false;
}

function extractThreadLocalhostPorts(messages: Message[], bldyPort: number): Set<number> {
  const ports = new Set<number>();
  const urlRx = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})\b/gi;
  const hostPortRx = /\blocalhost:(\d{2,5})\b/gi;

  const scan = (text: string | null | undefined) => {
    if (!text) return;
    for (const rx of [urlRx, hostPortRx]) {
      rx.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rx.exec(text)) !== null) {
        const port = Number.parseInt(m[1], 10);
        if (
          Number.isInteger(port) &&
          port >= 1024 &&
          port <= 65535 &&
          port !== bldyPort &&
          !EXCLUDED_PORTS.has(port)
        ) {
          ports.add(port);
        }
      }
    }
  };

  for (const msg of messages.slice(-24)) {
    scan(msg.content);
    for (const tc of msg.toolCalls ?? []) {
      scan(tc.title);
      scan(tc.outputText);
      if (typeof tc.rawOutput === "string") scan(tc.rawOutput);
    }
  }
  return ports;
}

function inferServerName(command: string, procName: string): string {
  const lower = `${procName} ${command}`.toLowerCase();
  if (/\bvite\b/.test(lower)) return "Vite";
  if (/\bnext\b|next-server/.test(lower)) return "Next.js";
  if (/\bwrangler\b/.test(lower)) return "Wrangler";
  if (/\bastro\b/.test(lower)) return "Astro";
  if (/\bnuxt\b/.test(lower)) return "Nuxt";
  if (/\bsvelte-kit\b|\bsveltekit\b/.test(lower)) return "SvelteKit";
  if (/\bremix\b|\breact-router\b/.test(lower)) return "React Router";
  if (/\bstorybook\b/.test(lower)) return "Storybook";
  if (/\bexpo\b|\bmetro\b/.test(lower)) return "Expo";
  if (/\bwebpack\b/.test(lower)) return "Webpack";
  if (/\bparcel\b/.test(lower)) return "Parcel";
  if (/\bhugo\b/.test(lower)) return "Hugo";
  if (/\buvicorn\b|\bfastapi\b/.test(lower)) return "FastAPI";
  if (/\bflask\b/.test(lower)) return "Flask";
  if (/\bdjango\b|manage\.py\s+runserver/.test(lower)) return "Django";
  if (/http\.server/.test(lower)) return "Python HTTP";
  if (/\bhttp-server\b|\bserve\b/.test(lower)) return "Static Server";
  if (/\brails\b|\bpuma\b/.test(lower)) return "Rails";
  if (/\bbun\b/.test(lower)) return "Bun";
  if (/\bdeno\b/.test(lower)) return "Deno";
  if (/\btsx\b|\bts-node\b|\bnodemon\b|\bnode\b/.test(lower)) return "Node";
  if (/\bpython3?\b/.test(lower)) return "Python";
  if (/\bcargo\b|\brust\b/.test(lower)) return "Rust";
  if (/\bgo\b/.test(lower)) return "Go";
  if (/\bphp\b/.test(lower)) return "PHP";
  return procName ? procName.slice(0, 24) : "Server";
}

async function probeHttpWebAppHost(
  host: string,
  port: number,
  projectKind: Project["kind"]
): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (val: boolean) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const req = http.request(
      {
        host,
        port,
        path: "/",
        method: "GET",
        timeout: 350,
        headers: {
          Host: `localhost:${port}`,
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const ct = String(res.headers["content-type"] ?? "").toLowerCase();
        res.destroy();
        if (ct.includes("text/html") || ct.includes("application/xhtml+xml")) {
          finish(true);
          return;
        }
        if (status >= 300 && status < 400 && Boolean(res.headers.location)) {
          finish(true);
          return;
        }
        if (
          (projectKind === "web" || projectKind === "multi") &&
          status >= 200 &&
          status < 400 &&
          !ct.includes("application/json")
        ) {
          finish(true);
          return;
        }
        finish(false);
      }
    );

    req.on("timeout", () => {
      req.destroy();
      finish(false);
    });
    req.on("error", () => {
      finish(false);
    });
    req.end();
  });
}

async function probeHttpWebApp(
  port: number,
  command: string,
  projectKind: Project["kind"]
): Promise<boolean> {
  if (WEB_FRAMEWORK_HINTS.test(command)) {
    return true;
  }
  if (await probeHttpWebAppHost("127.0.0.1", port, projectKind)) {
    return true;
  }
  return probeHttpWebAppHost("::1", port, projectKind);
}

interface ListeningSocket {
  pid: number;
  procName: string;
  port: number;
}

async function listListeningSockets(bldyPort: number): Promise<ListeningSocket[]> {
  if (process.platform === "win32") {
    return [];
  }
  let stdout = "";
  try {
    const res = await execFileAsync(
      "lsof",
      ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fn", "-Fc"],
      { timeout: 2500, maxBuffer: 2 * 1024 * 1024 }
    );
    stdout = res.stdout;
  } catch (err: unknown) {
    const partial = (err as { stdout?: unknown } | null)?.stdout;
    stdout = typeof partial === "string" ? partial : "";
  }
  if (!stdout) return [];

  const results: ListeningSocket[] = [];
  const seen = new Set<string>();
  let currentPid: number | null = null;
  let currentCmd = "";

  for (const rawLine of stdout.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const tag = line[0];
    const val = line.slice(1);
    if (tag === "p") {
      const parsed = Number.parseInt(val, 10);
      currentPid = Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      currentCmd = "";
    } else if (tag === "c") {
      currentCmd = val.replace(/\\x([0-9a-fA-F]{2})/g, (_m, hex) =>
        String.fromCharCode(Number.parseInt(hex, 16))
      );
    } else if (tag === "n" && currentPid !== null) {
      if (currentPid === process.pid) continue;
      const portMatch = val.match(/:(\d{2,5})$/);
      if (!portMatch) continue;
      const port = Number.parseInt(portMatch[1], 10);
      if (
        !Number.isInteger(port) ||
        port < 1024 ||
        port > 65535 ||
        port === bldyPort ||
        EXCLUDED_PORTS.has(port)
      ) {
        continue;
      }
      if (EXCLUDED_BINARIES.has(currentCmd.toLowerCase())) continue;
      const key = `${currentPid}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ pid: currentPid, procName: currentCmd, port });
    }
  }
  return results;
}

interface ProcessSnapshotEntry {
  pid: number;
  ppid: number;
  pgid: number;
  stat: string;
  command: string;
  cwd: string | null;
}

async function getProcessTreeSnapshot(
  cwdPids: number[]
): Promise<Map<number, ProcessSnapshotEntry>> {
  const map = new Map<number, ProcessSnapshotEntry>();
  if (process.platform === "win32") return map;

  const uniqueCwdPids = Array.from(new Set(cwdPids));
  const pidArg = uniqueCwdPids.join(",");

  const [psOut, cwdOut] = await Promise.all([
    execFileAsync("ps", ["-axwwo", "pid=,ppid=,pgid=,stat=,command="], {
      timeout: 2000,
      maxBuffer: 4 * 1024 * 1024,
    })
      .then((r) => r.stdout)
      .catch(() => ""),
    uniqueCwdPids.length > 0
      ? execFileAsync("lsof", ["-a", "-d", "cwd", "-Fn", "-p", pidArg], {
          timeout: 2000,
          maxBuffer: 1024 * 1024,
        })
          .then((r) => r.stdout)
          .catch((err: unknown) => {
            const partial = (err as { stdout?: unknown } | null)?.stdout;
            return typeof partial === "string" ? partial : "";
          })
      : Promise.resolve(""),
  ]);

  for (const rawLine of psOut.split("\n")) {
    const m = rawLine.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
    if (!m) continue;
    const pid = Number.parseInt(m[1], 10);
    const ppid = Number.parseInt(m[2], 10);
    const pgid = Number.parseInt(m[3], 10);
    const stat = m[4];
    const command = m[5].trim();
    if (Number.isInteger(pid)) {
      map.set(pid, { pid, ppid, pgid, stat, command, cwd: null });
    }
  }

  let curPid: number | null = null;
  for (const rawLine of cwdOut.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line[0] === "p") {
      const parsed = Number.parseInt(line.slice(1), 10);
      curPid = Number.isInteger(parsed) ? parsed : null;
    } else if (line[0] === "n" && curPid !== null) {
      const entry = map.get(curPid);
      if (entry) {
        entry.cwd = line.slice(1);
      }
    }
  }

  return map;
}

function findAncestorTerminalRunId(
  startPid: number,
  snapshot: Map<number, ProcessSnapshotEntry>,
  terminalPidToRunId: Map<number, string>
): string | null {
  let cur: number | undefined = startPid;
  const visited = new Set<number>();
  for (let hop = 0; hop < 8 && cur && cur > 1 && !visited.has(cur); hop++) {
    visited.add(cur);
    const hit = terminalPidToRunId.get(cur);
    if (hit) return hit;
    cur = snapshot.get(cur)?.ppid;
  }
  return null;
}

function collectDescendantPids(
  rootPid: number,
  snapshot: Map<number, ProcessSnapshotEntry>
): number[] {
  const childrenByParent = new Map<number, number[]>();
  for (const entry of snapshot.values()) {
    const list = childrenByParent.get(entry.ppid) ?? [];
    list.push(entry.pid);
    childrenByParent.set(entry.ppid, list);
  }
  const out: number[] = [];
  const queue: number[] = [rootPid];
  const seen = new Set<number>([rootPid]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    out.push(cur);
    for (const child of childrenByParent.get(cur) ?? []) {
      if (!seen.has(child) && child > 1 && child !== process.pid) {
        seen.add(child);
        queue.push(child);
      }
    }
  }
  // Signal children before parents when terminating
  return out.reverse();
}

export async function listProjectRunningServers(params: {
  project: Project;
  thread?: Thread | null;
  messages?: Message[];
  terminalService?: LocalTerminalService;
}): Promise<RunningServerItem[]> {
  const { project, thread = null, messages = [], terminalService } = params;
  const bldyPort = getBldyPort();

  const rawRoots = [
    ...(thread?.worktreePath ? [thread.worktreePath] : []),
    ...(project.folders && project.folders.length > 0 ? project.folders : [project.path]),
  ];
  const canonicalRoots = Array.from(
    new Set(rawRoots.map((r) => canonicalizePath(r)).filter((r): r is string => Boolean(r)))
  );
  if (canonicalRoots.length === 0) return [];

  const threadPorts = extractThreadLocalhostPorts(messages, bldyPort);
  const activeTerminalRuns = terminalService?.getActiveRunsForProject(project.id) ?? [];
  const terminalPidToRunId = new Map<number, string>();
  for (const run of activeTerminalRuns) {
    if (run.pid) terminalPidToRunId.set(run.pid, run.runId);
  }

  const sockets = await listListeningSockets(bldyPort);
  if (sockets.length === 0) return [];

  const metaMap = await getProcessTreeSnapshot(sockets.map((s) => s.pid));

  const matched: Array<{
    pid: number;
    port: number;
    procName: string;
    command: string;
    cwd: string | null;
    source: RunningServerItem["source"];
    terminalRunId: string | null;
  }> = [];
  const seenPorts = new Set<number>();

  for (const sock of sockets) {
    if (seenPorts.has(sock.port)) continue;
    const meta = metaMap.get(sock.pid);
    if (!meta) continue;
    if (meta.stat.startsWith("Z")) continue;
    if (HELPER_COMMAND_EXCLUDE.test(meta.command)) continue;
    if (isSpruceFableServerProcess(meta.command, meta.cwd)) continue;

    const termRunId = findAncestorTerminalRunId(sock.pid, metaMap, terminalPidToRunId);
    const inWorkspace =
      isPathInside(meta.cwd, canonicalRoots) || commandMentionsRoot(meta.command, canonicalRoots);
    const matchesThreadPort =
      threadPorts.has(sock.port) &&
      DEV_RUNTIME_HINTS.test(`${sock.procName} ${meta.command}`) &&
      !isForeignWorkspaceCwd(meta.cwd, canonicalRoots);

    if (!inWorkspace && !termRunId && !matchesThreadPort) {
      continue;
    }

    seenPorts.add(sock.port);
    const source: RunningServerItem["source"] = termRunId
      ? "terminal"
      : threadPorts.has(sock.port)
        ? "thread"
        : "workspace";

    matched.push({
      pid: sock.pid,
      port: sock.port,
      procName: sock.procName,
      command: meta.command,
      cwd: meta.cwd,
      source,
      terminalRunId: termRunId,
    });
  }

  const items = await Promise.all(
    matched.map(async (entry): Promise<RunningServerItem> => {
      const isWebApp = await probeHttpWebApp(entry.port, entry.command, project.kind);
      return {
        id: `${entry.pid}:${entry.port}`,
        pid: entry.pid,
        port: entry.port,
        url: `http://localhost:${entry.port}`,
        name: inferServerName(entry.command, entry.procName),
        command: entry.command.slice(0, 320),
        cwd: entry.cwd,
        isWebApp,
        source: entry.source,
        terminalRunId: entry.terminalRunId,
      };
    })
  );

  // Show thread-referenced and web app servers first, then sort by port ascending
  return items.sort((a, b) => {
    if (a.source === "thread" && b.source !== "thread") return -1;
    if (b.source === "thread" && a.source !== "thread") return 1;
    if (a.isWebApp !== b.isWebApp) return a.isWebApp ? -1 : 1;
    return a.port - b.port;
  });
}

async function isProcessRunningNonZombie(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== "EPERM") return false;
  }
  if (process.platform === "win32") return true;
  try {
    const { stdout } = await execFileAsync("ps", ["-o", "stat=", "-p", String(pid)], {
      timeout: 800,
    });
    const st = stdout.trim();
    return Boolean(st) && !st.startsWith("Z");
  } catch {
    return false;
  }
}

export async function stopProjectRunningServer(params: {
  project: Project;
  thread?: Thread | null;
  messages?: Message[];
  terminalService?: LocalTerminalService;
  pid: number;
  terminalRunId?: string | null;
}): Promise<{ stopped: boolean; servers: RunningServerItem[] }> {
  const { project, thread, messages, terminalService, pid, terminalRunId } = params;
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) {
    throw new Error("Invalid server process ID.");
  }

  // Strictly verify the requested PID currently belongs to this project/thread before signalling
  const verified = await listProjectRunningServers({
    project,
    thread,
    messages,
    terminalService,
  });
  const target = verified.find(
    (s) => s.pid === pid || (terminalRunId && s.terminalRunId === terminalRunId)
  );
  if (!target) {
    return { stopped: false, servers: verified };
  }

  // Never kill a process matched solely by a port mentioned in chat prose unless its CWD/command is verified inside this project or owned by our terminal service
  const roots = [
    ...(project.folders.length > 0 ? project.folders : [project.path]),
    ...(thread?.worktreePath ? [thread.worktreePath] : []),
  ];
  const canonicalRoots = roots
    .map((r) => canonicalizePath(r))
    .filter((r): r is string => Boolean(r));
  const verifiedOwnership =
    Boolean(target.terminalRunId) ||
    isPathInside(target.cwd, canonicalRoots) ||
    commandMentionsRoot(target.command, canonicalRoots);
  if (!verifiedOwnership) {
    throw new Error(
      `Refused to stop ${target.name} on :${target.port} because its process directory is outside this project.`
    );
  }

  if (target.terminalRunId && terminalService) {
    terminalService.stopRun(target.terminalRunId);
  }

  const treeSnapshot = await getProcessTreeSnapshot([target.pid]);
  const selfPgid = treeSnapshot.get(process.pid)?.pgid ?? null;
  const targetEntry = treeSnapshot.get(target.pid);
  const expectedCmdPrefix = target.command.slice(0, 64);
  if (!targetEntry || (expectedCmdPrefix && !targetEntry.command.startsWith(expectedCmdPrefix))) {
    const remaining = await listProjectRunningServers({
      project,
      thread,
      messages,
      terminalService,
    });
    return { stopped: false, servers: remaining };
  }
  const safeProcessGroupKill = Boolean(
    process.platform !== "win32" &&
      targetEntry.pgid === target.pid &&
      targetEntry.pgid > 1 &&
      selfPgid !== null &&
      targetEntry.pgid !== selfPgid
  );
  const descendantPids = collectDescendantPids(target.pid, treeSnapshot);

  const signalTree = (targetPid: number, sig: NodeJS.Signals, pids: number[], usePgid: boolean) => {
    if (usePgid) {
      try {
        process.kill(-targetPid, sig);
      } catch {
        // Continue to verified descendant list below
      }
    }
    for (const p of pids) {
      try {
        process.kill(p, sig);
      } catch {
        // ignore already exited / ESRCH
      }
    }
  };

  if (await isProcessRunningNonZombie(target.pid)) {
    signalTree(target.pid, "SIGTERM", descendantPids, safeProcessGroupKill);

    const deadline = Date.now() + 1400;
    while (Date.now() < deadline && (await isProcessRunningNonZombie(target.pid))) {
      await new Promise((r) => setTimeout(r, 120));
    }

    if (await isProcessRunningNonZombie(target.pid)) {
      const freshSnap = await getProcessTreeSnapshot([target.pid]);
      const freshTarget = freshSnap.get(target.pid);
      if (
        freshTarget &&
        !freshTarget.stat.startsWith("Z") &&
        (!expectedCmdPrefix || freshTarget.command.startsWith(expectedCmdPrefix))
      ) {
        const freshSelfPgid = freshSnap.get(process.pid)?.pgid ?? selfPgid;
        const freshSafePgid = Boolean(
          process.platform !== "win32" &&
            freshTarget.pgid === target.pid &&
            freshTarget.pgid > 1 &&
            freshSelfPgid !== null &&
            freshTarget.pgid !== freshSelfPgid
        );
        const freshDescendants = collectDescendantPids(target.pid, freshSnap);
        signalTree(target.pid, "SIGKILL", freshDescendants, freshSafePgid);
        await new Promise((r) => setTimeout(r, 150));
      }
    }
  }

  const remaining = await listProjectRunningServers({
    project,
    thread,
    messages,
    terminalService,
  });
  return { stopped: true, servers: remaining };
}

export async function openLocalServerInChrome(rawUrl: string): Promise<{ browser: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid server URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP/HTTPS local server URLs can be opened.");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1" && host !== "[::1]") {
    throw new Error("Only localhost server URLs can be opened from this action.");
  }

  const safeUrl = parsed.toString();

  if (process.platform === "darwin") {
    const chromePaths = [
      "/Applications/Google Chrome.app",
      path.join(os.homedir(), "Applications", "Google Chrome.app"),
    ];
    const hasChrome = chromePaths.some((p) => fs.existsSync(p));
    if (hasChrome) {
      await execFileAsync("open", ["-a", "Google Chrome", safeUrl], { timeout: 5000 });
      return { browser: "Google Chrome" };
    }
    await execFileAsync("open", [safeUrl], { timeout: 5000 });
    return { browser: "Default Browser" };
  }

  if (process.platform === "win32") {
    await execFileAsync(
      "powershell",
      ["-NoProfile", "-Command", "Start-Process", "-FilePath", safeUrl],
      { timeout: 5000 }
    );
    return { browser: "Browser" };
  }

  try {
    await execFileAsync("google-chrome", [safeUrl], { timeout: 5000 });
    return { browser: "Google Chrome" };
  } catch {
    await execFileAsync("xdg-open", [safeUrl], { timeout: 5000 });
    return { browser: "Default Browser" };
  }
}
