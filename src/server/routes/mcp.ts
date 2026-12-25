import { Router } from "express";
import type { McpScope } from "../../shared/types.js";
import type { McpService } from "../mcpService.js";

export function createMcpRouter(deps: { mcpService: McpService }): Router {
  const router = Router();
  const { mcpService } = deps;

  router.get("/mcp", async (req, res) => {
    try {
      const projectId =
        typeof req.query.projectId === "string" && req.query.projectId.trim()
          ? req.query.projectId.trim()
          : undefined;
      const refreshDetected = req.query.refresh === "1" || req.query.refresh === "true";
      const overview = await mcpService.getOverview({ projectId, refreshDetected });
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/mcp", async (req, res) => {
    try {
      const saved = await mcpService.addOrUpdateServer({
        name: String(req.body?.name ?? ""),
        transport: req.body?.transport === "http" ? "http" : req.body?.transport === "stdio" ? "stdio" : undefined,
        command: typeof req.body?.command === "string" ? req.body.command : undefined,
        args: Array.isArray(req.body?.args) ? req.body.args.map(String) : undefined,
        url: typeof req.body?.url === "string" ? req.body.url : undefined,
        env:
          req.body?.env && typeof req.body.env === "object" && !Array.isArray(req.body.env)
            ? req.body.env
            : undefined,
        headers:
          req.body?.headers && typeof req.body.headers === "object" && !Array.isArray(req.body.headers)
            ? req.body.headers
            : undefined,
        scope: req.body?.scope === "project" ? "project" : "global",
        projectId: typeof req.body?.projectId === "string" ? req.body.projectId : null,
        enabled: typeof req.body?.enabled === "boolean" ? req.body.enabled : true,
      });
      res.status(201).json(saved);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/mcp/import", async (req, res) => {
    try {
      const rawText = String(req.body?.text ?? "");
      const defaultScope: McpScope = req.body?.scope === "project" ? "project" : "global";
      const defaultProjectId =
        typeof req.body?.projectId === "string" && req.body.projectId.trim()
          ? req.body.projectId.trim()
          : null;
      const servers = await mcpService.importFromText(rawText, defaultScope, defaultProjectId);
      res.status(201).json({ servers });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch("/mcp/:id", async (req, res) => {
    try {
      const existing = mcpService.getServerById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: "MCP server not found." });
        return;
      }
      if (
        typeof req.body?.enabled === "boolean" &&
        Object.keys(req.body ?? {}).length === 1
      ) {
        const updated = await mcpService.setEnabled(req.params.id, req.body.enabled);
        res.json(updated);
        return;
      }
      const nextScope =
        req.body?.scope === "project" || req.body?.scope === "global"
          ? req.body.scope
          : existing.scope;
      const updated = await mcpService.addOrUpdateServer(
        {
          name:
            typeof req.body?.name === "string" && req.body.name.trim()
              ? req.body.name
              : existing.name,
          transport:
            req.body?.transport === "http" || req.body?.transport === "stdio"
              ? req.body.transport
              : existing.transport,
          command:
            typeof req.body?.command === "string"
              ? req.body.command
              : existing.command,
          args: Array.isArray(req.body?.args)
            ? req.body.args.map(String)
            : existing.args,
          url:
            typeof req.body?.url === "string" ? req.body.url : existing.url,
          env:
            req.body?.env && typeof req.body.env === "object" && !Array.isArray(req.body.env)
              ? req.body.env
              : undefined,
          headers:
            req.body?.headers &&
            typeof req.body.headers === "object" &&
            !Array.isArray(req.body.headers)
              ? req.body.headers
              : undefined,
          scope: nextScope,
          projectId:
            req.body?.projectId !== undefined
              ? typeof req.body.projectId === "string"
                ? req.body.projectId
                : null
              : existing.projectId,
          enabled:
            typeof req.body?.enabled === "boolean" ? req.body.enabled : existing.enabled,
        },
        req.params.id
      );
      res.json(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(/not found/i.test(msg) ? 404 : 400).json({ error: msg });
    }
  });

  router.delete("/mcp/:idOrName", async (req, res) => {
    const projectId =
      typeof req.query.projectId === "string" && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : null;
    const ok = await mcpService.removeServer(req.params.idOrName, projectId);
    if (!ok) {
      res.status(404).json({ error: "MCP server not found." });
      return;
    }
    res.json({ ok: true });
  });

  router.post("/mcp/:id/test", async (req, res) => {
    try {
      const result = await mcpService.testServer(req.params.id);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(/not found/i.test(msg) ? 404 : 400).json({ error: msg });
    }
  });

  return router;
}
