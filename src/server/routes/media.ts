import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { Router } from "express";
import multer from "multer";
import {
  createFolderAttachment,
  deleteStoredAttachment,
  readStoredAttachment,
  sanitizeDisplayFileName,
  saveUploadedAttachment,
} from "../attachments.js";
import { getAppDataDir, type HarnessDb } from "../db.js";
import {
  assertInsideProjectRoot,
  expandHomePath,
  isBlockedSensitivePath,
  normalizeCanonicalPath,
} from "../fsService.js";
import {
  composeUatVideo,
  getUatVideoCapabilities,
  type UatStoryboardStepInput,
  type UatVideoChapterInput,
} from "../uatVideoService.js";
import {
  DEFAULT_KOKORO_VOICE,
  ensureKokoroLoaded,
  resolveKokoroVoiceId,
  synthesizeKokoroWavBuffer,
} from "../kokoroTtsService.js";
import type { QaUatJobService } from "../qaUatJobService.js";
import type { LocalVoiceService } from "../voiceService.js";
import type { WsHub } from "../wsHub.js";

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: { fileSize: 25 * 1024 * 1024, files: 10 },
} as multer.Options);

const audioUpload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
} as multer.Options);

const SAFE_INLINE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/ogg",
  "audio/webm",
  "audio/flac",
  "audio/aac",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-m4v",
  "text/vtt",
]);

function buildContentDisposition(disposition: "inline" | "attachment", rawName: string): string {
  const clean = sanitizeDisplayFileName(rawName, ".bin");
  const asciiFallback = clean
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_")
    .slice(0, 120) || "attachment";
  const encoded = encodeURIComponent(clean);
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

const LOCAL_MEDIA_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".ogv": "video/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".flac": "audio/flac",
  ".aac": "audio/aac",
  ".pdf": "application/pdf",
};

function isPathInsideRoot(candidateCanon: string, rootPath: string): boolean {
  const rootCanon = normalizeCanonicalPath(rootPath);
  const sep = path.sep;
  return candidateCanon === rootCanon || candidateCanon.startsWith(`${rootCanon}${sep}`);
}

export function createMediaRouter(deps: {
  db: HarnessDb;
  voiceService: LocalVoiceService;
  wsHub?: WsHub;
  qaUatJobService?: QaUatJobService;
  resolveActiveRunMessage?: (opts: {
    threadId?: string;
    projectId?: string;
  }) => { threadId: string; messageId: string } | null;
}): Router {
  const router = Router();
  const { db, voiceService, wsHub, qaUatJobService, resolveActiveRunMessage } = deps;

  router.post("/attachments", attachmentUpload.array("files", 10), (req, res) => {
    try {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: "No files uploaded." });
        return;
      }
      const saved = files.map((f) =>
        saveUploadedAttachment(f.buffer, f.originalname, f.mimetype)
      );
      res.status(201).json({ attachments: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/attachments/folders", (req, res) => {
    try {
      const body = (req.body ?? {}) as { paths?: unknown; projectId?: unknown };
      const rawPaths = Array.isArray(body.paths)
        ? body.paths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        : [];
      if (rawPaths.length === 0) {
        res.status(400).json({ error: "At least one folder path is required." });
        return;
      }
      const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
      const project = projectId ? db.getProject(projectId) : null;
      const projectRoots = project
        ? project.folders && project.folders.length > 0
          ? project.folders
          : [project.path]
        : [];
      const created = rawPaths
        .slice(0, 12)
        .map((folderPath) => createFolderAttachment(folderPath, projectRoots));
      res.status(201).json({ attachments: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/attachments/:id", (req, res) => {
    try {
      const stored = readStoredAttachment(req.params.id);
      if (!stored) {
        res.status(404).json({ error: "Attachment not found." });
        return;
      }
      const downloadRequested = req.query.download === "1";
      const safeInline = !downloadRequested && SAFE_INLINE_MIMES.has(stored.mimeType);
      const serveContentType = safeInline
        ? stored.mimeType
        : stored.mimeType.startsWith("text/") && stored.mimeType !== "text/html"
          ? "text/plain; charset=utf-8"
          : "application/octet-stream";

      const inlineCsp = safeInline
        ? "default-src 'none'; media-src 'self'; object-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'"
        : "default-src 'none'; sandbox; frame-ancestors 'none'";

      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader("X-Frame-Options", safeInline ? "SAMEORIGIN" : "DENY");
      res.setHeader("Content-Security-Policy", inlineCsp);
      res.setHeader("Cache-Control", "private, max-age=86400");
      res.setHeader("Content-Type", serveContentType);
      res.setHeader(
        "Content-Disposition",
        buildContentDisposition(safeInline ? "inline" : "attachment", stored.name)
      );
      res.sendFile(
        stored.filePath,
        {
          dotfiles: "allow",
          headers: {
            "Content-Type": serveContentType,
            "X-Content-Type-Options": "nosniff",
            "Cross-Origin-Resource-Policy": "same-origin",
            "X-Frame-Options": safeInline ? "SAMEORIGIN" : "DENY",
            "Content-Security-Policy": inlineCsp,
            "Content-Disposition": buildContentDisposition(
              safeInline ? "inline" : "attachment",
              stored.name
            ),
          },
        },
        (err) => {
          if (err && !res.headersSent) {
            res.status(404).json({ error: "Attachment file unavailable." });
          }
        }
      );
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ error: "Could not serve attachment." });
      }
    }
  });

  router.delete("/attachments/:id", (req, res) => {
    const id = req.params.id;
    if (!/^[a-f0-9-]{36}$/i.test(id)) {
      res.status(400).json({ error: "Invalid attachment ID." });
      return;
    }
    if (db.isAttachmentReferenced(id)) {
      res.status(409).json({ error: "Attachment is still referenced by a saved message." });
      return;
    }
    const deleted = deleteStoredAttachment(id);
    res.json({ ok: deleted });
  });

  // Serve local visual/audiovisual media files (generated images, screenshots, videos, audio, PDFs)
  // strictly restricted to allowlisted media extensions inside project folders and trusted local media roots.
  router.get("/media/local", (req, res) => {
    try {
      const rawParam = typeof req.query.path === "string" ? req.query.path.trim() : "";
      if (!rawParam) {
        res.status(400).json({ error: "Missing media path." });
        return;
      }

      const rawProjectId =
        typeof req.query.projectId === "string" && req.query.projectId.trim()
          ? req.query.projectId.trim()
          : null;
      const scopedProject =
        rawProjectId && /^[a-z0-9_-]{4,80}$/i.test(rawProjectId)
          ? db.getProject(rawProjectId)
          : null;
      const projectId = scopedProject ? scopedProject.id : null;

      let cleaned = rawParam.replace(/#L\d+(?:-L?\d+)?$/i, "");
      if (/^file:\/\//i.test(cleaned)) {
        try {
          cleaned = fileURLToPath(cleaned);
        } catch {
          cleaned = cleaned.replace(/^file:\/\//i, "");
        }
      }
      // Only decode URI-encoded paths once if the literal path does not already exist
      if (cleaned.includes("%") && !fs.existsSync(expandHomePath(cleaned))) {
        try {
          cleaned = decodeURIComponent(cleaned);
        } catch {
          // keep original if not valid URI encoding
        }
      }
      cleaned = expandHomePath(cleaned);

      let resolvedPath: string | null = null;

      if (path.isAbsolute(cleaned)) {
        resolvedPath = path.resolve(cleaned);
      } else if (scopedProject) {
        const roots = [
          ...(scopedProject.folders.length > 0 ? scopedProject.folders : [scopedProject.path]),
          ...db
            .listThreads(scopedProject.id, true)
            .map((t) => t.worktreePath)
            .filter((p): p is string => Boolean(p && fs.existsSync(p))),
        ];
        for (const root of roots) {
          try {
            const candidate = assertInsideProjectRoot(root, cleaned);
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
              resolvedPath = candidate;
              break;
            }
          } catch {
            // try next folder
          }
        }
      }

      if (!resolvedPath || !fs.existsSync(resolvedPath)) {
        res.status(404).json({ error: "Media file not found." });
        return;
      }

      const realPath = fs.realpathSync(resolvedPath);
      const stat = fs.statSync(realPath);
      if (!stat.isFile()) {
        res.status(400).json({ error: "Requested path is not a file." });
        return;
      }

      const ext = path.extname(realPath).toLowerCase();
      const mimeType = LOCAL_MEDIA_MIME_BY_EXT[ext];
      if (!mimeType) {
        res.status(403).json({ error: "Only visual and audiovisual media files can be previewed." });
        return;
      }

      // Verify path is inside an attached project folder or trusted local agent artifact directory.
      // Explicit agent artifact media subdirectories (under ~/.gemini, ~/.codex, ~/.bldy) are carved out
      // strictly for allowlisted media extensions checked above, while credential files remain blocked.
      const home = os.homedir();
      const appDataDir = getAppDataDir();
      const explicitArtifactMediaRoots: string[] = [
        path.join(home, ".gemini", "antigravity", "brain"),
        path.join(home, ".gemini", "antigravity-cli", "brain"),
        path.join(home, ".codex", "tmp"),
        path.join(home, ".codex", "sessions"),
        path.join(appDataDir, "uploads"),
        path.join(appDataDir, "projects"),
        path.join(appDataDir, "worktrees"),
        projectId
          ? path.join(appDataDir, "workspaces", projectId)
          : path.join(appDataDir, "workspaces"),
      ];
      const candidateCanon = normalizeCanonicalPath(realPath);
      const inExplicitMediaRoot = explicitArtifactMediaRoots.some((root) =>
        isPathInsideRoot(candidateCanon, root)
      );

      if (!inExplicitMediaRoot && isBlockedSensitivePath(realPath)) {
        res.status(403).json({ error: "Access to sensitive directories is blocked." });
        return;
      }

      const allowedRoots: string[] = [
        ...explicitArtifactMediaRoots,
        os.tmpdir(),
        "/tmp",
        "/private/tmp",
      ];
      if (scopedProject) {
        if (scopedProject.path) allowedRoots.push(scopedProject.path);
        for (const f of scopedProject.folders ?? []) allowedRoots.push(f);
        for (const t of db.listThreads(scopedProject.id, true)) {
          if (t.worktreePath && fs.existsSync(t.worktreePath)) {
            allowedRoots.push(t.worktreePath);
          }
        }
      } else {
        for (const proj of db.listProjects()) {
          if (proj.path) allowedRoots.push(proj.path);
          for (const f of proj.folders ?? []) allowedRoots.push(f);
        }
      }

      const isAllowed = allowedRoots.some((root) => isPathInsideRoot(candidateCanon, root));
      if (!isAllowed) {
        res.status(403).json({ error: "Media path is outside allowed local workspace and media folders." });
        return;
      }

      const downloadRequested = req.query.download === "1";
      const isSvg = mimeType === "image/svg+xml";
      // Never serve untrusted workspace SVGs inline (matches /attachments/:id hardening)
      const forceDownload = downloadRequested || isSvg;
      const fileName = sanitizeDisplayFileName(path.basename(realPath), ext);
      const csp = forceDownload
        ? "default-src 'none'; sandbox; frame-ancestors 'none'"
        : isSvg
          ? "default-src 'none'; sandbox; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'"
          : "default-src 'none'; media-src 'self'; object-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'";
      const disposition = buildContentDisposition(
        forceDownload ? "attachment" : "inline",
        fileName
      );

      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader("X-Frame-Options", forceDownload ? "DENY" : "SAMEORIGIN");
      res.setHeader("Content-Security-Policy", csp);
      res.setHeader("Cache-Control", "private, max-age=300");
      res.setHeader("Content-Type", mimeType);
      res.setHeader("Content-Disposition", disposition);

      res.sendFile(
        realPath,
        {
          dotfiles: "allow",
          headers: {
            "Content-Type": mimeType,
            "X-Content-Type-Options": "nosniff",
            "Cross-Origin-Resource-Policy": "same-origin",
            "X-Frame-Options": forceDownload ? "DENY" : "SAMEORIGIN",
            "Content-Security-Policy": csp,
            "Content-Disposition": disposition,
          },
        },
        (err) => {
          if (err && !res.headersSent) {
            res.status(404).json({ error: "Media file unavailable." });
          }
        }
      );
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ error: "Could not serve media file." });
      }
    }
  });

  router.get("/voice/status", (_req, res) => {
    res.json(voiceService.getStatus());
  });

  router.post("/voice/model", async (req, res) => {
    try {
      const modelId = typeof req.body?.modelId === "string" ? req.body.modelId.trim() : "";
      const language = typeof req.body?.language === "string" ? req.body.language.trim() : undefined;
      const preload = req.body?.preload !== false;
      const status = await voiceService.setModel(modelId, preload, language);
      res.json(status);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post(
    "/voice/transcribe",
    express.raw({
      type: ["application/octet-stream", "audio/wav", "audio/x-wav", "audio/pcm"],
      limit: "25mb",
    }),
    async (req, res, next) => {
      if (Buffer.isBuffer(req.body) && req.body.byteLength > 0) {
        const ac = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) ac.abort();
        });
        const partial = req.query.partial === "1" || req.query.partial === "true";
        try {
          const result = await voiceService.transcribeAudio(
            req.body,
            String(req.headers["content-type"] ?? "application/octet-stream"),
            ac.signal,
            { partial }
          );
          if (!res.writableEnded) res.json(result);
        } catch (err) {
          if (ac.signal.aborted || res.writableEnded) return;
          const msg = err instanceof Error ? err.message : String(err);
          const code = msg.includes("Unsupported audio format") ? 415 : 500;
          res.status(code).json({ error: msg });
        }
        return;
      }
      next();
    },
    audioUpload.single("audio"),
    async (req, res) => {
      const ac = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) ac.abort();
      });
      try {
        const file = req.file;
        if (!file || file.buffer.byteLength === 0) {
          res.status(400).json({ error: "Audio payload is required." });
          return;
        }
        const result = await voiceService.transcribeAudio(file.buffer, file.mimetype, ac.signal);
        if (!res.writableEnded) res.json(result);
      } catch (err) {
        if (ac.signal.aborted || res.writableEnded) return;
        const msg = err instanceof Error ? err.message : String(err);
        const code = msg.includes("Unsupported audio format") ? 415 : 500;
        res.status(code).json({ error: msg });
      }
    }
  );

  router.get("/uat/status", async (req, res) => {
    try {
      const refresh = req.query.refresh === "1";
      const savedVoice = db.getSetting("uat_voice") || DEFAULT_KOKORO_VOICE;
      const caps = await getUatVideoCapabilities(refresh, savedVoice);
      res.json(caps);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/uat/voice", async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const requested = typeof body.voice === "string" ? body.voice : "";
      const voice = resolveKokoroVoiceId(requested, DEFAULT_KOKORO_VOICE);
      db.setSetting("uat_voice", voice);
      if (body.preload === true) {
        void ensureKokoroLoaded().catch(() => undefined);
      }
      const caps = await getUatVideoCapabilities(true, voice);
      res.json(caps);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/uat/voice/preview", async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const savedVoice = db.getSetting("uat_voice") || DEFAULT_KOKORO_VOICE;
      const voice = resolveKokoroVoiceId(
        typeof body.voice === "string" ? body.voice : savedVoice,
        savedVoice
      );
      const sampleText =
        typeof body.text === "string" && body.text.trim()
          ? body.text.trim().slice(0, 260)
          : "Hi, this is your local Kokoro narrator walking through the verified feature update.";
      const { wavBuffer } = await synthesizeKokoroWavBuffer(sampleText, {
        voice,
        speed: 1.02,
      });
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Cache-Control", "no-store");
      res.send(wavBuffer);
    } catch (err) {
      console.error("[uat] Kokoro voice preview failed:", err);
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/uat/compose", async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const requestedThreadId =
        typeof body.threadId === "string" && body.threadId.trim() ? body.threadId.trim() : undefined;
      const requestedMessageId =
        typeof body.messageId === "string" && body.messageId.trim() ? body.messageId.trim() : undefined;
      let requestedProjectId =
        typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : undefined;

      const resolvedThread = requestedThreadId ? db.getThread(requestedThreadId) : null;
      if (resolvedThread?.archivedAt) {
        res.status(409).json({ error: "Cannot compose UAT video for an archived thread." });
        return;
      }
      if (!requestedProjectId && resolvedThread) {
        requestedProjectId = resolvedThread.projectId;
      }
      const project = requestedProjectId ? db.getProject(requestedProjectId) : null;
      if (!project) {
        res.status(404).json({ error: "Valid projectId or threadId is required." });
        return;
      }
      if (project.archivedAt) {
        res.status(409).json({ error: "Cannot compose UAT video for an archived project." });
        return;
      }

      const title =
        typeof body.title === "string" && body.title.trim()
          ? body.title.trim()
          : `${project.name} UAT Walkthrough`;
      const summary = typeof body.summary === "string" ? body.summary : undefined;
      const savedDefaultVoice = db.getSetting("uat_voice") || DEFAULT_KOKORO_VOICE;
      const voice =
        typeof body.voice === "string" && body.voice.trim()
          ? body.voice.trim()
          : savedDefaultVoice;
      const speechRateWpm =
        typeof body.speechRateWpm === "number" && Number.isFinite(body.speechRateWpm)
          ? body.speechRateWpm
          : undefined;
      const videoPath = typeof body.videoPath === "string" ? body.videoPath : undefined;
      const narration = typeof body.narration === "string" ? body.narration : undefined;
      const recordedBy =
        typeof body.recordedBy === "string" && body.recordedBy.trim()
          ? body.recordedBy.trim()
          : "testing-qa";

      const chapters: UatVideoChapterInput[] | undefined = Array.isArray(body.chapters)
        ? (body.chapters as Array<Record<string, unknown>>)
            .slice(0, 24)
            .filter((c) => c && typeof c === "object" && typeof c.narration === "string")
            .map((c, idx) => ({
              title: typeof c.title === "string" && c.title.trim() ? c.title.trim().slice(0, 120) : `Step ${idx + 1}`,
              narration: String(c.narration).slice(0, 2000),
              startSec: typeof c.startSec === "number" ? c.startSec : undefined,
            }))
        : undefined;

      const steps: UatStoryboardStepInput[] | undefined = Array.isArray(body.steps)
        ? (body.steps as Array<Record<string, unknown>>)
            .slice(0, 20)
            .filter((s) => s && typeof s === "object" && typeof s.imagePath === "string")
            .map((s, idx) => ({
              imagePath: String(s.imagePath),
              title: typeof s.title === "string" && s.title.trim() ? s.title.trim().slice(0, 120) : `Step ${idx + 1}`,
              narration: typeof s.narration === "string" ? s.narration.slice(0, 2000) : "",
              holdExtraSec: typeof s.holdExtraSec === "number" ? s.holdExtraSec : undefined,
            }))
        : undefined;

      const result = await composeUatVideo({
        project,
        title,
        summary,
        voice,
        speechRateWpm,
        videoPath,
        narration,
        chapters,
        steps,
        recordedBy,
      });

      // Auto-attach the composed UAT video to the active or latest assistant message in the thread
      let targetMessageId: string | null = null;
      let targetThreadId: string | null = requestedThreadId ?? null;

      if (requestedMessageId) {
        const direct = db.getMessage(requestedMessageId);
        if (direct && direct.role === "assistant") {
          const msgThread = db.getThread(direct.threadId);
          if (msgThread && msgThread.projectId === project.id) {
            targetMessageId = direct.id;
            targetThreadId = direct.threadId;
          }
        }
      }
      if (!targetMessageId && resolveActiveRunMessage) {
        const live = resolveActiveRunMessage({
          threadId: requestedThreadId,
          projectId: project.id,
        });
        if (live) {
          targetMessageId = live.messageId;
          targetThreadId = live.threadId;
        }
      }
      if (!targetMessageId && targetThreadId) {
        const msgs = db.listMessages(targetThreadId);
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].role === "assistant") {
            targetMessageId = msgs[i].id;
            break;
          }
        }
      }

      if (targetMessageId) {
        const msg = db.getMessage(targetMessageId);
        if (msg) {
          const nextAttachments = [...(msg.attachments ?? []), result.attachment];
          const updated = db.updateMessage(msg.id, { attachments: nextAttachments });
          if (updated && wsHub) {
            wsHub.broadcast({
              type: "message.attachments",
              threadId: updated.threadId,
              messageId: updated.id,
              attachments: updated.attachments,
            });
          }
          qaUatJobService?.markVideoAttached(msg.id, result.attachment.id);
        }
      }

      res.status(201).json({
        ok: true,
        attachment: result.attachment,
        url: result.attachment.url,
        posterUrl: result.posterUrl,
        captionsUrl: result.captionsUrl,
        localPath: result.localPath,
        durationSec: result.durationSec,
        chapters: result.chapters,
        voice: result.voice,
        attachedToMessageId: targetMessageId,
        attachedToThreadId: targetThreadId,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/uat/renarrate", async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const messageId = typeof body.messageId === "string" ? body.messageId.trim() : "";
      const attachmentId = typeof body.attachmentId === "string" ? body.attachmentId.trim() : "";
      if (!messageId || !attachmentId) {
        res.status(400).json({ error: "messageId and attachmentId are required." });
        return;
      }

      const msg = db.getMessage(messageId);
      if (!msg) {
        res.status(404).json({ error: "Message not found." });
        return;
      }
      const thread = db.getThread(msg.threadId);
      if (!thread) {
        res.status(404).json({ error: "Thread not found." });
        return;
      }
      if (thread.archivedAt) {
        res.status(409).json({ error: "Cannot re-narrate UAT video in an archived thread." });
        return;
      }
      const project = db.getProject(thread.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (project.archivedAt) {
        res.status(409).json({ error: "Cannot re-narrate UAT video in an archived project." });
        return;
      }

      const attachments = msg.attachments ?? [];
      const attIndex = attachments.findIndex((a) => a.id === attachmentId);
      if (attIndex < 0) {
        res.status(404).json({ error: "UAT video attachment not found on this message." });
        return;
      }
      const existing = attachments[attIndex];
      if (existing.kind !== "video") {
        res.status(400).json({ error: "Attachment is not a video." });
        return;
      }

      const stored = readStoredAttachment(existing.id);
      if (!stored) {
        res.status(404).json({ error: "Stored video file not found on disk." });
        return;
      }

      const existingUat = existing.uat;
      const existingChapters = existingUat?.chapters ?? [];
      const existingNarration = existingUat?.narration?.trim() ?? "";
      if (existingChapters.length === 0 && !existingNarration) {
        res.status(400).json({ error: "This video has no saved narration script to re-narrate." });
        return;
      }

      const savedDefaultVoice = db.getSetting("uat_voice") || DEFAULT_KOKORO_VOICE;
      const requestedVoice = typeof body.voice === "string" ? body.voice.trim() : "";
      const targetVoice = resolveKokoroVoiceId(requestedVoice || savedDefaultVoice, savedDefaultVoice);

      const result = await composeUatVideo({
        project,
        title: existingUat?.title || existing.name.replace(/\.mp4$/i, ""),
        summary: existingUat?.summary,
        voice: targetVoice,
        videoPath: stored.filePath,
        chapters:
          existingChapters.length > 0
            ? existingChapters.map((ch) => ({
                title: ch.title,
                narration: ch.narration,
                startSec: ch.startSec,
              }))
            : undefined,
        narration: existingChapters.length === 0 ? existingNarration : undefined,
        recordedBy: existingUat?.recordedBy || "testing-qa",
      });

      const latestMsg = db.getMessage(messageId) ?? msg;
      const nextAttachments = [...(latestMsg.attachments ?? [])];
      const latestIdx = nextAttachments.findIndex((a) => a.id === attachmentId);
      if (latestIdx >= 0) {
        nextAttachments[latestIdx] = result.attachment;
      } else {
        nextAttachments.push(result.attachment);
      }

      const updated = db.updateMessage(latestMsg.id, { attachments: nextAttachments });
      if (updated && wsHub) {
        wsHub.broadcast({
          type: "message.attachments",
          threadId: updated.threadId,
          messageId: updated.id,
          attachments: updated.attachments,
        });
      }

      res.json({
        ok: true,
        attachment: result.attachment,
        voice: result.voice,
        durationSec: result.durationSec,
      });
    } catch (err) {
      console.error("[uat] Re-narrate failed:", err);
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/uat/jobs/:jobId/cancel", async (req, res) => {
    try {
      if (!qaUatJobService) {
        res.status(503).json({ error: "Background QA service is unavailable." });
        return;
      }
      const job = await qaUatJobService.cancelJob(req.params.jobId);
      if (!job) {
        res.status(404).json({ error: "QA recording job not found." });
        return;
      }
      res.json({ ok: true, job });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/uat/jobs/:jobId/dismiss", (req, res) => {
    if (!qaUatJobService) {
      res.status(503).json({ error: "Background QA service is unavailable." });
      return;
    }
    const dismissed = qaUatJobService.dismissJob(req.params.jobId);
    res.json({ ok: dismissed });
  });

  return router;
}
