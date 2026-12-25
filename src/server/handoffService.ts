import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ForumTopic,
  GitFileChange,
  Message,
  Project,
  ProjectHandoffDocument,
  ProjectHandoffTimelineEntry,
  Thread,
  ToolCallRecord,
} from "../shared/types.js";
import { getAppDataDir, type HarnessDb } from "./db.js";
import { ensureBldyGitExclude, getGitChanges, inspectGitState } from "./fsService.js";
import type { ProviderRegistry } from "./providers/registry.js";
import type { AgentProvider } from "./providers/types.js";
import type { WsHub } from "./wsHub.js";

export const HANDOFF_REL_PATH = path.join(".bldy", "HANDOFF.md");
export const HANDOFF_DISPLAY_REL_PATH = ".bldy/HANDOFF.md";

const AI_BRIEF_START = "<!-- BLDY:AI_BRIEF_START -->";
const AI_BRIEF_END = "<!-- BLDY:AI_BRIEF_END -->";
const MANUAL_NOTES_START = "<!-- BLDY:MANUAL_NOTES_START -->";
const MANUAL_NOTES_END = "<!-- BLDY:MANUAL_NOTES_END -->";
const HANDOVER_LOG_START = "<!-- BLDY:HANDOVER_LOG_START -->";
const HANDOVER_LOG_END = "<!-- BLDY:HANDOVER_LOG_END -->";

const DEFAULT_MANUAL_NOTES_PLACEHOLDER =
  "Add any manual handover context, temporary constraints, test credentials notes, or instructions for the next model here. SpruceFable preserves this section across automatic updates.";

const MAX_TIMELINE_ENTRIES = 18;
const MAX_NEXT_STEPS = 20;
const MAX_HANDOFF_SAVE_BYTES = 256 * 1024;

export interface HandoffPathInfo {
  filePath: string;
  relativePath: string;
  inWorkspace: boolean;
}

export function resolveProjectHandoffPath(project: Project): HandoffPathInfo {
  const root = project.folders?.[0] || project.path;
  const fallbackFile = path.join(getAppDataDir(), "projects", project.id, "HANDOFF.md");
  if (root && path.isAbsolute(root)) {
    try {
      if (fs.existsSync(root) && fs.statSync(root).isDirectory()) {
        const bldyDir = path.join(root, ".bldy");
        const wsFile = path.join(bldyDir, "HANDOFF.md");
        // If fallback file exists (e.g. workspace was read-only), prefer fallback when workspace file is missing or older/unwritable
        if (fs.existsSync(fallbackFile)) {
          let wsWritable = false;
          try {
            fs.accessSync(fs.existsSync(wsFile) ? wsFile : fs.existsSync(bldyDir) ? bldyDir : root, fs.constants.W_OK);
            wsWritable = true;
          } catch {
            wsWritable = false;
          }
          const fallbackNewer =
            !fs.existsSync(wsFile) ||
            fs.statSync(fallbackFile).mtimeMs > fs.statSync(wsFile).mtimeMs;
          if (!wsWritable || fallbackNewer) {
            return {
              filePath: fallbackFile,
              relativePath: HANDOFF_DISPLAY_REL_PATH,
              inWorkspace: false,
            };
          }
        }
        return {
          filePath: wsFile,
          relativePath: HANDOFF_DISPLAY_REL_PATH,
          inWorkspace: true,
        };
      }
    } catch {
      // Fall through to app-managed fallback
    }
  }
  return {
    filePath: fallbackFile,
    relativePath: HANDOFF_DISPLAY_REL_PATH,
    inWorkspace: false,
  };
}

export function formatProviderName(providerId: string | null | undefined): string {
  if (!providerId) return "Antigravity";
  if (providerId === "codex") return "Codex";
  if (providerId === "antigravity") return "Antigravity";
  return providerId;
}

export function formatModelName(
  model: string | null | undefined,
  providerId?: string | null,
  modelNameLookup?: Map<string, string>
): string {
  const clean = (model ?? "").trim();
  if (!clean) return formatProviderName(providerId);
  if (modelNameLookup) {
    const exact = modelNameLookup.get(`${providerId ?? ""}::${clean}`) ?? modelNameLookup.get(clean);
    if (exact) return exact;
  }
  const lower = clean.toLowerCase();
  if (/gemini.*neon/i.test(lower)) return "Gemini Neon";
  if (/gemini.*carbon/i.test(lower)) return "Gemini Carbon";
  if (/gemini.*helium/i.test(lower)) return "Gemini Helium";
  if (/gemini.*hydrogen/i.test(lower)) return "Gemini Hydrogen";
  const astraMatch = clean.match(/astra[-_\s]?(\d+(?:\.\d+)*)/i);
  if (astraMatch) return `Astra ${astraMatch[1]}`;
  if (/^astra/i.test(lower)) return "Astra";
  return clean;
}

function formatCompactTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace("T", " ");
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function sanitizeSingleLine(raw: string, maxLen = 220): string {
  const cleaned = raw
    .replace(/\u2014|\u2013/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen).replace(/\s+\S*$/, "").trim();
  return `${cut || cleaned.slice(0, maxLen)}...`;
}

function stripMarkdownNoise(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*`~>]/g, "")
    .replace(/(^|[\s(])__?(?=\S)/g, "$1")
    .replace(/(?<=\S)__?(?=[\s),.:!?]|$)/g, "")
    .replace(/\u2014|\u2013/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractMarkedBlock(content: string, startMarker: string, endMarker: string): string | null {
  const sIdx = content.indexOf(startMarker);
  if (sIdx === -1) return null;
  const eIdx = content.indexOf(endMarker, sIdx + startMarker.length);
  if (eIdx === -1) return null;
  return content.slice(sIdx + startMarker.length, eIdx).trim();
}

interface ParsedVisualBrief {
  title: string;
  subtitle: string;
  plannedSteps: string[];
  doneSteps: string[];
}

function parseVisualBriefsFromText(content: string): ParsedVisualBrief[] {
  const results: ParsedVisualBrief[] = [];
  const rx = /```bldy-visual\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = rx.exec(content)) !== null) {
    const rawJson = match[1].trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
      const subtitle = typeof parsed.subtitle === "string" ? parsed.subtitle.trim() : "";
      const plannedSteps: string[] = [];
      const doneSteps: string[] = [];

      if (Array.isArray(parsed.groups)) {
        for (const grp of parsed.groups) {
          if (!grp || typeof grp !== "object") continue;
          const g = grp as Record<string, unknown>;
          const prio = typeof g.priority === "string" ? g.priority.trim() : "";
          const items = Array.isArray(g.items) ? g.items : [];
          for (const it of items) {
            if (!it || typeof it !== "object") continue;
            const item = it as Record<string, unknown>;
            const itemTitle = typeof item.title === "string" ? item.title.trim() : "";
            const itemSummary = typeof item.summary === "string" ? item.summary.trim() : "";
            const status = typeof item.status === "string" ? item.status.toLowerCase() : "planned";
            if (!itemTitle) continue;
            const tag =
              status === "in_progress"
                ? "[In Progress]"
                : status === "blocked"
                  ? "[Blocked]"
                  : prio
                    ? `[${prio}]`
                    : "";
            const line = sanitizeSingleLine(
              `${tag ? `${tag} ` : ""}${itemTitle}${itemSummary ? `: ${itemSummary}` : ""}`,
              180
            );
            if (status === "done") {
              doneSteps.push(line);
            } else {
              plannedSteps.push(line);
            }
          }
        }
      }

      if (plannedSteps.length === 0 && Array.isArray(parsed.flow)) {
        for (const step of parsed.flow) {
          if (!step || typeof step !== "object") continue;
          const s = step as Record<string, unknown>;
          const label = typeof s.label === "string" ? s.label.trim() : "";
          const detail = typeof s.detail === "string" ? s.detail.trim() : "";
          const status = typeof s.status === "string" ? s.status.toLowerCase() : "planned";
          if (!label) continue;
          const line = sanitizeSingleLine(`${label}${detail ? `: ${detail}` : ""}`, 160);
          if (status === "done") doneSteps.push(line);
          else plannedSteps.push(line);
        }
      }

      results.push({ title, subtitle, plannedSteps, doneSteps });
    } catch {
      // Ignore partial or malformed JSON
    }
  }
  return results;
}

function extractMarkdownUncheckedTodos(content: string): string[] {
  const withoutFences = content.replace(/```[\s\S]*?```/g, "");
  const out: string[] = [];
  const rx = /^\s*[-*]\s+\[\s\]\s+(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(withoutFences)) !== null) {
    const cleaned = sanitizeSingleLine(stripMarkdownNoise(m[1]), 170);
    if (cleaned.length >= 6) out.push(cleaned);
  }

  // Also capture prioritized roadmap / next-step numbered headings (e.g. "P0: ...", "1. Fix ...", "Next Steps")
  let activePriority = "";
  let inNextStepsSection = false;
  for (const rawLine of withoutFences.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const prioHeading = line.match(/^(?:#{1,4}\s+|\*\*)?(P[0-3])\b[:\s-]*(.*)$/i);
    if (prioHeading) {
      activePriority = prioHeading[1].toUpperCase();
      inNextStepsSection = false;
      continue;
    }

    if (/^(?:#{1,4}\s+|\*\*)?(?:next\s+steps?|what\s+needs\s+to\s+be\s+done|todo|remaining\s+work|recommended\s+next|action\s+items?|suggested\s+execution(?:\s+waves?)?)\b/i.test(line)) {
      inNextStepsSection = true;
      activePriority = "";
      continue;
    }

    if (activePriority) {
      const numbered = line.match(/^(?:#{2,4}\s+)?(?:\*\*)?\d+\.\s+(.+?)(?:\*\*)?$/);
      if (numbered) {
        const title = sanitizeSingleLine(
          stripMarkdownNoise(numbered[1]).replace(/\s*\(@[a-z0-9_-]+(?:\s*\+\s*@[a-z0-9_-]+)*\)\s*$/i, ""),
          145
        );
        if (title.length >= 8) {
          out.push(`[${activePriority}] ${title}`);
        }
        continue;
      }
    }

    if (/^#{1,3}\s+/.test(line)) {
      inNextStepsSection = false;
      activePriority = "";
      continue;
    }

    if (inNextStepsSection) {
      const bullet = line.match(/^(?:[-*]|\d+\.)\s+(.+)$/);
      if (bullet) {
        const cleaned = sanitizeSingleLine(stripMarkdownNoise(bullet[1]), 165);
        if (cleaned.length >= 8) {
          out.push(cleaned);
        }
      }
    }
  }
  return out;
}

function extractExistingSectionChecklists(content: string): {
  unchecked: string[];
  checkedKeys: Set<string>;
  checkedLines: string[];
} {
  const unchecked: string[] = [];
  const checkedKeys = new Set<string>();
  const checkedLines: string[] = [];
  const sectionMatch = content.match(
    /^##\s+What Needs To Be Done[^\n]*\n([\s\S]*?)(?=^##\s+|(?![\s\S]))/m
  );
  if (!sectionMatch) return { unchecked, checkedKeys, checkedLines };
  const body = sectionMatch[1];
  for (const line of body.split(/\r?\n/)) {
    const uncheckedMatch = line.match(/^\s*[-*]\s+\[\s\]\s+(.+)$/);
    if (uncheckedMatch) {
      const item = sanitizeSingleLine(uncheckedMatch[1], 180);
      if (item && !/^no pending items/i.test(item)) {
        unchecked.push(item);
      }
      continue;
    }
    const checkedMatch = line.match(/^\s*[-*]\s+\[[xX]\]\s+(.+)$/);
    if (checkedMatch) {
      const item = sanitizeSingleLine(checkedMatch[1], 180);
      const key = normalizeTodoKey(item);
      if (item && key && !checkedKeys.has(key)) {
        checkedKeys.add(key);
        checkedLines.push(`- [x] ${item}`);
      }
    }
  }
  return { unchecked, checkedKeys, checkedLines };
}

function normalizeTodoKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/^\[[^\]]+\]\s*/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 72);
}

function toProjectRelativePath(rawPath: string, projectRoot: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 260) return null;
  if (trimmed.includes("\n") || trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return null;
  }
  let rel = trimmed;
  if (path.isAbsolute(trimmed)) {
    const normRoot = path.resolve(projectRoot);
    const normTarget = path.resolve(trimmed);
    if (normTarget === normRoot) return null;
    if (normTarget.startsWith(normRoot + path.sep)) {
      rel = path.relative(normRoot, normTarget);
    } else {
      return null;
    }
  }
  const posixRel = rel.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!posixRel || posixRel === HANDOFF_DISPLAY_REL_PATH || posixRel.startsWith(".git/")) {
    return null;
  }
  return posixRel;
}

function extractFilesTouchedFromTools(
  toolCalls: ToolCallRecord[] | undefined,
  projectRoot: string
): string[] {
  if (!toolCalls || toolCalls.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  const pushPath = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const rel = toProjectRelativePath(raw, projectRoot);
    if (!rel || seen.has(rel)) return;
    seen.add(rel);
    out.push(rel);
  };

  for (const tc of toolCalls) {
    const kindLower = `${tc.kind ?? ""} ${tc.name ?? ""} ${tc.title ?? ""}`.toLowerCase();
    const isLikelyMutation =
      /\b(edit|write|create|replace|patch|delete|remove|move|rename|save)\b/.test(kindLower) ||
      Boolean(tc.diffText);
    if (Array.isArray(tc.locations)) {
      for (const loc of tc.locations) {
        if (isLikelyMutation || tc.locations.length <= 4) {
          pushPath(loc);
        }
      }
    }
    if (isLikelyMutation && tc.rawInput && typeof tc.rawInput === "object") {
      const inp = tc.rawInput as Record<string, unknown>;
      for (const key of ["path", "Path", "filePath", "file_path", "targetFile", "TargetFile", "file"]) {
        pushPath(inp[key]);
      }
    }
  }
  return out.slice(0, 8);
}

function summarizeAssistantTurn(msg: Message): string {
  const forumMatch = msg.content.match(/```bldy-forum\s*\n([\s\S]*?)```/i);
  if (forumMatch) {
    try {
      const parsed = JSON.parse(forumMatch[1].trim()) as {
        title?: string;
        consensus?: { summary?: string; actionItems?: Array<{ task?: string }> } | null;
      };
      const title = parsed.title?.trim() || "Team Forum";
      const summary = parsed.consensus?.summary?.trim();
      return sanitizeSingleLine(
        summary ? `Team Forum (${title}): ${summary}` : `Team Forum discussion: ${title}`,
        220
      );
    } catch {
      // fall through
    }
  }
  const briefs = parseVisualBriefsFromText(msg.content);
  if (briefs.length > 0 && briefs[0].title) {
    const b = briefs[0];
    const parts = [b.title];
    if (b.subtitle) parts.push(b.subtitle);
    if (b.doneSteps.length > 0) parts.push(`${b.doneSteps.length} completed`);
    if (b.plannedSteps.length > 0) parts.push(`${b.plannedSteps.length} planned`);
    return sanitizeSingleLine(parts.join(" · "), 220);
  }
  const plain = stripMarkdownNoise(msg.content).replace(/^[-*•]+\s+/, "");
  if (plain) return sanitizeSingleLine(plain, 210);
  if (msg.attachments && msg.attachments.length > 0) {
    const names = msg.attachments.map((a) => a.name).slice(0, 3).join(", ");
    return sanitizeSingleLine(`Generated attachments: ${names}`, 180);
  }
  if (msg.toolCalls && msg.toolCalls.length > 0) {
    return sanitizeSingleLine(
      `Executed ${msg.toolCalls.length} tool step${msg.toolCalls.length === 1 ? "" : "s"}`,
      160
    );
  }
  return msg.status === "error"
    ? sanitizeSingleLine(`Turn failed: ${msg.errorMessage || "Unknown error"}`, 180)
    : msg.status === "cancelled"
      ? "Cancelled before completing."
      : "Completed turn.";
}

function readExistingHandoffSafe(filePath: string): string {
  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return fs.readFileSync(filePath, "utf8");
    }
  } catch {
    // Non-fatal
  }
  return "";
}

function writeFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function parseHandoverCheckpoints(existingContent: string): string[] {
  const raw = extractMarkedBlock(existingContent, HANDOVER_LOG_START, HANDOVER_LOG_END);
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("- "))
    .slice(0, 8);
}

export class ProjectHandoffService {
  private readonly db: HarnessDb;
  private readonly providers?: ProviderRegistry;
  private readonly wsHub?: WsHub;
  private readonly modelLookupCache = new Map<string, string>();
  private readonly syncQueueByProject = new Map<string, Promise<unknown>>();

  constructor(deps: { db: HarnessDb; providers?: ProviderRegistry; wsHub?: WsHub }) {
    this.db = deps.db;
    this.providers = deps.providers;
    this.wsHub = deps.wsHub;
  }

  private async buildModelLookup(): Promise<Map<string, string>> {
    if (!this.providers) return this.modelLookupCache;
    try {
      const statuses = await this.providers.getAllStatuses({ forceRefresh: false });
      for (const st of statuses) {
        if (!st) continue;
        for (const m of st.models) {
          this.modelLookupCache.set(`${st.providerId}::${m.value}`, m.name);
          if (!this.modelLookupCache.has(m.value)) {
            this.modelLookupCache.set(m.value, m.name);
          }
        }
      }
    } catch {
      // Keep cached values
    }
    return this.modelLookupCache;
  }

  public getHandoffPathInfo(project: Project): HandoffPathInfo {
    return resolveProjectHandoffPath(project);
  }

  public async getProjectHandoff(
    project: Project,
    options?: { autoCreate?: boolean }
  ): Promise<ProjectHandoffDocument> {
    const pathInfo = resolveProjectHandoffPath(project);
    const exists = fs.existsSync(pathInfo.filePath);
    if (!exists && options?.autoCreate !== false) {
      return this.syncProjectHandoff(project, { broadcast: false });
    }
    return this.buildDocumentFromState(project, pathInfo, readExistingHandoffSafe(pathInfo.filePath));
  }

  public async syncProjectHandoff(
    project: Project,
    options?: {
      broadcast?: boolean;
      handoverNote?: {
        fromModel: string;
        fromProviderId: string;
        toModel: string;
        toProviderId: string;
        threadTitle?: string;
      };
      aiBriefOverride?: string;
    }
  ): Promise<ProjectHandoffDocument> {
    const prev = this.syncQueueByProject.get(project.id) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(() => this.runSyncProjectHandoff(project, options));
    this.syncQueueByProject.set(project.id, next);
    return next.finally(() => {
      if (this.syncQueueByProject.get(project.id) === next) {
        this.syncQueueByProject.delete(project.id);
      }
    });
  }

  private async runSyncProjectHandoff(
    project: Project,
    options?: {
      broadcast?: boolean;
      handoverNote?: {
        fromModel: string;
        fromProviderId: string;
        toModel: string;
        toProviderId: string;
        threadTitle?: string;
      };
      aiBriefOverride?: string;
    }
  ): Promise<ProjectHandoffDocument> {
    const pathInfo = resolveProjectHandoffPath(project);
    const existingContent = readExistingHandoffSafe(pathInfo.filePath);
    const lookup = await this.buildModelLookup();

    const existingManualBlock = extractMarkedBlock(
      existingContent,
      MANUAL_NOTES_START,
      MANUAL_NOTES_END
    );
    const manualNotes =
      existingManualBlock && existingManualBlock.trim()
        ? existingManualBlock.trim()
        : DEFAULT_MANUAL_NOTES_PLACEHOLDER;

    const existingAiBrief =
      options?.aiBriefOverride !== undefined
        ? options.aiBriefOverride.trim()
        : (extractMarkedBlock(existingContent, AI_BRIEF_START, AI_BRIEF_END) ?? "");

    const handoverCheckpoints = parseHandoverCheckpoints(existingContent);
    if (options?.handoverNote) {
      const h = options.handoverNote;
      const fromLabel = `${formatModelName(h.fromModel, h.fromProviderId, lookup)} (${formatProviderName(h.fromProviderId)})`;
      const toLabel = `${formatModelName(h.toModel, h.toProviderId, lookup)} (${formatProviderName(h.toProviderId)})`;
      const stamp = formatCompactTimestamp(new Date().toISOString());
      const threadSuffix = h.threadTitle ? ` in "${sanitizeSingleLine(h.threadTitle, 52)}"` : "";
      const line = `- **${stamp}**: Handed over from **${fromLabel}** to **${toLabel}**${threadSuffix}`;
      if (handoverCheckpoints[0] !== line) {
        handoverCheckpoints.unshift(line);
      }
    }

    const { unchecked: existingManualTodos, checkedKeys, checkedLines } =
      extractExistingSectionChecklists(existingContent);

    const threads = this.db.listThreads(project.id);
    const timeline: ProjectHandoffTimelineEntry[] = [];
    const autoNextSteps: string[] = [];
    const seenNextStepKeys = new Set<string>();
    const recentToolFiles = new Set<string>();

    const addNextStep = (raw: string) => {
      const clean = sanitizeSingleLine(raw, 185);
      if (!clean) return;
      const key = normalizeTodoKey(clean);
      if (!key || checkedKeys.has(key) || seenNextStepKeys.has(key)) return;
      seenNextStepKeys.add(key);
      autoNextSteps.push(clean);
    };

    const projectRoot = project.folders?.[0] || project.path;

    const recentTurnRecords: Array<{ timestamp: string; content: string; status: string }> = [];

    // Gather turns across active threads (newest threads first)
    const recentThreads = threads.slice(0, 12);
    for (const t of recentThreads) {
      const queued = this.db.listQueuedCommands(t.id);
      for (const q of queued) {
        if (q.content.trim()) {
          addNextStep(`[Queued in ${t.title}] ${q.content.trim()}`);
        }
      }

      const msgs = this.db.listMessages(t.id);
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (m.role !== "assistant" || m.status === "streaming") continue;
        if (
          m.status === "cancelled" &&
          !m.content.trim() &&
          (!m.toolCalls || m.toolCalls.length === 0) &&
          (!m.attachments || m.attachments.length === 0)
        ) {
          continue;
        }

        let precedingUser: Message | null = null;
        for (let j = i - 1; j >= 0; j--) {
          if (msgs[j].role === "user") {
            precedingUser = msgs[j];
            break;
          }
        }

        const filesTouched = extractFilesTouchedFromTools(m.toolCalls, projectRoot);
        for (const f of filesTouched) recentToolFiles.add(f);

        const modelName = formatModelName(m.model ?? t.model, m.providerId ?? t.providerId, lookup);
        const providerId = m.providerId ?? t.providerId;
        const goal = precedingUser?.content
          ? sanitizeSingleLine(precedingUser.content, 110)
          : sanitizeSingleLine(t.title, 90);
        const outcome = summarizeAssistantTurn(m);

        timeline.push({
          timestamp: m.createdAt,
          model: modelName,
          providerId,
          threadId: t.id,
          threadTitle: t.title,
          goal,
          outcome,
          filesTouched,
          status:
            m.status === "error"
              ? "error"
              : m.status === "cancelled"
                ? "cancelled"
                : "done",
        });

        if (m.status === "done") {
          recentTurnRecords.push({
            timestamp: m.createdAt,
            content: m.content,
            status: m.status,
          });
        }
      }
    }

    // Sort globally newest-first BEFORE pulling open plan items from the newest completed turns
    recentTurnRecords.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    for (const rec of recentTurnRecords.slice(0, 6)) {
      const briefs = parseVisualBriefsFromText(rec.content);
      for (const b of briefs) {
        for (const step of b.plannedSteps) addNextStep(step);
      }
      const forumBlockMatch = rec.content.match(/```bldy-forum\s*\n([\s\S]*?)```/i);
      if (forumBlockMatch) {
        try {
          const parsedForum = JSON.parse(forumBlockMatch[1].trim()) as {
            consensus?: { actionItems?: Array<{ ownerSlug?: string; task?: string }> } | null;
          };
          for (const act of parsedForum.consensus?.actionItems ?? []) {
            if (act.task) {
              addNextStep(act.ownerSlug ? `[@${act.ownerSlug}] ${act.task}` : act.task);
            }
          }
        } catch {
          // ignore malformed forum JSON
        }
      }
      for (const todo of extractMarkdownUncheckedTodos(rec.content)) {
        addNextStep(todo);
      }
    }

    // Preserve any existing unchecked items from .bldy/HANDOFF.md that aren't duplicates or checked off
    for (const item of existingManualTodos) {
      addNextStep(item);
    }

    timeline.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const boundedTimeline = timeline.slice(0, MAX_TIMELINE_ENTRIES);
    const boundedNextSteps = autoNextSteps.slice(0, MAX_NEXT_STEPS);

    // Git snapshot across all attached folders (and keep .bldy/ excluded from git status)
    let gitBranch: string | null = null;
    let gitChanges: GitFileChange[] = [];
    const allFolders =
      project.folders && project.folders.length > 0 ? project.folders : [project.path];
    if (pathInfo.inWorkspace) {
      await ensureBldyGitExclude(projectRoot);
      const seenChangePaths = new Set<string>();
      const baseCounts = new Map<string, number>();
      for (const f of allFolders) {
        const b = path.basename(f) || f;
        baseCounts.set(b, (baseCounts.get(b) ?? 0) + 1);
      }
      for (const folder of allFolders) {
        try {
          const gitRes = await getGitChanges(folder);
          if (gitRes.isGitRepo) {
            if (!gitBranch && gitRes.branch) gitBranch = gitRes.branch;
            const base = path.basename(folder) || folder;
            const folderLabel =
              allFolders.length > 1
                ? (baseCounts.get(base) ?? 0) > 1
                  ? `${path.basename(path.dirname(folder))}/${base}`
                  : base
                : "";
            for (const c of gitRes.changes) {
              const norm = c.path.replace(/\\/g, "/");
              if (norm === HANDOFF_DISPLAY_REL_PATH || /(?:^|\/)\.bldy(?:\/|$)/.test(norm)) continue;
              const display = folderLabel ? `${folderLabel}/${norm}` : norm;
              if (seenChangePaths.has(display)) continue;
              seenChangePaths.add(display);
              gitChanges.push({ ...c, path: display });
            }
          } else if (!gitBranch) {
            const state = await inspectGitState(folder);
            if (state.gitBranch) gitBranch = state.gitBranch;
          }
        } catch {
          // Ignore git errors on non-git or restricted dirs
        }
      }
    }
    if (!gitBranch) gitBranch = project.gitBranch ?? null;

    // Aligned Team Forum decisions
    const alignedTopics: ForumTopic[] = this.db.listAlignedForumTopics(project.id, undefined, 6);

    const latestEntry =
      boundedTimeline.find((e) => e.status === "done") ?? boundedTimeline[0] ?? null;
    const latestThread: Thread | null = threads[0] ?? null;
    const lastProviderId = latestEntry?.providerId ?? latestThread?.providerId ?? null;
    const lastModel =
      latestEntry?.model ??
      (latestThread ? formatModelName(latestThread.model, latestThread.providerId, lookup) : null);

    const nowIso = new Date().toISOString();
    const currentStatus = latestEntry
      ? `Active thread "${sanitizeSingleLine(latestEntry.threadTitle, 72)}" last updated by ${latestEntry.model} (${formatProviderName(latestEntry.providerId)}): ${latestEntry.outcome}`
      : `Project "${project.name}" is initialized and ready. No completed turns recorded yet.`;

    const foldersList =
      project.folders && project.folders.length > 0 ? project.folders : [project.path];

    const mdLines: string[] = [
      `# ${project.name} Handoff Log`,
      "",
      "> Living continuity file maintained by SpruceFable so any model (Gemini Neon, Astra 6.3, Codex, etc.) or teammate can take over immediately with full context.",
      "",
      `- **Project**: ${project.name} (\`${project.kind}\`)`,
      `- **Workspace**: ${foldersList.map((f) => `\`${f}\``).join(", ")}`,
      `- **Last Updated**: ${formatCompactTimestamp(nowIso)} (\`${nowIso}\`)`,
      `- **Last Active Model**: ${
        lastModel ? `${lastModel} (${formatProviderName(lastProviderId)})` : "None yet"
      }`,
      `- **Git Status**: ${
        gitBranch
          ? `\`${gitBranch}\` (${
              gitChanges.length > 0
                ? `${gitChanges.length} uncommitted file${gitChanges.length === 1 ? "" : "s"}`
                : "Clean working tree"
            })`
          : "Not a git repository"
      }`,
      "",
      "## Current Status",
      currentStatus,
      "",
    ];

    if (existingAiBrief) {
      mdLines.push(
        "## Executive Handover Brief",
        AI_BRIEF_START,
        existingAiBrief,
        AI_BRIEF_END,
        ""
      );
    }

    if (handoverCheckpoints.length > 0) {
      mdLines.push(
        "## Model Handovers",
        HANDOVER_LOG_START,
        ...handoverCheckpoints.slice(0, 8),
        HANDOVER_LOG_END,
        ""
      );
    }

    mdLines.push("## What Needs To Be Done");
    if (boundedNextSteps.length > 0) {
      for (const step of boundedNextSteps) {
        mdLines.push(`- [ ] ${step}`);
      }
    } else {
      mdLines.push("- [ ] No pending items recorded yet. Review Current Status or ask the user for the next milestone.");
    }
    // Preserve checked-off items scoped strictly to What Needs To Be Done so completed todos never resurrect
    for (const doneLine of checkedLines.slice(0, MAX_NEXT_STEPS)) {
      mdLines.push(doneLine);
    }
    mdLines.push("");

    mdLines.push("## What Was Done (Recent Work Log)");
    if (boundedTimeline.length > 0) {
      for (const entry of boundedTimeline) {
        const ts = formatCompactTimestamp(entry.timestamp);
        const statusTag =
          entry.status === "error"
            ? " [Error]"
            : entry.status === "cancelled"
              ? " [Cancelled]"
              : "";
        const filesSuffix =
          entry.filesTouched.length > 0
            ? ` (Files: ${entry.filesTouched
                .slice(0, 5)
                .map((f) => `\`${f}\``)
                .join(", ")})`
            : "";
        mdLines.push(
          `- **${ts} · ${entry.model} (${formatProviderName(entry.providerId)}) · ${sanitizeSingleLine(entry.threadTitle, 48)}**${statusTag}: ${entry.outcome}${filesSuffix}`
        );
      }
    } else {
      mdLines.push("- No completed work turns yet.");
    }
    mdLines.push("");

    if (alignedTopics.length > 0) {
      mdLines.push("## Key Decisions & Team Alignments");
      for (const topic of alignedTopics) {
        const consensus = topic.consensus;
        if (!consensus) continue;
        mdLines.push(`- **${sanitizeSingleLine(topic.title, 70)}**: ${sanitizeSingleLine(consensus.summary, 220)}`);
        for (const dec of consensus.decisions.slice(0, 3)) {
          mdLines.push(`  - ${sanitizeSingleLine(dec, 170)}`);
        }
      }
      mdLines.push("");
    }

    mdLines.push("## Files Changed Recently");
    const changedFileLines: string[] = [];
    const listedFiles = new Set<string>();
    for (const c of gitChanges.slice(0, 24)) {
      const cleanRel = c.path.replace(/\\/g, "/");
      listedFiles.add(cleanRel);
      changedFileLines.push(`- \`${cleanRel}\` (${c.status}${c.staged ? ", staged" : ""})`);
    }
    for (const f of recentToolFiles) {
      if (listedFiles.has(f) || changedFileLines.length >= 28) continue;
      listedFiles.add(f);
      changedFileLines.push(`- \`${f}\` (touched in recent turn)`);
    }
    if (changedFileLines.length > 0) {
      mdLines.push(...changedFileLines);
    } else {
      mdLines.push("- No modified files detected.");
    }
    mdLines.push("");

    mdLines.push(
      "## Working Notes & Manual Handover Context",
      MANUAL_NOTES_START,
      manualNotes,
      MANUAL_NOTES_END,
      ""
    );

    const rendered = mdLines.join("\n");

    let targetPathInfo = pathInfo;
    try {
      writeFileAtomic(targetPathInfo.filePath, rendered);
    } catch {
      // Fallback to app-managed directory if workspace is read-only
      const fallbackDir = path.join(getAppDataDir(), "projects", project.id);
      targetPathInfo = {
        filePath: path.join(fallbackDir, "HANDOFF.md"),
        relativePath: HANDOFF_DISPLAY_REL_PATH,
        inWorkspace: false,
      };
      writeFileAtomic(targetPathInfo.filePath, rendered);
    }

    const doc: ProjectHandoffDocument = {
      projectId: project.id,
      filePath: targetPathInfo.filePath,
      relativePath: targetPathInfo.relativePath,
      inWorkspace: targetPathInfo.inWorkspace,
      exists: true,
      updatedAt: nowIso,
      sizeBytes: Buffer.byteLength(rendered, "utf8"),
      lastModel,
      lastProviderId,
      gitBranch,
      dirtyFilesCount: gitChanges.length,
      currentStatus,
      hasAiBrief: Boolean(existingAiBrief),
      doneCount: boundedTimeline.filter((e) => e.status === "done").length,
      nextStepsCount: boundedNextSteps.length,
      nextSteps: boundedNextSteps,
      recentEntries: boundedTimeline,
      content: rendered,
      manualNotes: manualNotes === DEFAULT_MANUAL_NOTES_PLACEHOLDER ? "" : manualNotes,
    };

    if (options?.broadcast !== false) {
      this.wsHub?.broadcast({ type: "handoff.updated", projectId: project.id, handoff: doc });
    }
    return doc;
  }

  public async saveProjectHandoffContent(
    project: Project,
    rawContent: string
  ): Promise<ProjectHandoffDocument> {
    const prev = this.syncQueueByProject.get(project.id) ?? Promise.resolve();
    let resultDoc!: ProjectHandoffDocument;
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const normalized = rawContent.replace(/\r\n/g, "\n");
        const byteLen = Buffer.byteLength(normalized, "utf8");
        if (byteLen > MAX_HANDOFF_SAVE_BYTES) {
          throw new Error("Handoff file exceeds 256 KB limit.");
        }
        let targetPathInfo = resolveProjectHandoffPath(project);
        try {
          writeFileAtomic(targetPathInfo.filePath, normalized);
        } catch {
          const fallbackDir = path.join(getAppDataDir(), "projects", project.id);
          targetPathInfo = {
            filePath: path.join(fallbackDir, "HANDOFF.md"),
            relativePath: HANDOFF_DISPLAY_REL_PATH,
            inWorkspace: false,
          };
          writeFileAtomic(targetPathInfo.filePath, normalized);
        }
        const doc = await this.buildDocumentFromState(project, targetPathInfo, normalized);
        this.wsHub?.broadcast({ type: "handoff.updated", projectId: project.id, handoff: doc });
        resultDoc = doc;
      });
    this.syncQueueByProject.set(project.id, next);
    try {
      await next;
      return resultDoc;
    } finally {
      if (this.syncQueueByProject.get(project.id) === next) {
        this.syncQueueByProject.delete(project.id);
      }
    }
  }

  public async generateAiHandoffBrief(
    project: Project,
    provider: AgentProvider,
    model?: string | null
  ): Promise<ProjectHandoffDocument> {
    // Sync deterministic timeline + git state first so the AI sees the freshest ground truth
    const fresh = await this.syncProjectHandoff(project, { broadcast: false });

    const prompt = [
      `You are creating a crisp engineering handover brief for project "${project.name}" so another AI model (for example handing over from Gemini Neon to Astra 6.3, or vice versa) can pick up work immediately with zero lost context.`,
      "Do NOT modify any files or run commands. Return ONLY concise markdown bullet sections (under 260 words total) with these exact 4 subheadings:",
      "### Active Focus",
      "### Completed Highlights",
      "### Immediate Next Steps",
      "### Key Files & Watchouts",
      "Rules: plain English, concrete file paths, no em dashes, no filler.",
      "",
      "=== CURRENT .bldy/HANDOFF.md ===",
      fresh.content.slice(0, 9000),
    ].join("\n");

    const res = await provider.runHeadlessPrompt({
      projectId: project.id,
      cwd: project.path,
      model: model ?? undefined,
      timeoutMs: 65000,
      prompt,
    });

    const briefText = res.text
      .trim()
      .replace(/\u2014|\u2013/g, ", ");
    if (!briefText) {
      throw new Error("Model returned an empty handover brief.");
    }

    return this.syncProjectHandoff(project, {
      broadcast: true,
      aiBriefOverride: briefText,
    });
  }

  public async buildHandoffPromptContext(
    project: Project,
    options?: {
      handoverFrom?: { model: string | null; providerId: string } | null;
      handoverTo?: { model: string | null; providerId: string } | null;
      maxChars?: number;
      autoCreate?: boolean;
    }
  ): Promise<string> {
    const doc = await this.getProjectHandoff(project, { autoCreate: options?.autoCreate });
    if (!doc.content.trim()) return "";

    const maxChars = options?.maxChars ?? 6200;
    let body = doc.content.trim();
    if (body.length > maxChars) {
      // Preserve top status/next steps AND bottom manual notes
      const manualBlock = extractMarkedBlock(body, MANUAL_NOTES_START, MANUAL_NOTES_END);
      const reserveManual = manualBlock ? Math.min(1200, manualBlock.length + 120) : 0;
      const headBudget = Math.max(2000, maxChars - reserveManual - 60);
      body = body.slice(0, headBudget).trimEnd() + "\n\n[... earlier log entries omitted ...]";
      if (manualBlock && manualBlock !== DEFAULT_MANUAL_NOTES_PLACEHOLDER) {
        body += `\n\n## Working Notes & Manual Handover Context\n${manualBlock.slice(0, 1100)}`;
      }
    }

    const parts: string[] = [];
    if (options?.handoverFrom && options?.handoverTo) {
      const lookup = await this.buildModelLookup();
      const fromLabel = `${formatModelName(options.handoverFrom.model, options.handoverFrom.providerId, lookup)} (${formatProviderName(options.handoverFrom.providerId)})`;
      const toLabel = `${formatModelName(options.handoverTo.model, options.handoverTo.providerId, lookup)} (${formatProviderName(options.handoverTo.providerId)})`;
      parts.push(
        `[MODEL HANDOVER ACTIVE: The previous turn was handled by ${fromLabel}. You are now taking over on ${toLabel}. Review the project handoff file (${doc.relativePath}) below so you know exactly what was done, what files changed, and what still needs to be done.]`
      );
    }

    parts.push(`<project_handoff_file path="${doc.filePath}">\n${body}\n</project_handoff_file>`);
    return parts.join("\n\n");
  }

  private async buildDocumentFromState(
    project: Project,
    pathInfo: HandoffPathInfo,
    content: string
  ): Promise<ProjectHandoffDocument> {
    const exists = fs.existsSync(pathInfo.filePath);
    let updatedAt = new Date().toISOString();
    let sizeBytes = Buffer.byteLength(content, "utf8");
    if (exists) {
      try {
        const st = fs.statSync(pathInfo.filePath);
        updatedAt = st.mtime.toISOString();
        sizeBytes = st.size;
      } catch {
        // keep defaults
      }
    }

    const { unchecked: nextSteps } = extractExistingSectionChecklists(content);
    const manualBlock = extractMarkedBlock(content, MANUAL_NOTES_START, MANUAL_NOTES_END) ?? "";
    const manualNotes =
      manualBlock === DEFAULT_MANUAL_NOTES_PLACEHOLDER ? "" : manualBlock;
    const hasAiBrief = Boolean(extractMarkedBlock(content, AI_BRIEF_START, AI_BRIEF_END));

    const statusMatch = content.match(/^##\s+Current Status\s*\n([^\n#]+)/m);
    const currentStatus = statusMatch ? statusMatch[1].trim() : `Project "${project.name}" handoff log.`;

    const modelLineMatch = content.match(/^-\s+\*\*Last Active Model\*\*:\s*(.+)$/m);
    let lastModel: string | null = null;
    let lastProviderId: string | null = null;
    if (modelLineMatch && !/^none yet/i.test(modelLineMatch[1].trim())) {
      const mVal = modelLineMatch[1].trim();
      const parenMatch = mVal.match(/^(.+?)\s*\(([^)]+)\)$/);
      if (parenMatch) {
        lastModel = parenMatch[1].trim();
        const pLower = parenMatch[2].trim().toLowerCase();
        lastProviderId = pLower.includes("codex") ? "codex" : "antigravity";
      } else {
        lastModel = mVal;
      }
    }

    const branchMatch = content.match(/^-\s+\*\*Git Status\*\*:\s*`([^`]+)`(?:\s*\((\d+)\s+uncommitted)?/m);
    const gitBranch = branchMatch ? branchMatch[1] : project.gitBranch ?? null;
    const dirtyFilesCount = branchMatch && branchMatch[2] ? Number(branchMatch[2]) : 0;

    // Count work log bullets
    const workLogMatch = content.match(
      /^##\s+What Was Done[^\n]*\n([\s\S]*?)(?=^##\s+|(?![\s\S]))/m
    );
    const recentEntries: ProjectHandoffTimelineEntry[] = [];
    if (workLogMatch) {
      for (const line of workLogMatch[1].split(/\r?\n/)) {
        const m = line.match(
          /^-\s+\*\*([^*]+?)\s+·\s+([^*]+?)\s+\(([^)]+)\)\s+·\s+([^*]+?)\*\*(?:\s+\[(Error|Cancelled)\])?:\s*(.+)$/
        );
        if (m) {
          recentEntries.push({
            timestamp: m[1].trim(),
            model: m[2].trim(),
            providerId: m[3].toLowerCase().includes("codex") ? "codex" : "antigravity",
            threadId: null,
            threadTitle: m[4].trim(),
            goal: "",
            outcome: m[6].trim(),
            filesTouched: [],
            status:
              m[5] === "Error" ? "error" : m[5] === "Cancelled" ? "cancelled" : "done",
          });
        }
      }
    }

    return {
      projectId: project.id,
      filePath: pathInfo.filePath,
      relativePath: pathInfo.relativePath,
      inWorkspace: pathInfo.inWorkspace,
      exists,
      updatedAt,
      sizeBytes,
      lastModel,
      lastProviderId,
      gitBranch,
      dirtyFilesCount,
      currentStatus,
      hasAiBrief,
      doneCount: recentEntries.filter((e) => e.status === "done").length,
      nextStepsCount: nextSteps.length,
      nextSteps,
      recentEntries,
      content,
      manualNotes,
    };
  }
}
