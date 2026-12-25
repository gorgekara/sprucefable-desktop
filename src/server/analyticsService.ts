import fs from "node:fs";
import path from "node:path";
import type {
  AnalyticsExpertStat,
  AnalyticsHourlyPoint,
  AnalyticsModelStat,
  AnalyticsPeriodDeltas,
  AnalyticsProjectStat,
  AnalyticsProviderStat,
  AnalyticsRange,
  AnalyticsStorageSummary,
  AnalyticsTimeBucket,
  AnalyticsToolCategoryKey,
  AnalyticsToolCategoryStat,
  AnalyticsTopThread,
  ExpertConsultationItem,
  ExpertRole,
  MessageAttachment,
  ProjectKind,
  ToolCallRecord,
  TurnUsage,
  UsageAnalyticsResponse,
} from "../shared/types.js";
import { getModelPricingRates, normalizeTurnUsage } from "../shared/usage.js";
import { getAppDataDir, type HarnessDb } from "./db.js";

interface RawProjectRow {
  id: string;
  name: string;
  kind: string;
  archived_at: string | null;
  updated_at: string;
}

interface RawThreadRow {
  id: string;
  project_id: string;
  title: string;
  provider_id: string;
  model: string | null;
  is_muted: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RawMessageRow {
  id: string;
  thread_id: string;
  role: string;
  attachments_json: string;
  orchestration_json: string | null;
  consultations_json: string;
  tool_calls_json: string;
  usage_json: string | null;
  provider_id: string | null;
  model: string | null;
  cloned_from_message_id: string | null;
  status: string;
  created_at: string;
}

interface RawForumTopicRow {
  id: string;
  project_id: string;
  source_thread_id: string | null;
  status: string;
  created_at: string;
}

interface RawForumPostRow {
  topic_id: string;
  project_id: string;
  source_thread_id: string | null;
  author_type: string;
  author_slug: string;
  author_name: string;
  author_role: string;
  author_field: string;
  author_color: string;
  created_at: string;
}

function normalizeDisjointUsage(
  raw: TurnUsage | null,
  providerId: string,
  model?: string | null
): TurnUsage {
  const n = normalizeTurnUsage(raw, providerId, model);
  return {
    inputTokens: n.uncachedInputTokens,
    cachedReadTokens: n.cachedReadTokens,
    outputTokens: n.visibleOutputTokens,
    thoughtTokens: n.thoughtTokens,
    totalTokens: n.totalTokens,
  };
}

function estimateUsageValue(
  model: string | null,
  providerId: string,
  usage: TurnUsage
): { valueUsd: number; cacheSavingsUsd: number } {
  const rates = getModelPricingRates(model, providerId);
  const inputUsd = (usage.inputTokens / 1_000_000) * rates.inputPerM;
  const cachedUsd = (usage.cachedReadTokens / 1_000_000) * rates.cachedInputPerM;
  const outputUsd = ((usage.outputTokens + usage.thoughtTokens) / 1_000_000) * rates.outputPerM;
  const cacheSavingsUsd =
    (usage.cachedReadTokens / 1_000_000) * Math.max(0, rates.inputPerM - rates.cachedInputPerM);
  return {
    valueUsd: inputUsd + cachedUsd + outputUsd,
    cacheSavingsUsd,
  };
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isSubagentToolCall(tc: ToolCallRecord): boolean {
  const name = (tc.name || "").toLowerCase();
  const title = (tc.title || "").toLowerCase();
  return (
    name === "invoke_subagent" ||
    name === "dispatch_agent" ||
    name === "spawn_agent" ||
    name.includes("subagent") ||
    title.includes("invoke_subagent")
  );
}

function extractSubagentExpertHint(tc: ToolCallRecord): { slug: string; name: string } | null {
  const raw =
    tc.rawInput && typeof tc.rawInput === "object"
      ? (tc.rawInput as Record<string, unknown>)
      : null;
  const role = String(raw?.Role ?? raw?.role ?? "").trim();
  const prompt = String(raw?.Prompt ?? raw?.prompt ?? "").trim();
  const typeName = String(raw?.TypeName ?? raw?.typeName ?? "").trim();

  // Check explicit @slug tag first (exclude npm scoped packages like @types/node, @prisma/client)
  const tagMatch = `${role} ${prompt.slice(0, 260)}`.match(
    /(?<![A-Za-z0-9._-])@([a-z0-9][a-z0-9_-]{2,40})(?![A-Za-z0-9/_-])/i
  );
  const IGNORED_SCOPE_TAGS = new Set([
    "types",
    "shared",
    "prisma",
    "radix-ui",
    "tanstack",
    "testing-library",
    "playwright",
    "cloudflare",
    "anthropic-ai",
    "google",
    "huggingface",
    "modelcontextprotocol",
    "vitejs",
    "tailwindcss",
  ]);
  if (tagMatch) {
    const slug = tagMatch[1].toLowerCase();
    if (!IGNORED_SCOPE_TAGS.has(slug)) {
      return { slug, name: role || slug };
    }
  }

  const label = role || typeName;
  if (!label) return null;
  const lower = label.toLowerCase();
  if (/\b(backend|database|api|sql|data)\b/.test(lower)) {
    return { slug: "backend-data", name: "Backend & Data" };
  }
  if (/\b(security|privacy|auth|owasp)\b/.test(lower)) {
    return { slug: "security-privacy", name: "Security & Privacy" };
  }
  if (/\b(ui\/ux|ux|design|product design|accessibility|a11y)\b/.test(lower)) {
    return { slug: "ui-ux-design", name: "UI/UX & Product Design" };
  }
  if (/\b(frontend|react|css|web)\b/.test(lower)) {
    return { slug: "web-frontend", name: "Web & Frontend" };
  }
  if (/\b(qa|test|playwright|audit|uat)\b/.test(lower)) {
    return { slug: "testing-qa", name: "Testing & QA" };
  }
  if (/\b(release-deploy|release gate|deployment gate|ship|rollout)\b/.test(lower)) {
    return { slug: "release-deploy", name: "Deployment & Release Gatekeeper" };
  }
  if (/\b(devops|cloud|docker|infra|ci\/cd)\b/.test(lower)) {
    return { slug: "devops-infra", name: "DevOps & Infrastructure" };
  }
  if (/\b(macos|desktop|electron|tauri|appkit)\b/.test(lower)) {
    return { slug: "desktop-engineering", name: "Desktop Engineering" };
  }
  if (/\b(ios|android|mobile|swift|kotlin|react-native|flutter)\b/.test(lower)) {
    return { slug: "mobile-engineering", name: "Mobile Engineering" };
  }
  if (/\b(performance|perf|profiler)\b/.test(lower)) {
    return { slug: "performance-engineering", name: "Performance Engineering" };
  }
  if (/\b(x-growth|twitter|orbit-?x)\b/.test(lower)) {
    return { slug: "x-growth", name: "X (Twitter) Growth & Strategy" };
  }
  if (/\b(seo|growth|analytics)\b/.test(lower)) {
    return { slug: "seo-growth", name: "SEO & Growth" };
  }
  const derivedSlug = lower
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return derivedSlug ? { slug: derivedSlug, name: label } : null;
}

function classifyToolCategory(tc: ToolCallRecord): AnalyticsToolCategoryKey {
  if (isSubagentToolCall(tc)) {
    return "subagents";
  }
  const kind = (tc.kind || "").toLowerCase();
  const title = (tc.title || "").toLowerCase();
  const name = (tc.name || "").toLowerCase();
  if (
    kind === "edit" ||
    Boolean(tc.diffText) ||
    name.includes("edit") ||
    name.includes("write") ||
    name.includes("patch") ||
    title.startsWith("edit ") ||
    title.startsWith("write ")
  ) {
    return "edit";
  }
  if (
    kind === "execute" ||
    title.includes("command") ||
    title.includes("terminal") ||
    name.includes("command") ||
    name.includes("shell") ||
    name.includes("bash")
  ) {
    return "terminal";
  }
  if (
    kind === "browser" ||
    kind === "fetch" ||
    name.includes("browser") ||
    name.includes("playwright") ||
    name.includes("chrome") ||
    title.includes("browser") ||
    title.includes("navigate") ||
    title.includes("screenshot") ||
    title.includes("chrome-devtools")
  ) {
    return "browser";
  }
  if (
    kind === "read" ||
    kind === "search" ||
    name.includes("read") ||
    name.includes("grep") ||
    name.includes("find") ||
    name.includes("list") ||
    title.startsWith("read ") ||
    title.startsWith("file ")
  ) {
    return "read";
  }
  return "other";
}

const TOOL_CATEGORY_LABELS: Record<AnalyticsToolCategoryKey, string> = {
  terminal: "Terminal & Commands",
  read: "File Reads & Search",
  edit: "File Edits & Writes",
  browser: "Browser & Web",
  subagents: "Subagents & Experts",
  other: "MCP & Other Tools",
};

function toShiftedDate(iso: string, tzOffsetMin: number): Date {
  const ms = Date.parse(iso);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  // getTimezoneOffset() is UTC - local in minutes (e.g. -60 for UTC+1), so local = UTC - tzOffsetMin
  return new Date(safeMs - tzOffsetMin * 60_000);
}

function formatDayKey(shifted: Date): string {
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatHourKey(shifted: Date): string {
  return `${formatDayKey(shifted)}T${String(shifted.getUTCHours()).padStart(2, "0")}`;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDayLabel(dayKey: string): string {
  const parts = dayKey.split("-");
  if (parts.length !== 3) return dayKey;
  const monthIdx = Number(parts[1]) - 1;
  const dayNum = Number(parts[2]);
  return `${MONTH_SHORT[monthIdx] ?? parts[1]} ${dayNum}`;
}

function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${String(h).padStart(2, "0")}:00`;
}

/**
 * Aligns the rolling window start to the exact boundary of the oldest displayed local bucket
 * so overview KPI totals match timeseries sums and CSV exports 1:1 with zero dropped partial-day turns.
 */
function computeRangeStartMs(
  range: AnalyticsRange,
  nowMs: number,
  tzOffsetMin: number
): number | null {
  if (range === "all") return null;
  if (range === "24h") {
    const oldestLocal = new Date(nowMs - 23 * 3600_000 - tzOffsetMin * 60_000);
    oldestLocal.setUTCMinutes(0, 0, 0);
    return oldestLocal.getTime() + tzOffsetMin * 60_000;
  }
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  const oldestLocal = new Date(nowMs - (days - 1) * 86_400_000 - tzOffsetMin * 60_000);
  oldestLocal.setUTCHours(0, 0, 0, 0);
  return oldestLocal.getTime() + tzOffsetMin * 60_000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

let cachedDiskStorage: {
  at: number;
  dbBytes: number;
  uploadsBytes: number;
  uploadsCount: number;
} | null = null;
const STORAGE_CACHE_TTL_MS = 30_000;

function collectStorageSummary(
  db: HarnessDb,
  uatVideosCount: number,
  uatVideosBytes: number,
  projectFilterId?: string | null
): AnalyticsStorageSummary {
  const now = Date.now();
  let dbBytes = 0;
  let uploadsBytes = 0;
  let uploadsCount = 0;

  if (cachedDiskStorage && now - cachedDiskStorage.at < STORAGE_CACHE_TTL_MS) {
    dbBytes = cachedDiskStorage.dbBytes;
    uploadsBytes = cachedDiskStorage.uploadsBytes;
    uploadsCount = cachedDiskStorage.uploadsCount;
  } else {
    const appDir = getAppDataDir();
    try {
      const stat = fs.statSync(path.join(appDir, "bldy.sqlite"));
      dbBytes = stat.size;
      try {
        dbBytes += fs.statSync(path.join(appDir, "bldy.sqlite-wal")).size;
      } catch {
        // no WAL file
      }
    } catch {
      dbBytes = 0;
    }

    const uploadsDir = path.join(appDir, "uploads");
    try {
      const entries = fs.readdirSync(uploadsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (!entry.name.endsWith(".json")) {
          uploadsCount += 1;
        }
        try {
          uploadsBytes += fs.statSync(path.join(uploadsDir, entry.name)).size;
        } catch {
          // ignore vanishing temp files
        }
      }
    } catch {
      // uploads dir does not exist yet
    }
    cachedDiskStorage = { at: now, dbBytes, uploadsBytes, uploadsCount };
  }

  const chunkRow = (
    projectFilterId
      ? db.db
          .prepare(
            "SELECT COUNT(*) as chunks, COUNT(DISTINCT expert_slug) as experts FROM expert_chunks WHERE project_id = ?"
          )
          .get(projectFilterId)
      : db.db
          .prepare(
            "SELECT COUNT(*) as chunks, COUNT(DISTINCT expert_slug) as experts FROM expert_chunks"
          )
          .get()
  ) as { chunks?: number; experts?: number } | undefined;

  return {
    dbBytes,
    uploadsBytes,
    uploadsCount,
    uatVideosCount,
    uatVideosBytes,
    expertChunksCount: Number(chunkRow?.chunks ?? 0),
    expertCount: Number(chunkRow?.experts ?? 0),
  };
}

export function buildUsageAnalytics(
  db: HarnessDb,
  options: {
    range?: AnalyticsRange;
    projectId?: string | null;
    includeArchived?: boolean;
    tzOffsetMin?: number;
  } = {}
): UsageAnalyticsResponse {
  const range: AnalyticsRange =
    options.range === "24h" ||
    options.range === "7d" ||
    options.range === "30d" ||
    options.range === "90d" ||
    options.range === "all"
      ? options.range
      : "30d";
  const projectFilterId = options.projectId && options.projectId.trim() ? options.projectId.trim() : null;
  const includeArchived = Boolean(options.includeArchived);
  const tzOffsetMin =
    typeof options.tzOffsetMin === "number" &&
    Number.isFinite(options.tzOffsetMin) &&
    Math.abs(options.tzOffsetMin) <= 14 * 60
      ? Math.trunc(options.tzOffsetMin)
      : 0;

  const nowMs = Date.now();
  const rangeStartMs = computeRangeStartMs(range, nowMs, tzOffsetMin);
  const rangeStartIso = rangeStartMs !== null ? new Date(rangeStartMs).toISOString() : null;

  const allProjects = db.db
    .prepare("SELECT id, name, kind, archived_at, updated_at FROM projects ORDER BY updated_at DESC")
    .all() as unknown as RawProjectRow[];
  const projectMap = new Map<string, RawProjectRow>();
  for (const p of allProjects) {
    projectMap.set(p.id, p);
  }

  const allThreads = db.db
    .prepare(
      "SELECT id, project_id, title, provider_id, model, is_muted, archived_at, created_at, updated_at FROM threads ORDER BY updated_at DESC"
    )
    .all() as unknown as RawThreadRow[];
  const threadMap = new Map<string, RawThreadRow>();
  for (const t of allThreads) {
    threadMap.set(t.id, t);
  }

  const archivedProjectsCount = allProjects.filter(
    (p) => Boolean(p.archived_at) && (!projectFilterId || p.id === projectFilterId)
  ).length;
  const archivedThreadsCount = allThreads.filter((t) => {
    if (projectFilterId && t.project_id !== projectFilterId) return false;
    const proj = projectMap.get(t.project_id);
    return Boolean(t.archived_at) || Boolean(proj?.archived_at);
  }).length;
  const activeProjectsCount = allProjects.filter(
    (p) => !p.archived_at && (!projectFilterId || p.id === projectFilterId)
  ).length;
  const activeThreadsCount = allThreads.filter((t) => {
    if (t.archived_at) return false;
    const proj = projectMap.get(t.project_id);
    if (proj?.archived_at) return false;
    if (projectFilterId && t.project_id !== projectFilterId) return false;
    return true;
  }).length;

  const isThreadIncluded = (t: RawThreadRow): boolean => {
    const proj = projectMap.get(t.project_id);
    if (!proj) return false;
    if (projectFilterId && t.project_id !== projectFilterId) return false;
    if (!includeArchived && (Boolean(t.archived_at) || Boolean(proj.archived_at))) return false;
    return true;
  };

  // Compute all-time active days for streak using SQL pushdown (zero JSON blobs transferred)
  const allTimeActiveDayKeys = new Set<string>();
  const streakWhere: string[] = [
    "m.cloned_from_message_id IS NULL",
    "m.role IN ('user', 'assistant')",
  ];
  const streakParams: string[] = [];
  if (projectFilterId) {
    streakWhere.push("t.project_id = ?");
    streakParams.push(projectFilterId);
  }
  if (!includeArchived) {
    streakWhere.push("t.archived_at IS NULL AND p.archived_at IS NULL");
  }
  const streakRows = db.db
    .prepare(
      `SELECT m.created_at FROM messages m
       INNER JOIN threads t ON t.id = m.thread_id
       INNER JOIN projects p ON p.id = t.project_id
       WHERE ${streakWhere.join(" AND ")}`
    )
    .all(...streakParams) as Array<{ created_at: string }>;
  for (const sr of streakRows) {
    allTimeActiveDayKeys.add(formatDayKey(toShiftedDate(sr.created_at, tzOffsetMin)));
  }

  // Push down project, archive, clone, role, and time filters to SQLite so excluded blobs are never read
  const msgWhere: string[] = [
    "m.cloned_from_message_id IS NULL",
    "m.role IN ('user', 'assistant')",
  ];
  const msgParams: string[] = [];
  if (rangeStartIso) {
    msgWhere.push("m.created_at >= ?");
    msgParams.push(rangeStartIso);
  }
  if (projectFilterId) {
    msgWhere.push("t.project_id = ?");
    msgParams.push(projectFilterId);
  }
  if (!includeArchived) {
    msgWhere.push("t.archived_at IS NULL AND p.archived_at IS NULL");
  }
  const rawMessages = db.db
    .prepare(
      `SELECT m.id, m.thread_id, m.role, m.attachments_json, m.orchestration_json, m.consultations_json,
              m.tool_calls_json, m.usage_json, m.provider_id, m.model, m.cloned_from_message_id, m.status, m.created_at
       FROM messages m
       INNER JOIN threads t ON t.id = m.thread_id
       INNER JOIN projects p ON p.id = t.project_id
       WHERE ${msgWhere.join(" AND ")}`
    )
    .all(...msgParams) as unknown as RawMessageRow[];
  // Sort in memory instead of forcing SQLite to spill multi-MB tool_calls_json blobs into a temp B-tree on disk
  rawMessages.sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Overview counters
  let totalTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let thoughtTokens = 0;
  let cachedReadTokens = 0;
  let estimatedApiValueUsd = 0;
  let estimatedCacheSavingsUsd = 0;
  let assistantTurns = 0;
  let userMessages = 0;
  let doneTurns = 0;
  let errorTurns = 0;
  let cancelledTurns = 0;
  let totalToolCalls = 0;
  let failedToolCalls = 0;
  let orchestratedTurns = 0;
  let expertConsultations = 0;
  let consultationDurationSum = 0;
  let uatVideosCount = 0;
  let uatVideosBytes = 0;
  let uatTotalDurationSec = 0;

  // Aggregation maps
  const bucketMap = new Map<string, AnalyticsTimeBucket>();
  const hourlyBuckets: AnalyticsHourlyPoint[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: formatHourLabel(hour),
    turns: 0,
    totalTokens: 0,
    toolCalls: 0,
  }));
  const activeDayKeys = new Set<string>();

  const modelMap = new Map<
    string,
    {
      model: string;
      providerId: string;
      turns: number;
      threadIds: Set<string>;
      inputTokens: number;
      cachedReadTokens: number;
      outputTokens: number;
      thoughtTokens: number;
      totalTokens: number;
      estValueUsd: number;
    }
  >();

  const providerMap = new Map<
    string,
    {
      providerId: string;
      turns: number;
      threadIds: Set<string>;
      inputTokens: number;
      cachedReadTokens: number;
      totalTokens: number;
      estValueUsd: number;
    }
  >();

  const projectStatsMap = new Map<
    string,
    {
      projectId: string;
      name: string;
      kind: ProjectKind;
      archived: boolean;
      threadIds: Set<string>;
      turns: number;
      totalTokens: number;
      toolCalls: number;
      consultations: number;
      uatVideos: number;
      estValueUsd: number;
      lastActiveAt: string | null;
    }
  >();

  // Pre-seed visible projects so projects with 0 recent turns still appear cleanly
  for (const p of allProjects) {
    if (projectFilterId && p.id !== projectFilterId) continue;
    if (!includeArchived && p.archived_at) continue;
    projectStatsMap.set(p.id, {
      projectId: p.id,
      name: p.name,
      kind: (p.kind as ProjectKind) || "general",
      archived: Boolean(p.archived_at),
      threadIds: new Set(),
      turns: 0,
      totalTokens: 0,
      toolCalls: 0,
      consultations: 0,
      uatVideos: 0,
      estValueUsd: 0,
      lastActiveAt: null,
    });
  }

  const toolCatMap = new Map<AnalyticsToolCategoryKey, { count: number; failed: number }>([
    ["terminal", { count: 0, failed: 0 }],
    ["read", { count: 0, failed: 0 }],
    ["edit", { count: 0, failed: 0 }],
    ["browser", { count: 0, failed: 0 }],
    ["subagents", { count: 0, failed: 0 }],
    ["other", { count: 0, failed: 0 }],
  ]);

  const expertMap = new Map<
    string,
    {
      slug: string;
      name: string;
      field: string;
      color: string;
      role: ExpertRole;
      consultations: number;
      subagentRuns: number;
      deepPanelCount: number;
      durationSumMs: number;
      forumPosts: number;
      knowledgeChunks: number;
    }
  >();

  const threadStatsMap = new Map<
    string,
    {
      thread: RawThreadRow;
      projectName: string;
      turns: number;
      toolCalls: number;
      inputTokens: number;
      cachedReadTokens: number;
      totalTokens: number;
      estValueUsd: number;
    }
  >();

  // Pre-seed knowledge chunk counts per expert
  const chunkRows = db.db
    .prepare(
      projectFilterId
        ? "SELECT expert_slug, COUNT(*) as cnt FROM expert_chunks WHERE project_id = ? GROUP BY expert_slug"
        : "SELECT expert_slug, COUNT(*) as cnt FROM expert_chunks GROUP BY expert_slug"
    )
    .all(...(projectFilterId ? [projectFilterId] : [])) as Array<{
    expert_slug: string;
    cnt: number;
  }>;
  const chunksBySlug = new Map<string, number>();
  for (const cr of chunkRows) {
    chunksBySlug.set(cr.expert_slug, Number(cr.cnt ?? 0));
  }

  for (const msg of rawMessages) {
    // Skip forked clones so branching a thread never N-tuple-counts historical tokens, cost, or tools
    if (msg.cloned_from_message_id) continue;

    const thread = threadMap.get(msg.thread_id);
    if (!thread || !isThreadIncluded(thread)) continue;
    const project = projectMap.get(thread.project_id)!;

    const msgMs = Date.parse(msg.created_at);
    if (rangeStartMs !== null && Number.isFinite(msgMs) && msgMs < rangeStartMs) {
      continue;
    }

    const shifted = toShiftedDate(msg.created_at, tzOffsetMin);
    const dayKey = formatDayKey(shifted);

    if (msg.role === "user") {
      userMessages += 1;
      activeDayKeys.add(dayKey);
      continue;
    }

    if (msg.role !== "assistant") continue;

    assistantTurns += 1;
    activeDayKeys.add(dayKey);

    if (msg.status === "done") doneTurns += 1;
    else if (msg.status === "error") errorTurns += 1;
    else if (msg.status === "cancelled") cancelledTurns += 1;

    const providerId = msg.provider_id || thread.provider_id || "antigravity";
    const modelName = msg.model || thread.model || "default";

    const rawUsage = safeJsonParse<TurnUsage | null>(msg.usage_json, null);
    const normalizedUsage = normalizeDisjointUsage(rawUsage, providerId, modelName);
    const {
      inputTokens: uIn,
      outputTokens: uOut,
      thoughtTokens: uThought,
      cachedReadTokens: uCached,
      totalTokens: uTotal,
    } = normalizedUsage;

    const { valueUsd, cacheSavingsUsd } = estimateUsageValue(modelName, providerId, normalizedUsage);

    inputTokens += uIn;
    outputTokens += uOut;
    thoughtTokens += uThought;
    cachedReadTokens += uCached;
    totalTokens += uTotal;
    estimatedApiValueUsd += valueUsd;
    estimatedCacheSavingsUsd += cacheSavingsUsd;

    // Tool calls (including parallel invoke_subagent attribution)
    const toolCalls = safeJsonParse<ToolCallRecord[]>(msg.tool_calls_json, []);
    let msgToolCount = 0;
    for (const tc of toolCalls) {
      msgToolCount += 1;
      totalToolCalls += 1;
      const failed =
        tc.status === "failed" ||
        (typeof tc.exitCode === "number" && tc.exitCode !== 0);
      if (failed) failedToolCalls += 1;
      const cat = classifyToolCategory(tc);
      const entry = toolCatMap.get(cat)!;
      entry.count += 1;
      if (failed) entry.failed += 1;

      if (cat === "subagents") {
        const hint = extractSubagentExpertHint(tc);
        if (hint) {
          const existing = expertMap.get(hint.slug) ?? {
            slug: hint.slug,
            name: hint.name,
            field: "",
            color: "#6E73FF",
            role: "specialist" as ExpertRole,
            consultations: 0,
            subagentRuns: 0,
            deepPanelCount: 0,
            durationSumMs: 0,
            forumPosts: 0,
            knowledgeChunks: chunksBySlug.get(hint.slug) ?? 0,
          };
          existing.subagentRuns += 1;
          expertMap.set(hint.slug, existing);
        }
      }
    }

    // Orchestration & expert consultations
    if (msg.orchestration_json) {
      orchestratedTurns += 1;
    }
    const consultations = safeJsonParse<ExpertConsultationItem[]>(msg.consultations_json, []);
    let msgConsultCount = 0;
    for (const c of consultations) {
      // Skip chat-triggered @forum mirror entries so they are not double-counted alongside forum_posts
      if (c.reason === "Team Forum contribution") continue;
      msgConsultCount += 1;
      expertConsultations += 1;
      const dur = Math.max(0, Number(c.durationMs ?? 0));
      consultationDurationSum += dur;
      const existing = expertMap.get(c.slug) ?? {
        slug: c.slug,
        name: c.name || c.slug,
        field: c.field || "",
        color: c.color || "#6E73FF",
        role: c.role || "specialist",
        consultations: 0,
        subagentRuns: 0,
        deepPanelCount: 0,
        durationSumMs: 0,
        forumPosts: 0,
        knowledgeChunks: chunksBySlug.get(c.slug) ?? 0,
      };
      if (!existing.field && c.field) existing.field = c.field;
      if (c.color) existing.color = c.color;
      existing.consultations += 1;
      if (c.mode === "deep_panel") existing.deepPanelCount += 1;
      existing.durationSumMs += dur;
      expertMap.set(c.slug, existing);
    }

    // Attachments & UAT videos
    const attachments = safeJsonParse<MessageAttachment[]>(msg.attachments_json, []);
    let msgUatVideos = 0;
    for (const att of attachments) {
      if (att.kind === "video" && att.uat) {
        msgUatVideos += 1;
        uatVideosCount += 1;
        uatVideosBytes += Math.max(0, Number(att.sizeBytes ?? 0));
        uatTotalDurationSec += Math.max(0, Number(att.uat.durationSec ?? 0));
      }
    }

    // Time-series bucket
    const bucketKey = range === "24h" ? formatHourKey(shifted) : dayKey;
    const bucketLabel =
      range === "24h" ? formatHourLabel(shifted.getUTCHours()) : formatDayLabel(dayKey);
    const tb = bucketMap.get(bucketKey) ?? {
      bucket: bucketKey,
      label: bucketLabel,
      inputTokens: 0,
      cachedReadTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      totalTokens: 0,
      turns: 0,
      toolCalls: 0,
      consultations: 0,
      estValueUsd: 0,
    };
    tb.inputTokens += uIn;
    tb.cachedReadTokens += uCached;
    tb.outputTokens += uOut;
    tb.thoughtTokens += uThought;
    tb.totalTokens += uTotal;
    tb.turns += 1;
    tb.toolCalls += msgToolCount;
    tb.consultations += msgConsultCount;
    tb.estValueUsd += valueUsd;
    bucketMap.set(bucketKey, tb);

    // 24h profile
    const hr = shifted.getUTCHours();
    hourlyBuckets[hr].turns += 1;
    hourlyBuckets[hr].totalTokens += uTotal;
    hourlyBuckets[hr].toolCalls += msgToolCount;

    // By model
    const modelKey = `${providerId}::${modelName}`;
    const ms = modelMap.get(modelKey) ?? {
      model: modelName,
      providerId,
      turns: 0,
      threadIds: new Set<string>(),
      inputTokens: 0,
      cachedReadTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      totalTokens: 0,
      estValueUsd: 0,
    };
    ms.turns += 1;
    ms.threadIds.add(thread.id);
    ms.inputTokens += uIn;
    ms.cachedReadTokens += uCached;
    ms.outputTokens += uOut;
    ms.thoughtTokens += uThought;
    ms.totalTokens += uTotal;
    ms.estValueUsd += valueUsd;
    modelMap.set(modelKey, ms);

    // By provider
    const ps = providerMap.get(providerId) ?? {
      providerId,
      turns: 0,
      threadIds: new Set<string>(),
      inputTokens: 0,
      cachedReadTokens: 0,
      totalTokens: 0,
      estValueUsd: 0,
    };
    ps.turns += 1;
    ps.threadIds.add(thread.id);
    ps.inputTokens += uIn;
    ps.cachedReadTokens += uCached;
    ps.totalTokens += uTotal;
    ps.estValueUsd += valueUsd;
    providerMap.set(providerId, ps);

    // By project
    const projStat = projectStatsMap.get(project.id);
    if (projStat) {
      projStat.threadIds.add(thread.id);
      projStat.turns += 1;
      projStat.totalTokens += uTotal;
      projStat.toolCalls += msgToolCount;
      projStat.consultations += msgConsultCount;
      projStat.uatVideos += msgUatVideos;
      projStat.estValueUsd += valueUsd;
      if (!projStat.lastActiveAt || msg.created_at > projStat.lastActiveAt) {
        projStat.lastActiveAt = msg.created_at;
      }
    }

    // By thread
    const ts = threadStatsMap.get(thread.id) ?? {
      thread,
      projectName: project.name,
      turns: 0,
      toolCalls: 0,
      inputTokens: 0,
      cachedReadTokens: 0,
      totalTokens: 0,
      estValueUsd: 0,
    };
    ts.turns += 1;
    ts.toolCalls += msgToolCount;
    ts.inputTokens += uIn;
    ts.cachedReadTokens += uCached;
    ts.totalTokens += uTotal;
    ts.estValueUsd += valueUsd;
    threadStatsMap.set(thread.id, ts);
  }

  // Forum stats within range and project filter
  const rawForumTopics = (
    rangeStartIso
      ? db.db
          .prepare(
            "SELECT id, project_id, source_thread_id, status, created_at FROM forum_topics WHERE created_at >= ?"
          )
          .all(rangeStartIso)
      : db.db
          .prepare("SELECT id, project_id, source_thread_id, status, created_at FROM forum_topics")
          .all()
  ) as unknown as RawForumTopicRow[];
  let forumTopics = 0;
  let forumAlignedTopics = 0;
  for (const ft of rawForumTopics) {
    const proj = projectMap.get(ft.project_id);
    if (!proj) continue;
    if (projectFilterId && ft.project_id !== projectFilterId) continue;
    if (!includeArchived && proj.archived_at) continue;
    if (!includeArchived && ft.source_thread_id) {
      const srcThread = threadMap.get(ft.source_thread_id);
      if (srcThread?.archived_at) continue;
    }
    const ms = Date.parse(ft.created_at);
    if (rangeStartMs !== null && Number.isFinite(ms) && ms < rangeStartMs) continue;
    forumTopics += 1;
    if (ft.status === "aligned") forumAlignedTopics += 1;
  }

  const rawForumPosts = (
    rangeStartIso
      ? db.db
          .prepare(
            `SELECT fp.topic_id, ft.project_id, ft.source_thread_id, fp.author_type, fp.author_slug, fp.author_name,
                    fp.author_role, fp.author_field, fp.author_color, fp.created_at
             FROM forum_posts fp
             INNER JOIN forum_topics ft ON ft.id = fp.topic_id
             WHERE fp.created_at >= ?`
          )
          .all(rangeStartIso)
      : db.db
          .prepare(
            `SELECT fp.topic_id, ft.project_id, ft.source_thread_id, fp.author_type, fp.author_slug, fp.author_name,
                    fp.author_role, fp.author_field, fp.author_color, fp.created_at
             FROM forum_posts fp
             INNER JOIN forum_topics ft ON ft.id = fp.topic_id`
          )
          .all()
  ) as unknown as RawForumPostRow[];
  let forumPosts = 0;
  for (const fp of rawForumPosts) {
    const proj = projectMap.get(fp.project_id);
    if (!proj) continue;
    if (projectFilterId && fp.project_id !== projectFilterId) continue;
    if (!includeArchived && proj.archived_at) continue;
    if (!includeArchived && fp.source_thread_id) {
      const srcThread = threadMap.get(fp.source_thread_id);
      if (srcThread?.archived_at) continue;
    }
    const ms = Date.parse(fp.created_at);
    if (rangeStartMs !== null && Number.isFinite(ms) && ms < rangeStartMs) continue;
    forumPosts += 1;
    if (fp.author_type === "expert") {
      const ex = expertMap.get(fp.author_slug) ?? {
        slug: fp.author_slug,
        name: fp.author_name || fp.author_slug,
        field: fp.author_field || "",
        color: fp.author_color || "#6E73FF",
        role: (fp.author_role === "manager" ? "manager" : "specialist") as ExpertRole,
        consultations: 0,
        subagentRuns: 0,
        deepPanelCount: 0,
        durationSumMs: 0,
        forumPosts: 0,
        knowledgeChunks: chunksBySlug.get(fp.author_slug) ?? 0,
      };
      ex.forumPosts += 1;
      expertMap.set(fp.author_slug, ex);
    }
  }

  // Round accumulated timeseries float values once after all messages are summed
  for (const tb of bucketMap.values()) {
    tb.estValueUsd = round2(tb.estValueUsd);
  }

  // Build continuous time-series buckets (fill quiet slots so chart timelines never collapse)
  const timeseries: AnalyticsTimeBucket[] = [];
  let granularity: "hour" | "day" | "week" | "month" = range === "24h" ? "hour" : "day";

  if (range === "24h") {
    for (let i = 23; i >= 0; i--) {
      const slotDate = new Date(nowMs - i * 3600_000 - tzOffsetMin * 60_000);
      const key = formatHourKey(slotDate);
      timeseries.push(
        bucketMap.get(key) ?? {
          bucket: key,
          label: formatHourLabel(slotDate.getUTCHours()),
          inputTokens: 0,
          cachedReadTokens: 0,
          outputTokens: 0,
          thoughtTokens: 0,
          totalTokens: 0,
          turns: 0,
          toolCalls: 0,
          consultations: 0,
          estValueUsd: 0,
        }
      );
    }
  } else if (range === "7d" || range === "30d" || range === "90d") {
    const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
    for (let i = days - 1; i >= 0; i--) {
      const slotDate = new Date(nowMs - i * 86_400_000 - tzOffsetMin * 60_000);
      const key = formatDayKey(slotDate);
      timeseries.push(
        bucketMap.get(key) ?? {
          bucket: key,
          label: formatDayLabel(key),
          inputTokens: 0,
          cachedReadTokens: 0,
          outputTokens: 0,
          thoughtTokens: 0,
          totalTokens: 0,
          turns: 0,
          toolCalls: 0,
          consultations: 0,
          estValueUsd: 0,
        }
      );
    }
  } else {
    // "all": never drop historical turns beyond 180d. Adaptively bucket by day (<=90d), week (91-365d), or month (>365d)
    const sortedKeys = Array.from(bucketMap.keys()).sort();
    const earliestDay = sortedKeys[0];
    const todayShifted = new Date(nowMs - tzOffsetMin * 60_000);
    const todayKey = formatDayKey(todayShifted);
    const spanStartMs = earliestDay
      ? Math.min(Date.parse(`${earliestDay}T00:00:00Z`), Date.parse(`${todayKey}T00:00:00Z`) - 6 * 86_400_000)
      : Date.parse(`${todayKey}T00:00:00Z`) - 6 * 86_400_000;
    const spanEndMs = Date.parse(`${todayKey}T00:00:00Z`);
    const totalDays = Math.max(7, Math.round((spanEndMs - spanStartMs) / 86_400_000) + 1);

    if (totalDays <= 90) {
      granularity = "day";
      for (let i = totalDays - 1; i >= 0; i--) {
        const slotDate = new Date(spanEndMs - i * 86_400_000);
        const key = formatDayKey(slotDate);
        timeseries.push(
          bucketMap.get(key) ?? {
            bucket: key,
            label: formatDayLabel(key),
            inputTokens: 0,
            cachedReadTokens: 0,
            outputTokens: 0,
            thoughtTokens: 0,
            totalTokens: 0,
            turns: 0,
            toolCalls: 0,
            consultations: 0,
            estValueUsd: 0,
          }
        );
      }
    } else if (totalDays <= 365) {
      granularity = "week";
      const weekBuckets = new Map<string, AnalyticsTimeBucket>();
      const startWeekDate = new Date(spanStartMs);
      const startDow = (startWeekDate.getUTCDay() + 6) % 7; // Monday = 0
      const alignedStartMs = spanStartMs - startDow * 86_400_000;
      for (let ms = alignedStartMs; ms <= spanEndMs; ms += 7 * 86_400_000) {
        const wkKey = formatDayKey(new Date(ms));
        weekBuckets.set(wkKey, {
          bucket: wkKey,
          label: formatDayLabel(wkKey),
          inputTokens: 0,
          cachedReadTokens: 0,
          outputTokens: 0,
          thoughtTokens: 0,
          totalTokens: 0,
          turns: 0,
          toolCalls: 0,
          consultations: 0,
          estValueUsd: 0,
        });
      }
      for (const [dayKey, b] of bucketMap.entries()) {
        const dMs = Date.parse(`${dayKey}T00:00:00Z`);
        const dow = (new Date(dMs).getUTCDay() + 6) % 7;
        const wkKey = formatDayKey(new Date(dMs - dow * 86_400_000));
        const target = weekBuckets.get(wkKey);
        if (target) {
          target.inputTokens += b.inputTokens;
          target.cachedReadTokens += b.cachedReadTokens;
          target.outputTokens += b.outputTokens;
          target.thoughtTokens += b.thoughtTokens;
          target.totalTokens += b.totalTokens;
          target.turns += b.turns;
          target.toolCalls += b.toolCalls;
          target.consultations += b.consultations;
          target.estValueUsd = round2(target.estValueUsd + b.estValueUsd);
        }
      }
      timeseries.push(...Array.from(weekBuckets.values()));
    } else {
      granularity = "month";
      const monthBuckets = new Map<string, AnalyticsTimeBucket>();
      const startD = new Date(spanStartMs);
      const endD = new Date(spanEndMs);
      let y = startD.getUTCFullYear();
      let m = startD.getUTCMonth();
      while (y < endD.getUTCFullYear() || (y === endD.getUTCFullYear() && m <= endD.getUTCMonth())) {
        const key = `${y}-${String(m + 1).padStart(2, "0")}`;
        const label = new Date(Date.UTC(y, m, 1)).toLocaleDateString(undefined, {
          month: "short",
          year: "2-digit",
          timeZone: "UTC",
        });
        monthBuckets.set(key, {
          bucket: key,
          label,
          inputTokens: 0,
          cachedReadTokens: 0,
          outputTokens: 0,
          thoughtTokens: 0,
          totalTokens: 0,
          turns: 0,
          toolCalls: 0,
          consultations: 0,
          estValueUsd: 0,
        });
        m += 1;
        if (m >= 12) {
          m = 0;
          y += 1;
        }
      }
      for (const [dayKey, b] of bucketMap.entries()) {
        const moKey = dayKey.slice(0, 7);
        const target = monthBuckets.get(moKey);
        if (target) {
          target.inputTokens += b.inputTokens;
          target.cachedReadTokens += b.cachedReadTokens;
          target.outputTokens += b.outputTokens;
          target.thoughtTokens += b.thoughtTokens;
          target.totalTokens += b.totalTokens;
          target.turns += b.turns;
          target.toolCalls += b.toolCalls;
          target.consultations += b.consultations;
          target.estValueUsd = round2(target.estValueUsd + b.estValueUsd);
        }
      }
      timeseries.push(...Array.from(monthBuckets.values()));
    }
  }

  // Current streak (consecutive local days with activity ending today or yesterday)
  let currentStreakDays = 0;
  const todayLocal = new Date(nowMs - tzOffsetMin * 60_000);
  const todayKey = formatDayKey(todayLocal);
  const yesterdayKey = formatDayKey(new Date(todayLocal.getTime() - 86_400_000));
  let cursorMs: number | null = allTimeActiveDayKeys.has(todayKey)
    ? Date.parse(`${todayKey}T00:00:00Z`)
    : allTimeActiveDayKeys.has(yesterdayKey)
      ? Date.parse(`${yesterdayKey}T00:00:00Z`)
      : null;
  while (cursorMs !== null) {
    const key = formatDayKey(new Date(cursorMs));
    if (!allTimeActiveDayKeys.has(key)) break;
    currentStreakDays += 1;
    cursorMs -= 86_400_000;
  }

  // Peak hour
  let peakHourLocal: number | null = null;
  let peakScore = 0;
  for (const h of hourlyBuckets) {
    const score = h.totalTokens + h.turns * 1000;
    if (score > peakScore) {
      peakScore = score;
      peakHourLocal = h.hour;
    }
  }

  const totalPromptReads = inputTokens + cachedReadTokens;
  const cacheHitRatePct =
    totalPromptReads > 0 ? round1((cachedReadTokens / totalPromptReads) * 100) : 0;
  const totalGenerated = outputTokens + thoughtTokens;
  const reasoningSharePct =
    totalGenerated > 0 ? round1((thoughtTokens / totalGenerated) * 100) : 0;
  const completedDenominator = doneTurns + errorTurns;
  const completionSuccessRatePct =
    completedDenominator > 0
      ? round1((doneTurns / completedDenominator) * 100)
      : cancelledTurns > 0
        ? 0
        : 100;
  const toolSuccessRatePct =
    totalToolCalls > 0 ? round1(((totalToolCalls - failedToolCalls) / totalToolCalls) * 100) : 100;
  const orchestrationRatePct =
    assistantTurns > 0 ? round1((orchestratedTurns / assistantTurns) * 100) : 0;

  const byModel: AnalyticsModelStat[] = Array.from(modelMap.values())
    .sort((a, b) => b.totalTokens - a.totalTokens || b.turns - a.turns)
    .map((m) => {
      const denom = m.inputTokens + m.cachedReadTokens;
      return {
        model: m.model,
        providerId: m.providerId,
        turns: m.turns,
        threads: m.threadIds.size,
        inputTokens: m.inputTokens,
        cachedReadTokens: m.cachedReadTokens,
        outputTokens: m.outputTokens,
        thoughtTokens: m.thoughtTokens,
        totalTokens: m.totalTokens,
        cacheHitRatePct: denom > 0 ? round1((m.cachedReadTokens / denom) * 100) : 0,
        estValueUsd: round2(m.estValueUsd),
        sharePct: totalTokens > 0 ? round1((m.totalTokens / totalTokens) * 100) : 0,
      };
    });

  const byProvider: AnalyticsProviderStat[] = Array.from(providerMap.values())
    .sort((a, b) => b.totalTokens - a.totalTokens || b.turns - a.turns)
    .map((p) => {
      const denom = p.inputTokens + p.cachedReadTokens;
      return {
        providerId: p.providerId,
        turns: p.turns,
        threads: p.threadIds.size,
        totalTokens: p.totalTokens,
        cachedReadTokens: p.cachedReadTokens,
        cacheHitRatePct: denom > 0 ? round1((p.cachedReadTokens / denom) * 100) : 0,
        estValueUsd: round2(p.estValueUsd),
        sharePct: totalTokens > 0 ? round1((p.totalTokens / totalTokens) * 100) : 0,
      };
    });

  const byProject: AnalyticsProjectStat[] = Array.from(projectStatsMap.values())
    .sort((a, b) => b.totalTokens - a.totalTokens || b.turns - a.turns)
    .map((p) => ({
      projectId: p.projectId,
      name: p.name,
      kind: p.kind,
      archived: p.archived,
      threads: p.threadIds.size,
      turns: p.turns,
      totalTokens: p.totalTokens,
      toolCalls: p.toolCalls,
      consultations: p.consultations,
      uatVideos: p.uatVideos,
      estValueUsd: round2(p.estValueUsd),
      sharePct: totalTokens > 0 ? round1((p.totalTokens / totalTokens) * 100) : 0,
      lastActiveAt: p.lastActiveAt,
    }));

  const byToolCategory: AnalyticsToolCategoryStat[] = Array.from(toolCatMap.entries())
    .map(([category, stats]) => ({
      category,
      label: TOOL_CATEGORY_LABELS[category],
      count: stats.count,
      failed: stats.failed,
      successRatePct:
        stats.count > 0 ? round1(((stats.count - stats.failed) / stats.count) * 100) : 100,
      sharePct: totalToolCalls > 0 ? round1((stats.count / totalToolCalls) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const byExpert: AnalyticsExpertStat[] = Array.from(expertMap.values())
    .map((ex) => ({
      slug: ex.slug,
      name: ex.name,
      field: ex.field,
      color: ex.color,
      role: ex.role,
      consultations: ex.consultations,
      subagentRuns: ex.subagentRuns,
      deepPanelCount: ex.deepPanelCount,
      avgDurationMs: ex.consultations > 0 ? Math.round(ex.durationSumMs / ex.consultations) : 0,
      forumPosts: ex.forumPosts,
      knowledgeChunks: ex.knowledgeChunks,
    }))
    .sort(
      (a, b) =>
        b.consultations + (b.subagentRuns ?? 0) + b.forumPosts -
          (a.consultations + (a.subagentRuns ?? 0) + a.forumPosts) ||
        b.knowledgeChunks - a.knowledgeChunks
    );

  const topThreads: AnalyticsTopThread[] = Array.from(threadStatsMap.values())
    .sort((a, b) => b.totalTokens - a.totalTokens || b.turns - a.turns)
    .slice(0, 12)
    .map((item) => {
      const denom = item.inputTokens + item.cachedReadTokens;
      return {
        threadId: item.thread.id,
        projectId: item.thread.project_id,
        projectName: item.projectName,
        title: item.thread.title,
        providerId: item.thread.provider_id || "antigravity",
        model: item.thread.model,
        archived:
          Boolean(item.thread.archived_at) ||
          Boolean(projectMap.get(item.thread.project_id)?.archived_at),
        isMuted: Boolean(item.thread.is_muted),
        turns: item.turns,
        toolCalls: item.toolCalls,
        totalTokens: item.totalTokens,
        cachedReadTokens: item.cachedReadTokens,
        cacheHitRatePct: denom > 0 ? round1((item.cachedReadTokens / denom) * 100) : 0,
        estValueUsd: round2(item.estValueUsd),
        updatedAt: item.thread.updated_at,
      };
    });

  // Compute period-over-period deltas vs the immediately preceding equal window for bounded ranges
  let deltas: AnalyticsPeriodDeltas | null = null;
  if (rangeStartMs !== null && range !== "all") {
    const windowMs = Math.max(3600_000, nowMs - rangeStartMs);
    const prevStartIso = new Date(rangeStartMs - windowMs).toISOString();
    const prevEndIso = new Date(rangeStartMs).toISOString();
    const prevWhere: string[] = [
      "m.cloned_from_message_id IS NULL",
      "m.role = 'assistant'",
      "m.created_at >= ?",
      "m.created_at < ?",
    ];
    const prevParams: string[] = [prevStartIso, prevEndIso];
    if (projectFilterId) {
      prevWhere.push("t.project_id = ?");
      prevParams.push(projectFilterId);
    }
    if (!includeArchived) {
      prevWhere.push("t.archived_at IS NULL AND p.archived_at IS NULL");
    }
    const prevRows = db.db
      .prepare(
        `SELECT m.usage_json, m.tool_calls_json, m.provider_id, m.model,
                t.provider_id AS thread_provider_id, t.model AS thread_model
         FROM messages m
         INNER JOIN threads t ON t.id = m.thread_id
         INNER JOIN projects p ON p.id = t.project_id
         WHERE ${prevWhere.join(" AND ")}`
      )
      .all(...prevParams) as Array<{
      usage_json: string | null;
      tool_calls_json: string | null;
      provider_id: string | null;
      model: string | null;
      thread_provider_id: string | null;
      thread_model: string | null;
    }>;

    let prevTotalTokens = 0;
    let prevInput = 0;
    let prevCached = 0;
    let prevEstValue = 0;
    let prevTurns = 0;
    let prevTools = 0;
    let prevFailedTools = 0;

    for (const pr of prevRows) {
      prevTurns += 1;
      const pId = pr.provider_id || pr.thread_provider_id || "antigravity";
      const mName = pr.model || pr.thread_model || "default";
      const rawU = safeJsonParse<TurnUsage | null>(pr.usage_json, null);
      const normU = normalizeDisjointUsage(rawU, pId, mName);
      prevTotalTokens += normU.totalTokens;
      prevInput += normU.inputTokens;
      prevCached += normU.cachedReadTokens;
      prevEstValue += estimateUsageValue(mName, pId, normU).valueUsd;
      const tcs = safeJsonParse<ToolCallRecord[]>(pr.tool_calls_json, []);
      if (Array.isArray(tcs)) {
        for (const tc of tcs) {
          prevTools += 1;
          if (tc?.status === "failed" || (typeof tc?.exitCode === "number" && tc.exitCode !== 0)) {
            prevFailedTools += 1;
          }
        }
      }
    }

    if (prevTurns > 0) {
      const prevPromptReads = prevInput + prevCached;
      const prevCacheHitRatePct =
        prevPromptReads > 0 ? round1((prevCached / prevPromptReads) * 100) : 0;
      const prevToolSuccessRatePct =
        prevTools > 0 ? round1(((prevTools - prevFailedTools) / prevTools) * 100) : 100;
      const pctDelta = (cur: number, prev: number) =>
        prev > 0 ? round1(((cur - prev) / prev) * 100) : null;
      deltas = {
        tokensPct: pctDelta(totalTokens, prevTotalTokens),
        turnsPct: pctDelta(assistantTurns, prevTurns),
        estValueUsdPct: pctDelta(round2(estimatedApiValueUsd), round2(prevEstValue)),
        cacheHitRatePts: round1(cacheHitRatePct - prevCacheHitRatePct),
        toolSuccessRatePts:
          totalToolCalls > 0 && prevTools > 0
            ? round1(toolSuccessRatePct - prevToolSuccessRatePct)
            : null,
        prevTotalTokens,
        prevAssistantTurns: prevTurns,
        prevEstimatedApiValueUsd: round2(prevEstValue),
        prevCacheHitRatePct,
      };
    }
  }

  const storage = collectStorageSummary(db, uatVideosCount, uatVideosBytes, projectFilterId);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    range,
    granularity,
    projectId: projectFilterId,
    includeArchived,
    overview: {
      totalTokens,
      inputTokens,
      outputTokens,
      thoughtTokens,
      cachedReadTokens,
      cacheHitRatePct,
      reasoningSharePct,
      estimatedApiValueUsd: round2(estimatedApiValueUsd),
      estimatedCacheSavingsUsd: round2(estimatedCacheSavingsUsd),
      assistantTurns,
      userMessages,
      avgTokensPerTurn: assistantTurns > 0 ? Math.round(totalTokens / assistantTurns) : 0,
      avgOutputTokensPerTurn: assistantTurns > 0 ? Math.round(outputTokens / assistantTurns) : 0,
      completionSuccessRatePct,
      errorTurns,
      cancelledTurns,
      totalToolCalls,
      toolSuccessRatePct,
      failedToolCalls,
      orchestratedTurns,
      orchestrationRatePct,
      expertConsultations,
      avgConsultationMs:
        expertConsultations > 0 ? Math.round(consultationDurationSum / expertConsultations) : 0,
      forumTopics,
      forumAlignedTopics,
      forumPosts,
      uatVideosCount,
      uatTotalDurationSec: Math.round(uatTotalDurationSec),
      activeProjectsCount,
      activeThreadsCount,
      archivedCount: archivedThreadsCount,
      activeDays: activeDayKeys.size,
      currentStreakDays,
      peakHourLocal,
      deltas,
    },
    timeseries,
    hourlyProfile: hourlyBuckets,
    byModel,
    byProvider,
    byProject,
    byToolCategory,
    byExpert,
    topThreads,
    storage,
    projects: allProjects.map((p) => ({
      id: p.id,
      name: p.name,
      archived: Boolean(p.archived_at),
    })),
  };
}
