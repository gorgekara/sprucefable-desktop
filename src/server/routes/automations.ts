import { Router } from "express";
import type { AutomationScheduleType } from "../../shared/types.js";
import type { AutomationService } from "../automationService.js";

export function createAutomationsRouter(deps: { automationService: AutomationService }): Router {
  const router = Router();
  const { automationService } = deps;

  router.get("/automations", (req, res) => {
    const projectId =
      typeof req.query.projectId === "string" && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;
    const rawLimit = Number(req.query.limit ?? 80);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, rawLimit)) : 80;
    res.json(automationService.getSnapshot(projectId, limit));
  });

  router.post("/automations/preview-schedule", (req, res) => {
    const scheduleType = String(req.body?.scheduleType ?? "daily") as AutomationScheduleType;
    const preview = automationService.previewScheduleConfig({
      scheduleType,
      intervalMinutes:
        req.body?.intervalMinutes !== undefined ? Number(req.body.intervalMinutes) : null,
      timeOfDay: typeof req.body?.timeOfDay === "string" ? req.body.timeOfDay : null,
      daysOfWeek: Array.isArray(req.body?.daysOfWeek) ? req.body.daysOfWeek : undefined,
      cronExpression:
        typeof req.body?.cronExpression === "string" ? req.body.cronExpression : null,
      runAt: typeof req.body?.runAt === "string" ? req.body.runAt : null,
    });
    res.json(preview);
  });

  router.post("/automations", (req, res) => {
    try {
      const task = automationService.createTask({
        projectId: String(req.body?.projectId ?? ""),
        name: String(req.body?.name ?? ""),
        description: typeof req.body?.description === "string" ? req.body.description : undefined,
        kind: req.body?.kind === "command" ? "command" : "agent",
        prompt: typeof req.body?.prompt === "string" ? req.body.prompt : undefined,
        command: typeof req.body?.command === "string" ? req.body.command : undefined,
        scheduleType: req.body?.scheduleType,
        intervalMinutes:
          req.body?.intervalMinutes !== undefined && req.body?.intervalMinutes !== null
            ? Number(req.body.intervalMinutes)
            : null,
        timeOfDay: typeof req.body?.timeOfDay === "string" ? req.body.timeOfDay : null,
        daysOfWeek: Array.isArray(req.body?.daysOfWeek) ? req.body.daysOfWeek : undefined,
        cronExpression:
          typeof req.body?.cronExpression === "string" ? req.body.cronExpression : null,
        runAt: typeof req.body?.runAt === "string" ? req.body.runAt : null,
        providerId: typeof req.body?.providerId === "string" ? req.body.providerId : undefined,
        model: req.body?.model === null ? null : typeof req.body?.model === "string" ? req.body.model : undefined,
        thoughtLevel:
          req.body?.thoughtLevel === null
            ? null
            : typeof req.body?.thoughtLevel === "string"
              ? req.body.thoughtLevel
              : undefined,
        mode: typeof req.body?.mode === "string" ? req.body.mode : undefined,
        consultationDepth: req.body?.consultationDepth,
        threadMode: req.body?.threadMode,
        enabled: typeof req.body?.enabled === "boolean" ? req.body.enabled : undefined,
        notifyOnComplete:
          typeof req.body?.notifyOnComplete === "boolean" ? req.body.notifyOnComplete : undefined,
        skipIfRunning:
          typeof req.body?.skipIfRunning === "boolean" ? req.body.skipIfRunning : undefined,
      });
      res.status(201).json(task);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch("/automations/:taskId", (req, res) => {
    try {
      const updated = automationService.updateTask(req.params.taskId, {
        projectId: typeof req.body?.projectId === "string" ? req.body.projectId : undefined,
        name: typeof req.body?.name === "string" ? req.body.name : undefined,
        description: typeof req.body?.description === "string" ? req.body.description : undefined,
        kind: req.body?.kind === "command" || req.body?.kind === "agent" ? req.body.kind : undefined,
        prompt: typeof req.body?.prompt === "string" ? req.body.prompt : undefined,
        command: typeof req.body?.command === "string" ? req.body.command : undefined,
        scheduleType: req.body?.scheduleType,
        intervalMinutes:
          req.body?.intervalMinutes !== undefined
            ? req.body.intervalMinutes === null
              ? null
              : Number(req.body.intervalMinutes)
            : undefined,
        timeOfDay:
          req.body?.timeOfDay !== undefined
            ? req.body.timeOfDay === null
              ? null
              : String(req.body.timeOfDay)
            : undefined,
        daysOfWeek: Array.isArray(req.body?.daysOfWeek) ? req.body.daysOfWeek : undefined,
        cronExpression:
          req.body?.cronExpression !== undefined
            ? req.body.cronExpression === null
              ? null
              : String(req.body.cronExpression)
            : undefined,
        runAt:
          req.body?.runAt !== undefined
            ? req.body.runAt === null
              ? null
              : String(req.body.runAt)
            : undefined,
        providerId: typeof req.body?.providerId === "string" ? req.body.providerId : undefined,
        model:
          req.body?.model !== undefined
            ? req.body.model === null
              ? null
              : String(req.body.model)
            : undefined,
        thoughtLevel:
          req.body?.thoughtLevel !== undefined
            ? req.body.thoughtLevel === null
              ? null
              : String(req.body.thoughtLevel)
            : undefined,
        mode: typeof req.body?.mode === "string" ? req.body.mode : undefined,
        consultationDepth: req.body?.consultationDepth,
        threadMode: req.body?.threadMode,
        enabled: typeof req.body?.enabled === "boolean" ? req.body.enabled : undefined,
        notifyOnComplete:
          typeof req.body?.notifyOnComplete === "boolean" ? req.body.notifyOnComplete : undefined,
        skipIfRunning:
          typeof req.body?.skipIfRunning === "boolean" ? req.body.skipIfRunning : undefined,
      });
      res.json(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(/not found/i.test(msg) ? 404 : 400).json({ error: msg });
    }
  });

  router.delete("/automations/:taskId", (req, res) => {
    const ok = automationService.deleteTask(req.params.taskId);
    if (!ok) {
      res.status(404).json({ error: "Automation task not found." });
      return;
    }
    res.json({ ok: true });
  });

  router.post("/automations/:taskId/run", async (req, res) => {
    try {
      const run = await automationService.runTaskNow(req.params.taskId, "manual");
      res.status(201).json(run);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = /not found/i.test(msg) ? 404 : /already running/i.test(msg) ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  router.post("/automations/background", async (req, res) => {
    try {
      const run = await automationService.launchBackgroundTask({
        projectId: String(req.body?.projectId ?? ""),
        name: typeof req.body?.name === "string" ? req.body.name : undefined,
        kind: req.body?.kind === "command" ? "command" : "agent",
        prompt: typeof req.body?.prompt === "string" ? req.body.prompt : undefined,
        command: typeof req.body?.command === "string" ? req.body.command : undefined,
        providerId: typeof req.body?.providerId === "string" ? req.body.providerId : undefined,
        model:
          req.body?.model === null
            ? null
            : typeof req.body?.model === "string"
              ? req.body.model
              : undefined,
        thoughtLevel:
          req.body?.thoughtLevel === null
            ? null
            : typeof req.body?.thoughtLevel === "string"
              ? req.body.thoughtLevel
              : undefined,
        mode: typeof req.body?.mode === "string" ? req.body.mode : undefined,
        consultationDepth: req.body?.consultationDepth,
      });
      res.status(201).json(run);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/automations/runs/:runId/stop", (req, res) => {
    const stopped = automationService.stopRun(req.params.runId);
    if (!stopped) {
      res.status(404).json({ error: "No active background run found with that ID." });
      return;
    }
    res.json({ ok: true });
  });

  router.post("/automations/runs/:runId/rerun", async (req, res) => {
    try {
      const run = await automationService.rerunPastRun(req.params.runId);
      res.status(201).json(run);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(/not found/i.test(msg) ? 404 : 400).json({ error: msg });
    }
  });

  router.delete("/automations/runs/:runId", (req, res) => {
    try {
      const ok = automationService.deleteRun(req.params.runId);
      if (!ok) {
        res.status(404).json({ error: "Run record not found." });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
