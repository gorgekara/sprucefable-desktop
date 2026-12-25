import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import type { Express } from "express";

export function developerMode(serverRoot: string, localCheckout?: string) {
  const root = localCheckout && path.isAbsolute(localCheckout) ? localCheckout : serverRoot;
  const entry = path.join(root, "scripts/live-client.mjs");
  const available = [entry, path.join(root, "src/client/main.tsx"), path.join(root, "node_modules/vite/package.json")].every(file => fs.existsSync(file));
  let worker: ChildProcess | undefined;
  let socketPath: string | undefined;
  let socketDir: string | undefined;
  let starting = false;

  function removeSocketDir(dir: string | undefined) {
    if (!dir) return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }

  function stop() {
    const dir = socketDir;
    socketPath = undefined;
    socketDir = undefined;
    worker?.kill();
    worker = undefined;
    removeSocketDir(dir);
  }

  async function start() {
    // Short private path for macOS's Unix socket length limit.
    const dir = fs.mkdtempSync("/tmp/spruce-live-");
    const socket = path.join(dir, "vite.sock");
    socketDir = dir;
    const child = fork(entry, [socket], {
      cwd: root,
      execArgv: [],
      silent: true,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        NODE_ENV: "development",
      },
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim();
      if (text) console.error("[sprucefable:dev]", text);
    });
    worker = child;
    child.once("exit", () => {
      if (worker === child) {
        socketPath = undefined;
        socketDir = undefined;
        worker = undefined;
      }
      removeSocketDir(dir);
    });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Live updates timed out")), 20000);
      child.once("error", reject);
      child.once("exit", () => { clearTimeout(timeout); reject(new Error("Live updates stopped")); });
      child.once("message", message => {
        clearTimeout(timeout);
        if (message !== "ready" || worker !== child) return reject(new Error("Startup failed"));
        socketPath = socket;
        resolve();
      });
    });
  }

  function install(app: Express) {
    app.get("/api/developer-mode", (_req, res) => {
      res.set("Cache-Control", "no-store").json({ available, enabled: !!socketPath });
    });
    app.post("/api/developer-mode", async (req, res) => {
      if (!available || req.get("origin") !== "http://" + req.get("host") ||
          req.get("x-spruce-mode") !== "toggle" || !req.is("application/json") ||
          typeof req.body?.enabled !== "boolean") {
        res.status(403).json({ error: "Invalid Developer Mode request." });
        return;
      }
      if (starting) {
        res.status(409).json({ error: "Developer Mode is starting." });
        return;
      }
      starting = true;
      try {
        if (!req.body.enabled) stop();
        else if (!worker) await start();
        res.json({ enabled: !!socketPath });
      } catch {
        stop();
        res.status(503).json({ error: "Could not start live updates. Check development dependencies." });
      } finally {
        starting = false;
      }
    });
    app.use((req, res, next) => {
      if (!socketPath || req.method !== "GET") return next();
      if (req.get("sec-fetch-site") === "cross-site") {
        res.sendStatus(403);
        return;
      }
      const page = req.path === "/" || req.path === "/index.html";
      const rawPath = req.url.split("?")[0];
      const hasTraversal = /(?:^|\/)\.\.(?:\/|$)|%2e|%2f|%5c/i.test(rawPath);
      const isViteAsset =
        !hasTraversal &&
        /^\/(?:@vite\/|@react-refresh$|@id\/|src\/(?:client|shared)\/|node_modules\/)/.test(req.path);
      if (!page && !isViteAsset) return next();
      const upstream = http.get({
        socketPath, path: page ? "/" : req.url,
        headers: { host: req.headers.host!, accept: req.headers.accept ?? "*/*" },
      }, response => {
        res.status(response.statusCode ?? 502);
        res.set("Cache-Control", "no-store");
        res.set("Content-Type", response.headers["content-type"] ?? "application/octet-stream");
        response.on("error", () => res.destroy()).pipe(res);
      });
      res.once("close", () => upstream.destroy());
      upstream.on("error", () => {
        if (res.headersSent) return res.destroy();
        if (page) return next();
        res.sendStatus(503);
      });
    });
  }

  function upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    const protocol = req.headers["sec-websocket-protocol"];
    if (!socketPath || !req.headers.origin || (protocol !== "vite-hmr" && protocol !== "vite-ping")) {
      socket.destroy();
      return;
    }
    const upstream = net.connect(socketPath);
    upstream.on("error", () => socket.destroy());
    socket.once("close", () => upstream.destroy());
    upstream.once("close", () => socket.destroy());
    upstream.write(`GET ${req.url} HTTP/1.1\r\n`);
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      upstream.write(req.rawHeaders[i] + ": " + req.rawHeaders[i + 1] + "\r\n");
    }
    upstream.write("\r\n");
    upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  }
  return { install, stop, upgrade };
}
