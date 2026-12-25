import { developerMode } from "./developerMode.js";
import { XQueue } from "./xSchedule.js";
import { spruceRouter } from "./routes/spruce.js";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { cleanupOrphanedAttachments } from "./attachments.js";
import { AutomationService } from "./automationService.js";
import { getAppDataDir, HarnessDb } from "./db.js";
import { ForumEngine } from "./experts/forumEngine.js";
import { ExpertStore } from "./experts/store.js";
import { ProjectHandoffService } from "./handoffService.js";
import { McpService } from "./mcpService.js";
import { QaUatJobService } from "./qaUatJobService.js";
import { AntigravityProvider } from "./providers/antigravity.js";
import { CodexProvider } from "./providers/codex.js";
import { ProviderRegistry } from "./providers/registry.js";
import { createAnalyticsRouter } from "./routes/analytics.js";
import { createProvidersRouter } from "./routes/antigravity.js";
import { createAutomationsRouter } from "./routes/automations.js";
import { createExpertsRouter } from "./routes/experts.js";
import { createForumRouter } from "./routes/forum.js";
import { createMcpRouter } from "./routes/mcp.js";
import { createMenuBarRouter } from "./routes/menubar.js";
import { createMediaRouter } from "./routes/media.js";
import { createProjectsRouter } from "./routes/projects.js";
import { createTerminalRouter } from "./routes/terminal.js";
import {
  abortActiveThreadRun,
  abortAllActiveThreadRuns,
  createThreadsRouter,
  getActiveRunMessageFor,
} from "./routes/threads.js";
import { LocalTerminalService } from "./terminalService.js";
import { LocalVoiceService } from "./voiceService.js";
import { WsHub } from "./wsHub.js";

const CRASH_LOG_PATH = path.join(getAppDataDir(), "crash.log");
const MAX_CRASH_LOG_BYTES = 2 * 1024 * 1024;
const clientErrorWindowMs = 60_000;
const clientErrorTimestamps: number[] = [];

function appendCrashLog(source: string, detail: string): void {
  try {
    fs.mkdirSync(path.dirname(CRASH_LOG_PATH), { recursive: true, mode: 0o700 });
    try {
      const st = fs.statSync(CRASH_LOG_PATH);
      if (st.size > MAX_CRASH_LOG_BYTES) {
        fs.truncateSync(CRASH_LOG_PATH, 0);
      }
    } catch {
      // file does not exist yet
    }
    const entry = `[${new Date().toISOString()}] [${source}] ${detail.slice(0, 4000)}\n`;
    fs.appendFileSync(CRASH_LOG_PATH, entry, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Never throw from crash logger
  }
}

process.on("unhandledRejection", (reason) => {
  const detail =
    reason instanceof Error ? `${reason.message}\n${reason.stack ?? ""}` : String(reason);
  console.error("[sprucefable] Unhandled promise rejection:", detail);
  appendCrashLog("server.unhandledRejection", detail);
});

process.on("uncaughtException", (err) => {
  const detail = `${err.message}\n${err.stack ?? ""}`;
  console.error("[sprucefable] Uncaught exception:", detail);
  appendCrashLog("server.uncaughtException", detail);
});

const HOST = "127.0.0.1";
const rawPort = Number(process.env.SPRUCEFABLE_PORT ?? process.env.BLDY_PORT ?? 4317);
const PORT = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 4317;

const ALLOWED_ORIGINS = new Set(
  process.env.NODE_ENV === "production"
    ? [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`, `http://[::1]:${PORT}`]
    : [
        `http://127.0.0.1:${PORT}`,
        `http://localhost:${PORT}`,
        `http://[::1]:${PORT}`,
        "http://127.0.0.1:4318",
        "http://localhost:4318",
        "http://[::1]:4318",
      ]
);

const db = new HarnessDb();
const expertStore = new ExpertStore(db);
const savedAgyBinary = db.getSetting("antigravity_binary_path");
const savedCodexBinary = db.getSetting("codex_binary_path");
const antigravityProvider = new AntigravityProvider(savedAgyBinary);
const codexProvider = new CodexProvider(savedCodexBinary);
const providers = new ProviderRegistry(db, [antigravityProvider, codexProvider], "antigravity");
const activeProviderProxy = providers.asActiveProxy();

const SERVER_PID_PATH = path.join(getAppDataDir(), "server.pid");
let ownsServerPidFile = false;

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

function hasOtherRunningServer(): boolean {
  try {
    const raw = fs.readFileSync(SERVER_PID_PATH, "utf8").trim();
    const pid = Number.parseInt(raw, 10);
    if (Number.isInteger(pid) && pid !== process.pid && isProcessAlive(pid)) {
      return true;
    }
  } catch {
    // No existing pid file
  }
  return false;
}

const anotherServerActive =
  process.env.SPRUCEFABLE_SKIP_CRASH_RECOVERY === "1" || hasOtherRunningServer();
if (!anotherServerActive) {
  try {
    fs.writeFileSync(SERVER_PID_PATH, `${process.pid}\n`, { encoding: "utf8", mode: 0o600 });
    ownsServerPidFile = true;
  } catch {
    // Non-fatal if pid file cannot be written
  }
  // Reset any stale is_running flags and stuck streaming messages left behind by a prior hard crash
  for (const t of db.listThreads(undefined, true)) {
    if (t.isRunning) {
      db.updateThread(t.id, { isRunning: false });
    }
  }
  db.recoverInterruptedMessages();
  for (const ft of db.listForumTopics()) {
    if (ft.isRunning) {
      db.updateForumTopic(ft.id, {
        isRunning: false,
        status: ft.consensus ? "aligned" : "open",
      });
    }
  }
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "4mb" }));

const ALLOWED_HOSTS = new Set([
  `127.0.0.1:${PORT}`,
  `localhost:${PORT}`,
  `[::1]:${PORT}`,
  "127.0.0.1",
  "localhost",
  "[::1]",
]);

// Local-only host, origin, and clickjacking guard
app.use((req, res, next) => {
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  const host = String(req.headers.host ?? "").toLowerCase();
  if (!host || !ALLOWED_HOSTS.has(host)) {
    res.status(403).json({ error: "Invalid or missing Host header for local-only server." });
    return;
  }
  const origin = req.headers.origin;
  const isHealthNullOrigin =
    req.method === "GET" && req.path === "/api/health" && origin === "null";
  if (origin && !ALLOWED_ORIGINS.has(origin) && !isHealthNullOrigin) {
    res.status(403).json({ error: "Cross-origin requests from external origins are blocked." });
    return;
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", isHealthNullOrigin ? "null" : origin);
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Range");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
  }
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

const server = http.createServer(app);
const serverDir = path.dirname(fileURLToPath(import.meta.url));
const live = developerMode(path.resolve(serverDir, serverDir.endsWith("/src/server") ? "../.." : "../../.."));
const wsHub = new WsHub(server, { liveUpgrade: live.upgrade, allowedOrigins: ALLOWED_ORIGINS, port: PORT });
const voiceService = new LocalVoiceService(db, wsHub);
const terminalService = new LocalTerminalService(wsHub);
const handoffService = new ProjectHandoffService({ db, providers, wsHub });
const forumEngine = new ForumEngine({
  db,
  store: expertStore,
  provider: activeProviderProxy,
  wsHub,
  handoffService,
});
const mcpService = new McpService({
  db,
  antigravityProvider,
  codexProvider,
  wsHub,
});
const qaUatJobService = new QaUatJobService({
  serverOrigin: `http://${HOST}:${PORT}`,
  db,
  expertStore,
  mcpService,
  providers,
  wsHub,
});
const xQueue = new XQueue(db);
app.use("/api/spruce/x", xQueue.router());
const automationService = new AutomationService({
  xQueue,
  db,
  expertStore,
  forumEngine,
  handoffService,
  mcpService,
  providers,
  terminalService,
  wsHub,
});

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    host: HOST,
    port: PORT,
    pid: process.pid,
    standalone: process.env.SPRUCEFABLE_STANDALONE === "1",
  });
});

app.post("/api/client-error", (req, res) => {
  const now = Date.now();
  while (clientErrorTimestamps.length > 0 && now - clientErrorTimestamps[0] > clientErrorWindowMs) {
    clientErrorTimestamps.shift();
  }
  if (clientErrorTimestamps.length >= 30) {
    res.status(429).end();
    return;
  }
  clientErrorTimestamps.push(now);
  const body = (req.body ?? {}) as {
    source?: unknown;
    message?: unknown;
    stack?: unknown;
    url?: unknown;
  };
  const src = typeof body.source === "string" ? body.source.slice(0, 64) : "client";
  const msg = typeof body.message === "string" ? body.message.slice(0, 800) : "Unknown UI error";
  const stack = typeof body.stack === "string" ? body.stack.slice(0, 2400) : "";
  const url = typeof body.url === "string" ? body.url.slice(0, 200) : "";
  appendCrashLog(`client.${src}`, `${msg}${url ? ` (${url})` : ""}${stack ? `\n${stack}` : ""}`);
  res.status(204).end();
});

app.use("/api", createProvidersRouter({ db, providers, wsHub }));
app.use("/api", createAnalyticsRouter({ db }));
app.use("/api", createAutomationsRouter({ automationService }));
app.use("/api", createMcpRouter({ mcpService }));
app.use(
  "/api",
  createMenuBarRouter({
    db,
    providers,
    automationService,
    port: PORT,
  })
);
app.use(
  "/api",
  createMediaRouter({
    db,
    voiceService,
    wsHub,
    qaUatJobService,
    resolveActiveRunMessage: getActiveRunMessageFor,
  })
);
app.use(
  "/api",
  createProjectsRouter({
    db,
    expertStore,
    forumEngine,
    handoffService,
    provider: activeProviderProxy,
    providers,
    abortActiveThreadRun,
    terminalService,
    automationService,
    qaUatJobService,
    wsHub,
  })
);
app.use("/api", createTerminalRouter({ db, terminalService }));
app.use("/api", createExpertsRouter({ db, store: expertStore, provider: activeProviderProxy, wsHub }));
app.use("/api/spruce", spruceRouter(db, expertStore, activeProviderProxy, providers.listAll(), xQueue));
app.use("/api", createForumRouter({ db, forumEngine, wsHub }));
app.use(
  "/api",
  createThreadsRouter({
    db,
    expertStore,
    forumEngine,
    handoffService,
    mcpService,
    qaUatJobService,
    terminalService,
    automationService,
    providers,
    wsHub,
  })
);

live.install(app);

// Return clean JSON 404 for unknown /api/* paths instead of HTML error pages
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found." });
});

// Serve built client bundle in production mode
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDistCandidates = [
  ...(process.env.SPRUCEFABLE_CLIENT_DIST ? [path.resolve(process.env.SPRUCEFABLE_CLIENT_DIST)] : []),
  path.resolve(__dirname, "../../client"),
  path.resolve(process.cwd(), "dist/client"),
];
const clientDist = clientDistCandidates.find((p) => fs.existsSync(path.join(p, "index.html")));

if (clientDist) {
  app.use(
    express.static(clientDist, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith("index.html")) {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      },
    })
  );
  // Never return HTML for missing hashed JS/CSS assets (prevents blank screen MIME failures after rebuilds)
  app.use("/assets", (_req, res) => {
    res.status(404).type("text/plain").send("Asset not found.");
  });
  app.get(/^\/(?!api|ws|assets\/).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.sendFile(path.join(clientDist, "index.html"), { dotfiles: "allow" });
  });
}

// Always return clean JSON errors for Multer upload limits and malformed JSON bodies
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const e = err as { code?: string; name?: string; status?: number; message?: string; type?: string };
    if (e?.name === "MulterError") {
      const status = e.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      const msg =
        e.code === "LIMIT_FILE_SIZE"
          ? "Uploaded file exceeds the maximum allowed size limit."
          : e.code === "LIMIT_FILE_COUNT"
            ? "Too many files uploaded at once."
            : e.message || "File upload failed.";
      res.status(status).json({ error: msg });
      return;
    }
    if (e?.type === "entity.too.large") {
      res.status(413).json({ error: "Request payload is too large." });
      return;
    }
    if (err instanceof SyntaxError && e?.status === 400) {
      res.status(400).json({ error: "Malformed JSON request body." });
      return;
    }
    res.status(typeof e?.status === "number" ? e.status : 500).json({
      error: err instanceof Error ? err.message : "Internal server error.",
    });
  }
);

let whisperWarmupTimer: NodeJS.Timeout | null = null;
let parentWatchTimer: NodeJS.Timeout | null = null;
let shuttingDown = false;

const rawParentPid = Number.parseInt(process.env.SPRUCEFABLE_PARENT_PID ?? "", 10);
if (Number.isInteger(rawParentPid) && rawParentPid > 1) {
  parentWatchTimer = setInterval(() => {
    if (!isProcessAlive(rawParentPid)) {
      console.log(`[sprucefable] Parent app (${rawParentPid}) exited; shutting down bundled server.`);
      shutdown();
    }
  }, 4000);
  parentWatchTimer.unref();
}

server.on("error", (err) => {
  console.error("SpruceFable HTTP server error:", err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`SpruceFable local server listening at http://${HOST}:${PORT}`);
  // Warm up all local providers (Antigravity + Codex / ChatGPT) asynchronously on startup
  for (const p of providers.listAll()) {
    void p
      .getStatus()
      .then((status) => {
        wsHub.broadcast({ type: "provider.status", status });
      })
      .catch(() => undefined);
  }
  // Ensure every active project has its living .bldy/HANDOFF.md file initialized
  // Defer startup FTS5 expert hydration and orphan attachment cleanup until after port 4317 is bound
  setImmediate(() => {
    try {
      cleanupOrphanedAttachments(db);
    } catch {
      // Non-fatal cleanup
    }
    for (const project of db.listProjects()) {
      try {
        expertStore.reindexProject(project);
      } catch {
        // Ignore projects whose folder was moved or deleted
      }
      void handoffService.getProjectHandoff(project, { autoCreate: true }).catch(() => undefined);
    }
  });
  // Start background task scheduler and recover any interrupted automation runs
  automationService.start();

  // Preload cached local Whisper model quietly in background for instant first dictation
  whisperWarmupTimer = setTimeout(() => {
    whisperWarmupTimer = null;
    voiceService.warmupIfCached();
  }, 1800);
  whisperWarmupTimer.unref();
});

function cleanupServerPidFile(): void {
  if (!ownsServerPidFile) return;
  try {
    const raw = fs.readFileSync(SERVER_PID_PATH, "utf8").trim();
    if (Number.parseInt(raw, 10) === process.pid) {
      fs.unlinkSync(SERVER_PID_PATH);
    }
  } catch {
    // ignore
  }
}

function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  live.stop();
  if (whisperWarmupTimer) {
    clearTimeout(whisperWarmupTimer);
    whisperWarmupTimer = null;
  }
  if (parentWatchTimer) {
    clearInterval(parentWatchTimer);
    parentWatchTimer = null;
  }
  const forceExit = setTimeout(() => {
    cleanupServerPidFile();
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  }, 2500);
  forceExit.unref();

  automationService.stop();
  abortAllActiveThreadRuns();
  forumEngine.shutdown();
  mcpService.shutdown();
  qaUatJobService.shutdown();
  wsHub.close();
  providers.shutdown();
  void terminalService
    .shutdown()
    .catch(() => undefined)
    .finally(() => {
      server.closeAllConnections?.();
      server.close(() => {
        cleanupServerPidFile();
        try {
          db.close();
        } catch {
          // ignore
        }
        clearTimeout(forceExit);
        process.exit(0);
      });
    });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
