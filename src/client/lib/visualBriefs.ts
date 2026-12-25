export type VisualBriefKind = "plan" | "status" | "flow" | "comparison" | "audit";
export type VisualTone = "danger" | "warning" | "accent" | "success" | "neutral";
export type VisualItemStatus = "done" | "in_progress" | "planned" | "blocked" | "skipped";

export interface VisualMetric {
  label: string;
  value: string;
  tone?: VisualTone;
}

export interface VisualFlowStep {
  id: string;
  label: string;
  detail?: string;
  status?: VisualItemStatus;
  experts?: string[];
  targetGroupId?: string;
}

export interface VisualFileRef {
  label: string;
  path: string;
}

export interface VisualBriefItem {
  id: string;
  title: string;
  summary: string;
  status?: VisualItemStatus;
  impact?: string;
  experts: string[];
  files: VisualFileRef[];
  before?: string;
  after?: string;
  details: string[];
}

export interface VisualBriefGroup {
  id: string;
  priority?: string;
  title: string;
  summary?: string;
  tone: VisualTone;
  experts?: string[];
  items: VisualBriefItem[];
}

export interface ParsedVisualBrief {
  id: string;
  title: string;
  subtitle?: string;
  kind: VisualBriefKind;
  source: "explicit" | "auto";
  rawMarkdown?: string;
  metrics: VisualMetric[];
  flow: VisualFlowStep[];
  groups: VisualBriefGroup[];
}

export type MessageRenderSegment =
  | { type: "markdown"; content: string }
  | { type: "visual"; brief: ParsedVisualBrief };

export interface ExtractedVisualContentResult {
  segments: MessageRenderSegment[];
  hasPendingVisualBlock: boolean;
  dispatchNotes: string[];
  hasVisualBrief: boolean;
}

const VALID_KINDS = new Set<VisualBriefKind>(["plan", "status", "flow", "comparison", "audit"]);
const VALID_TONES = new Set<VisualTone>(["danger", "warning", "accent", "success", "neutral"]);
const VALID_STATUSES = new Set<VisualItemStatus>([
  "done",
  "in_progress",
  "planned",
  "blocked",
  "skipped",
]);

function normalizeTone(raw: unknown, fallback: VisualTone = "neutral"): VisualTone {
  if (typeof raw !== "string") return fallback;
  const v = raw.trim().toLowerCase();
  if (VALID_TONES.has(v as VisualTone)) return v as VisualTone;
  if (v === "red" || v === "error" || v === "critical" || v === "p0") return "danger";
  if (v === "amber" || v === "yellow" || v === "orange" || v === "high") return "warning";
  if (v === "blue" || v === "indigo" || v === "purple" || v === "info" || v === "p1") return "accent";
  if (v === "green" || v === "ok" || v === "done" || v === "complete") return "success";
  return fallback;
}

function normalizeStatus(raw: unknown): VisualItemStatus | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (VALID_STATUSES.has(v as VisualItemStatus)) return v as VisualItemStatus;
  if (v === "completed" || v === "complete" || v === "fixed" || v === "shipped") return "done";
  if (v === "running" || v === "active" || v === "working" || v === "current" || v === "now") {
    return "in_progress";
  }
  if (v === "next" || v === "queued" || v === "pending" || v === "todo" || v === "upcoming") {
    return "planned";
  }
  if (v === "failed" || v === "error" || v === "stuck") return "blocked";
  return undefined;
}

function normalizeExpertSlugs(raw: unknown): string[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const out: string[] = [];
  for (const entry of arr) {
    if (typeof entry !== "string") continue;
    const cleaned = entry.trim().replace(/^@+/, "").toLowerCase();
    if (cleaned && /^[a-z0-9][a-z0-9_-]*$/.test(cleaned) && !out.includes(cleaned)) {
      out.push(cleaned);
    }
  }
  return out;
}

function normalizeFileRefs(raw: unknown): VisualFileRef[] {
  if (!Array.isArray(raw)) return [];
  const out: VisualFileRef[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    let label = "";
    let filePath = "";
    if (typeof entry === "string") {
      filePath = entry.trim().replace(/^file:\/\//, "");
      label = shortFileLabel(filePath);
    } else if (entry && typeof entry === "object") {
      const obj = entry as Record<string, unknown>;
      const rawPath = typeof obj.path === "string" ? obj.path : typeof obj.file === "string" ? obj.file : "";
      const rawLabel = typeof obj.label === "string" ? obj.label : typeof obj.name === "string" ? obj.name : "";
      filePath = rawPath.trim().replace(/^file:\/\//, "");
      label = rawLabel.trim() || shortFileLabel(filePath);
      if (!filePath && label) filePath = label;
    }
    if (!label || !filePath) continue;
    const key = filePath.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, path: filePath });
  }
  return out;
}

function shortFileLabel(filePath: string): string {
  const clean = filePath.replace(/^file:\/\//, "").replace(/#L\d+(?:-L?\d+)?$/, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 2) return parts.join("/") || clean;
  return parts.slice(-2).join("/");
}

function cleanPriorityTone(priority?: string, title?: string): VisualTone {
  const combined = `${priority ?? ""} ${title ?? ""}`.toLowerCase();
  if (/\bp0\b|critical|blocker|urgent|fix first|data loss|crash|broken|security/.test(combined)) {
    return "danger";
  }
  if (/\bp1\b|high[- ]value|high priority|important|warning|risk|ux|upgrade/.test(combined)) {
    return "accent";
  }
  if (/\bdone\b|completed|verified|shipped|fixed|working|strong/.test(combined)) {
    return "success";
  }
  if (/\bp2\b|\bp3\b|polish|later|maintainability|hygiene|nice|low/.test(combined)) {
    return "neutral";
  }
  if (/in progress|active|running|now|next/.test(combined)) {
    return "warning";
  }
  return "accent";
}

function normalizeExplicitBrief(rawJson: string, id: string): ParsedVisualBrief | null {
  let parsed: unknown;
  try {
    // Tolerate trailing commas in LLM JSON blocks
    const sanitized = rawJson.replace(/,\s*([}\]])/g, "$1");
    parsed = JSON.parse(sanitized);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const rawKind = typeof obj.kind === "string" ? obj.kind.trim().toLowerCase() : "plan";
  const kind: VisualBriefKind = VALID_KINDS.has(rawKind as VisualBriefKind)
    ? (rawKind as VisualBriefKind)
    : rawKind === "roadmap"
      ? "plan"
      : rawKind === "summary" || rawKind === "progress"
        ? "status"
        : "plan";

  const title =
    typeof obj.title === "string" && obj.title.trim()
      ? obj.title.trim()
      : "Visual Overview";
  const subtitle =
    typeof obj.subtitle === "string" && obj.subtitle.trim()
      ? obj.subtitle.trim()
      : typeof obj.summary === "string" && obj.summary.trim()
        ? obj.summary.trim()
        : undefined;

  // Metrics
  const rawMetrics = Array.isArray(obj.metrics)
    ? obj.metrics
    : Array.isArray(obj.stats)
      ? obj.stats
      : [];
  const metrics: VisualMetric[] = [];
  for (const m of rawMetrics) {
    if (!m || typeof m !== "object") continue;
    const mo = m as Record<string, unknown>;
    const label = typeof mo.label === "string" ? mo.label.trim() : "";
    const value =
      typeof mo.value === "string" || typeof mo.value === "number"
        ? String(mo.value).trim()
        : "";
    if (!label || !value) continue;
    metrics.push({ label, value, tone: normalizeTone(mo.tone, "neutral") });
  }

  // Flow steps
  const rawFlow = Array.isArray(obj.flow)
    ? obj.flow
    : Array.isArray(obj.steps)
      ? obj.steps
      : Array.isArray(obj.waves)
        ? obj.waves
        : Array.isArray(obj.timeline)
          ? obj.timeline
          : [];
  const flow: VisualFlowStep[] = [];
  for (let i = 0; i < rawFlow.length; i++) {
    const step = rawFlow[i];
    if (typeof step === "string" && step.trim()) {
      flow.push({ id: `step-${i + 1}`, label: step.trim(), status: "planned" });
      continue;
    }
    if (!step || typeof step !== "object") continue;
    const so = step as Record<string, unknown>;
    const label =
      typeof so.label === "string"
        ? so.label.trim()
        : typeof so.title === "string"
          ? so.title.trim()
          : "";
    if (!label) continue;
    const detail =
      typeof so.detail === "string"
        ? so.detail.trim()
        : typeof so.summary === "string"
          ? so.summary.trim()
          : typeof so.description === "string"
            ? so.description.trim()
            : undefined;
    flow.push({
      id: typeof so.id === "string" && so.id.trim() ? so.id.trim() : `step-${i + 1}`,
      label,
      detail,
      status: normalizeStatus(so.status) ?? "planned",
      experts: normalizeExpertSlugs(so.experts ?? so.owners),
      targetGroupId: typeof so.groupId === "string" ? so.groupId : undefined,
    });
  }

  // Groups
  const rawGroups = Array.isArray(obj.groups)
    ? obj.groups
    : Array.isArray(obj.sections)
      ? obj.sections
      : Array.isArray(obj.tracks)
        ? obj.tracks
        : Array.isArray(obj.phases)
          ? obj.phases
          : Array.isArray(obj.items)
            ? [{ id: "main", title, items: obj.items }]
            : [];

  const groups: VisualBriefGroup[] = [];
  for (let gIdx = 0; gIdx < rawGroups.length; gIdx++) {
    const rg = rawGroups[gIdx];
    if (!rg || typeof rg !== "object") continue;
    const go = rg as Record<string, unknown>;
    const gTitle =
      typeof go.title === "string" && go.title.trim()
        ? go.title.trim()
        : typeof go.name === "string" && go.name.trim()
          ? go.name.trim()
          : `Section ${gIdx + 1}`;
    const priority =
      typeof go.priority === "string" && go.priority.trim()
        ? go.priority.trim()
        : typeof go.badge === "string" && go.badge.trim()
          ? go.badge.trim()
          : undefined;
    const gSummary =
      typeof go.summary === "string" && go.summary.trim()
        ? go.summary.trim()
        : typeof go.description === "string" && go.description.trim()
          ? go.description.trim()
          : undefined;
    const tone = normalizeTone(go.tone, cleanPriorityTone(priority, gTitle));
    const rawItems = Array.isArray(go.items)
      ? go.items
      : Array.isArray(go.cards)
        ? go.cards
        : Array.isArray(go.tasks)
          ? go.tasks
          : [];

    const items: VisualBriefItem[] = [];
    for (let iIdx = 0; iIdx < rawItems.length; iIdx++) {
      const ri = rawItems[iIdx];
      if (typeof ri === "string" && ri.trim()) {
        items.push({
          id: `item-${gIdx}-${iIdx}`,
          title: ri.trim(),
          summary: "",
          experts: [],
          files: [],
          details: [],
        });
        continue;
      }
      if (!ri || typeof ri !== "object") continue;
      const io = ri as Record<string, unknown>;
      const iTitle =
        typeof io.title === "string"
          ? io.title.trim()
          : typeof io.name === "string"
            ? io.name.trim()
            : typeof io.label === "string"
              ? io.label.trim()
              : "";
      const iSummary =
        typeof io.summary === "string"
          ? io.summary.trim()
          : typeof io.description === "string"
            ? io.description.trim()
            : "";
      if (!iTitle && !iSummary) continue;
      const before =
        typeof io.before === "string" && io.before.trim()
          ? io.before.trim()
          : typeof io.problem === "string" && io.problem.trim()
            ? io.problem.trim()
            : typeof io.current === "string" && io.current.trim()
              ? io.current.trim()
              : undefined;
      const after =
        typeof io.after === "string" && io.after.trim()
          ? io.after.trim()
          : typeof io.fix === "string" && io.fix.trim()
            ? io.fix.trim()
            : typeof io.solution === "string" && io.solution.trim()
              ? io.solution.trim()
              : undefined;
      const impact =
        typeof io.impact === "string" && io.impact.trim()
          ? io.impact.trim()
          : typeof io.outcome === "string" && io.outcome.trim()
            ? io.outcome.trim()
            : undefined;
      const details = Array.isArray(io.details)
        ? io.details.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim())
        : Array.isArray(io.bullets)
          ? io.bullets.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim())
          : [];

      items.push({
        id: typeof io.id === "string" && io.id.trim() ? io.id.trim() : `item-${gIdx}-${iIdx}`,
        title: iTitle || iSummary.slice(0, 80),
        summary: iTitle ? iSummary : "",
        status: normalizeStatus(io.status),
        impact,
        experts: normalizeExpertSlugs(io.experts ?? io.owners ?? io.expert),
        files: normalizeFileRefs(io.files),
        before,
        after,
        details,
      });
    }

    if (items.length === 0) continue;
    groups.push({
      id: typeof go.id === "string" && go.id.trim() ? go.id.trim() : `group-${gIdx + 1}`,
      priority,
      title: gTitle,
      summary: gSummary,
      tone,
      experts: normalizeExpertSlugs(go.experts ?? go.owners),
      items,
    });
  }

  if (groups.length === 0 && flow.length === 0) return null;

  return {
    id,
    title,
    subtitle,
    kind,
    source: "explicit",
    metrics,
    flow,
    groups,
  };
}

// --- Auto-Transformer for dense Markdown roadmaps, plans, and multi-expert audits ---

const DISPATCH_LINE_RX =
  /^(?:(?:I have dispatched|Consulting)\s+the\s+.*specialists?.*|Received\s+(?:the\s+)?audits?\s+from\s+.*waiting\s+on.*|`?@[a-z0-9_-]+`?\s+has\s+(?:also\s+)?reported\s+back[;,].*waiting\s+on.*)$/i;

function extractDispatchNotes(text: string, isStreaming: boolean): {
  cleaned: string;
  notes: string[];
} {
  if (isStreaming) return { cleaned: text, notes: [] };
  const paragraphs = text.split(/\n{2,}/);
  const notes: string[] = [];
  const kept: string[] = [];
  let collectingLeading = true;

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (collectingLeading && trimmed.length < 360 && DISPATCH_LINE_RX.test(trimmed)) {
      notes.push(trimmed);
      continue;
    }
    collectingLeading = false;
    kept.push(para);
  }

  // Only strip dispatch notes if real content remains afterwards
  if (notes.length === 0 || kept.length === 0) {
    return { cleaned: text, notes: [] };
  }
  return { cleaned: kept.join("\n\n").trim(), notes };
}

function extractExpertsFromText(text: string): string[] {
  const found: string[] = [];
  const rx = /`?@([a-z][a-z0-9-]{2,32})`?/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    const slug = m[1].toLowerCase();
    // Skip generic handles like @handle or @you
    if (["handle", "you", "user", "me", "all", "everyone", "here"].includes(slug)) continue;
    if (!found.includes(slug)) found.push(slug);
  }
  return found;
}

function stripTrailingExpertParens(heading: string): { title: string; experts: string[] } {
  const experts = extractExpertsFromText(heading);
  const base = heading.replace(/^\d+\.\s+/, "").replace(/^\*\*|\*\*$/g, "").trim();

  // Handle headings like "`@backend-data` (Backend & Data)" -> "Backend & Data"
  const expertFirst = base.match(/^`?@[a-z][a-z0-9-]{2,32}`?\s*\(([^)]+)\)\s*:?$/i);
  if (expertFirst) {
    return { title: expertFirst[1].trim(), experts };
  }

  const cleaned = base
    .replace(
      /\s*\(\s*(?:`?@[a-z][a-z0-9-]{2,32}`?(?:\s*[+,/&]\s*`?@[a-z][a-z0-9-]{2,32}`?)*)\s*(?:Synthesis|Review|Report)?\s*\)\s*:?\s*$/i,
      ""
    )
    .replace(/:\s*$/, "")
    .trim();
  return { title: cleaned || base, experts };
}

function extractFilesFromMarkdown(text: string): VisualFileRef[] {
  const files: VisualFileRef[] = [];
  const seen = new Set<string>();
  const add = (label: string, filePath: string) => {
    const cleanPath = filePath.replace(/^file:\/\//, "").trim();
    const cleanLabel = label.trim() || shortFileLabel(cleanPath);
    if (!cleanLabel || !cleanPath) return;
    const key = cleanLabel.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    files.push({ label: cleanLabel, path: cleanPath });
  };

  // 1. Markdown file:// links: [src/main.tsx](file:///Users/.../src/main.tsx#L10-L20)
  const fileLinkRx = /\[([^\]]+)\]\((file:\/\/[^\s)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = fileLinkRx.exec(text)) !== null) {
    add(m[1], m[2]);
  }

  // 2. Inline code paths like `src/main.tsx`, `server/draft.ts`, `scripts/service.mjs`, `package.json`
  const codeFileRx =
    /`((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.(?:tsx?|jsx?|mjs|cjs|json|css|scss|html|swift|py|go|rs|sql|md|yml|yaml|plist|sh)|(?:package|tsconfig)\.json)`/g;
  while ((m = codeFileRx.exec(text)) !== null) {
    add(shortFileLabel(m[1]), m[1]);
  }

  return files;
}

function makePlainSummary(raw: string, maxLen = 190): string {
  let s = raw
    // Replace markdown file links with nothing if inside parens, or short name
    .replace(/\(\s*(?:\[[^\]]+\]\(file:\/\/[^)]+\)|`[^`]+\.[a-z0-9]+`)(?:\s*,\s*(?:\[[^\]]+\]\(file:\/\/[^)]+\)|`[^`]+\.[a-z0-9]+`))*\s*\)/gi, "")
    .replace(/\[([^\]]+)\]\(file:\/\/[^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .trim();

  if (s.length <= maxLen) return s;
  // Cut cleanly at first sentence end if reasonable
  const sentenceEnd = s.search(/[.!?]\s/);
  if (sentenceEnd >= 55 && sentenceEnd <= maxLen) {
    return s.slice(0, sentenceEnd + 1);
  }
  const cut = s.slice(0, maxLen).replace(/\s+\S*$/, "").trim();
  return `${cut}...`;
}

function parsePriorityBadge(heading: string): { priority?: string; title: string; subtitle?: string } {
  const clean = heading.replace(/^\*\*|\*\*$/g, "").trim();

  // P0: Fix First (Data Loss, Crashes...)
  const pMatch = clean.match(/^(P[0-3])\s*[:\-]\s*(.+)$/i);
  if (pMatch) {
    const priority = pMatch[1].toUpperCase();
    const rest = pMatch[2].trim();
    const paren = rest.match(/^(.+?)\s*\(([^()]{6,})\)\s*$/);
    if (paren) {
      return { priority, title: paren[1].trim(), subtitle: paren[2].trim() };
    }
    return { priority, title: rest };
  }

  // Phase 1: ..., Wave 1: ..., Step 1: ...
  const phaseMatch = clean.match(/^((?:Phase|Wave|Step|Stage|Track)\s*\d+)\s*[:\-]\s*(.+)$/i);
  if (phaseMatch) {
    return { priority: phaseMatch[1], title: phaseMatch[2].trim() };
  }

  // Expert heading: `@backend-data` (Backend & Data)
  const expertHead = clean.match(/^`?@([a-z0-9-]+)`?\s*(?:\(([^)]+)\))?$/i);
  if (expertHead) {
    return {
      priority: `@${expertHead[1]}`,
      title: expertHead[2]?.trim() || expertHead[1],
    };
  }

  return { title: clean };
}

interface RawBullet {
  text: string;
  children: string[];
}

function parseSectionBullets(body: string): { bullets: RawBullet[]; prose: string[] } {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const bullets: RawBullet[] = [];
  const prose: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^---+$/.test(trimmed)) continue;

    // Indented sub-bullet (2+ spaces before - or *)
    const subMatch = line.match(/^\s{2,}[-*+]\s+(.+)$/);
    if (subMatch && bullets.length > 0) {
      bullets[bullets.length - 1].children.push(subMatch[1].trim());
      continue;
    }

    // Top-level bullet or ordered list item
    const topMatch = line.match(/^\s*(?:[-*+]|\d+\.)\s+(.+)$/);
    if (topMatch) {
      bullets.push({ text: topMatch[1].trim(), children: [] });
      continue;
    }

    if (bullets.length > 0 && /^\s{2,}\S/.test(line)) {
      bullets[bullets.length - 1].text += ` ${trimmed}`;
    } else {
      prose.push(trimmed);
    }
  }

  return { bullets, prose };
}

function buildItemFromSubSection(
  rawHeading: string,
  body: string,
  id: string,
  inheritedExperts: string[]
): VisualBriefItem {
  const { title, experts: headExperts } = stripTrailingExpertParens(rawHeading);
  const { bullets, prose } = parseSectionBullets(body);
  const files = extractFilesFromMarkdown(body);
  const bodyExperts = extractExpertsFromText(body);
  const experts = Array.from(
    new Set([...headExperts, ...inheritedExperts, ...(headExperts.length === 0 ? bodyExperts.slice(0, 2) : [])])
  );

  let before: string | undefined;
  let after: string | undefined;
  const details: string[] = [];

  for (const b of bullets) {
    const labelMatch = b.text.match(/^\*\*([^*:]+):?\*\*:?\s*(.*)$/);
    const label = labelMatch ? labelMatch[1].trim().toLowerCase() : "";
    const rest = labelMatch ? labelMatch[2].trim() : b.text;

    if (/^(?:what is broken|what's broken|broken|problem|issue|current|before|risk|why it matters)$/.test(label)) {
      const combined = rest ? [rest, ...b.children] : b.children;
      if (combined.length > 0) {
        before = makePlainSummary(combined[0], 170);
      }
      for (const c of combined) {
        details.push(c);
      }
      continue;
    }

    if (/^(?:fix|solution|after|change|upgrade|how to fix|remediation|recommendation|recommended fix)$/.test(label)) {
      const combined = rest ? [rest, ...b.children] : b.children;
      if (combined.length > 0) {
        after = makePlainSummary(combined.join(" "), 185);
      }
      for (const c of combined) {
        details.push(`**Fix:** ${c}`);
      }
      continue;
    }

    details.push(b.text);
    for (const c of b.children) {
      details.push(c);
    }
  }

  let summary = "";
  if (prose.length > 0) {
    summary = makePlainSummary(prose[0], 190);
  } else if (before && after) {
    // Comparison strip already speaks visually; keep summary concise if extra details exist
    summary = "";
  } else if (bullets.length > 0) {
    // Combine top 2-3 bold bullet labels into a crisp scan-ready overview
    const labels: string[] = [];
    for (const b of bullets) {
      const lm = b.text.match(/^\*\*([^*:]+?):?\*\*/);
      if (lm) {
        const cleanLabel = lm[1].replace(/`([^`]+)`/g, "$1").trim();
        if (cleanLabel) labels.push(cleanLabel);
      }
    }
    if (labels.length >= 2) {
      const shown = labels.slice(0, 3).join(" · ");
      const extra = labels.length > 3 ? ` +${labels.length - 3} more` : "";
      summary = `${shown}${extra}`;
    } else {
      summary = makePlainSummary(bullets[0].text, 185);
    }
  }

  return {
    id,
    title,
    summary,
    status: "planned",
    experts,
    files: files.slice(0, 8),
    before,
    after,
    details,
  };
}

function buildItemsFromBullets(
  body: string,
  groupPrefix: string,
  inheritedExperts: string[]
): VisualBriefItem[] {
  const { bullets } = parseSectionBullets(body);
  const items: VisualBriefItem[] = [];

  for (let i = 0; i < bullets.length; i++) {
    const b = bullets[i];
    const files = extractFilesFromMarkdown([b.text, ...b.children].join("\n"));
    const boldLead = b.text.match(/^\*\*([^*:]+?)\*\*\s*(?:\([^)]{1,140}\))?\s*[:\-]\s*(.+)$/);
    const plainBold = !boldLead ? b.text.match(/^\*\*([^*]+?)\*\*\s*(.*)$/) : null;

    let itemTitle = "";
    let restText = "";
    if (boldLead) {
      itemTitle = boldLead[1].trim();
      restText = boldLead[2].trim();
    } else if (plainBold) {
      itemTitle = plainBold[1].trim();
      restText = plainBold[2].trim();
    } else {
      itemTitle = makePlainSummary(b.text, 78);
      restText = b.text.length > 78 ? b.text : "";
    }

    const { title: cleanTitle, experts: titleExperts } = stripTrailingExpertParens(itemTitle);
    const experts = Array.from(new Set([...titleExperts, ...inheritedExperts]));

    const details = b.children.length > 0 ? b.children : restText.length > 150 ? [b.text] : [];
    const summary =
      b.children.length > 0
        ? makePlainSummary(restText || b.children[0], 175)
        : restText
          ? makePlainSummary(restText, 185)
          : "";

    items.push({
      id: `${groupPrefix}-b-${i}`,
      title: cleanTitle,
      summary,
      status: "planned",
      experts,
      files: files.slice(0, 6),
      details,
    });
  }

  return items;
}

const WAVE_HEADING_RX =
  /^(?:suggested\s+)?(?:execution\s+(?:waves?|plan|order)|rollout\s+plan|next\s+steps|timeline|phases?|delivery\s+order)\b/i;

const STRUCTURED_HEADING_RX =
  /^(?:P[0-3]\b|Phase\s*\d+|Wave\s*\d+|Step\s*\d+|Priority\s*\d+|Prioritized\s+Roadmap|Roadmap|Specialist\s+Findings|Critical|High[- ]Value|Must[- ]Fix|Quick\s+Wins|What(?:'s|\s+is)\s+(?:Done|Next|Happening|Broken|Changed)|Next\s+Steps|Action\s+Plan|Execution\s+Plan|Key\s+Findings|Recommendations|Improvements|Summary\s+of\s+Changes)/i;

function autoTransformMarkdownToVisual(markdown: string): {
  beforeMarkdown: string;
  brief: ParsedVisualBrief;
  afterMarkdown: string;
} | null {
  const trimmed = markdown.trim();
  if (trimmed.length < 650) return null;

  // Skip if mostly code blocks
  const codeBlockChars = (trimmed.match(/```[\s\S]*?```/g) ?? []).reduce(
    (sum, blk) => sum + blk.length,
    0
  );
  if (codeBlockChars > trimmed.length * 0.45) return null;

  const lines = trimmed.replace(/\r\n/g, "\n").split("\n");

  // Locate headings (ignoring headings inside code fences)
  interface HeadingPos {
    lineIdx: number;
    level: number;
    text: string;
  }
  const headings: HeadingPos[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s{0,3}(?:```|~~~)/.test(l)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const hm = l.match(/^\s{0,3}(#{2,4})\s+(.+?)\s*#*$/);
    if (hm) {
      headings.push({ lineIdx: i, level: hm[1].length, text: hm[2].trim() });
    }
  }

  if (headings.length < 2) return null;

  // Decide the primary group heading level:
  // If we have >= 2 H2 headings that look structured (P0/P1/P2, etc.), group by H2 and treat H3 as cards.
  // Else if we have >= 2 H3 headings (like Prioritized Roadmap + Specialist Findings, or numbered 1..N items), group by H3.
  const h2s = headings.filter((h) => h.level === 2);
  const h3s = headings.filter((h) => h.level === 3);

  const structuredH2s = h2s.filter(
    (h) => STRUCTURED_HEADING_RX.test(h.text) || WAVE_HEADING_RX.test(h.text) || /`?@[a-z0-9-]+`?/.test(h.text)
  );
  const structuredH3s = h3s.filter(
    (h) =>
      STRUCTURED_HEADING_RX.test(h.text) ||
      WAVE_HEADING_RX.test(h.text) ||
      /^\d+\.\s+/.test(h.text) ||
      /`?@[a-z0-9-]+`?/.test(h.text)
  );

  let groupLevel: number;
  let firstStructuredIdx: number;

  if (structuredH2s.length >= 2) {
    groupLevel = 2;
    firstStructuredIdx = structuredH2s[0].lineIdx;
  } else if (structuredH3s.length >= 2) {
    groupLevel = 3;
    firstStructuredIdx = structuredH3s[0].lineIdx;
  } else {
    return null;
  }

  // Pull leading intro text before first structured heading (skip trailing --- divider)
  let beforeEnd = firstStructuredIdx;
  while (beforeEnd > 0 && (lines[beforeEnd - 1].trim() === "" || /^---+$/.test(lines[beforeEnd - 1].trim()))) {
    beforeEnd--;
  }
  const beforeMarkdown = lines.slice(0, beforeEnd).join("\n").trim();

  // Check if there is a trailing conversational prompt/question after a final horizontal rule
  let structuredEnd = lines.length;
  for (let i = lines.length - 1; i > firstStructuredIdx; i--) {
    if (/^---+$/.test(lines[i].trim())) {
      const tail = lines.slice(i + 1).join("\n").trim();
      if (tail && tail.length < 360 && !/^#{1,4}\s/.test(tail) && !/^[-*+]\s/.test(tail)) {
        structuredEnd = i;
      }
      break;
    }
  }
  const afterMarkdown =
    structuredEnd < lines.length
      ? lines.slice(structuredEnd + 1).join("\n").trim()
      : "";
  const rawVisualSlice = lines.slice(firstStructuredIdx, structuredEnd).join("\n").trim();

  // Slice into top-level sections at `groupLevel` (or also catch H3 wave headings at the end when groupLevel === 2)
  const relevantHeadings = headings.filter(
    (h) => h.lineIdx >= firstStructuredIdx && h.lineIdx < structuredEnd
  );

  const groups: VisualBriefGroup[] = [];
  const flow: VisualFlowStep[] = [];

  // Partition relevantHeadings into top groups (level === groupLevel, OR wave heading right after a ---)
  const topBlocks: Array<{ heading: HeadingPos; endLine: number; subHeadings: HeadingPos[] }> = [];
  for (let i = 0; i < relevantHeadings.length; i++) {
    const h = relevantHeadings[i];
    const isTop =
      h.level === groupLevel ||
      (h.level === groupLevel + 1 && WAVE_HEADING_RX.test(h.text));
    if (isTop) {
      topBlocks.push({ heading: h, endLine: structuredEnd, subHeadings: [] });
    } else if (h.level > groupLevel && topBlocks.length > 0) {
      topBlocks[topBlocks.length - 1].subHeadings.push(h);
    }
  }
  for (let i = 0; i < topBlocks.length; i++) {
    if (i + 1 < topBlocks.length) {
      topBlocks[i].endLine = topBlocks[i + 1].heading.lineIdx;
    }
  }

  for (let bIdx = 0; bIdx < topBlocks.length; bIdx++) {
    const blk = topBlocks[bIdx];
    const rawHeadingText = blk.heading.text;

    // Is this a wave / execution order section? Convert straight into horizontal flow steps!
    if (WAVE_HEADING_RX.test(rawHeadingText)) {
      const body = lines.slice(blk.heading.lineIdx + 1, blk.endLine).join("\n");
      const { bullets } = parseSectionBullets(body);
      for (let wIdx = 0; wIdx < bullets.length; wIdx++) {
        const b = bullets[wIdx];
        const m = b.text.match(/^\*\*([^*:]+?):?\*\*:?\s*(.*)$/);
        const label = m ? m[1].trim() : makePlainSummary(b.text, 44);
        const detail = m ? makePlainSummary(m[2], 95) : undefined;
        flow.push({
          id: `wave-${wIdx + 1}`,
          label,
          detail,
          status: wIdx === 0 ? "in_progress" : "planned",
          experts: extractExpertsFromText(b.text),
        });
      }
      continue;
    }

    const { title: strippedHead, experts: groupExperts } = stripTrailingExpertParens(rawHeadingText);
    const { priority, title: groupTitle, subtitle: groupSubtitle } = parsePriorityBadge(strippedHead);
    const tone = cleanPriorityTone(priority, groupTitle);
    const groupId = `auto-g-${bIdx + 1}`;

    const items: VisualBriefItem[] = [];
    if (blk.subHeadings.length > 0) {
      for (let sIdx = 0; sIdx < blk.subHeadings.length; sIdx++) {
        const sub = blk.subHeadings[sIdx];
        const subEnd =
          sIdx + 1 < blk.subHeadings.length ? blk.subHeadings[sIdx + 1].lineIdx : blk.endLine;
        const subBody = lines.slice(sub.lineIdx + 1, subEnd).join("\n");
        items.push(
          buildItemFromSubSection(sub.text, subBody, `${groupId}-s-${sIdx}`, groupExperts)
        );
      }
    } else {
      const body = lines.slice(blk.heading.lineIdx + 1, blk.endLine).join("\n");
      items.push(...buildItemsFromBullets(body, groupId, groupExperts));
    }

    if (items.length > 0) {
      groups.push({
        id: groupId,
        priority,
        title: groupTitle,
        summary: groupSubtitle,
        tone,
        experts: groupExperts,
        items,
      });
    }
  }

  const totalItems = groups.reduce((acc, g) => acc + g.items.length, 0);
  if (groups.length === 0 || totalItems < 3) return null;

  // Auto-derive concise metrics strip
  const metrics: VisualMetric[] = [];
  const allExperts = new Set<string>();
  for (const g of groups) {
    for (const e of g.experts ?? []) allExperts.add(e);
    for (const it of g.items) {
      for (const e of it.experts) allExperts.add(e);
    }
    if (g.priority && /^P[0-3]$/i.test(g.priority)) {
      metrics.push({
        label: g.priority.toUpperCase(),
        value: `${g.items.length} ${g.items.length === 1 ? "item" : "items"}`,
        tone: g.tone,
      });
    }
  }
  if (metrics.length === 0) {
    metrics.push({ label: "Tracks", value: String(groups.length), tone: "accent" });
    metrics.push({ label: "Actions", value: String(totalItems), tone: "neutral" });
  }
  if (allExperts.size > 0) {
    metrics.push({
      label: allExperts.size === 1 ? "Expert" : "Experts",
      value: String(allExperts.size),
      tone: "success",
    });
  }

  // Auto-derive flow pipeline from groups if no explicit execution waves section was found
  if (flow.length === 0 && groups.length >= 2 && groups.length <= 5) {
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      flow.push({
        id: `auto-flow-${i + 1}`,
        label: g.priority ? `${g.priority}: ${g.title}` : g.title,
        detail: `${g.items.length} ${g.items.length === 1 ? "change" : "changes"}`,
        status: i === 0 ? "in_progress" : "planned",
        targetGroupId: g.id,
      });
    }
  }

  const briefTitle =
    groups.some((g) => g.priority && /^P[0-3]$/i.test(g.priority))
      ? "Prioritized Action Plan"
      : "Visual Breakdown";
  const briefSubtitle =
    flow.length > 0
      ? `${totalItems} items organized across ${groups.length} tracks. Click any card to inspect technical details and files.`
      : `${totalItems} items organized for quick scanning. Click any card for file paths and details.`;

  return {
    beforeMarkdown,
    brief: {
      id: "auto-visual-0",
      title: briefTitle,
      subtitle: briefSubtitle,
      kind: groups.some((g) => g.priority && /^P[0-3]$/i.test(g.priority)) ? "plan" : "audit",
      source: "auto",
      rawMarkdown: rawVisualSlice,
      metrics,
      flow,
      groups,
    },
    afterMarkdown,
  };
}

function formatBriefAsReadableMarkdown(brief: ParsedVisualBrief): string {
  const lines: string[] = [];
  if (brief.title) lines.push(`## ${brief.title}`);
  if (brief.subtitle) lines.push("", brief.subtitle);
  if (brief.flow.length > 0) {
    lines.push("", "### Execution Flow");
    brief.flow.forEach((step, idx) => {
      lines.push(`${idx + 1}. **${step.label}**${step.detail ? `: ${step.detail}` : ""}`);
    });
  }
  for (const group of brief.groups) {
    lines.push(
      "",
      `### ${group.priority ? `${group.priority}: ` : ""}${group.title}${group.summary ? ` (${group.summary})` : ""}`
    );
    group.items.forEach((item, idx) => {
      const statusTag = item.status ? ` [${item.status}]` : "";
      lines.push(`${idx + 1}. **${item.title}**${statusTag}`);
      if (item.summary) lines.push(`   - ${item.summary}`);
      if (item.before) lines.push(`   - Before: ${item.before}`);
      if (item.after) lines.push(`   - After: ${item.after}`);
      if (item.details.length > 0) {
        for (const d of item.details) lines.push(`   - ${d}`);
      }
      if (item.files.length > 0) {
        lines.push(`   - Files: ${item.files.map((f) => `\`${f.path || f.label}\``).join(", ")}`);
      }
    });
  }
  return lines.join("\n").trim();
}

export function extractVisualBriefs(
  content: string,
  isStreaming = false
): ExtractedVisualContentResult {
  const raw = content || "";
  const { cleaned: withoutDispatch, notes: dispatchNotes } = extractDispatchNotes(raw, isStreaming);

  // 1. Check for explicit ```bldy-visual / bldy-plan / bldy-roadmap / bldy-flow / bldy-status blocks
  const closedFenceRx =
    /```(?:bldy-visual|bldy-plan|bldy-roadmap|bldy-flow|bldy-status|bldy-summary)\s*\r?\n([\s\S]*?)```/gi;
  const segments: MessageRenderSegment[] = [];
  let hasPendingVisualBlock = false;
  let explicitCount = 0;

  let working = withoutDispatch;
  if (isStreaming) {
    const unclosedRx =
      /```(?:bldy-visual|bldy-plan|bldy-roadmap|bldy-flow|bldy-status|bldy-summary)\b[\s\S]*$/i;
    // Only treat as unclosed if it wasn't matched as closed
    const withoutClosed = working.replace(closedFenceRx, "");
    if (unclosedRx.test(withoutClosed)) {
      hasPendingVisualBlock = true;
      const lastStart = working.search(
        /```(?:bldy-visual|bldy-plan|bldy-roadmap|bldy-flow|bldy-status|bldy-summary)\b(?![\s\S]*```)/i
      );
      if (lastStart !== -1) {
        working = working.slice(0, lastStart);
      }
    }
  }

  let lastIdx = 0;
  let match: RegExpExecArray | null;
  closedFenceRx.lastIndex = 0;
  while ((match = closedFenceRx.exec(working)) !== null) {
    const before = working.slice(lastIdx, match.index).trim();
    if (before) segments.push({ type: "markdown", content: before });

    const brief = normalizeExplicitBrief(match[1].trim(), `explicit-visual-${explicitCount}`);
    if (brief) {
      brief.rawMarkdown = formatBriefAsReadableMarkdown(brief);
      segments.push({ type: "visual", brief });
      explicitCount++;
    } else {
      segments.push({ type: "markdown", content: match[0] });
    }
    lastIdx = closedFenceRx.lastIndex;
  }

  const tail = working.slice(lastIdx).trim();
  if (tail) segments.push({ type: "markdown", content: tail });

  // 2. If explicit visual brief(s) exist or message is still streaming, return as-is
  if (explicitCount > 0 || hasPendingVisualBlock || isStreaming) {
    return {
      segments,
      hasPendingVisualBlock,
      dispatchNotes,
      hasVisualBrief: explicitCount > 0,
    };
  }

  // 3. Auto-upgrade dense structured markdown roadmaps/audits into a visual board
  const auto = autoTransformMarkdownToVisual(working);
  if (auto) {
    const out: MessageRenderSegment[] = [];
    if (auto.beforeMarkdown) out.push({ type: "markdown", content: auto.beforeMarkdown });
    out.push({ type: "visual", brief: auto.brief });
    if (auto.afterMarkdown) out.push({ type: "markdown", content: auto.afterMarkdown });
    return {
      segments: out,
      hasPendingVisualBlock: false,
      dispatchNotes,
      hasVisualBrief: true,
    };
  }

  return {
    segments: working.trim() ? [{ type: "markdown", content: working.trim() }] : [],
    hasPendingVisualBlock: false,
    dispatchNotes,
    hasVisualBrief: false,
  };
}
