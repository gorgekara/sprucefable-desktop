import { requireDirectory, resolveThreadWorkspace, withCheckout } from "../gitSafety.js";
import { parseProjectIcon } from "../../shared/projectIcons.js";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Router } from "express";
import type { Project, ProjectKind } from "../../shared/types.js";
import { cleanupOrphanedAttachments } from "../attachments.js";
import {
  getAppDataDir,
  getAppManagedProjectExpertsDir,
  getManagedWorkspacesDir,
  HarnessDb,
} from "../db.js";
import type { ForumEngine } from "../experts/forumEngine.js";
import type { ExpertStore } from "../experts/store.js";
import { listProjectGeneratedFiles } from "../generatedFilesService.js";
import type { ProjectHandoffService } from "../handoffService.js";
import {
  assertInsideProjectRoot,
  checkoutGitBranch,
  commitGitChanges,
  detectProjectAndSuggestExperts,
  discardGitFile,
  expandHomePath,
  getGitBranchDiff,
  getGitChanges,
  getGitDiffSummaryForCommit,
  initGitRepo,
  inspectGitState,
  isBlockedAttachPath,
  isBlockedSensitivePath,
  listDirectoryEntries,
  listGitBranches,
  listOpenInTargets,
  listProjectFolderEntries,
  normalizeCanonicalPath,
  openPathInApp,
  pickNativeFolders,
  readProjectFilePreview,
  searchProjectFiles,
  stageGitFiles,
  unstageGitFiles,
} from "../fsService.js";
import {
  listProjectRunningServers,
  openLocalServerInChrome,
  stopProjectRunningServer,
} from "../runningServersService.js";
import {
  generateInitialProjectRules,
  getProjectRules,
  listCustomSlashCommands,
  saveProjectRules,
} from "../rulesService.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { AgentProvider } from "../providers/types.js";
import type { AutomationService } from "../automationService.js";
import type { QaUatJobService } from "../qaUatJobService.js";
import type { LocalTerminalService } from "../terminalService.js";
import type { WsHub } from "../wsHub.js";

function resolveAndValidateFolders(rawFolders: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawFolders) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) continue;
    const expanded = expandHomePath(trimmed);
    if (!path.isAbsolute(expanded)) {
      throw new Error("Please provide an absolute folder path (or start with ~).");
    }
    const resolved = path.resolve(expanded);
    if (isBlockedAttachPath(resolved)) {
      throw new Error("That system, home, or credential directory cannot be attached as a project folder.");
    }
    if (!fs.existsSync(resolved)) {
      throw new Error(`Folder does not exist: ${resolved}`);
    }
    const st = fs.statSync(resolved);
    if (!st.isDirectory()) {
      throw new Error(`Path is a file, not a folder: ${resolved}`);
    }
    const canonical = normalizeCanonicalPath(resolved);
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    result.push(resolved);
  }
  return result;
}

export function createProjectsRouter(deps: {
  db: HarnessDb;
  expertStore: ExpertStore;
  forumEngine?: ForumEngine;
  handoffService?: ProjectHandoffService;
  provider?: AgentProvider;
  providers?: ProviderRegistry;
  abortActiveThreadRun?: (threadId: string) => void;
  terminalService?: LocalTerminalService;
  automationService?: AutomationService;
  qaUatJobService?: QaUatJobService;
  wsHub?: WsHub;
}): Router {
  const router = Router();
  const {
    db,
    expertStore,
    forumEngine,
    handoffService,
    provider,
    providers,
    abortActiveThreadRun,
    terminalService,
    automationService,
    qaUatJobService,
    wsHub,
  } = deps;

  const getProjectRoots = (project: Project): string[] =>
    project.folders.length > 0 ? project.folders : [project.path];

  const resolveProjectFolder = (project: Project, requested?: string): string => {
    const roots = getProjectRoots(project);
    if (!requested || !requested.trim()) return requireDirectory(roots[0]);
    const clean = requested.trim();
    const expanded = expandHomePath(clean);
    if (path.isAbsolute(expanded)) {
      const targetCanon = normalizeCanonicalPath(expanded);
      const bound = db.listThreads(project.id, true).find(t =>
        t.worktreePath && path.resolve(t.worktreePath) === path.resolve(expanded));
      if (bound) return resolveThreadWorkspace(bound, project);
      const exact = roots.find((r) => normalizeCanonicalPath(r) === targetCanon);
      if (exact) return requireDirectory(exact);
      for (const r of roots) {
        try {
          return assertInsideProjectRoot(r, expanded);
        } catch {
          // try next root
        }
      }
      // Also allow active Bldy-managed Git worktree folders registered to threads in this project
      const projectThreads = db.listThreads(project.id, true);
      const wtMatch = projectThreads.find(
        (t) => t.worktreePath && normalizeCanonicalPath(t.worktreePath) === targetCanon
      );
      if (wtMatch?.worktreePath && fs.existsSync(wtMatch.worktreePath)) {
        return resolveThreadWorkspace(wtMatch, project);
      }
      throw new Error("Requested folder is outside the project's attached folders.");
    }
    const byLabel = roots.find(
      (r) => (path.basename(r) || r).toLowerCase() === clean.toLowerCase()
    );
    if (byLabel) return requireDirectory(byLabel);
    return assertInsideProjectRoot(roots[0], clean);
  };

  const cleanupProjectManagedDirs = (projectId: string) => {
    const dirsToRemove = [
      path.join(getAppDataDir(), "projects", projectId),
      // Workspaces and worktrees can contain original, uncommitted user files.
    ];
    try {
      dirsToRemove.push(getAppManagedProjectExpertsDir(projectId));
    } catch {
      // ignore invalid project id
    }
    for (const dir of dirsToRemove) {
      try {
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      } catch {
        // non-fatal cleanup
      }
    }
  };

  router.post("/fs/pick-folder", async (req, res) => {
    try {
      const initialDir =
        typeof req.body?.initialDir === "string" ? req.body.initialDir : undefined;
      const prompt =
        typeof req.body?.prompt === "string" && req.body.prompt.trim()
          ? req.body.prompt.trim()
          : undefined;
      const paths = await pickNativeFolders(initialDir, prompt);
      res.json({ path: paths[0] ?? null, paths });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/fs/list", (req, res) => {
    try {
      const target = typeof req.query.path === "string" ? req.query.path : undefined;
      const includeHidden = req.query.hidden === "1" || req.query.hidden === "true";
      res.json(listDirectoryEntries(target, { includeHidden }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/detect", async (req, res) => {
    try {
      const rawPath = typeof req.body?.path === "string" ? req.body.path.trim() : "";
      const description = typeof req.body?.description === "string" ? req.body.description : "";
      const resolvedPath = rawPath ? path.resolve(expandHomePath(rawPath)) : "";
      if (resolvedPath && isBlockedSensitivePath(resolvedPath)) {
        res.status(403).json({ error: "Access to sensitive system or credential directories is blocked." });
        return;
      }
      const suggestion = await detectProjectAndSuggestExperts(resolvedPath, description);
      const suggestedName = resolvedPath
        ? path.basename(resolvedPath) || resolvedPath
        : description.trim().split(/\s+/).slice(0, 4).join(" ") || "New project";
      res.json({
        ...suggestion,
        resolvedPath,
        suggestedName,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects", async (_req, res) => {
    try {
      const projects = db.listProjects();
      res.json(projects);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects", async (req, res) => {
    try {
      const icon = parseProjectIcon(req.body?.icon);
      const explicitName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      const rawPath = typeof req.body?.path === "string" ? req.body.path.trim() : "";
      const rawFolders: string[] = Array.isArray(req.body?.folders)
        ? (req.body.folders as unknown[]).filter((v): v is string => typeof v === "string")
        : [];
      const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
      const id = crypto.randomUUID();

      const folders = resolveAndValidateFolders(
        rawFolders.length > 0 ? rawFolders : rawPath ? [rawPath] : []
      );

      if (!explicitName && folders.length === 1) {
        const canonicalTarget = normalizeCanonicalPath(folders[0]);
        const existing = db
          .listProjects()
          .find(
            (p) =>
              p.folders.length === 1 &&
              normalizeCanonicalPath(p.folders[0]) === canonicalTarget
          );
        if (existing) {
          res.status(200).json({
            project: existing,
            experts: expertStore.listProjectExperts(existing),
            alreadyExists: true,
          });
          return;
        }
      }

      let resolvedPath: string;
      if (folders.length > 0) {
        resolvedPath = folders[0];
      } else {
        resolvedPath = path.join(getManagedWorkspacesDir(), id);
        fs.mkdirSync(resolvedPath, { recursive: true });
      }

      const detectedPrimary = await detectProjectAndSuggestExperts(resolvedPath, description);
      const mergedSlugs = new Set<string>(detectedPrimary.suggestedSlugs);
      const detectedKinds = new Set<ProjectKind>([detectedPrimary.detectedKind]);

      for (const extraFolder of folders.slice(1)) {
        const extraDetected = await detectProjectAndSuggestExperts(extraFolder, description);
        for (const s of extraDetected.suggestedSlugs) mergedSlugs.add(s);
        if (extraDetected.detectedKind !== "general") {
          detectedKinds.add(extraDetected.detectedKind);
        }
      }

      const concreteKinds = Array.from(detectedKinds).filter((k) => k !== "general");
      const inferredKind: ProjectKind =
        concreteKinds.length > 1
          ? "multi"
          : concreteKinds[0] ?? detectedPrimary.detectedKind;

      const fallbackBase =
        folders.length > 0
          ? path.basename(folders[0]) || folders[0]
          : "New Project";
      const name = explicitName || fallbackBase;
      const kind: ProjectKind =
        typeof req.body?.kind === "string" &&
        ["web", "mobile", "desktop", "multi", "general"].includes(req.body.kind)
          ? (req.body.kind as ProjectKind)
          : inferredKind;

      const now = new Date().toISOString();
      const project: Project = db.createProject({
        icon: icon ?? null,
        id,
        name,
        path: resolvedPath,
        folders,
        kind,
        description,
        isGitRepo: detectedPrimary.isGitRepo,
        gitBranch: detectedPrimary.gitBranch,
        storeExpertsInRepo: Boolean(req.body?.storeExpertsInRepo),
        createdAt: now,
        updatedAt: now,
      });

      const starterSlugs: string[] = Array.isArray(req.body?.expertSlugs)
        ? (req.body.expertSlugs as string[])
        : Array.from(mergedSlugs);

      try {
        const experts = expertStore.installStarterExperts(project, starterSlugs);
        if (handoffService) {
          void handoffService.syncProjectHandoff(project, { broadcast: false }).catch(() => undefined);
        }
        wsHub?.broadcast({ type: "project.created", project });
        res.status(201).json({ project, experts, alreadyExists: false });
      } catch (installErr) {
        db.deleteProject(project.id);
        throw installErr;
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch("/projects/:id", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }

      const allowed = req.body?.allowedProviderIds;
      if (allowed != null && (!Array.isArray(allowed) ||
          allowed.some(id => typeof id !== "string" || !providers?.has(id)))) {
        res.status(400).json({ error: "Choose installed provider integrations for this project." });
        return;
      }
      const icon = parseProjectIcon(req.body?.icon);
      let nextFolders: string[] | undefined;
      let nextPath: string | undefined;
      if (Array.isArray(req.body?.folders)) {
        const rawFolders = (req.body.folders as unknown[]).filter(
          (v): v is string => typeof v === "string"
        );
        nextFolders = resolveAndValidateFolders(rawFolders);
        if (nextFolders.length > 0) {
          nextPath = nextFolders[0];
        } else {
          const managedDir = path.join(getManagedWorkspacesDir(), project.id);
          fs.mkdirSync(managedDir, { recursive: true });
          nextPath = managedDir;
        }
      }

      const effectivePath = nextPath ?? project.path;
      const gitState = await inspectGitState(effectivePath);
      const nextName =
        typeof req.body?.name === "string" && req.body.name.trim()
          ? req.body.name.trim()
          : undefined;

      let inferredKind: ProjectKind | undefined;
      if (
        !req.body?.kind &&
        nextFolders &&
        project.folders.length === 0 &&
        nextFolders.length > 0
      ) {
        const detectedKinds = new Set<ProjectKind>();
        for (const folder of nextFolders) {
          const det = await detectProjectAndSuggestExperts(folder, project.description);
          if (det.detectedKind !== "general") detectedKinds.add(det.detectedKind);
        }
        if (detectedKinds.size > 1) inferredKind = "multi";
        else if (detectedKinds.size === 1) inferredKind = Array.from(detectedKinds)[0];
      }

      const updated = db.updateProject(project.id, {
        icon,
        name: nextName,
        allowedProviderIds: Array.isArray(allowed) ? [...new Set<string>(allowed)] : allowed,
        path: nextPath,
        folders: nextFolders,
        description: typeof req.body?.description === "string" ? req.body.description : undefined,
        kind:
          typeof req.body?.kind === "string" &&
          ["web", "mobile", "desktop", "multi", "general"].includes(req.body.kind)
            ? (req.body.kind as ProjectKind)
            : inferredKind,
        storeExpertsInRepo:
          typeof req.body?.storeExpertsInRepo === "boolean"
            ? req.body.storeExpertsInRepo
            : undefined,
        isGitRepo: gitState.isGitRepo,
        gitBranch: gitState.gitBranch,
      });
      const storageLocationChanged =
        updated &&
        (updated.storeExpertsInRepo !== project.storeExpertsInRepo ||
          (updated.storeExpertsInRepo &&
            path.resolve(updated.path) !== path.resolve(project.path)));
      if (updated && storageLocationChanged) {
        expertStore.migrateProjectExpertsStorage(project, updated);
        wsHub?.broadcast({ type: "experts.updated", projectId: project.id });
      }
      // Invalidate stale provider sessions when workspace folders change so idle threads pick up the new cwd/roots
      const foldersChanged =
        updated &&
        JSON.stringify(updated.folders) !== JSON.stringify(project.folders);
      if (updated && foldersChanged) {
        for (const t of db.listThreads(project.id, true)) {
          if (!t.isRunning && t.providerSessionId) {
            db.updateThread(t.id, { providerSessionId: null }, { touchUpdatedAt: false });
          }
        }
      }
      if (updated) {
        wsHub?.broadcast({ type: "project.updated", project: updated });
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  const stopProjectActivity = async (projectId: string, cancelReason: string) => {
    automationService?.stopProjectRuns(projectId);
    terminalService?.stopProjectRuns(projectId);
    const threads = db.listThreads(projectId, true);
    for (const t of threads) {
      abortActiveThreadRun?.(t.id);
      await qaUatJobService?.cancelForThread(t.id).catch(() => undefined);
      wsHub?.cancelThreadPermissions(t.id);
      db.clearThreadQueue(t.id);
      db.cancelStreamingMessagesForThread(t.id, cancelReason);
      if (t.isRunning) {
        const targetProvider = providers?.get(t.providerId) ?? provider;
        await targetProvider?.cancelTurn(t.id).catch(() => undefined);
      }
    }
    for (const ft of db.listForumTopics(projectId)) {
      if (ft.isRunning) {
        forumEngine?.stopTopic(ft.id);
      }
    }
  };

  const handleArchiveProject = async (projectId: string) => {
    const existing = db.getProject(projectId);
    if (!existing) return null;
    await stopProjectActivity(projectId, "Project archived.");
    const archived = db.archiveProject(projectId);
    if (!archived) return null;
    wsHub?.broadcast({ type: "project.deleted", projectId });
    wsHub?.broadcast({ type: "archive.updated", totalCount: db.getArchiveTotalCount() });
    return archived;
  };

  router.delete("/projects/:id", async (req, res) => {
    const permanent = req.query.permanent === "1" || req.query.permanent === "true";
    if (permanent) {
      const existing = db.getProject(req.params.id);
      if (!existing) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (db.listArchivedWorktreeTargets(existing.id).length) {
        res.status(409).json({ error: "Restore any archived threads and explicitly detach or remove their worktrees before deleting this project." });
        return;
      }
      await stopProjectActivity(existing.id, "Project permanently deleted.");
      db.deleteProject(existing.id);
      cleanupProjectManagedDirs(existing.id);
      try {
        cleanupOrphanedAttachments(db, 10 * 60 * 1000);
      } catch {
        // non-fatal
      }
      wsHub?.broadcast({ type: "project.deleted", projectId: existing.id });
      wsHub?.broadcast({ type: "archive.updated", totalCount: db.getArchiveTotalCount() });
      res.json({ ok: true, deleted: true });
      return;
    }

    const archived = await handleArchiveProject(req.params.id);
    if (!archived) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    res.json({ ok: true, archived: true, project: archived });
  });

  router.post("/projects/:id/archive", async (req, res) => {
    const archived = await handleArchiveProject(req.params.id);
    if (!archived) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    res.json({ ok: true, archived: true, project: archived });
  });

  router.post("/projects/:id/restore", (req, res) => {
    const restored = db.restoreProject(req.params.id);
    if (!restored) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    automationService?.recomputeProjectSchedules(restored.id);
    wsHub?.broadcast({ type: "project.created", project: restored });
    wsHub?.broadcast({ type: "archive.updated", totalCount: db.getArchiveTotalCount() });
    res.json({ ok: true, project: restored });
  });

  router.get("/archive/count", (_req, res) => {
    res.json({ totalCount: db.getArchiveTotalCount() });
  });

  router.get("/archive/threads/:threadId", (req, res) => {
    const rawLimit = Number(req.query.limit ?? 100);
    const rawOffset = Number(req.query.offset ?? 0);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(500, Math.floor(rawLimit))) : 100;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
    const preview = db.getArchivedThreadPreview(req.params.threadId, limit, offset);
    if (!preview) {
      res.status(404).json({ error: "Archived thread not found." });
      return;
    }
    res.json(preview);
  });

  router.get("/archive/threads/:threadId/export", (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Archived thread not found." });
      return;
    }
    const project = db.getProject(thread.projectId);
    const messages = db.listMessages(thread.id);
    const format = String(req.query.format ?? "markdown").toLowerCase();
    if (format === "json") {
      res.json({
        thread,
        projectName: project?.name ?? "",
        exportedAt: new Date().toISOString(),
        messages,
      });
      return;
    }
    const lines: string[] = [
      `# ${thread.title}`,
      "",
      `- **Project**: ${project?.name ?? thread.projectId}`,
      `- **Model**: ${thread.model ?? "default"} (${thread.providerId})`,
      `- **Messages**: ${messages.length}`,
      `- **Updated**: ${thread.updatedAt}`,
      "",
    ];
    for (const m of messages) {
      const label = m.role === "user" ? "User" : m.role === "assistant" ? "Assistant" : "System";
      lines.push(`## ${label} (${m.createdAt})`, "");
      if (m.content.trim()) {
        lines.push(m.content.trim(), "");
      }
      if (m.toolCalls && m.toolCalls.length > 0) {
        lines.push(
          `> Tools run (${m.toolCalls.length}): ${m.toolCalls
            .slice(0, 12)
            .map((tc) => `${tc.name} (${tc.status})`)
            .join(", ")}`,
          ""
        );
      }
      if (m.attachments && m.attachments.length > 0) {
        lines.push(
          `> Attachments: ${m.attachments.map((a) => a.name).join(", ")}`,
          ""
        );
      }
      if (m.errorMessage) {
        lines.push(`> Error: ${m.errorMessage}`, "");
      }
    }
    res.json({
      threadId: thread.id,
      title: thread.title,
      totalMessages: messages.length,
      markdown: lines.join("\n"),
    });
  });

  // Cross-project global workspace search (threads + FTS5 active message hits)
  router.get("/search", (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const rawLimit = Number(req.query.limit ?? 18);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(40, Math.floor(rawLimit))) : 18;
    res.json(db.searchGlobalWorkspace(q, limit));
  });

  router.post("/archive/purge", async (_req, res) => {
    if (db.listArchivedWorktreeTargets().length) {
      res.status(409).json({ error: "Archived threads still have worktrees. Restore them and explicitly detach or remove the worktrees first." });
      return;
    }
    const { deletedProjectIds, deletedThreadCount } = db.purgeAllArchived();
    for (const pid of deletedProjectIds) {
      cleanupProjectManagedDirs(pid);
    }
    try {
      cleanupOrphanedAttachments(db, 10 * 60 * 1000);
    } catch {
      // non-fatal
    }
    wsHub?.broadcast({ type: "archive.updated", totalCount: db.getArchiveTotalCount() });
    res.json({
      ok: true,
      deletedProjects: deletedProjectIds.length,
      deletedThreads: deletedThreadCount,
    });
  });

  router.get("/archive", (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const rawKind = typeof req.query.kind === "string" ? req.query.kind : "all";
    const kind: "all" | "projects" | "threads" =
      rawKind === "projects" || rawKind === "threads" ? rawKind : "all";
    res.json(db.searchArchive(q, kind));
  });

  router.get("/projects/:id/generated-files", (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const threadId =
        typeof req.query.threadId === "string" && req.query.threadId.trim()
          ? req.query.threadId.trim()
          : null;
      const files = listProjectGeneratedFiles(db, project, threadId);
      res.json({ files });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:id/changes", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const requestedFolder = typeof req.query.folder === "string" ? req.query.folder : undefined;
      const targetRoot = resolveProjectFolder(project, requestedFolder);
      const result = await getGitChanges(targetRoot);
      if (
        normalizeCanonicalPath(targetRoot) === normalizeCanonicalPath(project.path) &&
        (result.isGitRepo !== project.isGitRepo || result.branch !== project.gitBranch)
      ) {
        db.updateProject(project.id, {
          isGitRepo: result.isGitRepo,
          gitBranch: result.branch,
        });
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/git/stage", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const targetRoot = resolveProjectFolder(
        project,
        typeof req.body?.folder === "string" ? req.body.folder : undefined
      );
      const paths = Array.isArray(req.body?.paths)
        ? req.body.paths.filter((p: unknown): p is string => typeof p === "string")
        : undefined;
      await withCheckout(targetRoot, () => stageGitFiles(targetRoot, paths));
      const result = await getGitChanges(targetRoot);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/git/unstage", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const targetRoot = resolveProjectFolder(
        project,
        typeof req.body?.folder === "string" ? req.body.folder : undefined
      );
      const paths = Array.isArray(req.body?.paths)
        ? req.body.paths.filter((p: unknown): p is string => typeof p === "string")
        : undefined;
      await withCheckout(targetRoot, () => unstageGitFiles(targetRoot, paths));
      const result = await getGitChanges(targetRoot);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/git/discard", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const targetRoot = resolveProjectFolder(
        project,
        typeof req.body?.folder === "string" ? req.body.folder : undefined
      );
      const filePath = typeof req.body?.path === "string" ? req.body.path : "";
      const untracked = Boolean(req.body?.untracked);
      const oldPath = typeof req.body?.oldPath === "string" ? req.body.oldPath : undefined;
      await withCheckout(targetRoot, () => discardGitFile(targetRoot, filePath, untracked, oldPath));
      const result = await getGitChanges(targetRoot);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/git/init", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const targetRoot = resolveProjectFolder(
        project,
        typeof req.body?.folder === "string" ? req.body.folder : undefined
      );
      const gitState = await withCheckout(targetRoot, () => initGitRepo(targetRoot));
      const updated = db.updateProject(project.id, {
        isGitRepo: gitState.isGitRepo,
        gitBranch: gitState.gitBranch,
      });
      if (updated) {
        wsHub?.broadcast({ type: "project.updated", project: updated });
      }
      const changes = await getGitChanges(targetRoot);
      res.json({ ok: true, project: updated ?? project, ...changes });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/git/commit", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const targetRoot = resolveProjectFolder(
        project,
        typeof req.body?.folder === "string" ? req.body.folder : undefined
      );
      const message = typeof req.body?.message === "string" ? req.body.message : "";
      const committed = await withCheckout(targetRoot, () => commitGitChanges(targetRoot, message));
      const changes = await getGitChanges(targetRoot);
      res.json({ ok: true, ...committed, ...changes });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/git/generate-commit-message", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const targetRoot = resolveProjectFolder(
        project,
        typeof req.body?.folder === "string" ? req.body.folder : undefined
      );
      const { statusText, diffText, stagedOnly } = await getGitDiffSummaryForCommit(targetRoot);
      if (!statusText && !diffText) {
        res.status(400).json({ error: "No changes to summarize for a commit message." });
        return;
      }

      // Deterministic fallback from changed filenames
      const fileNames = statusText
        .split(/\r?\n/)
        .map((line) => line.slice(3).trim())
        .filter(Boolean)
        .map((f) => path.basename(f));
      let message =
        fileNames.length === 1
          ? `chore: update ${fileNames[0]}`
          : fileNames.length > 1
            ? `chore: update ${fileNames.slice(0, 2).join(", ")}${fileNames.length > 2 ? ` (+${fileNames.length - 2} files)` : ""}`
            : "chore: update workspace changes";

      const activeProv = providers
        ? await providers.pickAuthenticatedProvider().catch(() => null)
        : provider ?? null;
      if (activeProv) {
        try {
          const st = await activeProv.getStatus().catch(() => null);
          if (st?.authenticated) {
            const gen = await activeProv.runHeadlessPrompt({
              projectId: project.id,
              cwd: targetRoot,
              effort: "low",
              timeoutMs: 15000,
              prompt: `Write a single-line conventional git commit message (max 72 chars, imperative mood, no trailing period, no quotes, no markdown fences, no em dashes) summarizing these ${stagedOnly ? "staged" : "working tree"} changes.\n\nGit status:\n${statusText}\n\nDiff:\n${diffText}`,
            });
            const cleaned = gen.text
              .replace(/^```[\s\S]*?\n/, "")
              .replace(/```$/g, "")
              .split(/\r?\n/)
              .map((l: string) => l.trim().replace(/^["'`]+|["'`]+$/g, ""))
              .find((l: string) => l.length >= 6);
            if (cleaned) {
              message = cleaned.replace(/\u2014/g, "-").slice(0, 96);
            }
          }
        } catch {
          // Keep deterministic fallback message cleanly
        }
      }

      res.json({ message, stagedOnly });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Project Rules (AGENTS.md / CLAUDE.md)
  router.get("/projects/:id/rules", (req, res) => {
    const project = db.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const fileName = typeof req.query.fileName === "string" ? req.query.fileName : undefined;
    res.json(getProjectRules(project, fileName));
  });

  router.put("/projects/:id/rules", (req, res) => {
    const project = db.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    try {
      const target = req.body?.target === "global" ? "global" : "project";
      const fileName = typeof req.body?.fileName === "string" ? req.body.fileName : undefined;
      const content = typeof req.body?.content === "string" ? req.body.content : "";
      const doc = saveProjectRules(project, { target, fileName, content });
      res.json(doc);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/rules/init", async (req, res) => {
    const project = db.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    try {
      const activeProv = providers
        ? await providers.pickAuthenticatedProvider().catch(() => null)
        : provider ?? null;
      const doc = await generateInitialProjectRules(project, activeProv);
      res.json(doc);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Custom Slash Commands (.bldy/commands/*.md, .claude/commands/*.md, ~/.bldy/commands/*.md)
  router.get("/projects/:id/commands", (req, res) => {
    const project = db.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    res.json({ commands: listCustomSlashCommands(project) });
  });

  // "Open In..." local IDE / Terminal / Finder launcher
  router.get("/open-in/targets", (_req, res) => {
    res.json({ targets: listOpenInTargets() });
  });

  router.post("/projects/:id/open-in", async (req, res) => {
    const project = db.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    try {
      const appId = typeof req.body?.appId === "string" ? req.body.appId.trim() : "finder";
      const threadId = typeof req.body?.threadId === "string" ? req.body.threadId.trim() : "";
      let targetRoot: string | null = null;
      if (threadId) {
        const t = db.getThread(threadId);
        if (!t || t.projectId !== project.id) throw new Error("Thread does not belong to this project.");
        if (t.worktreePath || t.worktreeBranch) targetRoot = resolveThreadWorkspace(t, project);
      }
      if (!targetRoot) {
        targetRoot = resolveProjectFolder(
          project,
          typeof req.body?.folder === "string" ? req.body.folder : undefined
        );
      }
      await openPathInApp(targetRoot, appId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Live local servers detected in this project / active thread
  router.get("/projects/:id/running-servers", async (req, res) => {
    const project = db.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    try {
      const threadId = typeof req.query.threadId === "string" ? req.query.threadId.trim() : "";
      const thread = threadId ? db.getThread(threadId) : null;
      const validThread = thread && thread.projectId === project.id ? thread : null;
      const messages = validThread ? db.listMessages(validThread.id) : [];
      const servers = await listProjectRunningServers({
        project,
        thread: validThread,
        messages,
        terminalService,
      });
      res.json({ servers });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/running-servers/stop", async (req, res) => {
    const project = db.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const pid = Number(req.body?.pid);
    const terminalRunId =
      typeof req.body?.terminalRunId === "string" ? req.body.terminalRunId.trim() : null;
    const threadId = typeof req.body?.threadId === "string" ? req.body.threadId.trim() : "";
    const thread = threadId ? db.getThread(threadId) : null;
    const validThread = thread && thread.projectId === project.id ? thread : null;
    const messages = validThread ? db.listMessages(validThread.id) : [];
    try {
      const result = await stopProjectRunningServer({
        project,
        thread: validThread,
        messages,
        terminalService,
        pid,
        terminalRunId,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/running-servers/open", async (req, res) => {
    const project = db.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    try {
      const result = await openLocalServerInChrome(url);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:id/git/branches", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const targetRoot = resolveProjectFolder(
        project,
        typeof req.query.folder === "string" ? req.query.folder : undefined
      );
      const result = await listGitBranches(targetRoot);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/git/checkout", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const targetRoot = resolveProjectFolder(
        project,
        typeof req.body?.folder === "string" ? req.body.folder : undefined
      );
      const branch = typeof req.body?.branch === "string" ? req.body.branch : "";
      const create = Boolean(req.body?.create);
      const checked = await withCheckout(targetRoot, () => checkoutGitBranch(targetRoot, branch, create));
      const targetCanon = normalizeCanonicalPath(targetRoot);
      if (targetCanon === normalizeCanonicalPath(project.path)) {
        const updated = db.updateProject(project.id, { gitBranch: checked.branch });
        if (updated) wsHub?.broadcast({ type: "project.updated", project: updated });
      } else {
        const matchingWtThreads = db
          .listThreads(project.id, true)
          .filter((t) => t.worktreePath && normalizeCanonicalPath(t.worktreePath) === targetCanon);
        for (const wtThread of matchingWtThreads) {
          const updatedThread = db.updateThread(wtThread.id, { worktreeBranch: checked.branch });
          if (updatedThread) {
            wsHub?.broadcast({ type: "thread.updated", thread: updatedThread });
          }
        }
      }
      const changes = await getGitChanges(targetRoot);
      res.json({ ok: true, ...changes });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:id/browse", (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const folderParam = typeof req.query.folder === "string" ? req.query.folder : undefined;
      const relDir = typeof req.query.dir === "string" ? req.query.dir : "";
      const targetRoot = resolveProjectFolder(project, folderParam);
      res.json(listProjectFolderEntries(targetRoot, relDir));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:id/files", (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const roots = getProjectRoots(project);
      const sub = typeof req.query.path === "string" && req.query.path ? req.query.path : roots[0];
      let safeDir: string | null = null;
      for (const root of roots) {
        try {
          safeDir = assertInsideProjectRoot(root, sub);
          break;
        } catch {
          // try next attached folder
        }
      }
      if (!safeDir) {
        throw new Error("Path is outside the project's attached folders.");
      }
      const includeHidden = req.query.hidden === "1" || req.query.hidden === "true";
      res.json(listDirectoryEntries(safeDir, { includeHidden }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:id/git/branch-diff", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const folder = resolveProjectFolder(
        project,
        typeof req.query.folder === "string" ? req.query.folder : undefined
      );
      const base = typeof req.query.base === "string" ? req.query.base : undefined;
      const result = await getGitBranchDiff(folder, base);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:id/search-files", (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const q = typeof req.query.q === "string" ? req.query.q : "";
      const requestedFolder =
        typeof req.query.folder === "string" && req.query.folder.trim()
          ? req.query.folder.trim()
          : undefined;
      if (requestedFolder) {
        const resolved = resolveProjectFolder(project, requestedFolder);
        res.json(searchProjectFiles(resolved, q, 24));
        return;
      }
      const roots = getProjectRoots(project);
      if (roots.length === 1) {
        res.json(searchProjectFiles(roots[0], q, 16));
        return;
      }
      const lowerQ = q.trim().toLowerCase();
      // Disambiguate colliding folder basenames across multi-folder projects
      const baseCounts = new Map<string, number>();
      for (const root of roots) {
        const b = path.basename(root) || root;
        baseCounts.set(b, (baseCounts.get(b) ?? 0) + 1);
      }
      const combined = roots.flatMap((root) => {
        const base = path.basename(root) || root;
        const parentBase = path.basename(path.dirname(root));
        const label = (baseCounts.get(base) ?? 0) > 1 && parentBase ? `${parentBase}/${base}` : base;
        const lowerLabel = label.toLowerCase();
        // Allow typing `folderLabel/path` in `@` search across multi-folder projects
        const strippedQuery =
          lowerQ.startsWith(`${lowerLabel}/`)
            ? q.trim().slice(label.length + 1)
            : lowerQ === lowerLabel
              ? ""
              : q;
        return searchProjectFiles(root, strippedQuery, 14).map((item) => {
          const prefixed = `${label}/${item.relativePath}`;
          const lowerName = item.name.toLowerCase();
          const lowerPrefixed = prefixed.toLowerCase();
          const score = !lowerQ
            ? prefixed.split("/").length
            : lowerPrefixed.startsWith(lowerQ)
              ? 0
              : lowerName === lowerQ
                ? 0.2
                : lowerName.startsWith(lowerQ)
                  ? 1
                  : lowerName.includes(lowerQ)
                    ? 2
                    : lowerPrefixed.includes(lowerQ)
                      ? 3
                      : 4;
          return {
            relativePath: prefixed,
            name: item.name,
            size: item.size,
            kind: item.kind,
            score,
          };
        });
      });
      combined.sort(
        (a, b) => a.score - b.score || a.relativePath.length - b.relativePath.length
      );
      res.json(
        combined
          .slice(0, 20)
          .map(({ relativePath, name, size, kind }) => ({ relativePath, name, size, kind }))
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:id/file", (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const filePath = typeof req.query.path === "string" ? req.query.path : "";
      if (!filePath) {
        res.status(400).json({ error: "Missing path parameter." });
        return;
      }
      const requestedFolder =
        typeof req.query.folder === "string" && req.query.folder.trim()
          ? req.query.folder.trim()
          : undefined;
      if (requestedFolder) {
        const resolved = resolveProjectFolder(project, requestedFolder);
        res.json(readProjectFilePreview(resolved, filePath));
        return;
      }
      const projectRoots = getProjectRoots(project);
      const wtRoots = db
        .listThreads(project.id, true)
        .map((t) => t.worktreePath)
        .filter((p): p is string => Boolean(p && fs.existsSync(p)));
      const roots = Array.from(new Set([...projectRoots, ...wtRoots]));
      // Try multi-folder label prefix first (supports both "base/rel" and disambiguated "parent/base/rel")
      if (roots.length > 1 && !path.isAbsolute(filePath)) {
        const baseCounts = new Map<string, number>();
        for (const r of roots) {
          const b = path.basename(r) || r;
          baseCounts.set(b, (baseCounts.get(b) ?? 0) + 1);
        }
        const labeledRoots = roots.map((r) => {
          const b = path.basename(r) || r;
          const label =
            (baseCounts.get(b) ?? 0) > 1
              ? `${path.basename(path.dirname(r))}/${b}`
              : b;
          return { root: r, label, base: b };
        });
        for (const entry of labeledRoots) {
          for (const prefix of [entry.label, entry.base]) {
            if (filePath.startsWith(`${prefix}/`)) {
              const rest = filePath.slice(prefix.length + 1);
              if (rest) {
                try {
                  res.json(readProjectFilePreview(entry.root, rest));
                  return;
                } catch {
                  // try next root
                }
              }
            }
          }
        }
      }
      let lastErr: unknown = null;
      for (const root of roots) {
        try {
          res.json(readProjectFilePreview(root, filePath));
          return;
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("File not found in project folders.");
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Living Project Handoff File (.bldy/HANDOFF.md)
  router.get("/projects/:id/handoff", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (!handoffService) {
        res.status(503).json({ error: "Handoff service unavailable." });
        return;
      }
      const doc = await handoffService.getProjectHandoff(project, { autoCreate: true });
      res.json(doc);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/handoff/sync", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (!handoffService) {
        res.status(503).json({ error: "Handoff service unavailable." });
        return;
      }
      const doc = await handoffService.syncProjectHandoff(project, { broadcast: true });
      res.json(doc);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.put("/projects/:id/handoff", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (!handoffService) {
        res.status(503).json({ error: "Handoff service unavailable." });
        return;
      }
      if (typeof req.body?.content !== "string") {
        res.status(400).json({ error: "Markdown content string is required." });
        return;
      }
      const doc = await handoffService.saveProjectHandoffContent(project, req.body.content);
      res.json(doc);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:id/handoff/summarize", async (req, res) => {
    try {
      const project = db.getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (!handoffService) {
        res.status(503).json({ error: "Handoff service unavailable." });
        return;
      }
      const requestedProviderId =
        typeof req.body?.providerId === "string" && req.body.providerId.trim()
          ? req.body.providerId.trim()
          : undefined;
      const targetProvider = providers
        ? await providers.pickAuthenticatedProvider(requestedProviderId)
        : provider;
      if (!targetProvider) {
        res.status(503).json({ error: "No active AI provider is available to summarize handoff." });
        return;
      }
      const rawRequestedModel =
        typeof req.body?.model === "string" && req.body.model.trim()
          ? req.body.model.trim()
          : null;
      // Only pass requestedModel if it belongs to targetProvider's catalog to avoid foreign model slug failures
      let safeModel: string | null = null;
      if (rawRequestedModel) {
        const providerStatus = await targetProvider.getStatus().catch(() => null);
        if (
          !providerStatus?.models.length ||
          providerStatus.models.some((m) => m.value === rawRequestedModel)
        ) {
          safeModel = rawRequestedModel;
        }
      }
      const doc = await handoffService.generateAiHandoffBrief(
        project,
        targetProvider,
        safeModel
      );
      res.json(doc);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
