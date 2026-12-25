import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { extractText } from "unpdf";
import type { MessageAttachment } from "../shared/types.js";
import { getAppDataDir, type HarnessDb } from "./db.js";
import {
  assertInsideProjectRoot,
  expandHomePath,
  isBlockedAttachPath,
  isBlockedSensitivePath,
  normalizeCanonicalPath,
  readBoundedFileBytes,
} from "./fsService.js";
import type { AcpContentBlock } from "./providers/types.js";

export interface StoredAttachmentMeta extends MessageAttachment {
  filePath: string;
}

const MAX_INLINE_IMAGES_TOTAL_BYTES = 24 * 1024 * 1024;
const MAX_UPLOADS_DIR_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB cap

export function getUploadsDir(): string {
  const dir = path.join(getAppDataDir(), "uploads");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

const IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

const AUDIO_MIMES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/ogg",
  "audio/webm",
  "audio/flac",
  "audio/aac",
]);

const VIDEO_MIMES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-m4v",
]);

export function sanitizeDisplayFileName(rawName: string, fallbackExt = ""): string {
  const base = path
    .basename(rawName || "")
    .replace(/[\r\n\x00-\x1f\x7f\u202A-\u202E\u2066-\u2069]/g, "")
    .trim();
  return base || `attachment${fallbackExt}`;
}

export function sniffImageMime(buf: Buffer): string | null {
  if (buf.byteLength < 8) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return "image/gif";
  }
  // WebP (RIFF....WEBP)
  if (
    buf.byteLength >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export function classifyMime(
  mimeType: string,
  fileName: string,
  buffer?: Buffer
): MessageAttachment["kind"] {
  const lower = mimeType.toLowerCase().split(";")[0].trim();
  const ext = path.extname(fileName).toLowerCase();

  // Verify magic bytes for raster images so corrupt or spoofed .png/.jpg files do not break vision turns
  if (buffer) {
    const sniffed = sniffImageMime(buffer);
    if (sniffed) return "image";
    if (IMAGE_MIMES.has(lower) || [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) {
      return "file";
    }
  } else if (IMAGE_MIMES.has(lower) || [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) {
    return "image";
  }

  if (
    VIDEO_MIMES.has(lower) ||
    [".mp4", ".mov", ".m4v"].includes(ext) ||
    (ext === ".webm" && lower !== "audio/webm")
  ) {
    return "video";
  }

  if (
    AUDIO_MIMES.has(lower) ||
    [".wav", ".mp3", ".m4a", ".ogg", ".webm", ".flac", ".aac"].includes(ext)
  ) {
    return "audio";
  }
  return "file";
}

function sniffPdf(buf: Buffer): boolean {
  if (buf.byteLength < 5) return false;
  return buf.subarray(0, Math.min(buf.byteLength, 1024)).includes("%PDF-");
}

const IMAGE_FTYP_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "avif", "avis", "mif1", "msf1"]);

function sniffVideoOrAudioMime(buf: Buffer): string | null {
  if (buf.byteLength < 12) return null;
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") {
    return "audio/wav";
  }
  if (buf.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (buf.toString("ascii", 0, 4) === "fLaC") return "audio/flac";
  if (buf.toString("ascii", 0, 4) === "ADIF") return "audio/aac";
  // ADTS AAC frame sync (0xFFF0 / 0xFFF1 / 0xFFF8 / 0xFFF9, layer bits == 00)
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) {
    return "audio/aac";
  }
  if (
    buf.toString("ascii", 0, 3) === "ID3" ||
    (buf[0] === 0xff &&
      (buf[1] & 0xe0) === 0xe0 &&
      (buf[1] & 0x06) !== 0x00 &&
      (buf[1] & 0x18) !== 0x08)
  ) {
    return "audio/mpeg";
  }
  if (buf.toString("ascii", 4, 8) === "ftyp") {
    const brand = buf.toString("ascii", 8, 12).toLowerCase();
    if (IMAGE_FTYP_BRANDS.has(brand)) return null;
    if (brand === "qt  ") return "video/quicktime";
    if (brand.startsWith("m4a") || brand === "m4b ") return "audio/mp4";
    return "video/mp4";
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return "video/webm";
  }
  return null;
}

const VALID_MIME_RX = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/;

function normalizeMime(mimeType: string, fileName: string, buffer?: Buffer): string {
  if (buffer) {
    const sniffed = sniffImageMime(buffer);
    if (sniffed) return sniffed;
    if (sniffPdf(buffer)) return "application/pdf";
  }
  const clean = mimeType.toLowerCase().split(";")[0].trim();
  const validClean = VALID_MIME_RX.test(clean) ? clean : "";
  const ext = path.extname(fileName).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".md": "text/markdown",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".json": "application/json",
    ".ts": "text/typescript",
    ".tsx": "text/typescript",
    ".js": "text/javascript",
    ".jsx": "text/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".vtt": "text/vtt",
  };
  const extMime = map[ext] ?? "";
  if (buffer) {
    const mediaSniff = sniffVideoOrAudioMime(buffer);
    // Reject spoofed raster image, PDF, audio, or video uploads even if Content-Type was application/octet-stream
    const claimedMime = validClean && validClean !== "application/octet-stream" ? validClean : extMime;
    if (IMAGE_MIMES.has(claimedMime) || claimedMime === "application/pdf") {
      return "application/octet-stream";
    }
    if (VIDEO_MIMES.has(claimedMime) || AUDIO_MIMES.has(claimedMime)) {
      if (mediaSniff) {
        if (claimedMime === "audio/webm" && mediaSniff === "video/webm") return "audio/webm";
        if (
          (claimedMime === "audio/mp4" ||
            claimedMime === "audio/m4a" ||
            claimedMime === "audio/x-m4a" ||
            ext === ".m4a") &&
          (mediaSniff === "video/mp4" || mediaSniff === "audio/mp4")
        ) {
          return "audio/mp4";
        }
        return mediaSniff;
      }
      return "application/octet-stream";
    }
    if (claimedMime === "text/vtt" || ext === ".vtt") {
      const head = buffer.subarray(0, 16).toString("utf8").replace(/^\uFEFF/, "");
      return head.startsWith("WEBVTT") ? "text/vtt" : "text/plain";
    }
  }
  if (validClean && validClean !== "application/octet-stream") {
    return validClean === "image/jpg" ? "image/jpeg" : validClean;
  }
  return extMime || "application/octet-stream";
}

export function saveUploadedAttachment(
  buffer: Buffer,
  originalName: string,
  rawMimeType: string
): MessageAttachment {
  const id = crypto.randomUUID();
  const uploadsDir = getUploadsDir();
  const safeExt = path
    .extname(originalName)
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, "")
    .slice(0, 12);
  const cleanName = sanitizeDisplayFileName(originalName, safeExt);
  const mimeType = normalizeMime(rawMimeType, cleanName, buffer);
  const kind = classifyMime(mimeType, cleanName, buffer);
  const filePath = path.join(uploadsDir, `${id}${safeExt || ".bin"}`);

  fs.writeFileSync(filePath, buffer, { mode: 0o600 });

  const meta: StoredAttachmentMeta = {
    id,
    kind,
    name: cleanName,
    mimeType,
    sizeBytes: buffer.byteLength,
    url: `/api/attachments/${id}`,
    filePath,
  };

  // Use .meta.json sidecar so uploading user .json files (package.json, tsconfig.json) never collides with metadata
  const metaPath = path.join(uploadsDir, `${id}.meta.json`);
  const tmpMetaPath = `${metaPath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpMetaPath, JSON.stringify(meta, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmpMetaPath, metaPath);

  return {
    id: meta.id,
    kind: meta.kind,
    name: meta.name,
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    url: meta.url,
  };
}

function resolveAttachmentMetaPath(uploadsDir: string, id: string): string | null {
  const modern = path.join(uploadsDir, `${id}.meta.json`);
  if (fs.existsSync(modern)) return modern;
  const legacy = path.join(uploadsDir, `${id}.json`);
  if (fs.existsSync(legacy)) return legacy;
  return null;
}

export function readStoredAttachment(id: string): StoredAttachmentMeta | null {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  const uploadsDir = getUploadsDir();
  const metaPath = resolveAttachmentMetaPath(uploadsDir, id);
  if (!metaPath) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as StoredAttachmentMeta;
    if (!meta || typeof meta.filePath !== "string" || meta.id !== id) return null;
    const realUploads = fs.realpathSync(uploadsDir);
    if (!fs.existsSync(meta.filePath)) return null;
    const realFile = fs.realpathSync(meta.filePath);
    if (!realFile.startsWith(realUploads + path.sep)) return null;
    return { ...meta, filePath: realFile };
  } catch {
    return null;
  }
}

export function deleteStoredAttachment(id: string): boolean {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return false;
  const uploadsDir = getUploadsDir();
  const metaPath = resolveAttachmentMetaPath(uploadsDir, id);
  let deleted = false;
  if (metaPath) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as StoredAttachmentMeta;
      if (meta.filePath && fs.existsSync(meta.filePath)) {
        const realUploads = fs.realpathSync(uploadsDir);
        const realFile = fs.realpathSync(meta.filePath);
        if (realFile.startsWith(realUploads + path.sep)) {
          fs.rmSync(realFile, { force: true });
        }
      }
    } catch {
      // ignore
    }
    fs.rmSync(metaPath, { force: true });
    deleted = true;
  }
  return deleted;
}

export function cleanupOrphanedAttachments(db: HarnessDb, minAgeMs = 10 * 60 * 1000): number {
  const uploadsDir = getUploadsDir();
  if (!fs.existsSync(uploadsDir)) return 0;

  const referenced = db.listAllReferencedAttachmentIds();
  const now = Date.now();
  let removed = 0;

  const entries = fs.readdirSync(uploadsDir, { withFileTypes: true });
  const surviving: Array<{ id: string; mtimeMs: number; size: number }> = [];

  const validMetaIds = new Set<string>();
  const modernMetaIds = new Set<string>();
  for (const e of entries) {
    if (e.isFile() && e.name.endsWith(".meta.json")) {
      const id = e.name.slice(0, -10);
      if (/^[a-f0-9-]{36}$/i.test(id)) modernMetaIds.add(id);
    }
  }
  for (const e of entries) {
    if (!e.isFile()) continue;
    let id: string | null = null;
    if (e.name.endsWith(".meta.json")) {
      id = e.name.slice(0, -10);
    } else if (e.name.endsWith(".json")) {
      const candidate = e.name.slice(0, -5);
      // Skip user-uploaded .json blobs that have a separate .meta.json sidecar
      if (!modernMetaIds.has(candidate)) id = candidate;
    }
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) continue;
    validMetaIds.add(id);
    const metaPath = path.join(uploadsDir, e.name);
    let mtimeMs = now;
    try {
      mtimeMs = fs.statSync(metaPath).mtimeMs;
    } catch {
      continue;
    }

    if (!referenced.has(id) && now - mtimeMs >= minAgeMs) {
      if (deleteStoredAttachment(id)) removed++;
    } else {
      const stored = readStoredAttachment(id);
      if (stored) {
        surviving.push({ id, mtimeMs, size: stored.sizeBytes });
      }
    }
  }

  // Reap crash-orphaned upload blobs that have no metadata sidecar
  for (const e of entries) {
    if (!e.isFile() || e.name.endsWith(".meta.json")) continue;
    if (e.name.endsWith(".json") && !modernMetaIds.has(e.name.slice(0, -5))) continue;
    const dotIdx = e.name.indexOf(".");
    const id = dotIdx > 0 ? e.name.slice(0, dotIdx) : e.name;
    if (!/^[a-f0-9-]{36}$/i.test(id)) continue;
    if (validMetaIds.has(id) || referenced.has(id)) continue;
    const full = path.join(uploadsDir, e.name);
    try {
      const st = fs.statSync(full);
      if (now - st.mtimeMs >= minAgeMs) {
        fs.rmSync(full, { force: true });
        removed++;
      }
    } catch {
      // ignore
    }
  }

  // Enforce total uploads directory cap (evict oldest unreferenced first, then oldest overall)
  let totalBytes = surviving.reduce((sum, s) => sum + s.size, 0);
  if (totalBytes > MAX_UPLOADS_DIR_BYTES) {
    surviving.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const item of surviving) {
      if (totalBytes <= MAX_UPLOADS_DIR_BYTES) break;
      if (referenced.has(item.id)) continue;
      if (deleteStoredAttachment(item.id)) {
        totalBytes -= item.size;
        removed++;
      }
    }
  }

  return removed;
}

function decodeTextBuffer(buf: Buffer): { text: string; isBinary: boolean } {
  if (buf.byteLength === 0) return { text: "", isBinary: false };
  // Detect UTF-16 LE or BE BOM (common for Excel CSV exports on Windows)
  if (buf.byteLength >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: buf.subarray(2).toString("utf16le"), isBinary: false };
  }
  if (buf.byteLength >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const rawSub = buf.subarray(2);
    const evenLen = rawSub.byteLength - (rawSub.byteLength % 2);
    if (evenLen <= 0) return { text: "", isBinary: false };
    const swapped = Buffer.from(rawSub.subarray(0, evenLen));
    swapped.swap16();
    return { text: swapped.toString("utf16le"), isBinary: false };
  }
  // UTF-8 BOM
  if (buf.byteLength >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.subarray(3).toString("utf8"), isBinary: false };
  }

  const sample = buf.subarray(0, 2048);
  if (sample.includes(0)) {
    return { text: "", isBinary: true };
  }
  return { text: buf.toString("utf8"), isBinary: false };
}

function computeDisambiguatedRootLabels(roots: string[]): Array<{ root: string; label: string; base: string }> {
  const baseCounts = new Map<string, number>();
  for (const r of roots) {
    const base = path.basename(r) || r;
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
  }
  return roots.map((root) => {
    const base = path.basename(root) || root;
    const parentBase = path.basename(path.dirname(root));
    const label = (baseCounts.get(base) ?? 0) > 1 && parentBase ? `${parentBase}/${base}` : base;
    return { root, label, base };
  });
}

function resolveWorkspaceAttachmentFile(
  projectRoots: string[],
  workspacePath: string
): string {
  const roots = projectRoots.filter(Boolean);
  const labeledRoots = computeDisambiguatedRootLabels(roots);
  const normWsPath = workspacePath.replace(/\\/g, "/");

  // First check disambiguated multi-folder prefixes (`parent/base/rel` or `base/rel`) so colliding folder names route to the right root
  for (const { root, label, base } of labeledRoots) {
    const candidates = label !== base ? [label, base] : [base];
    for (const prefix of candidates) {
      if (normWsPath === prefix || normWsPath.startsWith(`${prefix}/`)) {
        const stripped = normWsPath === prefix ? "" : normWsPath.slice(prefix.length + 1);
        try {
          const candidate = assertInsideProjectRoot(root, stripped);
          if (fs.existsSync(candidate)) return candidate;
        } catch {
          // continue checking remaining roots
        }
      }
    }
  }
  // Then try direct relative paths across all attached roots
  for (const root of roots) {
    try {
      const candidate = assertInsideProjectRoot(root, normWsPath);
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // continue checking remaining roots
    }
  }
  if (roots.length === 0) {
    throw new Error("No workspace root is configured for this project.");
  }
  return assertInsideProjectRoot(roots[0], normWsPath);
}

const SENSITIVE_INLINE_FILE_PATTERNS = [
  /^\.env(?:\..+)?$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /^\.netrc$/i,
  /^\.git-credentials$/i,
  /^\.htpasswd$/i,
  /^\.zsh_history$/i,
  /^\.bash_history$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/i,
  /\.(?:pem|key|p8|p12|pfx|jks|keystore|kdbx|ovpn|sqlite|sqlite3|db|tfstate)$/i,
  /^(?:secrets?|credentials?|auth|tokens?)\.(?:json|ya?ml|toml|txt|env)$/i,
  /^hosts\.ya?ml$/i,
  /^kubeconfig$/i,
  /service[-_]?account.*\.json$/i,
  /credentials.*\.json$/i,
];

const LOCK_OR_GENERATED_INLINE_SKIP = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "cargo.lock",
  "poetry.lock",
  "pipfile.lock",
  "gemfile.lock",
  "composer.lock",
  "go.sum",
  "podfile.lock",
  "package.resolved",
]);

function isSensitiveSecretFileName(fileName: string): boolean {
  const base = path.basename(fileName);
  return SENSITIVE_INLINE_FILE_PATTERNS.some((rx) => rx.test(base));
}

function shouldSkipAutoInlineFile(fileName: string): boolean {
  const base = path.basename(fileName);
  const lower = base.toLowerCase();
  if (isSensitiveSecretFileName(base)) return true;
  if (LOCK_OR_GENERATED_INLINE_SKIP.has(lower)) return true;
  if (lower.endsWith(".min.js") || lower.endsWith(".min.css") || lower.endsWith(".map")) return true;
  return false;
}

const FOLDER_IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  "target",
  ".venv",
  "__pycache__",
  ".cache",
  "coverage",
  ".idea",
  ".vscode",
]);

function scanFolderSummary(
  realDir: string,
  options?: { maxDepth?: number; maxEntries?: number }
): {
  files: Array<{ fullPath: string; relPath: string; size: number }>;
  totalFiles: number;
  totalBytes: number;
  truncated: boolean;
} {
  const maxDepth = options?.maxDepth ?? 5;
  const maxEntries = options?.maxEntries ?? 160;
  const files: Array<{ fullPath: string; relPath: string; size: number }> = [];
  let totalFiles = 0;
  let totalBytes = 0;
  let truncated = false;
  const queue: Array<{ dir: string; depth: number }> = [{ dir: realDir, depth: 0 }];
  let visitedDirs = 0;

  while (queue.length > 0 && visitedDirs < 600) {
    const { dir, depth } = queue.shift()!;
    visitedDirs++;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));

    for (const d of dirents) {
      if (d.name === ".DS_Store") continue;
      if (d.isSymbolicLink()) continue;
      const fullPath = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (FOLDER_IGNORED_DIRS.has(d.name) || (d.name.startsWith(".") && d.name !== ".bldy")) {
          continue;
        }
        if (depth < maxDepth) {
          queue.push({ dir: fullPath, depth: depth + 1 });
        } else {
          truncated = true;
        }
        continue;
      }
      if (!d.isFile()) continue;
      // Exclude hidden dotfiles and credential files from folder scans so secrets never leak to LLMs
      if (d.name.startsWith(".") || isSensitiveSecretFileName(d.name)) continue;
      if (isBlockedSensitivePath(fullPath)) continue;
      let size = 0;
      try {
        size = fs.statSync(fullPath).size;
      } catch {
        continue;
      }
      totalFiles++;
      totalBytes += size;
      if (files.length < maxEntries) {
        files.push({
          fullPath,
          relPath: path.relative(realDir, fullPath),
          size,
        });
      } else {
        truncated = true;
      }
      if (totalFiles >= 5000) {
        truncated = true;
        return { files, totalFiles, totalBytes, truncated };
      }
    }
  }

  return { files, totalFiles, totalBytes, truncated };
}

export function createFolderAttachment(
  rawPath: string,
  projectRoots: string[] = []
): MessageAttachment {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error("Folder path is required.");
  }
  const expanded = path.resolve(expandHomePath(trimmed));
  if (!fs.existsSync(expanded)) {
    throw new Error(`Folder does not exist: ${trimmed}`);
  }
  const realDir = fs.realpathSync(expanded);
  const stat = fs.statSync(realDir);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a folder: ${trimmed}`);
  }
  if (isBlockedAttachPath(realDir)) {
    throw new Error("That system, home, or credential folder cannot be attached to chat.");
  }

  // Compute clean workspace-relative path when the folder lives inside an active project root
  let workspacePath: string | undefined;
  const realDirCanon = normalizeCanonicalPath(realDir);
  const validRoots = projectRoots.filter(Boolean);
  const labeledValidRoots = computeDisambiguatedRootLabels(validRoots);
  for (let i = 0; i < labeledValidRoots.length; i++) {
    try {
      const { root: rawRoot, label } = labeledValidRoots[i];
      const rootCanon = normalizeCanonicalPath(rawRoot);
      if (realDirCanon === rootCanon || realDirCanon.startsWith(rootCanon + path.sep)) {
        let realRootOriginal = path.resolve(expandHomePath(rawRoot));
        try {
          realRootOriginal = fs.realpathSync(realRootOriginal);
        } catch {
          // keep resolved path
        }
        const rel = path.relative(realRootOriginal, realDir).replace(/\\/g, "/");
        if (validRoots.length > 1) {
          workspacePath = rel ? `${label}/${rel}` : label;
        } else {
          workspacePath = rel || label;
        }
        break;
      }
    } catch {
      // ignore invalid root
    }
  }

  const summary = scanFolderSummary(realDir, { maxDepth: 5, maxEntries: 200 });
  const name = sanitizeDisplayFileName(path.basename(realDir) || realDir);

  return {
    id: `folder-${crypto.randomUUID()}`,
    kind: "folder",
    name,
    mimeType: "inode/directory",
    sizeBytes: summary.totalBytes,
    url: "",
    workspacePath,
    localPath: realDir,
    folderFileCount: summary.totalFiles,
  };
}

export async function buildAcpContentBlocksForAttachments(
  projectRoot: string | string[],
  attachments: MessageAttachment[]
): Promise<AcpContentBlock[]> {
  const roots = Array.isArray(projectRoot) ? projectRoot : [projectRoot];
  const blocks: AcpContentBlock[] = [];
  let totalImageBytes = 0;

  for (const att of attachments.slice(0, 24)) {
    if (!att || typeof att !== "object") continue;
    // Folder attachment (project subfolder or local Finder folder)
    if (att.kind === "folder") {
      try {
        let realDir: string | null = null;
        if (att.workspacePath) {
          try {
            const candidate = resolveWorkspaceAttachmentFile(roots, att.workspacePath);
            if (
              !isBlockedAttachPath(candidate) &&
              fs.existsSync(candidate) &&
              fs.statSync(candidate).isDirectory()
            ) {
              realDir = candidate;
            }
          } catch {
            // fall through to localPath if available
          }
        }
        if (!realDir && att.localPath) {
          const expanded = path.resolve(expandHomePath(att.localPath));
          if (fs.existsSync(expanded)) {
            const resolved = fs.realpathSync(expanded);
            if (!isBlockedAttachPath(resolved) && fs.statSync(resolved).isDirectory()) {
              realDir = resolved;
            }
          }
        }
        if (!realDir) continue;

        const summary = scanFolderSummary(realDir, { maxDepth: 5, maxEntries: 150 });
        const displayLabel = att.workspacePath || att.name || path.basename(realDir);
        const treeLines = summary.files.map((f) => {
          const kb = f.size >= 1024 ? `${Math.round(f.size / 1024)} KB` : `${f.size} B`;
          return `  - ${f.relPath} (${kb})`;
        });
        const header = `[Attached folder: ${displayLabel} at ${realDir} (${summary.totalFiles} ${
          summary.totalFiles === 1 ? "file" : "files"
        }${summary.truncated ? ", listing truncated" : ""})]`;

        // Inline key small text/code files (bounded to 12 files / 120 KB total) so agents have immediate context
        const MAX_INLINE_FOLDER_FILES = 12;
        const MAX_INLINE_PER_FILE = 24 * 1024;
        const MAX_INLINE_FOLDER_TOTAL = 120 * 1024;
        const MAX_FOLDER_IMAGES = 4;
        let inlineFilesUsed = 0;
        let inlineBytesUsed = 0;
        let folderImagesUsed = 0;
        const inlinedSnippets: string[] = [];

        for (const f of summary.files) {
          if (f.size <= 0) continue;
          if (shouldSkipAutoInlineFile(f.relPath) || isBlockedSensitivePath(f.fullPath)) {
            continue;
          }
          const headBuf = readBoundedFileBytes(f.fullPath, 16).buffer;
          const sniffedImg = sniffImageMime(headBuf);
          if (sniffedImg) {
            if (
              folderImagesUsed < MAX_FOLDER_IMAGES &&
              f.size <= 6 * 1024 * 1024 &&
              totalImageBytes + f.size <= MAX_INLINE_IMAGES_TOTAL_BYTES
            ) {
              folderImagesUsed++;
              totalImageBytes += f.size;
              blocks.push({
                type: "image",
                mimeType: sniffedImg,
                data: fs.readFileSync(f.fullPath).toString("base64"),
              });
            }
            continue;
          }

          if (
            inlineFilesUsed >= MAX_INLINE_FOLDER_FILES ||
            inlineBytesUsed >= MAX_INLINE_FOLDER_TOTAL
          ) {
            continue;
          }

          const remainingBudget = Math.min(
            MAX_INLINE_PER_FILE,
            MAX_INLINE_FOLDER_TOTAL - inlineBytesUsed
          );
          if (remainingBudget < 512) continue;

          try {
            const { buffer, truncated } = readBoundedFileBytes(f.fullPath, remainingBudget);
            const decoded = decodeTextBuffer(buffer);
            if (!decoded.isBinary && decoded.text.trim()) {
              inlineFilesUsed++;
              inlineBytesUsed += buffer.byteLength;
              inlinedSnippets.push(
                `--- ${f.relPath}${truncated ? " (truncated)" : ""} ---\n${decoded.text}`
              );
            }
          } catch {
            // skip unreadable files
          }
        }

        const manifestParts = [
          header,
          treeLines.length > 0 ? `Files:\n${treeLines.join("\n")}` : "Folder is empty.",
        ];
        if (inlinedSnippets.length > 0) {
          manifestParts.push(
            `\nInlined preview of ${inlinedSnippets.length} file${
              inlinedSnippets.length === 1 ? "" : "s"
            } (read any other file directly from ${realDir}):\n\n${inlinedSnippets.join("\n\n")}`
          );
        }

        blocks.push({
          type: "resource",
          resource: {
            uri: pathToFileURL(realDir).toString(),
            mimeType: "text/plain",
            text: manifestParts.join("\n"),
          },
        });
      } catch {
        // Ignore missing or blocked folders safely
      }
      continue;
    }

    // Workspace @file reference without upload (strict symlink-safe containment check across all project roots)
    if (att.workspacePath) {
      try {
        const realFile = resolveWorkspaceAttachmentFile(roots, att.workspacePath);
        if (isBlockedSensitivePath(realFile)) continue;
        const stat = fs.statSync(realFile);
        if (!stat.isFile()) continue;

        const mime = normalizeMime(att.mimeType || "", realFile);
        const maxInline = 140 * 1024;

        // Handle @file images and PDFs cleanly instead of dumping binary bytes as UTF-8
        const headBuf = readBoundedFileBytes(realFile, 16).buffer;
        const sniffedImg = sniffImageMime(headBuf);
        if (sniffedImg && stat.size > 0 && stat.size <= 10 * 1024 * 1024) {
          if (totalImageBytes + stat.size <= MAX_INLINE_IMAGES_TOTAL_BYTES) {
            totalImageBytes += stat.size;
            blocks.push({
              type: "image",
              mimeType: sniffedImg,
              data: fs.readFileSync(realFile).toString("base64"),
            });
          } else {
            blocks.push({
              type: "text",
              text: `[Workspace image ${att.workspacePath} omitted from inline payload due to 24 MB turn cap; readable on disk at ${realFile}]`,
            });
          }
          continue;
        }

        if (mime === "application/pdf" || realFile.toLowerCase().endsWith(".pdf")) {
          try {
            const pdfBuf = readBoundedFileBytes(realFile, 15 * 1024 * 1024).buffer;
            const extracted = await extractText(new Uint8Array(pdfBuf), { mergePages: true });
            const rawText = (
              Array.isArray(extracted.text)
                ? extracted.text.join("\n\n")
                : String(extracted.text ?? "")
            ).replace(/\u0000/g, "");
            const truncated = rawText.length > 120 * 1024;
            const text = truncated
              ? `${rawText.slice(0, 120 * 1024)}\n\n[Truncated at 120 KB of ${Math.round(rawText.length / 1024)} KB]`
              : rawText;
            blocks.push({
              type: "resource",
              resource: {
                uri: pathToFileURL(realFile).toString(),
                mimeType: "text/plain",
                text: text || `[Workspace PDF at ${realFile}]`,
              },
            });
          } catch {
            blocks.push({
              type: "text",
              text: `[Workspace PDF: ${att.workspacePath} at ${realFile}]`,
            });
          }
          continue;
        }

        const { buffer, truncated, totalSize } = readBoundedFileBytes(realFile, maxInline);
        const decoded = decodeTextBuffer(buffer);
        if (!decoded.isBinary) {
          const text = truncated
            ? `${decoded.text}\n\n[Truncated at 140 KB of ${Math.round(totalSize / 1024)} KB]`
            : decoded.text;
          blocks.push({
            type: "resource",
            resource: {
              uri: pathToFileURL(realFile).toString(),
              mimeType: mime || "text/plain",
              text,
            },
          });
        } else {
          blocks.push({
            type: "text",
            text: `[Workspace binary file: ${att.workspacePath} (${mime}, ${Math.round(totalSize / 1024)} KB) at ${realFile}]`,
          });
        }
      } catch {
        // Ignore missing files or symlink traversal outside projectRoot
      }
      continue;
    }

    const stored = readStoredAttachment(att.id);
    if (!stored) continue;

    if (stored.kind === "image") {
      try {
        const buf = fs.readFileSync(stored.filePath);
        const verifiedMime = sniffImageMime(buf);
        if (
          verifiedMime &&
          buf.byteLength > 0 &&
          totalImageBytes + buf.byteLength <= MAX_INLINE_IMAGES_TOTAL_BYTES
        ) {
          totalImageBytes += buf.byteLength;
          blocks.push({
            type: "image",
            mimeType: verifiedMime,
            data: buf.toString("base64"),
          });
        } else {
          blocks.push({
            type: "text",
            text: `[Attached image: ${stored.name} (${Math.round(buf.byteLength / 1024)} KB) saved locally at ${stored.filePath}]`,
          });
        }
      } catch {
        // Ignore missing/unreadable upload files cleanly
      }
      continue;
    }

    if (stored.kind === "audio") {
      try {
        const buf = fs.readFileSync(stored.filePath);
        if (buf.byteLength > 0 && buf.byteLength <= 12 * 1024 * 1024) {
          blocks.push({
            type: "audio",
            mimeType: stored.mimeType,
            data: buf.toString("base64"),
          });
          // Also include a lightweight path/filename note so providers without native audio blocks still know the exact file
          blocks.push({
            type: "text",
            text: `[Attached audio: ${stored.name} (${stored.mimeType}, ${Math.round(buf.byteLength / 1024)} KB) saved locally at ${stored.filePath}]`,
          });
        } else {
          blocks.push({
            type: "text",
            text: `[Attached audio: ${stored.name} (${Math.round(buf.byteLength / 1024)} KB) saved locally at ${stored.filePath}]`,
          });
        }
      } catch {
        // Ignore missing/unreadable audio upload cleanly
      }
      continue;
    }

    if (stored.kind === "video") {
      const sizeKb = Math.round(stored.sizeBytes / 1024);
      blocks.push({
        type: "text",
        text: `[Attached video: ${stored.name} (${stored.mimeType}, ${sizeKb} KB) saved locally at ${stored.filePath}]`,
      });
      continue;
    }

    // Uploaded PDF or text/code file
    if (stored.mimeType === "application/pdf" || stored.name.toLowerCase().endsWith(".pdf")) {
      try {
        const pdfBuf = readBoundedFileBytes(stored.filePath, 15 * 1024 * 1024).buffer;
        const extracted = await extractText(new Uint8Array(pdfBuf), { mergePages: true });
        const rawText = (
          Array.isArray(extracted.text) ? extracted.text.join("\n\n") : String(extracted.text ?? "")
        ).replace(/\u0000/g, "");
        const truncated = rawText.length > 120 * 1024;
        const text = truncated
          ? `${rawText.slice(0, 120 * 1024)}\n\n[Truncated at 120 KB of ${Math.round(rawText.length / 1024)} KB]`
          : rawText;
        blocks.push({
          type: "resource",
          resource: {
            uri: pathToFileURL(stored.filePath).toString(),
            mimeType: "text/plain",
            text: text
              ? `[File: ${stored.name} (PDF, ${stored.filePath})]\n${text}`
              : `[PDF attached: ${stored.name} at ${stored.filePath}]`,
          },
        });
      } catch {
        blocks.push({
          type: "text",
          text: `[Attached PDF file: ${stored.name} saved locally at ${stored.filePath}]`,
        });
      }
      continue;
    }

    // Text / code / JSON / CSV / Markdown (UTF-8 and UTF-16 aware, bounded read)
    const maxBytes = 140 * 1024;
    try {
      const { buffer, truncated, totalSize } = readBoundedFileBytes(stored.filePath, maxBytes);
      const decoded = decodeTextBuffer(buffer);
      if (!decoded.isBinary) {
        const text = truncated
          ? `${decoded.text}\n\n[Truncated at 140 KB of ${Math.round(totalSize / 1024)} KB]`
          : decoded.text;
        blocks.push({
          type: "resource",
          resource: {
            uri: pathToFileURL(stored.filePath).toString(),
            mimeType: stored.mimeType || "text/plain",
            text: `[File: ${stored.name} (${stored.filePath})]\n${text}`,
          },
        });
      } else {
        blocks.push({
          type: "text",
          text: `[Attached file: ${stored.name} (${stored.mimeType}) saved locally at ${stored.filePath}]`,
        });
      }
    } catch {
      blocks.push({
        type: "text",
        text: `[Attached file: ${stored.name} (${stored.mimeType}) saved locally at ${stored.filePath}]`,
      });
    }
  }

  return blocks;
}
