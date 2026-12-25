import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  GeneratedFileItem,
  GeneratedFileKind,
  Message,
  Project,
  Thread,
} from "../shared/types.js";
import type { HarnessDb } from "./db.js";
import { expandHomePath, isBlockedSensitivePath, normalizeCanonicalPath } from "./fsService.js";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp", ".ico", ".svg"]);
const VIDEO_EXTS = new Set([".mp4", ".m4v", ".webm", ".mov", ".ogv"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".m4a", ".ogg", ".opus", ".flac", ".aac"]);
const CODE_EXTS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".scss", ".html", ".json",
  ".md", ".mdx", ".py", ".go", ".rs", ".swift", ".kt", ".java", ".rb", ".sh", ".sql",
  ".yml", ".yaml", ".toml", ".xml", ".txt", ".csv",
]);

const WRITE_TOOL_NAMES = new Set([
  "write_file",
  "write_to_file",
  "create_file",
  "save_file",
]);

const EDIT_TOOL_NAMES = new Set([
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
  "apply_patch",
  "patch_file",
]);

function classifyExt(filePath: string): GeneratedFileKind {
  const clean = filePath.split(/[?#]/)[0] ?? filePath;
  const ext = path.extname(clean).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (ext === ".pdf") return "pdf";
  if (CODE_EXTS.has(ext)) return "code";
  return "file";
}

function isMediaKind(kind: GeneratedFileKind): boolean {
  return kind === "image" || kind === "video" || kind === "audio" || kind === "pdf";
}

function isInternalScratchPayload(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, "/").toLowerCase();
  if (norm.includes("/.gemini/") && norm.includes("/scratch/") && norm.endsWith(".json")) {
    return true;
  }
  return false;
}

function formatDisplayPath(resolvedPath: string, projectRoots: string[]): {
  displayPath: string;
  insideProject: boolean;
} {
  const targetCanon = normalizeCanonicalPath(resolvedPath);
  for (const root of projectRoots) {
    const rootCanon = normalizeCanonicalPath(root);
    const sep = path.sep;
    if (targetCanon === rootCanon || targetCanon.startsWith(`${rootCanon}${sep}`)) {
      const rel = path.relative(root, resolvedPath).replace(/\\/g, "/");
      const prefix = projectRoots.length > 1 ? `${path.basename(root)}/` : "";
      return { displayPath: `${prefix}${rel || path.basename(resolvedPath)}`, insideProject: true };
    }
  }
  return { displayPath: path.basename(resolvedPath), insideProject: false };
}

function isExplicitArtifactMediaPath(absPath: string): boolean {
  const kind = classifyExt(absPath);
  if (!isMediaKind(kind)) return false;
  const home = os.homedir();
  const allowedRoots = [
    path.join(home, ".gemini", "antigravity", "brain"),
    path.join(home, ".gemini", "antigravity-cli", "brain"),
    path.join(home, ".codex", "tmp"),
    path.join(home, ".codex", "sessions"),
  ];
  const targetCanon = normalizeCanonicalPath(absPath);
  return allowedRoots.some((root) => {
    const rootCanon = normalizeCanonicalPath(root);
    return targetCanon === rootCanon || targetCanon.startsWith(rootCanon + path.sep);
  });
}

function resolveLocalCandidate(rawPath: string, projectRoots: string[]): string | null {
  let clean = rawPath.trim().replace(/^<|>$/g, "").replace(/^file:\/\//i, "").replace(/#L\d+(?:-L?\d+)?$/i, "");
  if (!clean) return null;
  if (clean.includes("%")) {
    try {
      clean = decodeURIComponent(clean);
    } catch {
      // keep raw
    }
  }
  clean = expandHomePath(clean);
  if (path.isAbsolute(clean)) {
    const abs = path.resolve(clean);
    if (isExplicitArtifactMediaPath(abs)) return abs;
    return isBlockedSensitivePath(abs) ? null : abs;
  }
  for (const root of projectRoots) {
    const joined = path.resolve(root, clean);
    if (!isBlockedSensitivePath(joined) && fs.existsSync(joined)) {
      return joined;
    }
  }
  if (projectRoots[0]) {
    const fallback = path.resolve(projectRoots[0], clean);
    return isBlockedSensitivePath(fallback) ? null : fallback;
  }
  return null;
}

function buildLocalUrls(localPath: string, projectId: string, kind: GeneratedFileKind): {
  previewUrl: string | null;
  downloadUrl: string | null;
} {
  if (!isMediaKind(kind)) return { previewUrl: null, downloadUrl: null };
  const base = `/api/media/local?path=${encodeURIComponent(localPath)}&projectId=${encodeURIComponent(projectId)}`;
  return {
    previewUrl: base,
    downloadUrl: `${base}&download=1`,
  };
}

function extractMessageGeneratedFiles(
  message: Message,
  thread: Thread,
  project: Project,
  projectRoots: string[],
  out: Map<string, GeneratedFileItem>
): void {
  if (message.role !== "assistant") return;

  const upsert = (key: string, item: GeneratedFileItem) => {
    const existing = out.get(key);
    if (!existing) {
      out.set(key, item);
      return;
    }
    // Keep the newer entry, but upgrade action if this earlier/later entry explicitly generated it
    if (item.createdAt > existing.createdAt) {
      out.set(key, {
        ...item,
        action: existing.action === "generated" ? "generated" : item.action,
      });
    } else if (item.action === "generated" && existing.action === "edited") {
      existing.action = "generated";
    }
  };

  // 1. Assistant message attachments (UAT narrated videos, generated images/audio/files)
  for (const att of message.attachments ?? []) {
    if (!att.url) continue;
    const kind: GeneratedFileKind =
      att.kind === "video"
        ? "video"
        : att.kind === "image"
          ? "image"
          : att.kind === "audio"
            ? "audio"
            : classifyExt(att.name);
    const key = `url:${att.url.toLowerCase()}`;
    const downloadUrl = att.url.startsWith("/api/")
      ? `${att.url}${att.url.includes("?") ? "&" : "?"}download=1`
      : att.url;
    upsert(key, {
      id: `att-${att.id}`,
      name: att.uat?.title || att.name,
      displayPath: att.name,
      localPath: att.workspacePath ?? null,
      kind,
      action: "attachment",
      previewUrl: att.url,
      downloadUrl,
      canPreviewText: false,
      existsOnDisk: true,
      sizeBytes: att.sizeBytes > 0 ? att.sizeBytes : null,
      threadId: thread.id,
      threadTitle: thread.title,
      messageId: message.id,
      createdAt: message.createdAt,
      uatTitle: att.uat?.title ?? null,
      uatDurationSec: att.uat?.durationSec ?? null,
    });
  }

  // 2. Tool call media & write/edit locations
  for (const tc of message.toolCalls ?? []) {
    for (const img of tc.images ?? []) {
      if (!img.url) continue;
      const key = `url:${img.url.toLowerCase()}`;
      const downloadUrl = img.url.startsWith("/api/")
        ? `${img.url}${img.url.includes("?") ? "&" : "?"}download=1`
        : img.url;
      upsert(key, {
        id: `tc-img-${tc.toolCallId}-${img.name}`,
        name: img.name || "Screenshot",
        displayPath: img.name || "Screenshot",
        localPath: null,
        kind: "image",
        action: "generated",
        previewUrl: img.url,
        downloadUrl,
        canPreviewText: false,
        existsOnDisk: true,
        sizeBytes: null,
        threadId: thread.id,
        threadTitle: thread.title,
        messageId: message.id,
        createdAt: message.createdAt,
      });
    }

    for (const vid of tc.videos ?? []) {
      if (!vid.url) continue;
      const key = `url:${vid.url.toLowerCase()}`;
      const downloadUrl = vid.url.startsWith("/api/")
        ? `${vid.url}${vid.url.includes("?") ? "&" : "?"}download=1`
        : vid.url;
      upsert(key, {
        id: `tc-vid-${tc.toolCallId}-${vid.name}`,
        name: vid.name || "Video",
        displayPath: vid.name || "Video",
        localPath: null,
        kind: "video",
        action: "generated",
        previewUrl: vid.url,
        downloadUrl,
        canPreviewText: false,
        existsOnDisk: true,
        sizeBytes: null,
        threadId: thread.id,
        threadTitle: thread.title,
        messageId: message.id,
        createdAt: message.createdAt,
        uatDurationSec: vid.durationSec ?? null,
      });
    }

    const toolName = (tc.name ?? "").toLowerCase();
    const isWriteTool = WRITE_TOOL_NAMES.has(toolName);
    const isEditTool = EDIT_TOOL_NAMES.has(toolName) || tc.kind === "edit";
    if (isWriteTool || isEditTool) {
      const candidatePaths: string[] = [...(tc.locations ?? [])];
      if (tc.rawInput && typeof tc.rawInput === "object") {
        const inp = tc.rawInput as Record<string, unknown>;
        for (const k of ["Path", "path", "TargetFile", "target_file", "file_path", "filePath"]) {
          if (typeof inp[k] === "string" && inp[k].trim()) {
            candidatePaths.push(inp[k].trim());
          }
        }
      }
      for (const rawLoc of candidatePaths) {
        if (isInternalScratchPayload(rawLoc)) continue;
        const resolved = resolveLocalCandidate(rawLoc, projectRoots);
        if (!resolved) continue;
        const kind = classifyExt(resolved);
        let existsOnDisk = false;
        let sizeBytes: number | null = null;
        try {
          const st = fs.statSync(resolved);
          if (st.isFile()) {
            existsOnDisk = true;
            sizeBytes = st.size;
          }
        } catch {
          existsOnDisk = false;
        }
        const { displayPath, insideProject } = formatDisplayPath(resolved, projectRoots);
        const { previewUrl, downloadUrl } = buildLocalUrls(resolved, project.id, kind);
        const key = `path:${normalizeCanonicalPath(resolved)}`;
        upsert(key, {
          id: `tc-loc-${tc.toolCallId}-${path.basename(resolved)}`,
          name: path.basename(resolved),
          displayPath,
          localPath: resolved,
          kind,
          action: isWriteTool ? "generated" : "edited",
          previewUrl,
          downloadUrl,
          canPreviewText: insideProject && !isMediaKind(kind) && existsOnDisk,
          existsOnDisk,
          sizeBytes,
          threadId: thread.id,
          threadTitle: thread.title,
          messageId: message.id,
          createdAt: message.createdAt,
        });
      }
    }
  }

  // 3. Visual & media files referenced in assistant markdown content
  const content = (message.content || "").replace(/```[\s\S]*?```/g, "");
  const mediaMatches: Array<{ target: string; alt?: string }> = [];

  const mdImgRx = /!\[([^\]]*)\]\(([^)\n\r]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdImgRx.exec(content)) !== null) {
    const rawTarget = m[2].trim().replace(/\s+"[^"]*"\s*$/, "").replace(/\s+'[^']*'\s*$/, "");
    mediaMatches.push({ target: rawTarget, alt: m[1].trim() });
  }

  const mdFileLinkRx = /(?<!!)\[([^\]]+)\]\((file:\/\/[^\s)]+)\)/g;
  while ((m = mdFileLinkRx.exec(content)) !== null) {
    const kind = classifyExt(m[2]);
    if (isMediaKind(kind)) {
      mediaMatches.push({ target: m[2], alt: m[1].trim() });
    }
  }

  const codeMediaRx =
    /`((?:(?:\/(?:Users|home|tmp|var|private|opt|Volumes|mnt)\/)|file:\/\/\/|~\/)[^`\n\r]+?\.(?:png|jpe?g|webp|gif|avif|svg|mp4|m4v|webm|mov|mp3|wav|m4a|ogg|pdf))`/gi;
  while ((m = codeMediaRx.exec(content)) !== null) {
    mediaMatches.push({ target: m[1] });
  }

  for (const item of mediaMatches) {
    const target = item.target;
    if (/^https?:\/\//i.test(target) || target.startsWith("/api/")) {
      const kind = classifyExt(target);
      const effectiveKind: GeneratedFileKind = isMediaKind(kind) ? kind : "image";
      const key = `url:${target.toLowerCase()}`;
      const downloadUrl = target.startsWith("/api/")
        ? `${target}${target.includes("?") ? "&" : "?"}download=1`
        : target;
      upsert(key, {
        id: `md-url-${message.id}-${mediaMatches.indexOf(item)}`,
        name: item.alt || path.basename(target.split(/[?#]/)[0] || "Media"),
        displayPath: item.alt || path.basename(target.split(/[?#]/)[0] || "Media"),
        localPath: null,
        kind: effectiveKind,
        action: "generated",
        previewUrl: target,
        downloadUrl,
        canPreviewText: false,
        existsOnDisk: true,
        sizeBytes: null,
        threadId: thread.id,
        threadTitle: thread.title,
        messageId: message.id,
        createdAt: message.createdAt,
      });
      continue;
    }

    const resolved = resolveLocalCandidate(target, projectRoots);
    if (!resolved) continue;
    const kind = classifyExt(resolved);
    if (!isMediaKind(kind)) continue;
    let existsOnDisk = false;
    let sizeBytes: number | null = null;
    try {
      const st = fs.statSync(resolved);
      if (st.isFile()) {
        existsOnDisk = true;
        sizeBytes = st.size;
      }
    } catch {
      existsOnDisk = false;
    }
    if (!existsOnDisk) continue;
    const { displayPath } = formatDisplayPath(resolved, projectRoots);
    const { previewUrl, downloadUrl } = buildLocalUrls(resolved, project.id, kind);
    // Deduplicate against same-message tool-call image snapshots that share the same basename (ignoring leading dot)
    const normBase = path.basename(resolved).replace(/^\./, "").toLowerCase();
    for (const [existingKey, existingItem] of out.entries()) {
      if (
        existingKey.startsWith("url:/api/attachments/") &&
        existingItem.threadId === thread.id &&
        existingItem.kind === kind &&
        existingItem.displayPath.replace(/^\./, "").toLowerCase() === normBase
      ) {
        out.delete(existingKey);
      }
    }
    const key = `path:${normalizeCanonicalPath(resolved)}`;
    upsert(key, {
      id: `md-local-${message.id}-${path.basename(resolved)}`,
      name: item.alt || path.basename(resolved),
      displayPath,
      localPath: resolved,
      kind,
      action: "generated",
      previewUrl,
      downloadUrl,
      canPreviewText: false,
      existsOnDisk,
      sizeBytes,
      threadId: thread.id,
      threadTitle: thread.title,
      messageId: message.id,
      createdAt: message.createdAt,
    });
  }
}

export function listProjectGeneratedFiles(
  db: HarnessDb,
  project: Project,
  threadId?: string | null
): GeneratedFileItem[] {
  const projectRoots = project.folders.length > 0 ? project.folders : [project.path];
  const threads = threadId
    ? (() => {
        const t = db.getThread(threadId);
        return t && t.projectId === project.id ? [t] : [];
      })()
    : db.listThreads(project.id, false);

  const itemsMap = new Map<string, GeneratedFileItem>();
  for (const thread of threads) {
    const threadRoots =
      thread.worktreePath
        ? [thread.worktreePath]
        : projectRoots;
    const messages = db.listMessages(thread.id);
    for (let i = messages.length - 1; i >= 0; i--) {
      extractMessageGeneratedFiles(messages[i], thread, project, threadRoots, itemsMap);
    }
  }

  return Array.from(itemsMap.values())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 120);
}
