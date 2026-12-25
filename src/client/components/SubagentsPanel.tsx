import React, { useEffect, useMemo, useState } from "react";
import {
  Archive,
  ChevronRight,
  CornerUpLeft,
  Cpu,
  GitBranch,
  Loader2,
  Plus,
  Square,
  Video,
  X,
} from "lucide-react";
import type { QaUatJob, Thread } from "@shared/types";
import type { InspectedToolSubagent } from "./SubagentInspectorPanel";

export type SubagentFilterScope = "all" | "workers" | "btw";

interface SubagentsPanelProps {
  subagentThreads: Thread[];
  qaJobs: QaUatJob[];
  toolSubagents: InspectedToolSubagent[];
  activeThreadId: string | null;
  activeThreadRunning?: boolean;
  pendingPermissionThreadIds: Set<string>;
  onOpenSpawnSubagent?: () => void;
  onSelectThread: (threadId: string) => void;
  onStopThreadById?: (threadId: string) => Promise<void> | void;
  onArchiveThread?: (thread: Thread) => void;
  onArchiveFinished?: (scope?: SubagentFilterScope) => Promise<void> | void;
  onSynthesizeSubagent?: (thread: Thread) => Promise<void> | void;
  onSynthesizeAllSubagents?: (threads: Thread[]) => Promise<void> | void;
  onInspectQaJob?: (job: QaUatJob) => void;
  onCancelQaJob?: (jobId: string) => Promise<void> | void;
  onDismissQaJob?: (messageId: string) => void;
  onInspectToolSubagent?: (subagent: InspectedToolSubagent) => void;
}

export const SubagentsPanel: React.FC<SubagentsPanelProps> = ({
  subagentThreads,
  qaJobs,
  toolSubagents,
  activeThreadId,
  activeThreadRunning = true,
  pendingPermissionThreadIds,
  onOpenSpawnSubagent,
  onSelectThread,
  onStopThreadById,
  onArchiveThread,
  onArchiveFinished,
  onSynthesizeSubagent,
  onSynthesizeAllSubagents,
  onInspectQaJob,
  onCancelQaJob,
  onDismissQaJob,
  onInspectToolSubagent,
}) => {
  const [filter, setFilter] = useState<SubagentFilterScope>("all");
  const [archivingFinished, setArchivingFinished] = useState(false);
  const [synthesizingId, setSynthesizingId] = useState<string | null>(null);
  const [synthesizingAll, setSynthesizingAll] = useState(false);

  const isBtwThread = (t: Thread) =>
    t.subagentRole === "Side Command (/btw)" || t.subagentRole === "BTW";

  const workerThreads = useMemo(
    () => subagentThreads.filter((t) => !isBtwThread(t)),
    [subagentThreads]
  );
  const btwSubThreads = useMemo(
    () => subagentThreads.filter((t) => isBtwThread(t)),
    [subagentThreads]
  );

  useEffect(() => {
    if (filter === "btw" && btwSubThreads.length === 0) {
      setFilter("all");
    }
  }, [filter, btwSubThreads.length]);
  const visibleSubagentThreads =
    filter === "workers"
      ? workerThreads
      : filter === "btw"
        ? btwSubThreads
        : subagentThreads;
  const visibleQaJobs = filter === "btw" ? [] : qaJobs;
  const visibleToolSubagents = filter === "btw" ? [] : toolSubagents;

  const totalCount = subagentThreads.length + qaJobs.length + toolSubagents.length;
  const runningCount =
    subagentThreads.filter((t) => t.isRunning).length +
    qaJobs.filter((j) => j.status === "running").length +
    (activeThreadRunning
      ? toolSubagents.filter(
          (s) =>
            (s.status === "running" || s.status === "pending") &&
            s.messageStatus !== "done" &&
            s.messageStatus !== "cancelled" &&
            s.messageStatus !== "error"
        ).length
      : 0);
  const finishedVisibleSubagents = visibleSubagentThreads.filter((t) => !t.isRunning);
  const finishedCleanableCount =
    finishedVisibleSubagents.length +
    visibleQaJobs.filter((j) => j.status !== "running").length;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
      {/* Top status & action strip */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[12px] text-[var(--ink-secondary)]">
            {runningCount > 0 ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse shrink-0" />
                <span className="font-medium text-[var(--ink)]">{runningCount} running</span>
                {totalCount > runningCount && (
                  <span className="text-[var(--ink-muted)] font-mono text-[11px]">
                    · {totalCount} total
                  </span>
                )}
              </>
            ) : totalCount > 0 ? (
              <span className="text-[var(--ink-muted)]">
                {totalCount} {totalCount === 1 ? "subagent" : "subagents"} in this workspace
              </span>
            ) : (
              <span className="text-[var(--ink-muted)]">Parallel background workers</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {subagentThreads.filter((t) => t.isRunning).length +
            qaJobs.filter((j) => j.status === "running").length >
            1 && (
            <button
              type="button"
              onClick={() => {
                for (const t of subagentThreads) {
                  if (t.isRunning) void onStopThreadById?.(t.id);
                }
                for (const j of qaJobs) {
                  if (j.status === "running") void onCancelQaJob?.(j.id);
                }
              }}
              title="Stop all running subagents and QA jobs"
              className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] text-[11px] font-medium cursor-pointer hover:opacity-90 transition-opacity"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>Stop all</span>
            </button>
          )}
          {finishedCleanableCount > 0 && onArchiveFinished && (
            <button
              type="button"
              disabled={archivingFinished}
              onClick={async () => {
                if (archivingFinished) return;
                setArchivingFinished(true);
                try {
                  await onArchiveFinished(filter);
                } finally {
                  setArchivingFinished(false);
                }
              }}
              title="Archive finished subagents in current filter and clear completed QA items"
              className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)] text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
            >
              {archivingFinished ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Archive className="w-3 h-3" />
              )}
              <span>Archive ({finishedCleanableCount})</span>
            </button>
          )}
          {onOpenSpawnSubagent && (
            <button
              type="button"
              onClick={onOpenSpawnSubagent}
              title="Run an autonomous subagent in parallel (/subagent)"
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[11.5px] font-medium text-[var(--ink)] cursor-pointer transition-colors shrink-0"
            >
              <Plus className="w-3 h-3" />
              <span>Run subagent</span>
            </button>
          )}
        </div>
      </div>

      {totalCount === 0 ? (
        <div className="py-10 px-2 text-center space-y-3">
          <div className="w-9 h-9 mx-auto rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-center text-[var(--ink-muted)]">
            <Cpu className="w-4 h-4" />
          </div>
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--ink)]">No subagents yet</div>
            <p className="text-[12px] text-[var(--ink-muted)] leading-relaxed max-w-[260px] mx-auto">
              Spin up parallel subagents for research, reviews, builds, or QA verification without interrupting this thread.
            </p>
          </div>
          {onOpenSpawnSubagent && (
            <div className="pt-1 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onOpenSpawnSubagent}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--accent)] hover:opacity-95 text-[var(--on-accent)] text-[12px] font-medium cursor-pointer transition-opacity"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Run subagent</span>
              </button>
              <span className="text-[11px] text-[var(--ink-muted)]">
                or type <code className="font-mono text-[var(--ink-secondary)]">/subagent</code> in chat
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Scope filter pills + batch synthesis when subagent threads exist */}
          {(filter !== "all" || subagentThreads.length > 0 || finishedVisibleSubagents.length >= 2) && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                role="tablist"
                aria-label="Filter subagents"
                className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]"
              >
                {(
                  [
                    { id: "all", label: "All", count: totalCount },
                    {
                      id: "workers",
                      label: "Workers",
                      count: workerThreads.length + qaJobs.length + toolSubagents.length,
                    },
                    { id: "btw", label: "/btw", count: btwSubThreads.length },
                  ] as const
                ).map((pill) => {
                  const active = filter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setFilter(pill.id)}
                      className={`h-6 px-2 rounded-md text-[11px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1 ${
                        active
                          ? "bg-[var(--bg-canvas)] text-[var(--ink)] shadow-xs"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <span>{pill.label}</span>
                      {pill.count > 0 && (
                        <span className="font-mono text-[10px] opacity-75">{pill.count}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {finishedVisibleSubagents.length >= 2 && onSynthesizeAllSubagents && (
                <button
                  type="button"
                  disabled={synthesizingAll}
                  onClick={async () => {
                    if (synthesizingAll) return;
                    setSynthesizingAll(true);
                    try {
                      await onSynthesizeAllSubagents(finishedVisibleSubagents);
                    } finally {
                      setSynthesizingAll(false);
                    }
                  }}
                  title="Combine all finished subagent findings into the parent thread composer"
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-md bg-[var(--accent-soft)] hover:bg-[var(--accent)] text-[var(--accent-ink)] hover:text-[var(--on-accent)] text-[11px] font-medium cursor-pointer disabled:opacity-45 transition-colors"
                >
                  {synthesizingAll ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <CornerUpLeft className="w-3 h-3" />
                  )}
                  <span>Synthesize all ({finishedVisibleSubagents.length})</span>
                </button>
              )}
            </div>
          )}

          {/* Live / recent background QA verification subagents */}
          {visibleQaJobs.length > 0 && (
            <section className="space-y-1.5">
              <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                QA Verification
              </div>
              <div role="list" aria-label="QA subagents" className="divide-y divide-[var(--border)]">
                {visibleQaJobs.map((job) => {
                  const isRunning = job.status === "running";
                  return (
                    <div
                      key={`qa-${job.id}`}
                      role="listitem"
                      className="group flex items-center gap-2 py-2.5 first:pt-1"
                    >
                      <button
                        type="button"
                        onClick={() => onInspectQaJob?.(job)}
                        className="flex-1 min-w-0 flex items-start gap-2.5 text-left cursor-pointer"
                      >
                        <span
                          className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                            isRunning
                              ? "bg-[var(--warning)] animate-pulse"
                              : job.status === "done"
                                ? "bg-[var(--success)]"
                                : "bg-[var(--danger)]"
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Video className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
                            <span className="text-[12.5px] font-medium text-[var(--ink)] truncate">
                              {job.title || "QA Verification"}
                            </span>
                          </div>
                          {job.phase && (
                            <div className="text-[11.5px] text-[var(--ink-muted)] truncate mt-0.5">
                              {job.phase}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {isRunning && onCancelQaJob && (
                          <button
                            type="button"
                            aria-label={`Stop QA subagent ${job.title}`}
                            title="Stop QA recording"
                            onClick={() => void onCancelQaJob(job.id)}
                            className="p-1.5 rounded-md text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer transition-colors"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                          </button>
                        )}
                        {!isRunning && onDismissQaJob && (
                          <button
                            type="button"
                            aria-label={`Dismiss QA job ${job.title}`}
                            title="Dismiss finished QA job"
                            onClick={() => onDismissQaJob(job.messageId)}
                            className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onInspectQaJob?.(job)}
                          aria-label={`Inspect ${job.title || "QA Verification"}`}
                          className="p-1 rounded-md text-[var(--ink-muted)] group-hover:text-[var(--ink)] cursor-pointer transition-colors"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Provider-native subagent tool calls from active thread */}
          {visibleToolSubagents.length > 0 && (
            <section className="space-y-1.5">
              <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                Thread Subagents
              </div>
              <div
                role="list"
                aria-label="Thread subagents"
                className="divide-y divide-[var(--border)]"
              >
                {visibleToolSubagents.map((sub) => {
                  const isRunning =
                    activeThreadRunning &&
                    (sub.status === "running" || sub.status === "pending") &&
                    sub.messageStatus !== "done" &&
                    sub.messageStatus !== "cancelled" &&
                    sub.messageStatus !== "error";
                  return (
                    <div
                      key={`tool-sub-${sub.id}`}
                      role="listitem"
                      className="group flex items-center gap-2 py-2.5 first:pt-1"
                    >
                      <button
                        type="button"
                        onClick={() => onInspectToolSubagent?.(sub)}
                        className="flex-1 min-w-0 flex items-start gap-2.5 text-left cursor-pointer"
                      >
                        <span
                          className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                            isRunning
                              ? "bg-[var(--accent)] animate-pulse"
                              : sub.status === "completed"
                                ? "bg-[var(--success)]"
                                : "bg-[var(--danger)]"
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <span className="text-[12.5px] font-medium text-[var(--ink)] truncate">
                              {sub.role}
                            </span>
                            {sub.typeName && (
                              <span className="text-[10.5px] font-mono text-[var(--ink-muted)] shrink-0">
                                {sub.typeName}
                              </span>
                            )}
                          </div>
                          {sub.prompt && (
                            <div className="text-[11.5px] text-[var(--ink-muted)] truncate mt-0.5">
                              {sub.prompt}
                            </div>
                          )}
                        </div>
                        <ChevronRight className="w-3.5 h-3.5 mt-0.5 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0 transition-colors" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Dedicated autonomous subagent threads (spawned via +, /subagent, or /bg) */}
          {visibleSubagentThreads.length > 0 && (
            <section className="space-y-1.5">
              <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                {filter === "btw" ? "/btw Sessions" : "Parallel Subagents"}
              </div>
              <div
                role="list"
                aria-label="Parallel subagents"
                className="divide-y divide-[var(--border)]"
              >
                {visibleSubagentThreads.map((t) => {
                  const selected = t.id === activeThreadId;
                  const needsPermission = pendingPermissionThreadIds.has(t.id);
                  return (
                    <div
                      key={t.id}
                      role="listitem"
                      className={`group flex items-center gap-2 py-2.5 first:pt-1 rounded-md transition-colors ${
                        selected ? "text-[var(--ink)]" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectThread(t.id)}
                        className="flex-1 min-w-0 flex items-start gap-2.5 text-left cursor-pointer"
                      >
                        {needsPermission ? (
                          <span
                            title="Waiting for tool permission approval"
                            className="mt-1.5 w-2 h-2 rounded-full bg-[var(--warning)] animate-pulse shrink-0"
                          />
                        ) : t.isRunning ? (
                          <span className="mt-1.5 w-2 h-2 rounded-full bg-[var(--accent)] animate-pulse shrink-0" />
                        ) : t.hasUnread ? (
                          <span
                            title="Subagent finished"
                            className="mt-1.5 w-2 h-2 rounded-full bg-[var(--success)] shrink-0"
                          />
                        ) : (
                          <Cpu className="mt-0.5 w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0 opacity-75" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              dir="auto"
                              className={`text-[12.5px] truncate ${
                                selected
                                  ? "font-semibold text-[var(--accent-ink)]"
                                  : "font-medium text-[var(--ink)]"
                              }`}
                            >
                              {t.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 text-[11px] text-[var(--ink-muted)]">
                            {t.subagentRole && (
                              <span className="font-mono truncate">{t.subagentRole}</span>
                            )}
                            {t.worktreeBranch && (
                              <span className="inline-flex items-center gap-1 font-mono truncate">
                                <GitBranch className="w-2.5 h-2.5 shrink-0" />
                                <span className="truncate">{t.worktreeBranch}</span>
                              </span>
                            )}
                            <span className="opacity-80">
                              · {t.isRunning ? "Running" : "Done"}
                            </span>
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        {!t.isRunning && onSynthesizeSubagent && (
                          <button
                            type="button"
                            disabled={synthesizingId === t.id}
                            aria-label={`Synthesize ${t.title} into parent thread`}
                            title="Synthesize findings into parent thread"
                            onClick={async () => {
                              if (synthesizingId) return;
                              setSynthesizingId(t.id);
                              try {
                                await onSynthesizeSubagent(t);
                              } finally {
                                setSynthesizingId(null);
                              }
                            }}
                            className="p-1.5 rounded-md text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer disabled:opacity-45 transition-colors"
                          >
                            {synthesizingId === t.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <CornerUpLeft className="w-3 h-3" />
                            )}
                          </button>
                        )}
                        {t.isRunning && onStopThreadById && (
                          <button
                            type="button"
                            aria-label={`Stop subagent ${t.title}`}
                            title="Stop subagent"
                            onClick={() => void onStopThreadById(t.id)}
                            className="p-1.5 rounded-md text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer transition-colors"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                          </button>
                        )}
                        {onArchiveThread && (
                          <button
                            type="button"
                            aria-label={`Archive subagent ${t.title}`}
                            title="Archive subagent"
                            onClick={() => onArchiveThread(t)}
                            className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer transition-all"
                          >
                            <Archive className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
