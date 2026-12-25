import { Router } from "express";
import multer from "multer";
import type { ExpertCategory, ExpertCharacterId } from "../../shared/types.js";
import type { HarnessDb } from "../db.js";
import { buildWebGroundedExpert, refreshExpertWebDocs } from "../experts/builder.js";
import { extractUploadedFileAsMarkdown, fetchUrlAsMarkdown } from "../experts/ingest.js";
import { extractExplicitMentions, routeSpecialistsLocally } from "../experts/router.js";
import { STARTER_EXPERTS } from "../experts/starterLibrary.js";
import type { ExpertStore } from "../experts/store.js";
import type { AgentProvider } from "../providers/types.js";
import type { WsHub } from "../wsHub.js";

const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: { fileSize: 15 * 1024 * 1024 },
} as multer.Options);

export function createExpertsRouter(deps: {
  db: HarnessDb;
  store: ExpertStore;
  provider: AgentProvider;
  wsHub: WsHub;
}): Router {
  const router = Router();
  const { db, store, provider, wsHub } = deps;

  router.get("/experts/starter", (_req, res) => {
    res.json(STARTER_EXPERTS);
  });

  router.get("/experts/global", (_req, res) => {
    res.json(store.listGlobalExperts());
  });

  router.delete("/experts/global/:slug", (req, res) => {
    try {
      store.deleteGlobalExpert(req.params.slug);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/projects/:projectId/experts", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    res.json(store.listProjectExperts(project));
  });

  // Preview existing local playbooks only. No model calls, installation or draft logging.
  router.post("/projects/:projectId/experts/preview", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project || project.archivedAt) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    if (!prompt || (req.body.depth === "off" && !extractExplicitMentions(prompt, store.listProjectExperts(project)).size)) {
      res.json([]);
      return;
    }
    const matches = routeSpecialistsLocally(db, store, project, prompt);
    res.json(matches.map(({ expert, reason }) => ({ slug: expert.slug, name: expert.name, reason })));
  });

  router.get("/projects/:projectId/experts/search", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const slug = typeof req.query.slug === "string" ? req.query.slug : undefined;
    res.json(db.searchExpertChunks(project.id, q, { expertSlug: slug, limit: 12 }));
  });

  router.get("/projects/:projectId/experts/:slug", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const expert = store.getProjectExpert(project, req.params.slug);
    if (!expert) {
      res.status(404).json({ error: "Expert not found." });
      return;
    }
    res.json(expert);
  });

  router.post("/projects/:projectId/experts", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      const field = typeof req.body?.field === "string" ? req.body.field.trim() : name;
      if (!name) {
        res.status(400).json({ error: "Expert name is required." });
        return;
      }
      const explicitSlug =
        typeof req.body?.slug === "string" && req.body.slug.trim()
          ? req.body.slug.trim()
          : undefined;
      const resolvedSlug = explicitSlug ?? store.resolveUniqueSlug(project, name);
      const expert = store.createOrUpdateExpert(project, {
        slug: resolvedSlug,
        name,
        field,
        summary: typeof req.body?.summary === "string" ? req.body.summary : `Specialist in ${field}.`,
        category: req.body?.category as ExpertCategory | undefined,
        color: typeof req.body?.color === "string" ? req.body.color : undefined,
        avatar: typeof req.body?.avatar === "string" ? (req.body.avatar as ExpertCharacterId) : undefined,
        triggers: Array.isArray(req.body?.triggers) ? req.body.triggers : undefined,
        autoConsult:
          typeof req.body?.autoConsult === "boolean" ? req.body.autoConsult : undefined,
        preferredModel:
          req.body?.preferredModel !== undefined
            ? typeof req.body.preferredModel === "string" && req.body.preferredModel.trim()
              ? req.body.preferredModel.trim()
              : null
            : undefined,
        preferredThoughtLevel:
          req.body?.preferredThoughtLevel !== undefined
            ? typeof req.body.preferredThoughtLevel === "string" &&
              req.body.preferredThoughtLevel.trim()
              ? req.body.preferredThoughtLevel.trim()
              : null
            : undefined,
        playbook: typeof req.body?.playbook === "string" ? req.body.playbook : undefined,
        memory: typeof req.body?.memory === "string" ? req.body.memory : undefined,
      });
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.status(201).json(expert);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:projectId/experts/reindex", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    store.reindexProject(project);
    res.json({ ok: true, experts: store.listProjectExperts(project) });
  });

  router.post("/projects/:projectId/experts/install-starters", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const slugs = Array.isArray(req.body?.slugs) ? (req.body.slugs as string[]) : [];
    const installed = store.installStarterExperts(project, slugs);
    wsHub.broadcast({ type: "experts.updated", projectId: project.id });
    res.json(installed);
  });

  router.post("/projects/:projectId/experts/upgrade-starters", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const slugs = Array.isArray(req.body?.slugs) ? (req.body.slugs as string[]) : undefined;
    const result = store.upgradeStarterExperts(project, slugs);
    wsHub.broadcast({ type: "experts.updated", projectId: project.id });
    res.json({
      upgradedCount: result.upgraded.length,
      skipped: result.skipped,
      upgradedSlugs: result.upgraded.map((e) => e.slug),
      experts: result.experts,
    });
  });

  router.post("/projects/:projectId/experts/import-global", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const slug = typeof req.body?.slug === "string" ? req.body.slug : "";
      const expert = store.importGlobalExpertToProject(project, slug);
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.json(expert);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:projectId/experts/build", async (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const field = typeof req.body?.field === "string" ? req.body.field.trim() : "";
    if (!field) {
      res.status(400).json({ error: "Specialty field is required." });
      return;
    }

    const seedUrls = Array.isArray(req.body?.seedUrls)
      ? (req.body.seedUrls as string[])
      : typeof req.body?.seedUrls === "string"
        ? req.body.seedUrls
            .split(/[\n,]/)
            .map((s: string) => s.trim())
            .filter(Boolean)
        : [];

    try {
      const expert = await buildWebGroundedExpert(
        {
          project,
          field,
          name: typeof req.body?.name === "string" ? req.body.name.trim() : undefined,
          category: req.body?.category as ExpertCategory | undefined,
          seedUrls,
          notes: typeof req.body?.notes === "string" ? req.body.notes.trim() : undefined,
          fetchWebDocs: req.body?.fetchWebDocs !== false,
        },
        {
          store,
          provider,
          onProgress: (progress) => {
            wsHub.broadcast({ type: "expert.build_progress", progress });
          },
        }
      );
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.status(201).json(expert);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:projectId/experts/:slug/save-global", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      store.saveExpertToGlobalLibrary(project, req.params.slug);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete("/projects/:projectId/experts/:slug", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      store.deleteExpert(project, req.params.slug);
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:projectId/experts/:slug/references/url", async (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
      if (!url) {
        res.status(400).json({ error: "URL is required." });
        return;
      }
      const doc = await fetchUrlAsMarkdown(url, { provider, projectId: project.id, cwd: project.path });
      const updated = store.saveReference(
        project,
        req.params.slug,
        doc.fileName,
        {
          title: doc.title,
          sourceUrl: doc.sourceUrl,
          fetchedAt: doc.fetchedAt,
          sourceType: "web",
        },
        doc.markdown
      );
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.status(201).json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post(
    "/projects/:projectId/experts/:slug/references/upload",
    upload.array("files", 12),
    async (req, res) => {
      try {
        const projectId = String(req.params.projectId);
        const slug = String(req.params.slug);
        const project = db.getProject(projectId);
        if (!project) {
          res.status(404).json({ error: "Project not found." });
          return;
        }
        const files = (req.files as Express.Multer.File[] | undefined) ?? [];
        if (files.length === 0) {
          res.status(400).json({ error: "No files uploaded." });
          return;
        }

        let updated = store.getProjectExpert(project, slug);
        if (!updated) {
          res.status(404).json({ error: "Expert not found." });
          return;
        }

        const errors: string[] = [];
        for (const f of files) {
          try {
            const doc = await extractUploadedFileAsMarkdown(f.buffer, f.originalname);
            updated = store.saveReference(
              project,
              slug,
              doc.fileName,
              {
                title: doc.title,
                sourceUrl: null,
                fetchedAt: doc.fetchedAt,
                sourceType: "upload",
              },
              doc.markdown
            );
          } catch (err) {
            errors.push(`${f.originalname}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        wsHub.broadcast({ type: "experts.updated", projectId: project.id });
        res.status(201).json({ expert: updated, errors });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  router.get("/projects/:projectId/experts/:slug/references/:fileName", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const content = store.readReferenceContent(project, req.params.slug, req.params.fileName);
    if (!content) {
      res.status(404).json({ error: "Reference document not found." });
      return;
    }
    res.json(content);
  });

  router.delete("/projects/:projectId/experts/:slug/references/:fileName", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const updated = store.deleteReference(project, req.params.slug, req.params.fileName);
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:projectId/experts/:slug/references/refresh", async (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const result = await refreshExpertWebDocs(project, req.params.slug, { store, provider });
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:projectId/experts/:slug/memory", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
      if (!note) {
        res.status(400).json({ error: "Memory note cannot be empty." });
        return;
      }
      const updated = store.appendMemory(project, req.params.slug, note);
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/projects/:projectId/experts/:slug/memory/clear", (req, res) => {
    try {
      const project = db.getProject(req.params.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      const updated = store.clearMemory(project, req.params.slug);
      wsHub.broadcast({ type: "experts.updated", projectId: project.id });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
