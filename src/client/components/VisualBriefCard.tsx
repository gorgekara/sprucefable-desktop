import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  AlignLeft,
  ListChecks,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  MessageSquare,
  Play,
  Sparkles,
} from "lucide-react";
import type { ExpertSummary } from "@shared/types";
import type {
  ParsedVisualBrief,
  VisualBriefGroup,
  VisualBriefItem,
  VisualFileRef,
  VisualFlowStep,
  VisualItemStatus,
  VisualTone,
} from "../lib/visualBriefs";
import { ExpertCharacter } from "./ExpertCharacter";

interface VisualBriefCardProps {
  brief: ParsedVisualBrief;
  experts: ExpertSummary[];
  onCopy: (text: string) => Promise<boolean>;
  renderMarkdown: (content: string, compact?: boolean) => React.ReactNode;
  onTriggerAction?: (promptText: string) => void;
  onDiscussInForum?: (objective: string, expertSlugs?: string[]) => void;
}

function toneDotClass(tone: VisualTone): string {
  switch (tone) {
    case "danger":
      return "bg-[var(--danger)]";
    case "warning":
      return "bg-[var(--warning)]";
    case "success":
      return "bg-[var(--success)]";
    case "accent":
      return "bg-[var(--accent)]";
    default:
      return "bg-[var(--ink-muted)]/60";
  }
}

function tonePriorityBadgeClass(tone: VisualTone): string {
  switch (tone) {
    case "danger":
      return "bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger)]/25";
    case "warning":
      return "bg-[var(--warning-soft)] text-[var(--warning)] border border-[var(--warning)]/25";
    case "success":
      return "bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success)]/25";
    case "accent":
      return "bg-[var(--accent-soft)] text-[var(--accent-ink)] border border-[var(--accent)]/25";
    default:
      return "bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border border-[var(--border)]";
  }
}

function cleanStepLabel(raw: string): string {
  const cleaned = raw.replace(/^\s*(?:step\s*)?\d+\s*[.):\-]\s*/i, "").trim();
  return cleaned || raw.trim();
}

function StatusGlyph({ status }: { status?: VisualItemStatus }) {
  if (status === "done") {
    return (
      <span
        title="Completed"
        className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-[var(--success-soft)] text-[var(--success)] shrink-0"
      >
        <CheckCircle2 className="w-3.5 h-3.5" />
      </span>
    );
  }
  if (status === "in_progress") {
    return (
      <span
        title="In progress"
        className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-[var(--accent-soft)] shrink-0"
      >
        <span className="w-2 h-2 rounded-full bg-[var(--accent)] animate-pulse" />
      </span>
    );
  }
  if (status === "blocked") {
    return (
      <span
        title="Blocked"
        className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] shrink-0"
      >
        <AlertCircle className="w-3.5 h-3.5" />
      </span>
    );
  }
  return null;
}

function shortExpertLabel(slug: string, expert?: ExpertSummary): string {
  if (expert?.name) {
    const short = expert.name.split(/[&,]/)[0].trim();
    return short.length <= 16 ? short : short.slice(0, 15).trim();
  }
  return slug
    .split("-")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function shortGroupTabLabel(group: VisualBriefGroup): string {
  const raw = group.title.trim();
  const maxLen = group.priority ? 18 : 22;
  let compactTitle = raw;
  if (raw.length > maxLen) {
    const firstClause = raw.split(",")[0].trim();
    if (firstClause.length >= 6 && firstClause.length <= maxLen) {
      compactTitle = firstClause;
    } else {
      const cut = raw.slice(0, maxLen).replace(/\s+\S*$/, "").trim();
      compactTitle = `${cut || raw.slice(0, maxLen - 1).trim()}...`;
    }
  }
  return group.priority ? `${group.priority} · ${compactTitle}` : compactTitle;
}

function FileChip({
  file,
  onCopy,
}: {
  file: VisualFileRef;
  onCopy: (text: string) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={`Copy path: ${file.path}`}
      onClick={() => {
        void onCopy(file.path).then((ok) => {
          if (ok) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }
        });
      }}
      className="inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-[var(--bg-canvas)]/75 hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)]/80 hover:border-[var(--border-strong)] text-[11px] font-mono text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer transition-colors"
    >
      {copied ? (
        <Check className="w-2.5 h-2.5 text-[var(--success)] shrink-0" />
      ) : (
        <FileCode2 className="w-2.5 h-2.5 opacity-65 shrink-0" />
      )}
      <span className="truncate max-w-[180px]">{file.label}</span>
    </button>
  );
}

function ExpertOwnerChips({
  slugs,
  expertBySlug,
}: {
  slugs: string[];
  expertBySlug: Map<string, ExpertSummary>;
}) {
  if (slugs.length === 0) return null;
  const visible = slugs.slice(0, 2);
  const extra = slugs.length - visible.length;

  return (
    <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
      {visible.map((slug) => {
        const ex = expertBySlug.get(slug);
        const label = shortExpertLabel(slug, ex);
        return (
          <span
            key={slug}
            title={ex ? `${ex.name} (@${slug})` : `@${slug}`}
            className="inline-flex items-center gap-1.5 h-6 pl-1.5 pr-2 rounded-full bg-[var(--bg-canvas)]/80 border border-[var(--border)]/85 text-[11px] font-medium text-[var(--ink-secondary)] whitespace-nowrap"
          >
            <ExpertCharacter
              slug={slug}
              color={ex?.color}
              avatar={ex?.avatar}
              category={ex?.category}
              role={ex?.role}
              size={14}
            />
            <span>{label}</span>
          </span>
        );
      })}
      {extra > 0 && (
        <span className="h-6 px-1.5 rounded-full bg-[var(--bg-canvas)]/70 border border-[var(--border)]/75 inline-flex items-center text-[10.5px] font-mono text-[var(--ink-muted)]">
          +{extra}
        </span>
      )}
    </div>
  );
}

function VisualItemRow({
  item,
  index,
  expanded,
  onToggleExpand,
  expertBySlug,
  onCopy,
  renderMarkdown,
}: {
  item: VisualBriefItem;
  index: number;
  expanded: boolean;
  onToggleExpand: () => void;
  expertBySlug: Map<string, ExpertSummary>;
  onCopy: (text: string) => Promise<boolean>;
  renderMarkdown: (content: string, compact?: boolean) => React.ReactNode;
}) {
  const [showAllFiles, setShowAllFiles] = useState(false);
  const hasDetails = item.details.length > 0;
  const previous = item.before && item.after ? item.before : undefined;
  const disclosure = Boolean(previous || hasDetails);
  const lead = item.after || item.summary || item.before;
  const secondary = item.summary && item.summary !== lead ? item.summary : undefined;
  const visibleFiles = showAllFiles ? item.files : item.files.slice(0, 3);
  const hiddenFileCount = Math.max(0, item.files.length - visibleFiles.length);
  const hasExplicitStatus = Boolean(item.status && item.status !== "planned");

  return (
    <div className="brief-entry">
      {(() => {
        const content = (
          <>
            <span className="brief-mark">
              {hasExplicitStatus && item.status !== "skipped"
                ? <StatusGlyph status={item.status} />
                : item.status === "skipped" ? "–" : index + 1}
            </span>
            <span className="brief-heading">
              {item.title}
              {item.impact && <small>{item.impact}</small>}
            </span>
            <span className="brief-description">
              {lead}
              {secondary && <span className="block mt-1">{secondary}</span>}
            </span>
            {disclosure && (expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />)}
          </>
        );
        return disclosure ? (
          <button type="button" className="brief-line" aria-expanded={expanded}
            title={expanded ? "Hide details" : previous ? "Show previous behavior" : "Show details"}
            onClick={onToggleExpand}>{content}</button>
        ) : <div className="brief-line">{content}</div>;
      })()}
      {previous && expanded && (
        <div className="brief-previous">
          <strong>{item.status === "done" ? "Previously" : "Current"}</strong> {previous}
        </div>
      )}
      {item.experts.length > 0 && (
        <div className="ml-7 mt-1.5">
          <ExpertOwnerChips slugs={item.experts} expertBySlug={expertBySlug} />
        </div>
      )}

      {/* Metadata footer: file chips + details toggle */}
      {item.files.length > 0 && (
        <div className="mt-2.5 pl-[30px] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {visibleFiles.map((f) => (
              <FileChip key={f.path} file={f} onCopy={onCopy} />
            ))}
            {hiddenFileCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAllFiles(true)}
                className="h-6 px-2 rounded-md text-[11px] font-mono text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
              >
                +{hiddenFileCount} more
              </button>
            )}
          </div>

        </div>
      )}

      {/* Expanded technical breakdown */}
      {hasDetails && expanded && (
        <div className="mt-3 ml-[30px] pt-2.5 border-t border-[var(--border)]/70 space-y-1.5">
          {item.details.map((detail, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2 text-[12.5px] text-[var(--ink-secondary)]"
            >
              <span className="mt-2 w-1 h-1 rounded-full bg-[var(--ink-muted)]/75 shrink-0" />
              <div className="min-w-0 flex-1">{renderMarkdown(detail, true)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function FlowStrip({
  steps,
  activeGroupId,
  onSelectGroup,
}: {
  steps: VisualFlowStep[];
  activeGroupId: string | null;
  onSelectGroup: (groupId: string | null) => void;
}) {
  if (steps.length === 0) return null;
  return (
    <div className="px-5 py-3.5 border-b border-[var(--border)]/80 bg-[var(--bg-canvas)]/40">
      <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar">
        {steps.map((step, idx) => {
          const isLinked = Boolean(step.targetGroupId);
          const isActive = Boolean(step.targetGroupId && activeGroupId === step.targetGroupId);
          const Tag = isLinked ? "button" : "div";
          const displayLabel = cleanStepLabel(step.label);
          const tooltipText = step.detail ? `${displayLabel}: ${step.detail}` : displayLabel;
          return (
            <React.Fragment key={step.id}>
              <Tag
                type={isLinked ? "button" : undefined}
                title={tooltipText}
                onClick={
                  isLinked
                    ? () =>
                        onSelectGroup(
                          activeGroupId === step.targetGroupId ? null : step.targetGroupId ?? null
                        )
                    : undefined
                }
                className={`min-w-[155px] flex-1 text-left rounded-xl px-3 py-2 border transition-colors ${
                  isActive
                    ? "bg-[var(--bg-surface)] border-[var(--border-strong)] shadow-xs"
                    : "bg-[var(--bg-surface)]/55 border-[var(--border)]/75"
                } ${isLinked ? "hover:bg-[var(--bg-surface)] hover:border-[var(--border-strong)] cursor-pointer" : ""}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {step.status === "done" ? (
                    <span className="w-5 h-5 rounded-full bg-[var(--success-soft)] text-[var(--success)] inline-flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-3 h-3" />
                    </span>
                  ) : step.status === "blocked" ? (
                    <span className="w-5 h-5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] inline-flex items-center justify-center shrink-0">
                      <AlertCircle className="w-3 h-3" />
                    </span>
                  ) : step.status === "in_progress" ? (
                    <span className="w-5 h-5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-ink)] inline-flex items-center justify-center text-[10.5px] font-mono font-semibold shrink-0 ring-1 ring-[var(--accent)]/35">
                      {idx + 1}
                    </span>
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-strong)]/80 text-[10.5px] font-mono font-semibold tabular-nums text-[var(--ink-secondary)] inline-flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                  )}
                  <span className="text-[12.5px] font-semibold text-[var(--ink)] truncate">
                    {displayLabel}
                  </span>
                </div>
                {step.detail && (
                  <p className="mt-1 pl-7 text-[11.5px] text-[var(--ink-muted)] leading-snug line-clamp-1">
                    {step.detail}
                  </p>
                )}
              </Tag>
              {idx < steps.length - 1 && (
                <div
                  className="flex items-center text-[var(--ink-muted)]/45 shrink-0"
                  aria-hidden="true"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

export const VisualBriefCard: React.FC<VisualBriefCardProps> = ({
  brief,
  experts,
  onCopy,
  renderMarkdown,
  onTriggerAction,
  onDiscussInForum,
}) => {
  const [cardExpanded, setCardExpanded] = useState(true);
  const [viewMode, setViewMode] = useState<"visual" | "text">("visual");
  const [activeGroupFilter, setActiveGroupFilter] = useState<string | null>(null);
  const [expandedItemIds, setExpandedItemIds] = useState<Set<string>>(() => new Set());
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState(false);

  const expertBySlug = useMemo(() => {
    const map = new Map<string, ExpertSummary>();
    for (const ex of experts) map.set(ex.slug, ex);
    return map;
  }, [experts]);

  const allExpandableItemIds = useMemo(() => {
    const ids: string[] = [];
    for (const g of brief.groups) {
      for (const it of g.items) {
        if (it.details.length > 0 || (it.before && it.after)) ids.push(it.id);
      }
    }
    return ids;
  }, [brief.groups]);

  const progressStats = useMemo(() => {
    let total = 0;
    let done = 0;
    let active = 0;
    let hasExplicitStatus = false;
    for (const g of brief.groups) {
      for (const it of g.items) {
        total++;
        if (it.status === "done") {
          done++;
          hasExplicitStatus = true;
        } else if (it.status === "in_progress") {
          active++;
          hasExplicitStatus = true;
        }
      }
    }
    return { total, done, active, hasExplicitStatus };
  }, [brief.groups]);

  // Only surface genuinely informative metrics that are not already duplicated by the group tabs
  const extraMetrics = useMemo(() => {
    if (brief.metrics.length === 0) return [];
    const groupPriorities = new Set(
      brief.groups
        .map((g) => g.priority?.trim().toLowerCase())
        .filter((p): p is string => Boolean(p))
    );
    return brief.metrics
      .filter((m) => {
        const key = m.label.trim().toLowerCase();
        if (groupPriorities.has(key)) return false;
        if (key === "experts" || key === "tracks" || key === "items") return false;
        return true;
      })
      .slice(0, 3);
  }, [brief.metrics, brief.groups]);

  const allDone =
    progressStats.hasExplicitStatus &&
    progressStats.total > 0 &&
    progressStats.done === progressStats.total;

  const single = brief.groups.length === 1 ? brief.groups[0] : undefined;
  const simple = single && !single.priority && !single.summary &&
    /^(implemented|completed|done|changes|updates|improvements|what changed)$/i.test(single.title) &&
    (brief.kind === "comparison" || (allDone && brief.kind === "status"));

  const allGroupsOpen =
    Boolean(simple) || brief.groups.every((g) => expandedGroupIds.has(g.id));

  const allExpanded =
    allGroupsOpen &&
    allExpandableItemIds.length > 0 &&
    allExpandableItemIds.every((id) => expandedItemIds.has(id));

  const toggleAllDetails = () => {
    if (allExpanded) {
      setExpandedItemIds(new Set());
    } else {
      setExpandedGroupIds(new Set(brief.groups.map((g) => g.id)));
      setExpandedItemIds(new Set(allExpandableItemIds));
    }
  };

  const toggleItem = (id: string) => {
    setExpandedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroupCollapsed = (id: string) => {
    setExpandedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectGroupFilter = (next: string | null) => {
    setActiveGroupFilter(next);
    if (next) {
      setExpandedGroupIds((prev) => {
        if (prev.has(next)) return prev;
        const copy = new Set(prev);
        copy.add(next);
        return copy;
      });
    }
  };

  const visibleGroups: VisualBriefGroup[] = useMemo(() => {
    if (!activeGroupFilter) return brief.groups;
    const filtered = brief.groups.filter((g) => g.id === activeGroupFilter);
    return filtered.length > 0 ? filtered : brief.groups;
  }, [brief.groups, activeGroupFilter]);

  const buildCopyText = (): string => {
    if (brief.rawMarkdown) return brief.rawMarkdown;
    const lines: string[] = [`# ${brief.title}`];
    if (brief.subtitle) lines.push(brief.subtitle);
    for (const g of brief.groups) {
      lines.push("", `## ${g.priority ? `${g.priority}: ` : ""}${g.title}`);
      for (const it of g.items) {
        lines.push(`- **${it.title}**${it.summary ? `: ${it.summary}` : ""}`);
        if (it.before) lines.push(`  - Before: ${it.before}`);
        if (it.after) lines.push(`  - After: ${it.after}`);
        for (const d of it.details) lines.push(`  - ${d}`);
      }
    }
    return lines.join("\n");
  };

  if (!cardExpanded) {
    return (
      <div
        data-visual-brief-card="collapsed"
        className="my-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]/85 hover:bg-[var(--bg-surface-hover)]/80 hover:border-[var(--border-strong)] transition-colors overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setCardExpanded(true)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer group"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0 transition-colors" />
            {allDone && (
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
            )}
            <span className="text-[13px] font-semibold text-[var(--ink)] truncate max-w-[65%] shrink-0 tracking-[-0.01em]">
              {brief.title}
            </span>
            {brief.subtitle && (
              <span className="hidden md:inline text-[12px] text-[var(--ink-muted)] truncate min-w-0 flex-1">
                · {brief.subtitle}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {progressStats.hasExplicitStatus && progressStats.total > 0 ? (
              <span
                className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                  allDone
                    ? "bg-[var(--success-soft)] text-[var(--success)]"
                    : "bg-[var(--bg-canvas)]/80 text-[var(--ink-muted)]"
                }`}
              >
                {progressStats.done}/{progressStats.total} done
              </span>
            ) : progressStats.total > 0 ? (
              <span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)]">
                {progressStats.total} {progressStats.total === 1 ? "item" : "items"}
              </span>
            ) : null}
          </div>
        </button>
      </div>
    );
  }

  return (
    <div
      data-visual-brief-card="expanded"
      className="brief-sheet"
    >
      <div className="brief-top">
        <button type="button" aria-expanded={true} onClick={() => setCardExpanded(false)}
          title="Collapse overview" className="brief-title">
          <ChevronDown size={15} />{brief.title}
        </button>
        <div className="brief-tools">
          {brief.rawMarkdown && (
            <button type="button" title={viewMode === "visual" ? "View as text" : "View as list"}
              aria-label={viewMode === "visual" ? "View as text" : "View as list"}
              onClick={() => setViewMode(viewMode === "visual" ? "text" : "visual")}>
              {viewMode === "visual" ? <AlignLeft size={16} /> : <ListChecks size={16} />}
            </button>
          )}
          <button
            type="button"
            title="Copy as Markdown"
            aria-label="Copy as Markdown"
            onClick={() => {
              void onCopy(buildCopyText()).then((ok) => {
                if (ok) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }
              });
            }}
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] border border-transparent hover:border-[var(--border)] cursor-pointer transition-colors"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-[var(--success)]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {brief.subtitle && <p className="brief-subtitle">{brief.subtitle}</p>}
      {viewMode === "visual" && extraMetrics.length > 0 && (
        <dl className="brief-stats">
          {extraMetrics.map((metric, i) => (
            <div key={i}>
              <dt>{metric.label}</dt>
              <dd data-tone={metric.tone}>{metric.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {viewMode === "text" && brief.rawMarkdown ? (
        <div className="p-5">{renderMarkdown(brief.rawMarkdown, false)}</div>
      ) : (
        <>
          {/* Tactile pill group filter bar */}
          {brief.groups.length >= 2 && (
            <div
              role="tablist"
              aria-label="Filter items by group"
              className="px-5 py-2.5 border-b border-[var(--border)]/80 flex items-center flex-wrap gap-1.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeGroupFilter === null}
                onClick={() => setActiveGroupFilter(null)}
                className={`h-7 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] cursor-pointer transition-all shrink-0 ${
                  activeGroupFilter === null
                    ? "bg-[var(--action-bg)] text-[var(--action-fg)] font-medium shadow-xs"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                }`}
              >
                <span>All</span>
                <span className="font-mono text-[10.5px] tabular-nums opacity-75">
                  {progressStats.total}
                </span>
              </button>
              {brief.groups.map((g) => {
                const isSelected = activeGroupFilter === g.id;
                const fullLabel = g.priority ? `${g.priority}: ${g.title}` : g.title;
                return (
                  <button
                    key={g.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    title={fullLabel}
                    onClick={() => selectGroupFilter(isSelected ? null : g.id)}
                    className={`h-7 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] cursor-pointer transition-all shrink-0 ${
                      isSelected
                        ? "bg-[var(--action-bg)] text-[var(--action-fg)] font-medium shadow-xs"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isSelected ? "bg-current opacity-85" : toneDotClass(g.tone)
                      }`}
                    />
                    <span>{shortGroupTabLabel(g)}</span>
                    <span className="font-mono text-[10.5px] tabular-nums opacity-70">
                      {g.items.length}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Connected horizontal execution stepper */}
          <FlowStrip
            steps={brief.flow}
            activeGroupId={activeGroupFilter}
            onSelectGroup={selectGroupFilter}
          />

          {/* Groups and polished item rows */}
          <div className="divide-y divide-[var(--border)]">
            {visibleGroups.map((group) => {
              const isCollapsed = !simple && !expandedGroupIds.has(group.id);
              const groupExperts = Array.from(
                new Set([
                  ...(group.experts ?? []),
                  ...group.items.flatMap((it) => it.experts),
                ])
              );
              const groupLabel = group.priority ? `${group.priority}: ${group.title}` : group.title;

              return (
                <section key={group.id}>
                  {!simple && (
                  <div className="px-5 py-2.5 bg-[var(--bg-canvas)]/55 border-b border-[var(--border)]/75 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroupCollapsed(group.id)}
                      className="flex items-center gap-2 text-left min-w-0 cursor-pointer group"
                    >
                      <span className="text-[var(--ink-muted)] group-hover:text-[var(--ink)] transition-colors shrink-0">
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </span>
                      {group.priority && (
                        <span
                          className={`inline-flex items-center h-5 px-1.5 rounded-md text-[10.5px] font-semibold font-mono shrink-0 ${tonePriorityBadgeClass(group.tone)}`}
                        >
                          {group.priority}
                        </span>
                      )}
                      <span className="text-[13px] font-semibold text-[var(--ink)] min-w-0">
                        {group.title}
                      </span>
                      {group.summary && (
                        <span className="hidden sm:inline text-[12px] text-[var(--ink-muted)] truncate">
                          · {group.summary}
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onDiscussInForum && (
                        <button
                          type="button"
                          title={`Align on ${groupLabel} in Team Forum`}
                          onClick={() =>
                            onDiscussInForum(
                              `Align on ${groupLabel}: ${group.items.map((it) => it.title).join(", ")}`,
                              groupExperts.length > 0 ? groupExperts : undefined
                            )
                          }
                          className="inline-flex items-center gap-1.5 h-6.5 px-2.5 rounded-lg text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] border border-transparent hover:border-[var(--border)] cursor-pointer transition-colors"
                        >
                          <MessageSquare className="w-3 h-3" />
                          <span>Forum</span>
                        </button>
                      )}
                      {onTriggerAction && (brief.kind === "plan" || brief.kind === "audit") && (
                        <button
                          type="button"
                          title={`Draft implementation prompt for ${groupLabel}`}
                          onClick={() =>
                            onTriggerAction(
                              `Go ahead and implement ${groupLabel} (${group.items.map((it) => it.title).join("; ")}).`
                            )
                          }
                          className="inline-flex items-center gap-1.5 h-6.5 px-2.5 rounded-lg text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--action-bg)] text-[var(--ink)] hover:text-[var(--action-fg)] border border-[var(--border-strong)] cursor-pointer transition-colors"
                        >
                          <Play className="w-2.5 h-2.5 fill-current" />
                          <span>Build</span>
                        </button>
                      )}
                    </div>
                  </div>

                  )}
                  {!isCollapsed && (
                    <div className="divide-y divide-[var(--border)]/70">
                      {group.items.map((item, itemIdx) => (
                        <VisualItemRow
                          key={item.id}
                          item={item}
                          index={itemIdx}
                          expanded={expandedItemIds.has(item.id)}
                          onToggleExpand={() => toggleItem(item.id)}
                          expertBySlug={expertBySlug}
                          onCopy={onCopy}
                          renderMarkdown={renderMarkdown}
                        />
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
          <div className="brief-foot">
            <span>
              {progressStats.hasExplicitStatus
                ? allDone ? `${progressStats.total} completed` : `${progressStats.done} of ${progressStats.total} done${progressStats.active ? ` · ${progressStats.active} active` : ""}`
                : `${progressStats.total} ${progressStats.total === 1 ? "item" : "items"}`}
            </span>
            {allExpandableItemIds.length > 0 && (
              <button type="button" onClick={toggleAllDetails} aria-expanded={allExpanded}>
                {allExpanded ? "Hide details" : simple && single.items.every(i => i.before && i.after) ? "Compare changes" : "Show details"}
              </button>
            )}
            {simple && onDiscussInForum && (
              <button type="button" onClick={() => {
                const owners = [...new Set([...(single.experts ?? []), ...single.items.flatMap(i => i.experts)])];
                onDiscussInForum(`Align on ${brief.title}: ${single.items.map(i => i.title).join(", ")}`, owners.length ? owners : undefined);
              }}><MessageSquare size={13} /> Forum</button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export const PendingVisualBriefBanner: React.FC = () => (
  <div className="my-2 inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-xs text-[var(--ink-muted)]">
    <Sparkles className="w-3.5 h-3.5 text-[var(--ink-secondary)] animate-pulse" />
    <span>Building visual overview...</span>
  </div>
);
