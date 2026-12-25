import { ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import type {
  PlaywrightProjectStatus,
  ProjectScriptItem,
  TerminalRunSnapshot,
} from "../shared/types.js";
import type { WsHub } from "./wsHub.js";

interface ActiveTerminalRun {
  runId: string;
  projectId: string;
  command: string;
  proc: ChildProcess;
  killTimer: NodeJS.Timeout | null;
  flushTimer: NodeJS.Timeout | null;
  pendingStdout: string;
  pendingStderr: string;
  stopping: boolean;
}

const MAX_RUNS_PER_PROJECT = 20;
const MAX_CONCURRENT_RUNS_GLOBAL = 12;
const MAX_CONCURRENT_RUNS_PER_PROJECT = 6;
const MAX_SNAPSHOT_OUTPUT_CHARS = 180_000;
const MAX_PENDING_STREAM_CHARS = 64_000;
const FLUSH_INTERVAL_MS = 50;
const POSIX_SHELLS = new Set(["zsh", "bash", "sh", "dash", "ksh"]);

function shellQuoteArg(arg: string): string {
  if (/^[a-zA-Z0-9._:@/+=-]+$/.test(arg)) return arg;
  if (process.platform === "win32") {
    // Strip control chars and escape cmd.exe metacharacters and %VAR% expansions safely
    const safe = arg.replace(/[\r\n\0]/g, "").replace(/%/g, "%%").replace(/"/g, '""');
    return `"${safe}"`;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export class LocalTerminalService {
  private activeRuns = new Map<string, ActiveTerminalRun>();
  private historyByProject = new Map<string, TerminalRunSnapshot[]>();

  constructor(private readonly wsHub: WsHub) {}

  public listRuns(projectId: string): TerminalRunSnapshot[] {
    return (this.historyByProject.get(projectId) ?? []).map((r) => ({ ...r }));
  }

  public getActiveRunsForProject(
    projectId: string
  ): Array<{ runId: string; pid: number | null; command: string }> {
    const out: Array<{ runId: string; pid: number | null; command: string }> = [];
    for (const run of this.activeRuns.values()) {
      if (run.projectId === projectId) {
        out.push({
          runId: run.runId,
          pid: run.proc.pid ?? null,
          command: run.command,
        });
      }
    }
    return out;
  }

  public clearRuns(projectId: string): void {
    const existing = this.historyByProject.get(projectId) ?? [];
    // Keep any currently running processes visible so the user can still stop them
    const stillRunning = existing.filter((r) => r.running);
    if (stillRunning.length > 0) {
      this.historyByProject.set(projectId, stillRunning);
    } else {
      this.historyByProject.delete(projectId);
    }
  }

  public runCommand(
    projectId: string,
    cwd: string,
    command: string,
    opts?: {
      timeoutMs?: number;
      onFinished?: (res: {
        exitCode: number;
        signal: string | null;
        output: string;
        stopped: boolean;
        errorMessage?: string;
      }) => void;
    }
  ): { runId: string } {
    const cleanCmd = command.trim();
    if (!cleanCmd) {
      throw new Error("Command cannot be empty.");
    }
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
      throw new Error(`Project directory does not exist: ${cwd}`);
    }
    if (this.activeRuns.size >= MAX_CONCURRENT_RUNS_GLOBAL) {
      throw new Error("Too many terminal commands are running simultaneously. Stop one before starting another.");
    }
    let projectActiveCount = 0;
    for (const r of this.activeRuns.values()) {
      if (r.projectId === projectId) projectActiveCount++;
    }
    if (projectActiveCount >= MAX_CONCURRENT_RUNS_PER_PROJECT) {
      throw new Error("Too many terminal commands are active in this project. Stop an existing run first.");
    }

    const runId = crypto.randomUUID();
    const { shell, shellArgs, spawnExtra } = resolveShellCommand(cleanCmd);

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      FORCE_COLOR: "0",
      NO_COLOR: "1",
    };
    // Avoid breaking Playwright reuseExistingServer, pnpm install, or CRA/Vite warnings-as-errors
    if (!process.env.CI) {
      delete env.CI;
    }

    const proc = spawn(shell, shellArgs, {
      cwd,
      env,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      ...spawnExtra,
    });

    const snapshot: TerminalRunSnapshot = {
      runId,
      projectId,
      command: cleanCmd,
      running: true,
      exitCode: null,
      signal: null,
      output: "",
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    const projectHistory = this.historyByProject.get(projectId) ?? [];
    projectHistory.push(snapshot);
    while (projectHistory.length > MAX_RUNS_PER_PROJECT) {
      const oldestFinishedIdx = projectHistory.findIndex((r) => !r.running);
      if (oldestFinishedIdx === -1) break;
      projectHistory.splice(oldestFinishedIdx, 1);
    }
    this.historyByProject.set(projectId, projectHistory);

    const run: ActiveTerminalRun = {
      runId,
      projectId,
      command: cleanCmd,
      proc,
      killTimer: null,
      flushTimer: null,
      pendingStdout: "",
      pendingStderr: "",
      stopping: false,
    };
    this.activeRuns.set(runId, run);

    const stdoutDecoder = new StringDecoder("utf8");
    const stderrDecoder = new StringDecoder("utf8");

    const flushPending = () => {
      if (run.flushTimer) {
        clearTimeout(run.flushTimer);
        run.flushTimer = null;
      }
      if (run.pendingStdout) {
        const chunk = run.pendingStdout;
        run.pendingStdout = "";
        appendSnapshotOutput(snapshot, chunk);
        this.wsHub.broadcast({
          type: "terminal.event",
          event: {
            runId,
            projectId,
            command: cleanCmd,
            stream: "stdout",
            chunk,
          },
        });
      }
      if (run.pendingStderr) {
        const chunk = run.pendingStderr;
        run.pendingStderr = "";
        appendSnapshotOutput(snapshot, chunk);
        this.wsHub.broadcast({
          type: "terminal.event",
          event: {
            runId,
            projectId,
            command: cleanCmd,
            stream: "stderr",
            chunk,
          },
        });
      }
    };

    const enqueueChunk = (stream: "stdout" | "stderr", rawText: string) => {
      if (!rawText) return;
      const cleaned = cleanTerminalText(rawText);
      if (!cleaned) return;
      if (stream === "stdout") {
        run.pendingStdout = (run.pendingStdout + cleaned).slice(-MAX_PENDING_STREAM_CHARS);
      } else {
        run.pendingStderr = (run.pendingStderr + cleaned).slice(-MAX_PENDING_STREAM_CHARS);
      }
      if (!run.flushTimer) {
        run.flushTimer = setTimeout(flushPending, FLUSH_INTERVAL_MS);
      }
    };

    proc.stdout?.on("data", (buf: Buffer) => {
      enqueueChunk("stdout", stdoutDecoder.write(buf));
    });

    proc.stderr?.on("data", (buf: Buffer) => {
      enqueueChunk("stderr", stderrDecoder.write(buf));
    });

    let finalized = false;
    let timedOut = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    if (opts?.timeoutMs && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        if (finalized) return;
        timedOut = true;
        enqueueChunk(
          "stderr",
          `\nCommand timed out after ${Math.round(opts.timeoutMs! / 1000)}s.\n`
        );
        this.stopRun(runId);
      }, opts.timeoutMs);
    }

    const finalize = (exitCode: number, signal: string | null, errMessage?: string) => {
      if (finalized) return;
      finalized = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      enqueueChunk("stdout", stdoutDecoder.end());
      enqueueChunk("stderr", stderrDecoder.end());
      if (errMessage) {
        enqueueChunk("stderr", `\nFailed to start command: ${errMessage}\n`);
      }
      flushPending();
      if (run.killTimer) {
        clearTimeout(run.killTimer);
        run.killTimer = null;
      }
      this.activeRuns.delete(runId);
      snapshot.running = false;
      snapshot.exitCode = timedOut ? 124 : exitCode;
      snapshot.signal = signal;
      snapshot.finishedAt = new Date().toISOString();
      this.wsHub.broadcast({
        type: "terminal.event",
        event: {
          runId,
          projectId,
          command: cleanCmd,
          done: true,
          exitCode: snapshot.exitCode,
          signal,
        },
      });
      try {
        opts?.onFinished?.({
          exitCode: snapshot.exitCode,
          signal,
          output: snapshot.output,
          stopped: run.stopping && !timedOut,
          errorMessage: timedOut
            ? `Command timed out after ${Math.round((opts?.timeoutMs ?? 0) / 1000)}s.`
            : errMessage,
        });
      } catch {
        // ignore listener errors
      }
    };

    proc.on("error", (err) => {
      finalize(1, null, err.message);
    });

    proc.on("close", (code, signal) => {
      const resolvedExitCode =
        typeof code === "number"
          ? code
          : signal
            ? mapSignalToExitCode(signal)
            : run.stopping
              ? 143
              : 1;
      finalize(resolvedExitCode, signal ?? null);
    });

    return { runId };
  }

  public stopRun(runId: string): boolean {
    const run = this.activeRuns.get(runId);
    if (!run) return false;
    const wasStopping = run.stopping;
    run.stopping = true;
    const pid = run.proc.pid;

    if (process.platform === "win32" && pid) {
      try {
        const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
        killer.on("error", () => {
          try {
            run.proc.kill();
          } catch {
            // ignore
          }
        });
      } catch {
        try {
          run.proc.kill();
        } catch {
          // ignore
        }
      }
      return true;
    }

    const sendSignal = (sig: NodeJS.Signals) => {
      try {
        if (pid) {
          process.kill(-pid, sig);
        } else {
          run.proc.kill(sig);
        }
      } catch {
        try {
          run.proc.kill(sig);
        } catch {
          // ignore
        }
      }
    };

    // Escalate signal on repeated stop clicks: SIGINT -> SIGTERM -> SIGKILL
    const firstSignal: NodeJS.Signals = wasStopping ? "SIGTERM" : "SIGINT";
    sendSignal(firstSignal);

    if (!run.killTimer) {
      run.killTimer = setTimeout(() => {
        if (!this.activeRuns.has(runId)) return;
        sendSignal("SIGTERM");
        run.killTimer = setTimeout(() => {
          if (!this.activeRuns.has(runId)) return;
          sendSignal("SIGKILL");
        }, 2000);
        run.killTimer.unref();
      }, 1500);
      run.killTimer.unref();
    } else if (firstSignal === "SIGTERM") {
      // User pressed stop a second time while already stopping: expedite SIGKILL if needed
      clearTimeout(run.killTimer);
      run.killTimer = setTimeout(() => {
        if (!this.activeRuns.has(runId)) return;
        sendSignal("SIGKILL");
      }, 800);
      run.killTimer.unref();
    }
    return true;
  }

  public stopProjectRuns(projectId: string): void {
    for (const run of Array.from(this.activeRuns.values())) {
      if (run.projectId === projectId) {
        this.stopRun(run.runId);
      }
    }
    this.historyByProject.delete(projectId);
  }

  public async shutdown(): Promise<void> {
    const runs = Array.from(this.activeRuns.values());
    if (runs.length === 0) return;
    for (const run of runs) {
      run.stopping = true;
      const pid = run.proc.pid;
      if (process.platform === "win32" && pid) {
        try {
          const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
            stdio: "ignore",
            windowsHide: true,
          });
          killer.on("error", () => {
            try {
              run.proc.kill();
            } catch {
              // ignore
            }
          });
        } catch {
          try {
            run.proc.kill();
          } catch {
            // ignore
          }
        }
      } else {
        try {
          if (pid) process.kill(-pid, "SIGTERM");
          else run.proc.kill("SIGTERM");
        } catch {
          try {
            run.proc.kill("SIGTERM");
          } catch {
            // ignore
          }
        }
      }
    }
    // Give process groups a brief grace period to exit cleanly, then force SIGKILL
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (this.activeRuns.size === 0) {
          clearInterval(check);
          clearTimeout(forceTimer);
          resolve();
        }
      }, 60);
      const forceTimer = setTimeout(() => {
        clearInterval(check);
        for (const run of Array.from(this.activeRuns.values())) {
          const pid = run.proc.pid;
          if (process.platform !== "win32") {
            try {
              if (pid) process.kill(-pid, "SIGKILL");
              else run.proc.kill("SIGKILL");
            } catch {
              // ignore
            }
          }
        }
        resolve();
      }, 750);
    });
  }
}

export function detectPackageManager(projectRoot: string): "npm" | "pnpm" | "yarn" | "bun" {
  if (fs.existsSync(path.join(projectRoot, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(projectRoot, "yarn.lock"))) return "yarn";
  if (
    fs.existsSync(path.join(projectRoot, "bun.lock")) ||
    fs.existsSync(path.join(projectRoot, "bun.lockb"))
  ) {
    return "bun";
  }
  return "npm";
}

export function inspectProjectScripts(projectRoot: string): {
  packageManager: "npm" | "pnpm" | "yarn" | "bun";
  scripts: ProjectScriptItem[];
} {
  const root = path.resolve(projectRoot);
  const packageManager = detectPackageManager(root);
  const pkgPath = path.join(root, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return { packageManager, scripts: [] };
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const rawScripts = pkg.scripts ?? {};
    const priorityOrder = [
      "dev",
      "start",
      "build",
      "typecheck",
      "test",
      "test:e2e",
      "e2e",
      "lint",
      "check",
    ];
    const entries = Object.entries(rawScripts)
      .filter(([, cmd]) => typeof cmd === "string" && cmd.trim().length > 0)
      .sort(([a], [b]) => {
        const ia = priorityOrder.indexOf(a);
        const ib = priorityOrder.indexOf(b);
        if (ia !== -1 || ib !== -1) {
          return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        }
        return a.localeCompare(b);
      })
      .slice(0, 12);

    const runPrefix =
      packageManager === "pnpm"
        ? "pnpm run"
        : packageManager === "yarn"
          ? "yarn"
          : packageManager === "bun"
            ? "bun run"
            : "npm run";

    return {
      packageManager,
      scripts: entries.map(([name, command]) => ({
        name,
        command,
        runnerCommand: `${runPrefix} ${shellQuoteArg(name)}`,
      })),
    };
  } catch {
    return { packageManager, scripts: [] };
  }
}

export function inspectPlaywrightStatus(projectRoot: string): PlaywrightProjectStatus {
  const root = path.resolve(projectRoot);
  if (!fs.existsSync(root)) {
    return {
      hasConfig: false,
      hasDependency: false,
      testFiles: [],
      configFile: null,
      configDir: null,
      packageManager: "npm",
    };
  }

  const packageManager = detectPackageManager(root);
  const configCandidates = [
    "playwright.config.ts",
    "playwright.config.mts",
    "playwright.config.cts",
    "playwright.config.js",
    "playwright.config.mjs",
    "playwright.config.cjs",
  ];

  // Check project root first, then common monorepo subdirectories
  const candidateDirs: string[] = [root];
  for (const sub of ["e2e", "web", "frontend", "client", "app"]) {
    const full = path.join(root, sub);
    if (fs.existsSync(full) && safeIsDir(full)) candidateDirs.push(full);
  }
  for (const workspaceParent of ["apps", "packages"]) {
    const parentFull = path.join(root, workspaceParent);
    if (!fs.existsSync(parentFull) || !safeIsDir(parentFull)) continue;
    try {
      for (const entry of fs.readdirSync(parentFull, { withFileTypes: true }).slice(0, 12)) {
        if (entry.isDirectory() && !entry.name.startsWith(".")) {
          candidateDirs.push(path.join(parentFull, entry.name));
        }
      }
    } catch {
      // ignore
    }
  }

  let configFile: string | null = null;
  let configDir: string | null = null;
  let hasDependency = false;

  for (const dir of candidateDirs) {
    if (!configFile) {
      const found = configCandidates.find((c) => fs.existsSync(path.join(dir, c)));
      if (found) {
        const relDir = path.relative(root, dir);
        configFile = relDir ? path.join(relDir, found) : found;
        configDir = relDir || null;
      }
    }
    if (!hasDependency) {
      const pkgPath = path.join(dir, "package.json");
      if (fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
            dependencies?: Record<string, string>;
            devDependencies?: Record<string, string>;
          };
          const deps = { ...pkg.dependencies, ...pkg.devDependencies };
          hasDependency = Boolean(deps["@playwright/test"] || deps["playwright"]);
        } catch {
          // ignore
        }
      }
    }
  }

  const testFiles: string[] = [];
  const scanRoot = configDir ? path.join(root, configDir) : root;
  const searchDirs = ["e2e", "tests-e2e", "playwright", "tests"];
  // Only scan src/ for *.spec.* files when Playwright is actually installed or configured,
  // avoiding false positives on Vitest/Jest unit tests.
  if (configFile || hasDependency) {
    searchDirs.push("src");
  }
  for (const dirName of searchDirs) {
    const start = path.join(scanRoot, dirName);
    if (!fs.existsSync(start) || !safeIsDir(start)) continue;
    collectSpecFiles(root, start, testFiles, 0);
  }

  return {
    hasConfig: Boolean(configFile),
    hasDependency,
    configFile,
    configDir,
    packageManager,
    testFiles: Array.from(new Set(testFiles)).slice(0, 40),
  };
}

function collectSpecFiles(root: string, dir: string, out: string[], depth: number): void {
  if (depth > 4 || out.length >= 40) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      collectSpecFiles(root, full, out, depth + 1);
    } else if (/\.(spec|e2e)\.(ts|tsx|mts|cts|js|mjs|cjs)$/i.test(e.name)) {
      out.push(path.relative(root, full));
    }
  }
}

function safeIsDir(p: string): boolean {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

function resolveShellCommand(cleanCmd: string): {
  shell: string;
  shellArgs: string[];
  spawnExtra: { windowsVerbatimArguments?: boolean; windowsHide?: boolean };
} {
  if (process.platform === "win32") {
    return {
      shell: process.env.COMSPEC || "cmd.exe",
      shellArgs: ["/d", "/s", "/c", `"${cleanCmd}"`],
      spawnExtra: { windowsVerbatimArguments: true, windowsHide: true },
    };
  }
  const envShell = process.env.SHELL || "";
  const baseName = path.basename(envShell).toLowerCase();
  if (envShell && POSIX_SHELLS.has(baseName) && fs.existsSync(envShell)) {
    return {
      shell: envShell,
      shellArgs: ["-lc", cleanCmd],
      spawnExtra: {},
    };
  }
  const fallbackShell = fs.existsSync("/bin/zsh")
    ? "/bin/zsh"
    : fs.existsSync("/bin/bash")
      ? "/bin/bash"
      : "/bin/sh";
  return {
    shell: fallbackShell,
    shellArgs: fallbackShell === "/bin/sh" ? ["-c", cleanCmd] : ["-lc", cleanCmd],
    spawnExtra: {},
  };
}

function mapSignalToExitCode(signal: NodeJS.Signals): number {
  switch (signal) {
    case "SIGINT":
      return 130;
    case "SIGTERM":
      return 143;
    case "SIGKILL":
      return 137;
    case "SIGHUP":
      return 129;
    default:
      return 1;
  }
}

function appendSnapshotOutput(snapshot: TerminalRunSnapshot, chunk: string): void {
  const combined = snapshot.output + chunk;
  if (combined.length > MAX_SNAPSHOT_OUTPUT_CHARS) {
    snapshot.output = combined.slice(-MAX_SNAPSHOT_OUTPUT_CHARS);
  } else {
    snapshot.output = combined;
  }
}

export function cleanTerminalText(input: string): string {
  // Strip CSI (including private DEC modes like ?25l, ?2026h), OSC (hyperlinks/titles), and single ESC sequences
  // eslint-disable-next-line no-control-regex
  const noAnsi = input
    // eslint-disable-next-line no-control-regex
    .replace(/\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1B[()*+][A-Za-z0-9]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1B[@-Z\\-_]/g, "")
    .replace(/\r\n/g, "\n");

  // Collapse carriage-return progress spinner overwrites onto the latest frame per line
  if (!noAnsi.includes("\r")) return noAnsi;
  return noAnsi
    .split("\n")
    .map((line) => {
      if (!line.includes("\r")) return line;
      const parts = line.split("\r").filter((p) => p.length > 0);
      return parts.length > 0 ? parts[parts.length - 1] : "";
    })
    .join("\n");
}
