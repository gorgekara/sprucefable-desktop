import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  MessagesSquare,
  Radio,
  Sparkles,
} from "lucide-react";
import type {
  ExpertCategory,
  ExpertCharacterId,
  ExpertConsultationItem,
  ExpertRole,
  ExpertSummary,
  TeamOrchestration,
  ToolCallRecord,
} from "@shared/types";
import { MarkdownContent, safeCopyText } from "../lib/markdown";
import { ExpertCharacter } from "./ExpertCharacter";

export interface UnifiedExpertDispatch {
  id: string;
  slug: string;
  name: string;
  field: string;
  color: string;
  avatar?: ExpertCharacterId;
  category?: ExpertCategory;
  role: ExpertRole;
  source: "subagent" | "consultation" | "both";
  status: "running" | "done" | "failed";
  modeLabel: string;
  missionSummary: string;
  fullPrompt?: string;
  outputPreview?: string;
  consultation?: ExpertConsultationItem;
  assignedTask?: string;
  roleTitle?: string;
  agentType?: string;
  durationLabel?: string;
  isMatchedExpert: boolean;
}

export interface ExtractedExpertDispatches {
  dispatches: UnifiedExpertDispatch[];
  consumedToolCallIds: Set<string>;
  matchedExpertSlugs: string[];
}

const FALLBACK_PALETTE = [
  "#6366F1",
  "#10B981",
  "#EC4899",
  "#38BDF8",
  "#F59E0B",
  "#EF4444",
  "#8B5CF6",
];

function inferFallbackAvatar(text: string): {
  avatar: ExpertCharacterId;
  category: ExpertCategory;
  color: string;
} {
  const hay = text.toLowerCase();
  if (/secur|privac|auth|vuln|threat|pentest/.test(hay)) {
    return { avatar: "sentinel", category: "security", color: "#EF4444" };
  }
  if (/ui|ux|design|visual|layout|ergonom|aesthetic/.test(hay)) {
    return { avatar: "muse", category: "design", color: "#EC4899" };
  }
  if (/backend|data|sql|server|api|database|storage|pipeline/.test(hay)) {
    return { avatar: "vault", category: "backend", color: "#10B981" };
  }
  if (/frontend|web|react|css|browser|dom|component/.test(hay)) {
    return { avatar: "pixel", category: "web", color: "#38BDF8" };
  }
  if (/mobile|ios|android|swift|flutter/.test(hay)) {
    return { avatar: "pocket", category: "mobile", color: "#8B5CF6" };
  }
  if (/desktop|macos|electron|native/.test(hay)) {
    return { avatar: "macbot", category: "desktop", color: "#6366F1" };
  }
  if (/qa|test|playwright|verif|bug|audit/.test(hay)) {
    return { avatar: "scout", category: "qa", color: "#F59E0B" };
  }
  if (/perf|speed|latency|optim/.test(hay)) {
    return { avatar: "bolt", category: "performance", color: "#EAB308" };
  }
  if (/ai|llm|agent|model|prompt/.test(hay)) {
    return { avatar: "nova", category: "ai", color: "#A855F7" };
  }
  if (/manager|lead|orchestrat|architect/.test(hay)) {
    return { avatar: "captain", category: "management", color: "#6E73FF" };
  }
  let hash = 0;
  for (let i = 0; i < hay.length; i++) hash = (hash * 31 + hay.charCodeAt(i)) >>> 0;
  return {
    avatar: "astro",
    category: "general",
    color: FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length],
  };
}

function isSubagentToolCall(tc: ToolCallRecord): boolean {
  const name = (tc.name || "").toLowerCase();
  const title = (tc.title || "").toLowerCase();
  if (
    name === "invoke_subagent" ||
    name === "dispatch_agent" ||
    name === "spawn_agent" ||
    name === "subagent" ||
    title.includes("invoke_subagent") ||
    title.includes("dispatch_agent") ||
    title.includes("spawn_agent")
  ) {
    return true;
  }
  // Also recognize generic agent/task delegation calls that specify Role + Prompt
  if (
    (name === "task" || name === "agent" || name === "delegate") &&
    tc.rawInput &&
    typeof tc.rawInput === "object" &&
    ("Role" in (tc.rawInput as Record<string, unknown>) ||
      "role" in (tc.rawInput as Record<string, unknown>) ||
      "Prompt" in (tc.rawInput as Record<string, unknown>) ||
      "prompt" in (tc.rawInput as Record<string, unknown>))
  ) {
    return true;
  }
  return false;
}

function extractSubagentFields(tc: ToolCallRecord): {
  roleText: string;
  promptText: string;
  typeName: string;
} {
  const raw =
    tc.rawInput && typeof tc.rawInput === "object"
      ? (tc.rawInput as Record<string, unknown>)
      : null;
  const roleText = String(
    raw?.Role ?? raw?.role ?? raw?.name ?? raw?.Name ?? raw?.agent ?? ""
  ).trim();
  const promptText = String(
    raw?.Prompt ?? raw?.prompt ?? raw?.task ?? raw?.Task ?? raw?.instructions ?? ""
  ).trim();
  const typeName = String(raw?.TypeName ?? raw?.typeName ?? raw?.type ?? "").trim();
  return { roleText, promptText, typeName };
}

function matchExpertForSubagent(
  roleText: string,
  promptText: string,
  experts: ExpertSummary[]
): ExpertSummary | null {
  if (experts.length === 0) return null;

  // 1. Direct @slug mention inside prompt or role (highest confidence)
  const mentionMatches = [...`${roleText}\n${promptText}`.matchAll(/@([a-z0-9][a-z0-9-_]*)/gi)];
  for (const m of mentionMatches) {
    const slug = m[1].toLowerCase();
    const found = experts.find((e) => e.slug.toLowerCase() === slug);
    if (found) return found;
  }

  // 2. Match exact whole tokens of expert slug or name against roleText first, then opening line of prompt
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const roleNorm = norm(roleText);
  const firstLineNorm = norm(promptText.split("\n")[0] ?? "");
  const roleTokens = new Set(roleNorm.split(" ").filter(Boolean));
  const firstLineTokens = new Set(firstLineNorm.split(" ").filter(Boolean));
  const hasPhrase = (hay: string, phrase: string) =>
    Boolean(hay && phrase && ` ${hay} `.includes(` ${phrase} `));

  let best: { expert: ExpertSummary; score: number } | null = null;
  for (const ex of experts) {
    const slugPhrase = norm(ex.slug);
    const slugWords = slugPhrase.split(" ").filter(Boolean);
    const nameWords = norm(ex.name).split(" ").filter((w) => w.length > 2);
    let score = 0;

    if (hasPhrase(roleNorm, slugPhrase)) score += 10;
    if (hasPhrase(firstLineNorm, slugPhrase)) score += 8;
    for (const w of slugWords) {
      if (roleTokens.has(w)) score += 4;
      if (firstLineTokens.has(w)) score += 2;
    }
    for (const w of nameWords) {
      if (roleTokens.has(w)) score += 3;
      if (firstLineTokens.has(w)) score += 1;
    }
    if (score >= 4 && (!best || score > best.score)) {
      best = { expert: ex, score };
    }
  }
  return best?.expert ?? null;
}

function summarizeSubagentMission(promptText: string, roleText: string): string {
  const lines = promptText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Skip boilerplate persona intros ("You are acting as the @slug ...") to show the actual mission
  const substantive = lines.find(
    (line) =>
      !/^you are (acting as|the|an?)\b/i.test(line) &&
      !/^return the top\b/i.test(line) &&
      !/^never use em dashes/i.test(line) &&
      line.length > 18
  );

  let chosen = substantive ?? lines[0] ?? roleText ?? "Investigating task in parallel";
  chosen = chosen
    .replace(/^you are acting as (?:the )?@[a-z0-9-_]+(?:\s*\([^)]+\))?\s*(?:specialist\s*)?/i, "")
    .replace(/^reviewing\s+/i, "Reviewing ")
    .replace(/\s+/g, " ")
    .trim();

  if (chosen.length > 135) {
    chosen = `${chosen.slice(0, 132).replace(/[,\s;:-]+$/, "")}...`;
  }
  return chosen || roleText || "Investigating task in parallel";
}

export function extractExpertDispatches(
  toolCalls: ToolCallRecord[],
  consultations: ExpertConsultationItem[],
  orchestration: TeamOrchestration | null,
  experts: ExpertSummary[]
): ExtractedExpertDispatches {
  const expertBySlug = new Map<string, ExpertSummary>();
  for (const ex of experts) expertBySlug.set(ex.slug, ex);

  const assignmentBySlug = new Map<string, string>();
  for (const a of orchestration?.assignments ?? []) {
    assignmentBySlug.set(a.expertSlug, a.task);
  }

  const consumedToolCallIds = new Set<string>();
  const dispatchBySlug = new Map<string, UnifiedExpertDispatch>();
  const orderedIds: string[] = [];

  // 1. Seed native Bldy consultations
  for (const c of consultations) {
    const live = expertBySlug.get(c.slug);
    const assignedTask = c.assignedTask || assignmentBySlug.get(c.slug);
    const missionSummary =
      assignedTask ||
      c.reason ||
      (c.brief ? c.brief.split(/\r?\n/).find((l) => l.trim())?.slice(0, 130) : "") ||
      `Grounded ${c.field || "specialist"} brief`;

    const item: UnifiedExpertDispatch = {
      id: `consult:${c.slug}`,
      slug: c.slug,
      name: live?.name ?? c.name,
      field: live?.field ?? c.field,
      color: live?.color ?? c.color,
      avatar: live?.avatar,
      category: live?.category,
      role: c.role,
      source: "consultation",
      status: "done",
      modeLabel: c.mode === "deep_panel" ? "Deep panel" : "Grounded",
      missionSummary,
      consultation: c,
      assignedTask,
      durationLabel:
        c.mode === "deep_panel"
          ? `${(c.durationMs / 1000).toFixed(1)}s`
          : `${c.durationMs}ms`,
      isMatchedExpert: Boolean(live),
    };
    dispatchBySlug.set(c.slug, item);
    orderedIds.push(c.slug);
  }

  // 2. Extract and match invoke_subagent / specialist dispatches
  let syntheticIdx = 0;
  for (const tc of toolCalls) {
    if (!isSubagentToolCall(tc)) continue;
    consumedToolCallIds.add(tc.toolCallId);

    const { roleText, promptText, typeName } = extractSubagentFields(tc);
    const matched = matchExpertForSubagent(roleText, promptText, experts);

    const status: "running" | "done" | "failed" =
      tc.status === "failed" || (typeof tc.exitCode === "number" && tc.exitCode !== 0)
        ? "failed"
        : tc.status === "in_progress" || tc.status === "pending"
          ? "running"
          : "done";

    const missionSummary = summarizeSubagentMission(promptText, roleText);
    const agentBadge = typeName
      ? `${typeName.charAt(0).toUpperCase()}${typeName.slice(1)}`
      : "Subagent";

    const rawOutFallback =
      typeof tc.rawOutput === "string"
        ? tc.rawOutput
        : tc.rawOutput !== undefined && tc.rawOutput !== null
          ? JSON.stringify(tc.rawOutput, null, 2)
          : undefined;
    const outputPreview = tc.outputText || rawOutFallback;

    if (matched) {
      const existing = dispatchBySlug.get(matched.slug);
      if (existing && existing.source === "consultation") {
        // Merge the first subagent dispatch for this slug onto its grounded consultation card
        existing.source = "both";
        existing.status = status;
        existing.fullPrompt = promptText || existing.fullPrompt;
        existing.outputPreview = outputPreview || existing.outputPreview;
        existing.roleTitle = roleText || existing.roleTitle;
        existing.agentType = agentBadge;
        if (!existing.assignedTask && missionSummary) {
          existing.missionSummary = missionSummary;
        }
      } else {
        // Keep parallel subagents matching the same expert as distinct cards so none are overwritten
        const parallelCount = existing
          ? orderedIds.filter((id) => id === matched.slug || id.startsWith(`${matched.slug}::`)).length
          : 0;
        const dispatchKey = existing ? `${matched.slug}::${tc.toolCallId}` : matched.slug;
        const displayName =
          parallelCount > 0
            ? roleText && roleText.toLowerCase() !== matched.name.toLowerCase()
              ? roleText
              : `${matched.name} #${parallelCount + 1}`
            : matched.name;
        dispatchBySlug.set(dispatchKey, {
          id: `subagent:${tc.toolCallId}`,
          slug: matched.slug,
          name: displayName,
          field: matched.field,
          color: matched.color,
          avatar: matched.avatar,
          category: matched.category,
          role: matched.role,
          source: "subagent",
          status,
          modeLabel: agentBadge,
          missionSummary,
          fullPrompt: promptText || undefined,
          outputPreview,
          roleTitle: roleText || undefined,
          agentType: agentBadge,
          isMatchedExpert: true,
        });
        orderedIds.push(dispatchKey);
      }
    } else {
      syntheticIdx += 1;
      const fallbackSlug =
        (roleText || typeName || `specialist-${syntheticIdx}`)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || `specialist-${syntheticIdx}`;
      const uniqueKey = dispatchBySlug.has(fallbackSlug)
        ? `${fallbackSlug}-${syntheticIdx}`
        : fallbackSlug;
      const inferred = inferFallbackAvatar(`${roleText} ${promptText}`);
      dispatchBySlug.set(uniqueKey, {
        id: `subagent:${tc.toolCallId}`,
        slug: uniqueKey,
        name: roleText || (typeName ? `${agentBadge} Specialist` : `Specialist ${syntheticIdx}`),
        field: typeName ? `${agentBadge} agent` : "Specialist subagent",
        color: inferred.color,
        avatar: inferred.avatar,
        category: inferred.category,
        role: "specialist",
        source: "subagent",
        status,
        modeLabel: agentBadge,
        missionSummary,
        fullPrompt: promptText || undefined,
        outputPreview,
        roleTitle: roleText || undefined,
        agentType: agentBadge,
        isMatchedExpert: false,
      });
      orderedIds.push(uniqueKey);
    }
  }

  const dispatches = orderedIds
    .map((key) => dispatchBySlug.get(key)!)
    .filter(Boolean);
  const matchedExpertSlugs = dispatches
    .filter((d) => d.isMatchedExpert)
    .map((d) => d.slug);

  return { dispatches, consumedToolCallIds, matchedExpertSlugs };
}

interface ExpertInvocationStageProps {
  children?: React.ReactNode;
  orchestration: TeamOrchestration | null;
  dispatches: UnifiedExpertDispatch[];
  experts: ExpertSummary[];
  isMessageStreaming: boolean;
  onOpenForumTopic: (topicId: string) => void;
  onDiscussInForum: (objective: string, participantSlugs: string[]) => void;
}

export const ExpertInvocationStage: React.FC<ExpertInvocationStageProps> = ({
  children,
  orchestration,
  dispatches,
  experts,
  isMessageStreaming,
  onOpenForumTopic,
  onDiscussInForum,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [debating, setDebating] = useState(false);
  const [copiedInspector, setCopiedInspector] = useState(false);

  const expertBySlug = useMemo(() => {
    const map = new Map<string, ExpertSummary>();
    for (const ex of experts) map.set(ex.slug, ex);
    return map;
  }, [experts]);

  const pmExpert = useMemo(() => {
    if (orchestration) {
      return expertBySlug.get(orchestration.managerSlug) ?? null;
    }
    return experts.find((e) => e.role === "manager") ?? null;
  }, [orchestration, expertBySlug, experts]);

  const hasRunningExpert = isMessageStreaming && dispatches.some(d => d.status === "running");
  const doneCount = dispatches.filter((d) => d.status === "done").length;
  const failedCount = dispatches.filter(
    (d) => d.status === "failed" || (!isMessageStreaming && d.status === "running")
  ).length;
  const isLive = isMessageStreaming;

  const selectedDispatch = useMemo(
    () => dispatches.find((d) => d.id === selectedId) ?? null,
    [dispatches, selectedId]
  );

  // Subtle multi-expert top aurora gradient built from the actual invoked experts' colors
  const auroraColors = useMemo(() => {
    const unique = Array.from(new Set(dispatches.map((d) => d.color))).slice(0, 4);
    if (unique.length === 0) return ["#6E73FF", "#38BDF8"];
    if (unique.length === 1) return [unique[0], "#6E73FF"];
    return unique;
  }, [dispatches]);

  const headerTitle = useMemo(() => {
    const count = dispatches.length;
    if (count === 0 && orchestration) {
      return `${orchestration.managerName} coordinated this task`;
    }
    if (count === 1) {
      const solo = dispatches[0];
      return isLive ? `Consulting ${solo.name}` : `Consulted ${solo.name}`;
    }
    return `${count} experts included`;
  }, [dispatches, orchestration, isLive]);

  const forumSlugs = useMemo(
    () => Array.from(new Set(dispatches.filter((d) => d.isMatchedExpert).map((d) => d.slug))),
    [dispatches]
  );

  return (
    <div
      className="relative rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/85 overflow-hidden shadow-xs"
      style={{
        backgroundImage: `linear-gradient(125deg, ${auroraColors[0]}12 0%, transparent 45%, ${
          auroraColors[auroraColors.length - 1]
        }10 100%)`,
      }}
    >
      {/* Mission Header Bar */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          {/* Hub mascot (Project Manager or multi-expert spark node) */}
          {pmExpert || orchestration ? (
            <button
              type="button"
              disabled={!orchestration}
              onClick={() =>
                orchestration &&
                setSelectedId((cur) => (cur === "__pm__" ? null : "__pm__"))
              }
              title={
                orchestration
                  ? "Inspect Project Manager orchestration plan"
                  : pmExpert?.name ?? "Project Manager"
              }
              className={`relative inline-flex items-center justify-center rounded-lg shrink-0 ${
                orchestration ? "cursor-pointer hover:scale-105 transition-transform" : "cursor-default"
              }`}
            >
              <ExpertCharacter
                slug={orchestration?.managerSlug ?? pmExpert?.slug ?? "project-manager"}
                color={pmExpert?.color ?? orchestration?.managerColor ?? "#6E73FF"}
                avatar={pmExpert?.avatar ?? "captain"}
                category="management"
                role="manager"
                size={24}
                mood={isLive ? "working" : "idle"}
                framed
              />
            </button>
          ) : (
            <span className="w-6 h-6 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-ring)]/50 flex items-center justify-center text-[var(--accent-ink)] shrink-0">
              <Radio className={`w-3.5 h-3.5 ${isLive ? "animate-pulse" : ""}`} />
            </span>
          )}

          {hasRunningExpert && (
            <span className="hidden sm:inline-flex items-center gap-0.5 px-0.5 motion-reduce:!hidden" aria-hidden="true">
              <span className="w-1 h-1 rounded-full expert-dot-1 bg-[var(--accent-ink)]" />
              <span className="w-1 h-1 rounded-full expert-dot-2 bg-[var(--accent-ink)]" />
              <span className="w-1 h-1 rounded-full expert-dot-3 bg-[var(--accent-ink)]" />
            </span>
          )}

          <div className="min-w-0 flex items-center gap-2">
            <span className="text-[12.5px] font-semibold text-[var(--ink)] truncate">
              {headerTitle}
            </span>
            {isLive ? (
              dispatches.length > 0 && doneCount < dispatches.length && (
                <span className="shrink-0 text-[11px] text-[var(--ink-muted)]">
                  {doneCount}/{dispatches.length} ready
                </span>
              )
            ) : (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono shrink-0 ${
                  failedCount > 0
                    ? "bg-[var(--warning-soft)] text-[var(--warning)]"
                    : "bg-[var(--success-soft)] text-[var(--success)]"
                }`}
              >
                {failedCount > 0 ? (
                  <AlertTriangle className="w-2.5 h-2.5" />
                ) : (
                  <Check className="w-2.5 h-2.5" />
                )}
                <span>
                  {dispatches.length > 0
                    ? `${doneCount}/${dispatches.length} aligned`
                    : "Ready"}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Right utility controls */}
        <div className="flex items-center gap-1 shrink-0">
          {orchestration?.forumTopicId ? (
            <button
              type="button"
              onClick={() => onOpenForumTopic(orchestration.forumTopicId!)}
              className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer transition-colors"
            >
              <MessagesSquare className="w-3 h-3" />
              <span>Forum</span>
            </button>
          ) : forumSlugs.length >= 2 ? (
            <button
              type="button"
              disabled={debating}
              onClick={() => {
                if (debating) return;
                setDebating(true);
                onDiscussInForum(
                  orchestration?.objective ||
                    dispatches.map((d) => d.missionSummary).slice(0, 2).join(" "),
                  forumSlugs
                );
                setTimeout(() => setDebating(false), 2500);
              }}
              title="Open a live Team Forum debate with these specialists"
              className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-50 transition-colors"
            >
              {debating ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <MessagesSquare className="w-3 h-3" />
              )}
              <span className="hidden sm:inline">{debating ? "Opening..." : "Debate"}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand expert squad cards" : "Collapse expert squad cards"}
            className="inline-flex items-center gap-1 h-6 px-1.5 rounded-md text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
          >
            {collapsed ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Collapsed compact avatar strip */}
      {collapsed && dispatches.length > 0 && (
        <div className="px-3 pb-2.5 flex items-center gap-1.5 flex-wrap">
          {dispatches.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                setCollapsed(false);
                setSelectedId(d.id);
              }}
              className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
            >
              <ExpertCharacter
                slug={d.slug}
                color={d.color}
                avatar={d.avatar}
                category={d.category}
                role={d.role}
                size={17}
                mood={d.status === "running" && isMessageStreaming ? "working" : "idle"}
              />
              <span>{d.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* Expanded Interactive Squad Cards Grid */}
      {!collapsed && dispatches.length > 0 && (
        <div
          className={`px-3 pb-3 grid gap-2 ${
            dispatches.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"
          }`}
        >
          {dispatches.map((d, idx) => {
            const isSelected = selectedId === d.id;
            const active = isMessageStreaming && d.status === "running";
            const effectivelyFailed = d.status === "failed" || (!isMessageStreaming && d.status === "running");
            return (
              <button
                key={d.id}
                type="button"
                aria-expanded={isSelected}
                onClick={() => setSelectedId(isSelected ? null : d.id)}
                style={{
                  animationDelay: `${idx * 65}ms`,
                  borderColor: isSelected
                    ? `${d.color}78`
                    : active
                      ? `${d.color}55`
                      : undefined,
                  backgroundColor: isSelected ? `${d.color}14` : undefined,
                }}
                className={`expert-stage-card group relative text-left rounded-lg border px-2.5 py-2 transition-all cursor-pointer overflow-hidden ${
                  isSelected
                    ? "shadow-xs"
                    : "bg-[var(--bg-canvas)]/88 border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-canvas)]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {/* Living mascot with status indicator */}
                  <div className="relative shrink-0 mt-0.5">
                    {active && (
                      <span
                        aria-hidden="true"
                        className="expert-radar-ring absolute -inset-1 rounded-xl border"
                        style={{ borderColor: `${d.color}88` }}
                      />
                    )}
                    <ExpertCharacter
                      slug={d.slug}
                      color={d.color}
                      avatar={d.avatar}
                      category={d.category}
                      role={d.role}
                      size={26}
                      mood={active ? "working" : "idle"}
                      framed
                      className="group-hover:scale-105 transition-transform"
                    />
                    <span
                      aria-hidden="true"
                      className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-[var(--bg-canvas)] flex items-center justify-center ${
                        active
                          ? "bg-[var(--accent)]"
                          : effectivelyFailed
                            ? "bg-[var(--danger)]"
                            : "bg-[var(--success)]"
                      }`}
                    >
                      {active ? (
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--on-accent)] animate-pulse" />
                      ) : effectivelyFailed ? (
                        <span className="text-[8px] font-bold text-white leading-none">!</span>
                      ) : (
                        <Check className="w-2 h-2 text-white stroke-[3]" />
                      )}
                    </span>
                  </div>

                  <span className="flex-1 min-w-0 text-[12.5px] font-semibold text-[var(--ink)] break-words">
                    {d.name}
                  </span>
                  <span className="sr-only">{active ? "Working" : effectivelyFailed ? "Failed" : "Included"}</span>
                  {isSelected ? (
                    <ChevronDown className="w-3 h-3 shrink-0 text-[var(--ink-muted)]" />
                  ) : (
                    <ChevronRight className="w-3 h-3 shrink-0 text-[var(--ink-muted)] opacity-60 group-hover:opacity-100" />
                  )}
                </div>

                {/* Live bottom sweep track while working */}
                {active && (
                  <div
                    aria-hidden="true"
                    className="absolute left-0 right-0 bottom-0 h-[2px] bg-[var(--bg-subtle)] overflow-hidden"
                  >
                    <div
                      className="expert-signal-beam h-full w-2/5 rounded-full"
                      style={{
                        background: `linear-gradient(90deg, transparent, ${d.color}, transparent)`,
                      }}
                    />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Inline expandable Mission / Grounded Brief Inspector */}
      {!collapsed && selectedId === "__pm__" && orchestration && (
        <div className="mx-3 mb-3 p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--accent-ring)]/40 space-y-2 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
              <span>{orchestration.managerName} Coordination Plan</span>
            </span>
            <span className="text-[10.5px] font-mono text-[var(--ink-muted)]">
              {orchestration.durationMs}ms
            </span>
          </div>
          {orchestration.objective && (
            <p className="text-[var(--ink-secondary)] leading-relaxed m-0">
              {orchestration.objective}
            </p>
          )}
          {orchestration.coordinationNotes && (
            <p className="text-[11.5px] text-[var(--ink-muted)] leading-relaxed m-0">
              {orchestration.coordinationNotes}
            </p>
          )}
        </div>
      )}

      {!collapsed && selectedDispatch && (
        <div
          className="mx-3 mb-3 p-3 rounded-lg bg-[var(--bg-canvas)] border space-y-2.5 text-[12px]"
          style={{ borderColor: `${selectedDispatch.color}48` }}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: selectedDispatch.color }}
              />
              <span className="font-semibold text-[var(--ink)]">
                {selectedDispatch.name}
              </span>
              <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                @{selectedDispatch.slug}
              </span>
              {selectedDispatch.consultation?.memoryUsed && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[10px] text-[var(--accent-ink)]">
                  <BookmarkCheck className="w-2.5 h-2.5" />
                  <span>Memory</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[10.5px] font-mono text-[var(--ink-muted)]">
                {selectedDispatch.roleTitle || selectedDispatch.field}
              </span>
              <button
                type="button"
                onClick={() => {
                  const parts = [
                    selectedDispatch.consultation?.brief,
                    selectedDispatch.outputPreview,
                    selectedDispatch.fullPrompt,
                  ].filter(Boolean);
                  void safeCopyText(parts.join("\n\n")).then((ok) => {
                    if (ok) {
                      setCopiedInspector(true);
                      setTimeout(() => setCopiedInspector(false), 1500);
                    }
                  });
                }}
                title="Copy specialist brief and output"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
              >
                {copiedInspector ? (
                  <Check className="w-3 h-3 text-[var(--success)]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedInspector ? "Copied" : "Copy"}</span>
              </button>
            </div>
          </div>

          {selectedDispatch.consultation && (
            <div className="space-y-2">
              {selectedDispatch.consultation.assignedTask && (
                <div className="px-2.5 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px] text-[var(--ink-secondary)]">
                  <span className="font-medium text-[var(--ink)]">Assigned: </span>
                  {selectedDispatch.consultation.assignedTask}
                </div>
              )}
              {selectedDispatch.consultation.brief && (
                <div className="p-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border)] max-h-56 overflow-y-auto">
                  <MarkdownContent compact content={selectedDispatch.consultation.brief} />
                </div>
              )}
              {selectedDispatch.consultation.citations.length > 0 && (
                <div className="pt-1.5 border-t border-[var(--border)] flex flex-wrap gap-1.5">
                  {selectedDispatch.consultation.citations.map((cit, i) => (
                    <span
                      key={`${cit.fileName}-${i}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border)] text-[10.5px] font-mono text-[var(--ink-muted)]"
                    >
                      <span>{cit.title || cit.fileName}</span>
                      {cit.sourceUrl && (
                        <a
                          href={cit.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--accent-ink)] hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {(selectedDispatch.fullPrompt || selectedDispatch.outputPreview) && (
            <div
              className={`space-y-2 ${
                selectedDispatch.consultation ? "pt-2 border-t border-[var(--border)]" : ""
              }`}
            >
              {selectedDispatch.fullPrompt && (
                <div className="space-y-1">
                  <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--ink-muted)]">
                    Delegated Mission
                  </div>
                  <div className="p-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px] text-[var(--ink-secondary)] whitespace-pre-wrap leading-relaxed max-h-44 overflow-y-auto">
                    {selectedDispatch.fullPrompt}
                  </div>
                </div>
              )}
              {selectedDispatch.outputPreview && (
                <div className="space-y-1">
                  <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--ink-muted)]">
                    Specialist Output
                  </div>
                  <div className="p-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border)] max-h-52 overflow-y-auto">
                    <MarkdownContent compact content={selectedDispatch.outputPreview} />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {children}
    </div>
  );
};
