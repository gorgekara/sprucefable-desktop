import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Router } from "express";
import type { HarnessDb } from "../db.js";
import { expandHomePath, normalizeCanonicalPath } from "../fsService.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { WsHub } from "../wsHub.js";

export function createProvidersRouter(deps: {
  db: HarnessDb;
  providers: ProviderRegistry;
  wsHub: WsHub;
}): Router {
  const router = Router();
  const { db, providers, wsHub } = deps;

  const resolveProvider = (rawId?: unknown) => {
    const id = typeof rawId === "string" && rawId.trim() ? rawId.trim() : undefined;
    if (id && !providers.has(id)) {
      throw new Error(`Unknown provider: ${id}`);
    }
    return providers.get(id);
  };

  // Multi-provider overview & active provider selection
  router.get("/providers", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const statuses = await providers.getAllStatuses({ forceRefresh });
      res.json({
        activeProviderId: providers.getDefaultId(),
        providers: statuses,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/providers/active", async (req, res) => {
    try {
      const providerId =
        typeof req.body?.providerId === "string" ? req.body.providerId.trim() : "";
      const activeProviderId = providers.setDefaultId(providerId);
      wsHub.broadcast({ type: "providers.active_changed", activeProviderId });
      const statuses = await providers.getAllStatuses();
      res.json({ activeProviderId, providers: statuses });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Per-provider action routes (/api/providers/:providerId/...) AND legacy /api/provider/... aliases
  const registerProviderEndpoints = (prefix: string, useParam: boolean) => {
    const getTarget = (req: { params: Record<string, string>; query: Record<string, unknown>; body?: Record<string, unknown> }) =>
      resolveProvider(useParam ? req.params.providerId : req.query.providerId ?? req.body?.providerId);

    router.get(`${prefix}/status`, async (req, res) => {
      try {
        const provider = getTarget(req);
        const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
        const status = await provider.getStatus({ forceRefresh });
        res.json(status);
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    router.post(`${prefix}/binary-path`, async (req, res) => {
      try {
        const provider = getTarget(req);
        const binaryPath =
          typeof req.body?.binaryPath === "string" && req.body.binaryPath.trim()
            ? req.body.binaryPath.trim()
            : null;
        if (binaryPath) {
          const resolved = path.resolve(expandHomePath(binaryPath));
          const allowed =
            provider.id === "codex"
              ? new Set(["codex", "chatgpt", "codex-cli"])
              : new Set(["agy", "antigravity", "antigravity-cli"]);
          const base = path.basename(resolved).toLowerCase().replace(/\.(exe|cmd|bat)$/i, "");
          if (!allowed.has(base)) {
            res.status(400).json({
              error: `Binary name "${base}" is not an allowed ${provider.name} CLI executable.`,
            });
            return;
          }
          if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
            res.status(400).json({ error: `Executable not found at ${resolved}` });
            return;
          }
          // Verify symlink target too so a symlink named "agy" -> "/bin/sh" or world-writable /tmp script is rejected
          let realPath = resolved;
          try {
            realPath = fs.realpathSync(resolved);
          } catch {
            realPath = resolved;
          }
          const realBase = path.basename(realPath).toLowerCase().replace(/\.(exe|cmd|bat)$/i, "");
          const allowedRealTargets = new Set([
            ...allowed,
            "node",
            "bun",
            "deno",
            "python3",
            "index.js",
            "cli.js",
            "agy.js",
            "codex.js",
          ]);
          const canonicalReal = normalizeCanonicalPath(realPath);
          const canonicalTmp = [os.tmpdir(), "/tmp", "/private/tmp", "/var/tmp"].map((p) =>
            normalizeCanonicalPath(p)
          );
          if (canonicalTmp.some((t) => canonicalReal === t || canonicalReal.startsWith(t + path.sep))) {
            res.status(400).json({
              error: "Temporary directories cannot be used for provider CLI binaries.",
            });
            return;
          }
          if (!allowedRealTargets.has(realBase)) {
            res.status(400).json({
              error: `Binary target "${realBase}" is not an allowed ${provider.name} executable.`,
            });
            return;
          }
        }
        const expandedPath = binaryPath ? path.resolve(expandHomePath(binaryPath)) : null;
        const status = await provider.setBinaryPath(expandedPath);
        db.setSetting(providers.getBinarySettingKey(provider.id), expandedPath ? status.binaryPath : null);
        wsHub.broadcast({ type: "provider.status", status });
        res.json(status);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    router.post(`${prefix}/login/browser`, async (req, res) => {
      try {
        const provider = getTarget(req);
        const result = await provider.startBrowserLogin((updatedStatus) => {
          wsHub.broadcast({ type: "provider.status", status: updatedStatus });
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    router.post(`${prefix}/login/manual`, async (req, res) => {
      try {
        const provider = getTarget(req);
        const result = await provider.startManualLogin();
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    router.post(`${prefix}/login/manual/code`, async (req, res) => {
      try {
        const provider = getTarget(req);
        const code = typeof req.body?.code === "string" ? req.body.code : "";
        const result = await provider.submitManualLoginCode(code);
        wsHub.broadcast({ type: "provider.status", status: result.status });
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    router.post(`${prefix}/logout`, async (req, res) => {
      try {
        const provider = getTarget(req);
        const status = await provider.logout();
        wsHub.broadcast({ type: "provider.status", status });
        res.json(status);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    router.post(`${prefix}/reconnect`, async (req, res) => {
      try {
        const provider = getTarget(req);
        const status = await provider.reconnect();
        wsHub.broadcast({ type: "provider.status", status });
        res.json(status);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });
  };

  registerProviderEndpoints("/providers/:providerId", true);
  registerProviderEndpoints("/provider", false);

  return router;
}

// Keep backward-compatible export name
export const createAntigravityRouter = createProvidersRouter;
