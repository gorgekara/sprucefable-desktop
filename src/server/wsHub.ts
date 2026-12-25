import { threadLoops } from "./threadLoops.js";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { PendingPermission, ServerWsEvent } from "../shared/types.js";

interface PendingPermissionEntry {
  permission: PendingPermission;
  resolve: (optionId: string | null) => void;
  timer: NodeJS.Timeout;
}

interface WsHubOptions {
  liveUpgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  allowedOrigins: Set<string>;
  port: number;
}

const MAX_WS_CLIENTS = 64;
const MAX_BUFFERED_DROP_BYTES = 4 * 1024 * 1024;
const MAX_BUFFERED_TERMINATE_BYTES = 16 * 1024 * 1024;
const HEARTBEAT_INTERVAL_MS = 25_000;
const PERMISSION_TTL_MS = 30 * 60 * 1000;

export class WsHub {
  private wss: WebSocketServer;
  private clients = new Set<WebSocket>();
  private aliveMap = new WeakMap<WebSocket, boolean>();
  private heartbeatTimer: NodeJS.Timeout;
  private pendingPermissions = new Map<string, PendingPermissionEntry>();
  private readonly allowedOrigins: Set<string>;
  private readonly allowedHosts: Set<string>;

  constructor(server: HttpServer, options: WsHubOptions) {
    this.allowedOrigins = options.allowedOrigins;
    this.allowedHosts = new Set([
      `127.0.0.1:${options.port}`,
      `localhost:${options.port}`,
      `[::1]:${options.port}`,
      "127.0.0.1",
      "localhost",
      "[::1]",
    ]);

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 64 * 1024,
    });

    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      socket.on("error", () => {
        try {
          socket.destroy();
        } catch {
          // ignore
        }
      });

      const pathname = (req.url || "").split("?")[0];
      if (pathname !== "/ws" && pathname !== "/__desktop_hmr") {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (this.clients.size >= MAX_WS_CLIENTS) {
        socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const host = String(req.headers.host ?? "").toLowerCase();
      if (!host || !this.allowedHosts.has(host)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      // Enforce Origin allowlist on browser WebSocket upgrades to block CSWSH
      const origin = req.headers.origin;
      if (origin && !this.allowedOrigins.has(origin)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (pathname === "/__desktop_hmr") {
        if (options.liveUpgrade) options.liveUpgrade(req, socket, head);
        else socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit("connection", ws, req);
      });
    });

    this.wss.on("connection", (ws) => {
      this.clients.add(ws);
      ws.send(JSON.stringify({ type: "loops.snapshot", loops: threadLoops.snapshot() }));
      this.aliveMap.set(ws, true);
      ws.on("pong", () => {
        this.aliveMap.set(ws, true);
      });
      // Support lightweight application-level ping/pong so wake-from-sleep clients can probe liveness
      ws.on("message", (raw) => {
        this.aliveMap.set(ws, true);
        try {
          const text = typeof raw === "string" ? raw : raw.toString("utf8");
          if (text.length <= 128 && text.includes('"ping"')) {
            const parsed = JSON.parse(text) as { type?: string };
            if (parsed.type === "ping" && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
            }
          }
        } catch {
          // ignore malformed client frames
        }
      });
      ws.on("close", () => this.clients.delete(ws));
      ws.on("error", () => {
        this.clients.delete(ws);
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      });
    });

    this.heartbeatTimer = setInterval(() => {
      for (const ws of Array.from(this.clients)) {
        if (ws.readyState !== WebSocket.OPEN) {
          this.clients.delete(ws);
          continue;
        }
        if (this.aliveMap.get(ws) === false) {
          this.clients.delete(ws);
          try {
            ws.terminate();
          } catch {
            // ignore
          }
          continue;
        }
        this.aliveMap.set(ws, false);
        try {
          ws.ping();
        } catch {
          this.clients.delete(ws);
          try {
            ws.terminate();
          } catch {
            // ignore
          }
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();
  }

  public broadcast(event: ServerWsEvent): void {
    if (this.clients.size === 0) return;
    const payload = JSON.stringify(event);
    const isDroppable =
      event.type === "message.delta" ||
      (event.type === "terminal.event" && !event.event.done);

    for (const ws of Array.from(this.clients)) {
      if (ws.readyState !== WebSocket.OPEN) continue;

      if (ws.bufferedAmount > MAX_BUFFERED_TERMINATE_BYTES) {
        this.clients.delete(ws);
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }

      if (isDroppable && ws.bufferedAmount > MAX_BUFFERED_DROP_BYTES) {
        continue;
      }

      try {
        ws.send(payload, (err) => {
          if (err) {
            this.clients.delete(ws);
            try {
              ws.terminate();
            } catch {
              // ignore
            }
          }
        });
      } catch {
        this.clients.delete(ws);
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
    }
  }

  public requestPermission(permission: PendingPermission): Promise<string | null> {
    return new Promise((resolve) => {
      const existing = this.pendingPermissions.get(permission.requestId);
      if (existing) {
        clearTimeout(existing.timer);
        existing.resolve(null);
      }
      const timer = setTimeout(() => {
        const cur = this.pendingPermissions.get(permission.requestId);
        if (!cur) return;
        this.pendingPermissions.delete(permission.requestId);
        cur.resolve(null);
        this.broadcast({
          type: "permission.resolved",
          requestId: permission.requestId,
          threadId: permission.threadId,
        });
      }, PERMISSION_TTL_MS);
      timer.unref();
      this.pendingPermissions.set(permission.requestId, { permission, resolve, timer });
      this.broadcast({ type: "permission.request", permission });
    });
  }

  public resolvePermission(
    requestId: string,
    optionId: string | null,
    expectedThreadId?: string
  ): boolean {
    const entry = this.pendingPermissions.get(requestId);
    if (!entry) return false;
    if (expectedThreadId && entry.permission.threadId !== expectedThreadId) {
      return false;
    }
    if (
      optionId !== null &&
      entry.permission.options.length > 0 &&
      !entry.permission.options.some((o) => o.optionId === optionId)
    ) {
      return false;
    }
    clearTimeout(entry.timer);
    this.pendingPermissions.delete(requestId);
    entry.resolve(optionId);
    this.broadcast({
      type: "permission.resolved",
      requestId,
      threadId: entry.permission.threadId,
    });
    return true;
  }

  public approveThreadPermissions(threadId: string): number {
    let count = 0;
    for (const [reqId, entry] of this.pendingPermissions.entries()) {
      if (entry.permission.threadId !== threadId) continue;
      const allowOpt =
        entry.permission.options.find((o) => {
          const k = o.kind.toLowerCase();
          return k === "allow_always" || k.startsWith("allow_always");
        }) ??
        entry.permission.options.find((o) => {
          const k = o.kind.toLowerCase();
          return k === "allow" || k.startsWith("allow_") || k.startsWith("allow ");
        }) ??
        entry.permission.options.find((o) => {
          const k = o.kind.toLowerCase();
          return (
            !k.includes("reject") &&
            !k.includes("deny") &&
            !k.includes("disallow") &&
            !k.includes("cancel") &&
            !k.includes("abort")
          );
        });
      if (!allowOpt) continue;
      clearTimeout(entry.timer);
      this.pendingPermissions.delete(reqId);
      entry.resolve(allowOpt.optionId);
      this.broadcast({ type: "permission.resolved", requestId: reqId, threadId });
      count++;
    }
    return count;
  }

  public cancelThreadPermissions(threadId: string): void {
    for (const [reqId, entry] of this.pendingPermissions.entries()) {
      if (entry.permission.threadId === threadId) {
        clearTimeout(entry.timer);
        this.pendingPermissions.delete(reqId);
        entry.resolve(null);
        this.broadcast({ type: "permission.resolved", requestId: reqId, threadId });
      }
    }
  }

  public listPendingPermissions(threadId?: string): PendingPermission[] {
    const list: PendingPermission[] = [];
    for (const entry of this.pendingPermissions.values()) {
      if (!threadId || entry.permission.threadId === threadId) {
        list.push(entry.permission);
      }
    }
    return list;
  }

  public close(): void {
    clearInterval(this.heartbeatTimer);
    for (const [, entry] of this.pendingPermissions) {
      clearTimeout(entry.timer);
      entry.resolve(null);
    }
    this.pendingPermissions.clear();
    for (const ws of Array.from(this.clients)) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
    this.wss.close();
  }
}
