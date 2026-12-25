import { resolveThreadWorkspace } from "../gitSafety.js";
import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import type { Project } from "../../shared/types.js";
import type { HarnessDb } from "../db.js";
import { assertInsideProjectRoot, expandHomePath, normalizeCanonicalPath } from "../fsService.js";
import {
  inspectPlaywrightStatus,
  inspectProjectScripts,
  LocalTerminalService,
} from "../terminalService.js";

function resolveProjectTerminalCwd(
  db: HarnessDb,
  project: Project,
  requested?: string
): string {
  const roots = project.folders.length > 0 ? project.folders : [project.path];
  if (!requested || !requested.trim()) return roots[0];
  const clean = requested.trim();
  const expanded = expandHomePath(clean);
  if (path.isAbsolute(expanded)) {
    const bound = db.listThreads(project.id, true).find(t =>
      t.worktreePath && path.resolve(t.worktreePath) === path.resolve(expanded));
    if (bound) return resolveThreadWorkspace(bound, project);
    const canon = normalizeCanonicalPath(expanded);
    const exact = roots.find((r) => normalizeCanonicalPath(r) === canon);
    if (exact) return exact;
    for (const r of roots) {
      try {
        return assertInsideProjectRoot(r, expanded);
      } catch {
        // try next root
      }
    }
    const projectThreads = db.listThreads(project.id, true);
    for (const t of projectThreads) {
      if (!t.worktreePath || !fs.existsSync(t.worktreePath)) continue;
      if (normalizeCanonicalPath(t.worktreePath) === canon) return resolveThreadWorkspace(t, project);
      try {
        return assertInsideProjectRoot(resolveThreadWorkspace(t, project), expanded);
      } catch {
        // try next worktree
      }
    }
    throw new Error("Working directory must be inside one of the project's attached folders.");
  }
  const byLabel = roots.find(
    (r) => (path.basename(r) || r).toLowerCase() === clean.toLowerCase()
  );
  if (byLabel) return byLabel;
  return assertInsideProjectRoot(roots[0], clean);
}

export function createTerminalRouter(deps: {
  db: HarnessDb;
  terminalService: LocalTerminalService;
}): Router {
  const router = Router();
  const { db, terminalService } = deps;

  router.get("/projects/:projectId/playwright/status", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (project.archivedAt) {
        res.status(409).json({ error: "Restore this archived project before running commands." });
        return;
      }
      const folder = typeof req.query.folder === "string" ? req.query.folder : undefined;
      const cwd = resolveProjectTerminalCwd(db, project, folder);
      res.json(inspectPlaywrightStatus(cwd));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:projectId/terminal/scripts", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (project.archivedAt) {
        res.status(409).json({ error: "Restore this archived project before running commands." });
        return;
      }
      const folder = typeof req.query.folder === "string" ? req.query.folder : undefined;
      const cwd = resolveProjectTerminalCwd(db, project, folder);
      res.json(inspectProjectScripts(cwd));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:projectId/terminal/runs", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    res.json(terminalService.listRuns(project.id));
  });

  router.delete("/projects/:projectId/terminal/runs", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    terminalService.clearRuns(project.id);
    res.json({ ok: true });
  });

  router.post("/projects/:projectId/terminal/run", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (project.archivedAt) {
        res.status(409).json({ error: "Restore this archived project before running commands." });
        return;
      }
      const command = typeof req.body?.command === "string" ? req.body.command : "";
      const requestedCwd =
        typeof req.body?.cwd === "string"
          ? req.body.cwd
          : typeof req.body?.folder === "string"
            ? req.body.folder
            : undefined;
      const cwd = resolveProjectTerminalCwd(db, project, requestedCwd);
      const result = terminalService.runCommand(project.id, cwd, command);
      res.status(202).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/terminal/:runId/stop", (req, res) => {
    const stopped = terminalService.stopRun(req.params.runId);
    res.json({ ok: stopped });
  });

  return router;
}
