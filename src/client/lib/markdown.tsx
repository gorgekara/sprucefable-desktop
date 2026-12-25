import { chatParts, type ChatPart } from "./chatMarkup";
import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CircleCheck,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  Info,
  Lightbulb,
  Maximize2,
  ShieldAlert,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CustomVideoPlayer } from "../components/CustomVideoPlayer";
import { MermaidDiagram, parseMermaidFlowchart } from "../components/MermaidDiagram";

interface ListItemNode {
  text: string;
  checked?: boolean | null;
  indent: number;
}

interface MediaGalleryItem {
  target: string;
  alt: string;
}

interface Block {
  type: "heading" | "code" | "list" | "quote" | "paragraph" | "hr" | "table" | "image_gallery";
  level?: number;
  lang?: string;
  content: string;
  items?: ListItemNode[];
  ordered?: boolean;
  start?: number;
  headers?: string[];
  alignments?: Array<"left" | "center" | "right">;
  rows?: string[][];
  galleryImages?: MediaGalleryItem[];
}

export async function safeCopyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  let el: HTMLTextAreaElement | null = null;
  try {
    el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    if (el && el.parentNode) {
      el.parentNode.removeChild(el);
    }
  }
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = "";
  let inCodeTickLen = 0;
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === "`") {
      let run = 0;
      while (i + run < trimmed.length && trimmed[i + run] === "`") run++;
      if (inCodeTickLen === 0) inCodeTickLen = run;
      else if (run === inCodeTickLen) inCodeTickLen = 0;
      current += trimmed.slice(i, i + run);
      i += run;
      continue;
    }
    if (inCodeTickLen === 0 && ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 2;
      continue;
    }
    if (inCodeTickLen === 0 && ch === "|") {
      cells.push(current.trim());
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): Array<"left" | "center" | "right"> | null {
  const trimmed = line.trim();
  // Require a pipe character so standalone horizontal rules (`---`) never falsely start a table
  if (!trimmed.includes("|") || !trimmed.includes("-")) return null;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return null;
  const alignments: Array<"left" | "center" | "right"> = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) alignments.push("center");
    else if (cell.endsWith(":")) alignments.push("right");
    else alignments.push("left");
  }
  return alignments;
}

function matchFenceStart(line: string): { char: string; len: number; lang: string } | null {
  const m = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  const marker = m[1];
  const info = m[2].trim();
  // Backtick info strings cannot contain backticks (that is inline code, not a fence)
  if (marker[0] === "`" && info.includes("`")) return null;
  const lang = info.split(/\s+/)[0] ?? "";
  return { char: marker[0], len: marker.length, lang };
}

function parseMarkdownBlocks(input: string): Block[] {
  const lines = input.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const startI = i;
    const line = lines[i];

    // 1. Fenced code block (``` or ~~~, any length >= 3, any info string)
    const fence = matchFenceStart(line);
    if (fence) {
      const codeLines: string[] = [];
      i++;
      const closeRx = new RegExp(`^\\s{0,3}${fence.char}{${fence.len},}\\s*$`);
      while (i < lines.length && !closeRx.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", lang: fence.lang, content: codeLines.join("\n") });
      continue;
    }

    // 2. Blank lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // 3. Horizontal rule
    if (/^\s{0,3}(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push({ type: "hr", content: "" });
      i++;
      continue;
    }

    // 4. Headings (# through ######, safely tolerates streaming bare "# ")
    const heading = line.match(/^\s{0,3}(#{1,6})(?:\s+(.*))?$/);
    if (heading && (heading[2] !== undefined || /^\s{0,3}#{1,6}\s*$/.test(line))) {
      const text = (heading[2] ?? "").replace(/\s+#+\s*$/, "").trim();
      i++;
      if (text) {
        blocks.push({ type: "heading", level: heading[1].length, content: text });
      }
      continue;
    }

    // 5. GFM Pipe Table
    if (line.includes("|") && i + 1 < lines.length) {
      const alignments = isTableSeparator(lines[i + 1]);
      if (alignments) {
        const headers = splitTableRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
          if (matchFenceStart(lines[i])) break;
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push({
          type: "table",
          content: "",
          headers,
          alignments,
          rows,
        });
        continue;
      }
    }

    // 6. Blockquote (> or bare >)
    if (/^\s{0,3}>/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", content: quoteLines.join("\n") });
      continue;
    }

    // 7. Unordered list (including task list checkboxes and indentation)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: ListItemNode[] = [];
      while (i < lines.length) {
        const ulMatch = lines[i].match(/^(\s*)[-*+]\s+(.*)$/);
        if (ulMatch) {
          const indent = Math.min(3, Math.floor(ulMatch[1].length / 2));
          let body = ulMatch[2];
          let checked: boolean | null = null;
          const taskMatch = body.match(/^\[( |x|X)\]\s+(.*)$/);
          if (taskMatch) {
            checked = taskMatch[1].toLowerCase() === "x";
            body = taskMatch[2];
          }
          items.push({ text: body, checked, indent });
          i++;
        } else if (
          lines[i].trim() === "" &&
          i + 1 < lines.length &&
          /^\s*[-*+]\s+/.test(lines[i + 1])
        ) {
          i++;
        } else {
          break;
        }
      }
      blocks.push({ type: "list", ordered: false, items, content: "" });
      continue;
    }

    // 8. Ordered list (preserving start number across loose lists)
    const firstOl = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (firstOl) {
      const startNum = Number.parseInt(firstOl[2], 10) || 1;
      const items: ListItemNode[] = [];
      while (i < lines.length) {
        const olMatch = lines[i].match(/^(\s*)(\d+)\.\s+(.*)$/);
        if (olMatch) {
          const indent = Math.min(3, Math.floor(olMatch[1].length / 2));
          items.push({ text: olMatch[3], checked: null, indent });
          i++;
        } else if (
          lines[i].trim() === "" &&
          i + 1 < lines.length &&
          /^\s*\d+\.\s+/.test(lines[i + 1])
        ) {
          i++;
        } else {
          break;
        }
      }
      blocks.push({ type: "list", ordered: true, start: startNum, items, content: "" });
      continue;
    }

    // 9. Paragraph (always consumes at least 1 line so infinite loops are impossible)
    const paraLines: string[] = [lines[i]];
    i++;
    while (i < lines.length) {
      const cur = lines[i];
      if (
        cur.trim() === "" ||
        Boolean(matchFenceStart(cur)) ||
        /^\s{0,3}(?:---+|\*\*\*+|___+)\s*$/.test(cur) ||
        /^\s{0,3}#{1,6}(?:\s|$)/.test(cur) ||
        /^\s{0,3}>/.test(cur) ||
        /^\s*[-*+]\s+/.test(cur) ||
        /^\s*\d+\.\s+/.test(cur) ||
        (cur.includes("|") && i + 1 < lines.length && Boolean(isTableSeparator(lines[i + 1])))
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }
    blocks.push({ type: "paragraph", content: paraLines.join("\n") });

    // Safety invariant: always advance index
    if (i === startI) {
      i++;
    }
  }

  return blocks;
}

type MediaKind = "image" | "video" | "audio" | "pdf";

interface ResolvedMediaItem {
  kind: MediaKind;
  src: string;
  downloadUrl: string;
  alt: string;
  displayName: string;
  localPath: string | null;
  canonicalKey: string;
}

interface InlineMediaContext {
  projectId?: string | null;
  threadMuted?: boolean;
  onOpenLightbox?: (url: string, name: string) => void;
}

const IMAGE_EXT_RX = /\.(?:png|jpe?g|webp|gif|avif|bmp|ico|svg)(?:$|[?#])/i;
const VIDEO_EXT_RX = /\.(?:mp4|m4v|webm|mov|ogv)(?:$|[?#])/i;
const AUDIO_EXT_RX = /\.(?:mp3|wav|m4a|ogg|opus|flac|aac)(?:$|[?#])/i;
const PDF_EXT_RX = /\.pdf(?:$|[?#])/i;

function detectMediaKindFromTarget(target: string, defaultToImage = false): MediaKind | null {
  if (VIDEO_EXT_RX.test(target)) return "video";
  if (AUDIO_EXT_RX.test(target)) return "audio";
  if (PDF_EXT_RX.test(target)) return "pdf";
  if (IMAGE_EXT_RX.test(target)) return "image";
  if (defaultToImage) return "image";
  return null;
}

function basenameFromTarget(raw: string): string {
  const clean = raw.replace(/^file:\/\//i, "").split(/[?#]/)[0] ?? raw;
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] || clean || "Media";
}

function appendQueryParam(url: string, key: string, value: string): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

export function resolvePreviewableMedia(
  rawTarget: string,
  alt: string,
  projectId?: string | null,
  defaultToImage = false
): ResolvedMediaItem | null {
  const trimmed = rawTarget.trim().replace(/^<|>$/g, "");
  if (!trimmed) return null;

  // Reject unsafe schemes (allow only http(s), file://, /api/attachments, /api/media/local, or safe relative/absolute paths)
  if (/^(?:javascript|vbscript|data|blob):/i.test(trimmed)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^(?:https?|file):/i.test(trimmed)) return null;

  const kind = detectMediaKindFromTarget(trimmed, defaultToImage);
  if (!kind) return null;

  const isHttp = /^https?:\/\//i.test(trimmed);
  const isApi =
    trimmed.startsWith("/api/attachments/") || trimmed.startsWith("/api/media/local");
  if (trimmed.startsWith("/api/") && !isApi) return null;
  const isFileUrl = /^file:\/\//i.test(trimmed);
  const cleanPath = isFileUrl
    ? trimmed.replace(/^file:\/\//i, "").replace(/#L\d+(?:-L?\d+)?$/i, "")
    : trimmed.replace(/#L\d+(?:-L?\d+)?$/i, "");

  let src: string;
  let downloadUrl: string;
  let localPath: string | null = null;

  if (isHttp) {
    src = trimmed;
    downloadUrl = trimmed;
  } else if (isApi) {
    src = trimmed;
    downloadUrl = appendQueryParam(trimmed, "download", "1");
  } else {
    localPath = cleanPath;
    const base = `/api/media/local?path=${encodeURIComponent(cleanPath)}${
      projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""
    }`;
    src = base;
    downloadUrl = `${base}&download=1`;
  }

  const displayName = alt?.trim() || basenameFromTarget(cleanPath);
  const canonicalKey = cleanPath.split(/[?#]/)[0].toLowerCase();

  return {
    kind,
    src,
    downloadUrl,
    alt: alt?.trim() || displayName,
    displayName,
    localPath,
    canonicalKey,
  };
}

function extractStandaloneLinkedMedia(
  content: string,
  projectId?: string | null
): ResolvedMediaItem[] {
  // Collect canonical keys already rendered inline via ![alt](target)
  const renderedKeys = new Set<string>();
  const imgFenceRx = /!\[[^\]]*\]\(([^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = imgFenceRx.exec(content)) !== null) {
    const resolved = resolvePreviewableMedia(m[1], "", projectId, true);
    if (resolved) renderedKeys.add(resolved.canonicalKey);
  }

  // Strip fenced code blocks (both backtick and tilde fences) so sample snippets do not generate fake media cards
  const proseOnly = content
    .replace(/`{3,}[\s\S]*?`{3,}/g, "")
    .replace(/~{3,}[\s\S]*?~{3,}/g, "");

  const found: ResolvedMediaItem[] = [];
  const seen = new Set<string>(renderedKeys);
  const pushCandidate = (target: string, label: string) => {
    if (found.length >= 12) return;
    const item = resolvePreviewableMedia(target, label, projectId, false);
    if (!item || seen.has(item.canonicalKey)) return;
    seen.add(item.canonicalKey);
    found.push(item);
  };

  // 1. Markdown links to local file:// media or remote direct media: [demo.mp4](file:///...)
  const linkRx = /(?<!!)\[([^\]]+)\]\((file:\/\/[^\s)]+|https?:\/\/[^\s)]+|\/api\/attachments\/[^\s)]+)\)/g;
  while ((m = linkRx.exec(proseOnly)) !== null) {
    pushCandidate(m[2], m[1]);
  }

  // 2. Backticked local absolute/home media paths: `/Users/.../demo.mp4` or `~/Desktop/shot.png`
  // (Require an OS root dir or file:/// or ~/ so web paths like `/logo.svg` in prose are not treated as local files)
  const codePathRx =
    /`((?:(?:\/(?:Users|home|tmp|var|private|opt|Volumes|mnt)\/)|file:\/\/\/|~\/)[^`\n\r]+?\.(?:png|jpe?g|webp|gif|avif|svg|mp4|m4v|webm|mov|mp3|wav|m4a|ogg|pdf))`/gi;
  while ((m = codePathRx.exec(proseOnly)) !== null) {
    pushCandidate(m[1], basenameFromTarget(m[1]));
  }

  // A list of local image links is a comparison. Keep in-prose links inline.
  const localLinks = [...proseOnly.matchAll(/^[ \t]*(?:(?:[-*+]|\d+\.)\s+)?\[([^\]\n]+)\]\(([^)\n]+\.(?:png|jpe?g|webp|gif|avif|bmp|ico|svg))\)[ \t]*$/gim)];
  if (localLinks.length > 1) {
    for (const [, label, target] of localLinks) pushCandidate(target, label);
  }
  // Project-relative paths are common in agent replies.
  const relative = /`((?:\.\/)?[\w.-]+\/[^`\n\r]+?\.(?:png|jpe?g|webp|gif|avif|bmp|ico|svg))`/gi;
  while ((m = relative.exec(proseOnly)) !== null) {
    pushCandidate(m[1], basenameFromTarget(m[1]));
  }
  return found;
}

export function extractPreviewableMediaFromMarkdown(
  content: string,
  projectId?: string | null
): Array<{
  kind: "image" | "video";
  src: string;
  name: string;
  downloadUrl: string;
  localPath?: string;
}> {
  if (!content) return [];
  const out: Array<{
    kind: "image" | "video";
    src: string;
    name: string;
    downloadUrl: string;
    localPath?: string;
  }> = [];
  const seen = new Set<string>();
  const pushItem = (item: ResolvedMediaItem | null) => {
    if (!item || (item.kind !== "image" && item.kind !== "video")) return;
    if (seen.has(item.src)) return;
    seen.add(item.src);
    out.push({
      kind: item.kind,
      src: item.src,
      name: item.displayName,
      downloadUrl: item.downloadUrl,
      localPath: item.localPath ?? undefined,
    });
  };

  // Strip fenced code blocks so sample markdown snippets are never added to galleries
  const proseOnly = content
    .replace(/`{3,}[\s\S]*?`{3,}/g, "")
    .replace(/~{3,}[\s\S]*?~{3,}/g, "");

  const imgRx = /!\[([^\]]*)\]\(([^)\n\r]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = imgRx.exec(proseOnly)) !== null) {
    const rawUrl = m[2].trim().replace(/\s+"[^"]*"\s*$/, "").replace(/\s+'[^']*'\s*$/, "");
    pushItem(resolvePreviewableMedia(rawUrl, m[1] || "", projectId, true));
  }

  for (const linked of extractStandaloneLinkedMedia(content, projectId)) {
    pushItem(linked);
  }

  return out;
}

function extractPureImageTokens(text: string): MediaGalleryItem[] | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const imgRx = /!\[([^\]]*)\]\(([^)\n\r]+)\)/g;
  const found: MediaGalleryItem[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = imgRx.exec(trimmed)) !== null) {
    // Only whitespace (spaces, tabs, newlines) may appear between images
    if (trimmed.slice(cursor, match.index).trim() !== "") {
      return null;
    }
    const rawUrl = match[2]
      .trim()
      .replace(/\s+"[^"]*"\s*$/, "")
      .replace(/\s+'[^']*'\s*$/, "");
    // Keep non-image media (video, audio, pdf) as full-width standalone players
    if (detectMediaKindFromTarget(rawUrl, true) !== "image") {
      return null;
    }
    found.push({ alt: match[1] || "", target: rawUrl });
    cursor = imgRx.lastIndex;
  }
  if (found.length === 0 || trimmed.slice(cursor).trim() !== "") {
    return null;
  }
  return found;
}

function groupConsecutiveImageBlocks(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    let extracted: MediaGalleryItem[] | null = null;
    if (block.type === "paragraph") {
      extracted = extractPureImageTokens(block.content);
    } else if (block.type === "list" && block.items && block.items.length > 0) {
      const listImgs: MediaGalleryItem[] = [];
      let allImages = true;
      for (const item of block.items) {
        const toks = extractPureImageTokens(item.text);
        if (!toks) {
          allImages = false;
          break;
        }
        listImgs.push(...toks);
      }
      if (allImages && listImgs.length > 0) {
        extracted = listImgs;
      }
    }

    if (extracted) {
      const prev = out[out.length - 1];
      if (prev && prev.type === "image_gallery" && prev.galleryImages) {
        prev.galleryImages.push(...extracted);
      } else {
        out.push({
          type: "image_gallery",
          content: "",
          galleryImages: [...extracted],
        });
      }
    } else {
      out.push(block);
    }
  }
  return out;
}

function MarkdownMedia({
  target,
  alt,
  ctx,
  defaultToImage = true,
  gridItem = false,
}: {
  target: string;
  alt: string;
  ctx?: InlineMediaContext;
  defaultToImage?: boolean;
  gridItem?: boolean;
}) {
  const resolved = useMemo(
    () => resolvePreviewableMedia(target, alt, ctx?.projectId, defaultToImage),
    [target, alt, ctx?.projectId, defaultToImage]
  );

  const [mode, setMode] = useState<MediaKind | "fallback">(resolved?.kind ?? "fallback");
  const [pdfOpen, setPdfOpen] = useState(true);
  const [copiedPath, setCopiedPath] = useState(false);

  // Reset mode whenever the resolved media URL changes (fixes streaming partial URLs stuck in fallback)
  React.useEffect(() => {
    setMode(resolved?.kind ?? "fallback");
  }, [resolved?.src, resolved?.kind]);

  if (!resolved) {
    // Unsafe or unresolvable URI scheme: render inert text instead of a clickable link
    return (
      <span className="my-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] text-[12px] text-[var(--ink-muted)]">
        <FileText className="w-3.5 h-3.5 shrink-0" />
        <span>{alt || target}</span>
      </span>
    );
  }

  if (mode === "fallback") {
    const label = resolved.displayName || alt || target;
    return (
      <a
        href={resolved.src}
        target="_blank"
        rel="noopener noreferrer"
        className="my-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] text-[12px] text-[var(--accent-ink)] hover:underline"
      >
        <FileText className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </a>
    );
  }

  const handleCopyLocalPath = () => {
    if (!resolved.localPath) return;
    void safeCopyText(resolved.localPath).then((ok) => {
      if (ok) {
        setCopiedPath(true);
        setTimeout(() => setCopiedPath(false), 1400);
      }
    });
  };

  if (mode === "video") {
    return (
      <div className="my-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden max-w-[620px] block">
        <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--code-header)] flex items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
          <div className="flex items-center gap-1.5 min-w-0">
            <Film className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
            <span className="font-medium text-[var(--ink)] truncate">{resolved.displayName}</span>
            {ctx?.threadMuted && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--warning-soft)] text-[var(--warning)] text-[10px] font-medium shrink-0">
                <VolumeX className="w-2.5 h-2.5" />
                <span>Muted</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {resolved.localPath && (
              <button
                type="button"
                onClick={handleCopyLocalPath}
                title={`Copy path: ${resolved.localPath}`}
                className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
              >
                {copiedPath ? (
                  <Check className="w-3 h-3 text-[var(--success)]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            )}
            <a
              href={resolved.downloadUrl}
              download={resolved.displayName}
              title={`Download ${resolved.displayName}`}
              className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] transition-colors"
            >
              <Download className="w-3 h-3" />
            </a>
          </div>
        </div>
        <CustomVideoPlayer
          src={resolved.src}
          title={resolved.displayName}
          ariaLabel={resolved.alt}
          threadMuted={Boolean(ctx?.threadMuted)}
          maxHeightClass="max-h-[380px]"
          downloadUrl={resolved.downloadUrl}
          onError={() => setMode("fallback")}
        />
      </div>
    );
  }

  if (mode === "audio") {
    return (
      <div className="my-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 max-w-[460px] space-y-1.5 block">
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <div className="flex items-center gap-1.5 min-w-0">
            {ctx?.threadMuted ? (
              <VolumeX className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
            )}
            <span className="font-medium text-[var(--ink)] truncate">{resolved.displayName}</span>
          </div>
          <a
            href={resolved.downloadUrl}
            download={resolved.displayName}
            title={`Download ${resolved.displayName}`}
            className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] transition-colors shrink-0"
          >
            <Download className="w-3 h-3" />
          </a>
        </div>
        <audio
          controls
          preload="metadata"
          muted={Boolean(ctx?.threadMuted)}
          src={resolved.src}
          onError={() => setMode("fallback")}
          className="w-full h-8 block"
        />
      </div>
    );
  }

  if (mode === "pdf") {
    // Only embed same-origin local/uploaded PDFs inside an iframe; never auto-mount arbitrary remote URLs in iframes
    const isSameOriginPdf =
      resolved.src.startsWith("/api/attachments/") || resolved.src.startsWith("/api/media/local");
    return (
      <div className="my-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden max-w-[640px] block">
        <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--code-header)] flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <FileText className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
            <span className="font-medium text-[var(--ink)] truncate">{resolved.displayName}</span>
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[10px] font-mono text-[var(--ink-muted)]">
              PDF
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isSameOriginPdf && (
              <button
                type="button"
                onClick={() => setPdfOpen((o) => !o)}
                className="px-2 py-0.5 rounded text-[10.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
              >
                {pdfOpen ? "Hide" : "Preview"}
              </button>
            )}
            <a
              href={resolved.src}
              target="_blank"
              rel="noopener noreferrer"
              title="Open PDF in new tab"
              className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] transition-colors"
            >
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={resolved.downloadUrl}
              download={resolved.displayName}
              title={`Download ${resolved.displayName}`}
              className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] transition-colors"
            >
              <Download className="w-3 h-3" />
            </a>
          </div>
        </div>
        {isSameOriginPdf && pdfOpen && (
          <iframe
            src={resolved.src}
            title={resolved.displayName}
            referrerPolicy="no-referrer"
            className="w-full h-[360px] bg-white block border-0"
          />
        )}
      </div>
    );
  }

  // Image preview with click-to-lightbox, download, and copy path
  return (
    <span
      className={
        gridItem
          ? "image-preview relative inline-flex flex-col shrink-0 max-w-full"
          : "image-preview relative my-2 min-w-0 max-w-[min(100%,340px)] inline-flex flex-col align-top"
      }
    >
      <button
        type="button"
        onClick={() => {
          if (ctx?.onOpenLightbox) {
            ctx.onOpenLightbox(resolved.src, resolved.displayName);
          } else {
            window.open(resolved.src, "_blank", "noopener,noreferrer");
          }
        }}
        aria-label={`Inspect full size: ${resolved.displayName}`}
        className={
          gridItem
            ? "relative block h-[148px] max-w-full shrink-0 cursor-zoom-in"
            : "block cursor-zoom-in"
        }
      >
        <img
          src={resolved.src}
          alt={resolved.alt}
          loading="lazy"
          onError={() => {
            if (resolved.src.startsWith("/api/attachments/")) {
              setMode("video");
            } else {
              setMode("fallback");
            }
          }}
          className={
            gridItem
              ? "block h-full w-auto max-w-full object-contain"
              : "block mx-auto max-w-full max-h-[180px] object-contain"
          }
        />
      </button>
      <span data-image-caption="" className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1.5 text-[11px] text-white pointer-events-none">
        <span title={resolved.displayName} className="truncate font-medium min-w-0">
          {resolved.displayName}
        </span>
        <span className="inline-flex items-center gap-0.5 shrink-0">
          {!gridItem && ctx?.onOpenLightbox && (
            <button
              type="button"
              onClick={() => ctx.onOpenLightbox?.(resolved.src, resolved.displayName)}
              title="Inspect full size"
              className="inline-grid place-items-center size-7 rounded hover:bg-white/20 focus-visible:outline-white cursor-pointer transition-colors"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          )}
          {resolved.localPath && (
            <button
              type="button"
              onClick={handleCopyLocalPath}
              title={`Copy path: ${resolved.localPath}`}
              className="inline-grid place-items-center size-7 rounded hover:bg-white/20 focus-visible:outline-white cursor-pointer transition-colors"
            >
              {copiedPath ? (
                <Check className="w-3 h-3 text-emerald-300" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
          )}
          <a
            href={resolved.downloadUrl}
            download={resolved.displayName}
            title={`Download ${resolved.displayName}`}
            className="inline-grid place-items-center size-7 rounded hover:bg-white/20 focus-visible:outline-white transition-colors"
          >
            <Download className="w-3 h-3" />
          </a>
        </span>
      </span>
    </span>
  );
}

function FilePathPill({ label, cleanPath }: { label: string; cleanPath: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={`Copy path: ${cleanPath}`}
      onClick={() => {
        void safeCopyText(cleanPath).then((ok) => {
          if (ok) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }
        });
      }}
      className="inline-flex items-center gap-1 font-mono text-[0.84em] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] hover:brightness-110 cursor-pointer transition-all align-baseline"
    >
      <span>{label}</span>
      {copied && <Check className="w-2.5 h-2.5 text-[var(--success)] shrink-0" />}
    </button>
  );
}

function renderInline(
  text: string,
  depth = 0,
  ctx?: InlineMediaContext
): React.ReactNode[] {
  if (depth > 4) return [text];
  const nodes: React.ReactNode[] = [];
  const pattern =
    /(`+[^`]+`+|!\[([^\]]*)\]\(([^)\n\r()]*(?:\([^)\n\r()]*\)[^)\n\r()]*)*)\)|\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)|\[([^\]]+)\]\(((?:file:\/\/|~?\/(?!\/))[^()\r\n]*(?:\([^()\r\n]*\)[^()\r\n]*)*)\)|\[([^\]]+)\]\(((?:\.\/)?(?:[A-Za-z0-9._@-]+\/)+[A-Za-z0-9._\[\]-]+(?::\d+(?:-\d+)?|#L\d+(?:-L?\d+)?)?|(?:[A-Za-z0-9._-]+\.(?:tsx?|jsx?|mjs|cjs|json|md|css|scss|html|yml|yaml|toml|py|go|rs|swift|sql|sh|env))(?::\d+(?:-\d+)?|#L\d+(?:-L?\d+)?)?)\)|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|(?<![A-Za-z0-9_])__[^_\s](?:[^_]*[^_\s])?__(?![A-Za-z0-9_])|~~[^~]+~~|(?<![A-Za-z0-9])\*[^*\s][^*]*[^*\s]\*|(?<![A-Za-z0-9])\*[^*\s]\*|(?<![A-Za-z0-9_])_[^_\s](?:[^_\n]*[^_\s])?_(?![A-Za-z0-9_])|(https?:\/\/[^\s<>()"'\]]+(?:\([^\s<>()]*\)[^\s<>()"'\]]*)*))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];

    if (token.startsWith("`")) {
      const stripped = token.replace(/^`+|`+$/g, "");
      if (/^@[a-z][a-z0-9-]{2,32}$/i.test(stripped)) {
        nodes.push(
          <span
            key={key++}
            className="inline-flex items-center px-1.5 py-[0.5px] rounded-full bg-[var(--accent-soft)]/70 text-[var(--accent-ink)] text-[0.83em] font-medium align-baseline"
          >
            {stripped}
          </span>
        );
      } else {
        nodes.push(
          <code
            key={key++}
            className="font-mono text-[0.84em] px-1.5 py-[0.5px] rounded-[5px] bg-[var(--bg-subtle)] border border-[var(--border)]/60 text-[var(--ink)]"
          >
            {stripped}
          </code>
        );
      }
    } else if (match[2] !== undefined && match[3]) {
      const rawUrl = match[3].trim().replace(/\s+"[^"]*"\s*$/, "").replace(/\s+'[^']*'\s*$/, "");
      nodes.push(
        <MarkdownMedia
          key={key++}
          target={rawUrl}
          alt={match[2] || ""}
          ctx={ctx}
          defaultToImage={true}
        />
      );
    } else if (match[4] && match[5]) {
      nodes.push(
        <a
          key={key++}
          href={match[5]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--accent-ink)] underline decoration-[var(--accent-ink)]/40 hover:decoration-[var(--accent-ink)] underline-offset-2"
        >
          {renderInline(match[4], depth + 1, ctx)}
        </a>
      );
    } else if ((match[6] && match[7]) || (match[8] && match[9])) {
      const label = match[6] || match[8];
      const target = match[7] || match[9];
      const media = resolvePreviewableMedia(target, label, ctx?.projectId);
      if (media?.kind === "image" && media.localPath) {
        const open = ctx?.onOpenLightbox;
        nodes.push(
          <a
            key={key++}
            href={media.src}
            target="_blank"
            rel="noopener noreferrer"
            onClick={open ? (event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              open(media.src, label);
            } : undefined}
            className="text-[var(--accent-ink)] underline decoration-[var(--accent-ink)]/40 hover:decoration-[var(--accent-ink)] underline-offset-2"
          >
            {label}
          </a>
        );
      } else {
        const cleanPath = target.replace(/^(?:file:\/\/|\.\/)/, "");
        nodes.push(<FilePathPill key={key++} label={label} cleanPath={cleanPath} />);
      }
    } else if (token.startsWith("***") && token.endsWith("***")) {
      nodes.push(
        <strong key={key++} className="font-semibold italic text-[var(--ink)]">
          {renderInline(token.slice(3, -3), depth + 1, ctx)}
        </strong>
      );
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key++} className="font-semibold text-[var(--ink)]">
          {renderInline(token.slice(2, -2), depth + 1, ctx)}
        </strong>
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={key++} className="line-through text-[var(--ink-muted)]">
          {renderInline(token.slice(2, -2), depth + 1, ctx)}
        </del>
      );
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      nodes.push(
        <em key={key++} className="italic">
          {renderInline(token.slice(1, -1), depth + 1, ctx)}
        </em>
      );
    } else if (match[10]) {
      // Strip trailing sentence punctuation and closing quotes/brackets from bare URLs
      let url = match[10];
      let trailing = "";
      while (/[.,;:!?'"}\]]$/.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }
      nodes.push(
        <React.Fragment key={key++}>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent-ink)] underline decoration-[var(--accent-ink)]/40 hover:decoration-[var(--accent-ink)] underline-offset-2 break-all"
          >
            {url}
          </a>
          {trailing}
        </React.Fragment>
      );
    } else {
      nodes.push(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const CODE_KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue", "default",
  "def", "delete", "elif", "else", "enum", "export", "extends", "false", "finally", "fn",
  "for", "from", "func", "function", "if", "impl", "import", "in", "interface", "let",
  "match", "new", "nil", "none", "null", "package", "private", "pub", "public", "raise",
  "return", "select", "static", "struct", "super", "switch", "this", "throw", "true",
  "try", "type", "typeof", "undefined", "use", "var", "void", "where", "while", "with", "yield",
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "UPDATE", "DELETE", "CREATE", "TABLE", "INDEX", "JOIN", "ORDER", "GROUP", "BY", "LIMIT",
]);

export function inferLangFromPath(filePath: string): string {
  const clean = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  const ext = clean.includes(".") ? clean.slice(clean.lastIndexOf(".") + 1) : "";
  const map: Record<string, string> = {
    ts: "ts",
    tsx: "tsx",
    mts: "ts",
    cts: "ts",
    js: "js",
    jsx: "jsx",
    mjs: "js",
    cjs: "js",
    py: "python",
    rs: "rust",
    go: "go",
    sh: "bash",
    bash: "bash",
    zsh: "zsh",
    json: "json",
    jsonc: "jsonc",
    yaml: "yaml",
    yml: "yaml",
    toml: "toml",
    sql: "sql",
    rb: "ruby",
    diff: "diff",
    patch: "patch",
    css: "css",
    html: "html",
    md: "text",
    txt: "text",
  };
  return map[ext] ?? ext;
}

export function renderHighlightedCode(content: string, lang?: string): React.ReactNode {
  if (!content || content.length > 24000) return content;
  const normalizedLang = (lang || "").toLowerCase();

  if (normalizedLang === "diff" || normalizedLang === "patch") {
    const lines = content.split("\n");
    let seenHunk = false;
    return (
      <div className="min-w-max w-full">
        {lines.map((line, i) => {
          if (line.startsWith("@@")) {
            seenHunk = true;
            return (
              <div key={i} className="-mx-3.5 px-3.5 text-[var(--accent-ink)] bg-[var(--accent-soft)]/25">
                {line || " "}
              </div>
            );
          }
          if (
            !seenHunk &&
            (line.startsWith("+++ ") ||
              line.startsWith("--- ") ||
              line.startsWith("diff --git ") ||
              line.startsWith("index "))
          ) {
            return (
              <div key={i} className="-mx-3.5 px-3.5 text-[var(--ink-muted)] font-semibold">
                {line || " "}
              </div>
            );
          }
          if (line.startsWith("+")) {
            return (
              <div
                key={i}
                className="-mx-3.5 px-3.5 bg-[var(--diff-add-bg)] text-[var(--diff-add-ink)]"
              >
                {line || " "}
              </div>
            );
          }
          if (line.startsWith("-")) {
            return (
              <div
                key={i}
                className="-mx-3.5 px-3.5 bg-[var(--diff-del-bg)] text-[var(--diff-del-ink)]"
              >
                {line || " "}
              </div>
            );
          }
          return (
            <div key={i} className="-mx-3.5 px-3.5">
              {line || " "}
            </div>
          );
        })}
      </div>
    );
  }

  if (normalizedLang === "text" || normalizedLang === "txt" || normalizedLang === "plain") {
    return content;
  }

  const isDataLang = ["json", "jsonc", "yaml", "yml", "toml"].includes(normalizedLang);
  const isSqlLang = normalizedLang === "sql" || normalizedLang === "sqlite" || normalizedLang === "postgres";
  const isRustLang = normalizedLang === "rs" || normalizedLang === "rust";
  const hashComments = ["py", "python", "sh", "bash", "zsh", "shell", "yaml", "yml", "toml", "rb", "ruby"].includes(normalizedLang);
  const tokenPattern = isSqlLang
    ? /(--[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:''|\\.|[^'\\\n])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
    : hashComments
      ? /(#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
      : isRustLang
        ? /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
        : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = tokenPattern.exec(content)) !== null) {
    if (m.index > lastIdx) nodes.push(content.slice(lastIdx, m.index));
    const tok = m[0];
    if (
      tok.startsWith("//") ||
      tok.startsWith("/*") ||
      (hashComments && tok.startsWith("#")) ||
      (isSqlLang && tok.startsWith("--"))
    ) {
      nodes.push(
        <span key={k++} className="text-[var(--ink-muted)] italic">
          {tok}
        </span>
      );
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      nodes.push(
        <span key={k++} className="text-[var(--success)]">
          {tok}
        </span>
      );
    } else if (/^\d/.test(tok)) {
      nodes.push(
        <span key={k++} className="text-[var(--warning)]">
          {tok}
        </span>
      );
    } else if (
      isDataLang
        ? tok === "true" || tok === "false" || tok === "null"
        : isSqlLang
          ? CODE_KEYWORDS.has(tok.toUpperCase())
          : CODE_KEYWORDS.has(tok)
    ) {
      nodes.push(
        <span key={k++} className="text-[var(--accent-ink)] font-medium">
          {tok}
        </span>
      );
    } else {
      nodes.push(tok);
    }
    lastIdx = tokenPattern.lastIndex;
  }
  if (lastIdx < content.length) nodes.push(content.slice(lastIdx));
  return nodes;
}

function CodeBlock({ lang, content }: { lang?: string; content: string }) {
  const [copied, setCopied] = useState(false);
  const highlighted = useMemo(() => renderHighlightedCode(content, lang), [content, lang]);

  const handleCopy = async () => {
    const ok = await safeCopyText(content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div className="my-2.5 rounded-lg border border-[var(--border)] bg-[var(--code-bg)] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--border)] bg-[var(--code-header)] text-[11px] text-[var(--ink-muted)]">
        <span className="font-mono">{lang || "code"}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
        >
          {copied ? (
            <Check className="w-3 h-3 text-[var(--success)]" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed font-mono text-[var(--ink)] m-0">
        <code>{highlighted}</code>
      </pre>
    </div>
  );
}

function TableBlock({
  headers,
  alignments,
  rows,
  ctx,
}: {
  headers: string[];
  alignments: Array<"left" | "center" | "right">;
  rows: string[][];
  ctx?: InlineMediaContext;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopyTable = async () => {
    const md = [
      `| ${headers.join(" | ")} |`,
      `| ${headers.map(() => "---").join(" | ")} |`,
      ...rows.map((r) => `| ${headers.map((_, idx) => r[idx] ?? "").join(" | ")} |`),
    ].join("\n");
    const ok = await safeCopyText(md);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  const alignClass = (idx: number) => {
    const a = alignments[idx] ?? "left";
    if (a === "center") return "text-center";
    if (a === "right") return "text-right";
    return "text-left";
  };

  return (
    <div className="my-2.5 rounded-lg border border-[var(--border)] bg-[var(--code-bg)] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1 border-b border-[var(--border)] bg-[var(--code-header)] text-[10.5px] text-[var(--ink-muted)]">
        <span>
          Table ({rows.length} {rows.length === 1 ? "row" : "rows"})
        </span>
        <button
          type="button"
          onClick={() => void handleCopyTable()}
          className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
        >
          {copied ? (
            <Check className="w-3 h-3 text-[var(--success)]" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--bg-subtle)]">
              {headers.map((h, idx) => (
                <th
                  key={idx}
                  className={`px-3 py-1.5 font-semibold text-[var(--ink)] whitespace-nowrap ${alignClass(idx)}`}
                >
                  {renderInline(h, 0, ctx)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-[var(--bg-subtle)]/50 transition-colors">
                {headers.map((_, cIdx) => (
                  <td
                    key={cIdx}
                    className={`px-3 py-1.5 text-[var(--ink-secondary)] align-top ${alignClass(cIdx)}`}
                  >
                    {renderInline(row[cIdx] ?? "", 0, ctx)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ImageComparison({ images, onOpenLightbox }: {
  images: Array<{ url: string; name: string }>;
  onOpenLightbox: InlineMediaContext["onOpenLightbox"];
}) {
  if (!images.length) return null;
  return (
    <div data-image-gallery={images.length > 1 ? "grid" : "single"}
      className={images.length > 1 ? "comparison-grid flex flex-wrap items-stretch gap-2" : "flex"}>
      {images.map(({ url, name }) => (
        <MarkdownMedia key={url} target={url} alt={name} ctx={{ onOpenLightbox }} gridItem={images.length > 1} />
      ))}
    </div>
  );
}

export interface MarkdownContentProps {
  streaming?: boolean;
  content: string;
  compact?: boolean;
  projectId?: string | null;
  threadMuted?: boolean;
  onOpenLightbox?: (url: string, name: string) => void;
}

export const MarkdownContent: React.FC<MarkdownContentProps> = React.memo((props) => {
  const { content, streaming, ...context } = props;
  const parts = useMemo(() => chatParts(content, streaming), [content, streaming]);
  const renderParts = (items: ChatPart[]): React.ReactNode => items.map((part, index) => {
    if (typeof part === "string") {
      return part.trim() ? <MarkdownBody key={index} content={part} {...context} /> : null;
    }
    if ("directive" in part) {
      const complete = part.directive.endsWith("-complete");
      const Icon = complete ? CircleCheck : Info;
      return (
        <div key={index} role="status"
          className="flex items-start gap-2 text-[12px] leading-5 text-[var(--ink-secondary)]">
          <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${complete ? "text-[var(--success)]" : "text-[var(--ink-muted)]"}`} />
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-medium">{part.title}</span>
            {part.detail && <p>{part.detail}</p>}
          </div>
        </div>
      );
    }
    return (
      <details key={index} open={part.open || undefined}
        className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--ink)]">
        <summary className="cursor-pointer rounded-xl px-3 py-2 text-[13px] font-medium marker:text-[var(--ink-muted)] hover:bg-[var(--bg-subtle-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
          {renderInline(part.summary.trim() || "Details")}
        </summary>
        <div className="min-w-0 space-y-3 px-3 pb-3 pt-1">{renderParts(part.parts)}</div>
      </details>
    );
  });
  const body = renderParts(parts);
  return parts.length === 1 ? body : <div className="min-w-0 space-y-3">{body}</div>;
});

const MarkdownBody: React.FC<MarkdownContentProps> = React.memo(
  ({ content, compact = false, projectId, threadMuted = false, onOpenLightbox }) => {
    const blocks = useMemo(() => groupConsecutiveImageBlocks(parseMarkdownBlocks(content)), [content]);
    const mediaCtx = useMemo<InlineMediaContext>(
      () => ({ projectId, threadMuted, onOpenLightbox }),
      [projectId, threadMuted, onOpenLightbox]
    );
    const linkedMedia = useMemo(
      () => (compact ? [] : extractStandaloneLinkedMedia(content, projectId)),
      [content, compact, projectId]
    );
    const linkedImages = useMemo(
      () => linkedMedia.filter((item) => item.kind === "image"),
      [linkedMedia]
    );
    const linkedOther = useMemo(
      () => linkedMedia.filter((item) => item.kind !== "image"),
      [linkedMedia]
    );

    return (
      <div
        className={
          compact
            ? "space-y-2 text-[13.5px] leading-[1.6] break-words"
            : "space-y-3 text-[14.5px] leading-[1.65] break-words"
        }
      >
        {blocks.map((block, idx) => {
          if (block.type === "code") {
            if (
              block.lang?.toLowerCase() === "mermaid" &&
              parseMermaidFlowchart(block.content)
            ) {
              return (
                <MermaidDiagram key={idx} source={block.content} onCopy={safeCopyText} />
              );
            }
            return <CodeBlock key={idx} lang={block.lang} content={block.content} />;
          }
          if (block.type === "table" && block.headers) {
            return (
              <TableBlock
                key={idx}
                headers={block.headers}
                alignments={block.alignments ?? []}
                rows={block.rows ?? []}
                ctx={mediaCtx}
              />
            );
          }
          if (block.type === "hr") {
            return <hr key={idx} className="border-[var(--border)] my-2.5" />;
          }
          if (block.type === "heading") {
            const level = block.level ?? 3;
            const cls =
              level === 1
                ? "text-[17px] font-semibold text-[var(--ink)] pt-1 flex items-center gap-2 flex-wrap"
                : level === 2
                  ? "text-[15.5px] font-semibold text-[var(--ink)] pt-0.5 flex items-center gap-2 flex-wrap"
                  : level === 3
                    ? "text-[14.5px] font-semibold text-[var(--ink)] pt-0.5 flex items-center gap-2 flex-wrap"
                    : "text-[13.5px] font-semibold text-[var(--ink)] pt-0.5 flex items-center gap-2 flex-wrap";
            const Tag = `h${Math.min(6, Math.max(1, level))}` as
              | "h1"
              | "h2"
              | "h3"
              | "h4"
              | "h5"
              | "h6";
            const pMatch = block.content.match(/^(P[0-3])\s*[:\-]\s*(.+)$/i);
            if (pMatch) {
              const pCode = pMatch[1].toUpperCase();
              const pTone =
                pCode === "P0"
                  ? "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/25"
                  : pCode === "P1"
                    ? "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[var(--accent-ring)]/40"
                    : "bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border-[var(--border)]";
              return (
                <Tag key={idx} className={cls}>
                  <span
                    className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10.5px] font-mono font-semibold ${pTone}`}
                  >
                    {pCode}
                  </span>
                  <span>{renderInline(pMatch[2], 0, mediaCtx)}</span>
                </Tag>
              );
            }
            return (
              <Tag key={idx} className={cls}>
                {renderInline(block.content, 0, mediaCtx)}
              </Tag>
            );
          }
          if (block.type === "quote") {
            const alertMatch = block.content.match(
              /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*\n?([\s\S]*)$/i
            );
            if (alertMatch) {
              const kind = alertMatch[1].toUpperCase();
              const body = alertMatch[2].trim();
              const styleMap: Record<
                string,
                { box: string; title: string; label: string; icon: React.ReactNode }
              > = {
                NOTE: {
                  box: "bg-[var(--bg-subtle)]/70 border-[var(--border-strong)]",
                  title: "text-[var(--ink)]",
                  label: "Note",
                  icon: <Info className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />,
                },
                TIP: {
                  box: "bg-[var(--success-soft)]/45 border-[var(--success)]/30",
                  title: "text-[var(--success)]",
                  label: "Tip",
                  icon: <Lightbulb className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />,
                },
                IMPORTANT: {
                  box: "bg-[var(--accent-soft)]/45 border-[var(--accent-ring)]/45",
                  title: "text-[var(--accent-ink)]",
                  label: "Important",
                  icon: <Info className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />,
                },
                WARNING: {
                  box: "bg-[var(--warning-soft)]/50 border-[var(--warning)]/35",
                  title: "text-[var(--warning)]",
                  label: "Warning",
                  icon: <AlertTriangle className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />,
                },
                CAUTION: {
                  box: "bg-[var(--danger-soft)]/50 border-[var(--danger)]/35",
                  title: "text-[var(--danger)]",
                  label: "Caution",
                  icon: <ShieldAlert className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />,
                },
              };
              const cfg = styleMap[kind] ?? styleMap.NOTE;
              return (
                <div
                  key={idx}
                  className={`rounded-lg border px-3 py-2.5 text-[13px] space-y-1 ${cfg.box}`}
                >
                  <div className={`flex items-center gap-1.5 text-[11.5px] font-semibold ${cfg.title}`}>
                    {cfg.icon}
                    <span>{cfg.label}</span>
                  </div>
                  {body && (
                    <div className="text-[var(--ink)] whitespace-pre-wrap leading-relaxed">
                      {renderInline(body, 0, mediaCtx)}
                    </div>
                  )}
                </div>
              );
            }
            return (
              <blockquote
                key={idx}
                className="pl-3 border-l-2 border-[var(--border-strong)] text-[var(--ink-secondary)] italic whitespace-pre-wrap"
              >
                {renderInline(block.content, 0, mediaCtx)}
              </blockquote>
            );
          }
          if (block.type === "list") {
            const ListTag = block.ordered ? "ol" : "ul";
            const items = block.items ?? [];
            const allTasks =
              items.length > 0 && items.every((it) => it.checked !== null && it.checked !== undefined);
            return (
              <ListTag
                key={idx}
                start={block.ordered ? block.start : undefined}
                className={`${
                  allTasks ? "list-none pl-1" : block.ordered ? "list-decimal pl-5" : "list-disc pl-5"
                } space-y-1 text-[var(--ink)]`}
              >
                {items.map((item, j) => {
                  const isTask = item.checked !== null && item.checked !== undefined;
                  return (
                  <li
                    key={j}
                    style={item.indent > 0 ? { marginLeft: `${item.indent * 16}px` } : undefined}
                    className={isTask ? "list-none flex items-start gap-2 -ml-4" : undefined}
                  >
                    {isTask && (
                      <span
                        role="img"
                        aria-label={item.checked ? "Completed" : "Not completed"}
                        className={`mt-1 inline-flex items-center justify-center w-3.5 h-3.5 rounded border shrink-0 ${
                          item.checked
                            ? "bg-[var(--success)] border-[var(--success)] text-[var(--bg-canvas)]"
                            : "border-[var(--border-strong)] bg-transparent"
                        }`}
                      >
                        {item.checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>
                    )}
                    <span className={item.checked ? "line-through text-[var(--ink-muted)]" : undefined}>
                      {renderInline(item.text, 0, mediaCtx)}
                    </span>
                  </li>
                  );
                })}
              </ListTag>
            );
          }
          if (block.type === "image_gallery" && block.galleryImages && block.galleryImages.length > 0) {
            if (block.galleryImages.length === 1) {
              const single = block.galleryImages[0];
              return (
                <div key={idx} className="my-1">
                  <MarkdownMedia
                    target={single.target}
                    alt={single.alt}
                    ctx={mediaCtx}
                    defaultToImage={true}
                  />
                </div>
              );
            }
            return (
              <div
                key={idx}
                data-image-gallery="grid"
                className="my-2 comparison-grid flex flex-wrap items-stretch gap-2"
              >
                {block.galleryImages.map((img, imgIdx) => (
                  <MarkdownMedia
                    key={`${img.target}-${imgIdx}`}
                    target={img.target}
                    alt={img.alt}
                    ctx={mediaCtx}
                    defaultToImage={true}
                    gridItem={true}
                  />
                ))}
              </div>
            );
          }
          const trimmedBlock = block.content.trim();
          const isStandaloneMedia = /^!\[[^\]]*\]\([^)\n\r]+\)$/.test(trimmedBlock);
          if (isStandaloneMedia) {
            return (
              <div key={idx} className="my-1">
                {renderInline(trimmedBlock, 0, mediaCtx)}
              </div>
            );
          }
          return (
            <p key={idx} className="whitespace-pre-wrap text-[var(--ink)]">
              {renderInline(block.content, 0, mediaCtx)}
            </p>
          );
        })}

        {/* Auto-preview gallery for media files referenced via file:// links or backticked paths without ![]() */}
        {linkedImages.length > 0 && (
          <div
            data-image-gallery={linkedImages.length >= 2 ? "grid" : "single"}
            className={
              linkedImages.length >= 2
                ? "comparison-grid flex flex-wrap items-stretch gap-2 pt-1"
                : "flex flex-wrap items-start gap-2 pt-1"
            }
          >
            {linkedImages.map((item) => (
              <MarkdownMedia
                key={item.canonicalKey}
                target={item.localPath ?? item.src}
                alt={item.displayName}
                ctx={mediaCtx}
                defaultToImage={false}
                gridItem={linkedImages.length >= 2}
              />
            ))}
          </div>
        )}
        {linkedOther.length > 0 && (
          <div className="flex flex-wrap items-start gap-2.5 pt-1">
            {linkedOther.map((item) => (
              <MarkdownMedia
                key={item.canonicalKey}
                target={item.localPath ?? item.src}
                alt={item.displayName}
                ctx={mediaCtx}
                defaultToImage={false}
              />
            ))}
          </div>
        )}
      </div>
    );
  }
);
MarkdownContent.displayName = "MarkdownContent";
