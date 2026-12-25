import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  RotateCcw,
  Square,
  Terminal,
  Video,
} from "lucide-react";
import type { ExpertSummary, QaUatJob } from "@shared/types";
import { safeCopyText } from "../lib/markdown";
import { ExpertCharacter } from "./ExpertCharacter";

interface QaJobInspectorPanelProps {
  job: QaUatJob;
  qaExpert?: ExpertSummary;
  backLabel?: string;
  onBack: () => void;
  onCancel?: (jobId: string) => Promise<void> | void;
  onRetry?: (messageId: string) => Promise<void> | void;
  onJumpToVideo?: (job: QaUatJob) => void;
}

function formatDurationClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatStepDuration(startedAt: string, finishedAt?: string | null): string | null {
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return null;
  const endMs = finishedAt ? Date.parse(finishedAt) : Date.now();
  if (!Number.isFinite(endMs)) return null;
  const sec = Math.max(0, Math.round((endMs - startMs) / 1000));
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

export const QaJobInspectorPanel: React.FC<QaJobInspectorPanelProps> = ({
  job,
  qaExpert,
  backLabel = "Back to Summary",
  onBack,
  onCancel,
  onRetry,
  onJumpToVideo,
}) => {
  const [elapsedSec, setElapsedSec] = useState(() => {
    const startMs = Date.parse(job.startedAt);
    const endMs = job.finishedAt ? Date.parse(job.finishedAt) : Date.now();
    return Math.max(0, Math.floor((endMs - startMs) / 1000));
  });
  const [cancelling, setCancelling] = useState(false);
  const [expandedStepIds, setExpandedStepIds] = useState<Set<string>>(() => new Set());
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);

  useEffect(() => {
    setCancelling(false);
    setExpandedStepIds(new Set());
    setCopiedCmd(false);
    setCopiedLog(false);
  }, [job.id]);

  useEffect(() => {
    const compute = () => {
      const startMs = Date.parse(job.startedAt);
      const endMs = job.finishedAt ? Date.parse(job.finishedAt) : Date.now();
      setElapsedSec(Math.max(0, Math.floor((endMs - startMs) / 1000)));
    };
    compute();
    if (job.status !== "running") return;
    const id = window.setInterval(compute, 1000);
    return () => window.clearInterval(id);
  }, [job.startedAt, job.finishedAt, job.status]);

  const steps = job.steps ?? [];
  const completedSteps = steps.filter((s) => s.status === "done").length;
  const isRunning = job.status === "running";

  const toggleStep = (stepId: string) => {
    setExpandedStepIds((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  };

  return (
    <div
      data-qa-inspector-panel="true"
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--bg-canvas)]"
    >
      {/* Sub-header with back navigation */}
      <div className="px-5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{backLabel}</span>
        </button>

        <div className="flex items-center gap-1.5">
          {isRunning && onCancel && (
            <button
              type="button"
              disabled={cancelling}
              onClick={async () => {
                setCancelling(true);
                try {
                  await onCancel(job.id);
                } finally {
                  setCancelling(false);
                }
              }}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>{cancelling ? "Stopping..." : "Stop"}</span>
            </button>
          )}
          {!isRunning && job.videoAttachmentId && onJumpToVideo && (
            <button
              type="button"
              onClick={() => onJumpToVideo(job)}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer transition-colors"
            >
              <Video className="w-3 h-3" />
              <span>Jump to video</span>
            </button>
          )}
          {!isRunning && onRetry && (
            <button
              type="button"
              onClick={() => void onRetry(job.messageId)}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Run again</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable QA details body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
        {/* Status identity card */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden">
          {isRunning && (
            <div className="h-[2px] w-full bg-[var(--bg-subtle)] overflow-hidden">
              <div className="h-full w-1/3 bg-[var(--warning)] rounded-full qa-rec-sweep" />
            </div>
          )}
          <div className="p-3.5 space-y-3">
            <div className="flex items-start gap-2.5">
              <ExpertCharacter
                slug={qaExpert?.slug ?? job.expertSlug ?? "testing-qa"}
                color={qaExpert?.color ?? job.expertColor ?? "#D97706"}
                avatar={qaExpert?.avatar ?? "scout"}
                category={qaExpert?.category ?? "qa"}
                role="specialist"
                size={34}
                framed
                mood={isRunning ? "working" : "idle"}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[13px] font-semibold text-[var(--ink)] truncate">
                    {qaExpert?.name ?? job.expertName ?? "Testing, QA & Release"}
                  </span>
                  {isRunning ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--danger)] animate-pulse" />
                      <span>Running</span>
                    </span>
                  ) : job.status === "done" ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--success-soft)] text-[var(--success)] shrink-0">
                      <Check className="w-2.5 h-2.5" />
                      <span>Checks passed</span>
                    </span>
                  ) : job.status === "cancelled" ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-subtle)] text-[var(--ink-muted)] shrink-0">
                      Stopped
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
                      {job.checkStatus === "failed" ? "Failed" : "Incomplete"}
                    </span>
                  )}
                </div>
                <div className="text-[11.5px] text-[var(--ink-muted)] truncate mt-0.5">
                  {job.title}
                </div>
              </div>
              <span className="text-[11.5px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
                {formatDurationClock(elapsedSec)}
              </span>
            </div>

            {/* Current live phase + full command/detail */}
            <div className="pt-2.5 border-t border-[var(--border)] space-y-1.5">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink)]">
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--warning)] shrink-0" />
                ) : job.status === "done" && job.videoAttachmentId ? (
                  <Video className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                )}
                <span>{job.phase}</span>
              </div>

              {job.detail && (
                <div className="flex items-start justify-between gap-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] px-2.5 py-1.5">
                  <code className="text-[11px] font-mono text-[var(--ink-secondary)] break-all leading-relaxed">
                    {job.detail}
                  </code>
                  <button
                    type="button"
                    title="Copy current command"
                    onClick={() => {
                      void safeCopyText(job.detail!).then((ok) => {
                        if (ok) {
                          setCopiedCmd(true);
                          setTimeout(() => setCopiedCmd(false), 1400);
                        }
                      });
                    }}
                    className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
                  >
                    {copiedCmd ? (
                      <Check className="w-3 h-3 text-[var(--success)]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
              )}

              <div className="flex items-center gap-3 text-[11px] text-[var(--ink-muted)] pt-0.5">
                <span>
                  {steps.length === 0
                    ? isRunning ? "Starting worker" : "No steps reported"
                    : `${completedSteps}/${steps.length} ${steps.length === 1 ? "step" : "steps"}`}
                </span>
                {typeof job.screenshotCount === "number" && job.screenshotCount > 0 && (
                  <>
                    <span className="opacity-45">·</span>
                    <span>
                      {job.screenshotCount} {job.screenshotCount === 1 ? "capture" : "captures"}
                    </span>
                  </>
                )}
                <span className="opacity-45">·</span>
                <span>Background task</span>
              </div>
            </div>
          </div>
        </div>

        {/* Error details if failed */}
        {job.status === "error" && job.errorMessage && (
          <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-3 text-[12px] text-[var(--danger)] leading-relaxed">
            {job.errorMessage}
          </div>
        )}

        {/* Live Step Timeline */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            <span>Activity timeline</span>
            {steps.length > 0 && <span className="font-mono">{steps.length}</span>}
          </div>

          {steps.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-4 text-[12px] text-[var(--ink-muted)] flex items-center gap-2">
              {isRunning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--warning)] shrink-0" />
                  <span>Initializing QA verification environment and inspecting workspace...</span>
                </>
              ) : (
                <span>No tool steps were recorded for this run.</span>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] divide-y divide-[var(--border)] overflow-hidden">
              {steps.map((step) => {
                const hasOutput = Boolean(step.outputPreview && step.outputPreview.trim());
                const expanded = expandedStepIds.has(step.id);
                const dur = formatStepDuration(step.startedAt, step.finishedAt);
                return (
                  <div key={step.id} className="text-[11.5px]">
                    <button
                      type="button"
                      disabled={!hasOutput}
                      onClick={() => hasOutput && toggleStep(step.id)}
                      className={`w-full px-3 py-2.5 flex items-start gap-2 text-left transition-colors ${
                        hasOutput ? "hover:bg-[var(--bg-subtle)]/60 cursor-pointer" : "cursor-default"
                      }`}
                    >
                      <span className="mt-0.5 shrink-0">
                        {step.status === "running" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--warning)]" />
                        ) : step.status === "unverified" ? (
                          <span className="text-[var(--ink-muted)]">Unverified</span>
                        ) : step.status === "failed" ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-[var(--danger)]" />
                        ) : (
                          <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[var(--ink)] truncate">
                            {step.phase}
                          </span>
                          <div className="flex items-center gap-1 shrink-0 text-[10.5px] font-mono text-[var(--ink-muted)]">
                            {dur && <span>{dur}</span>}
                            {hasOutput &&
                              (expanded ? (
                                <ChevronDown className="w-3 h-3" />
                              ) : (
                                <ChevronRight className="w-3 h-3" />
                              ))}
                          </div>
                        </div>
                        <div className="text-[11px] font-mono text-[var(--ink-muted)] break-all leading-snug">
                          {step.title}
                        </div>
                      </div>
                    </button>

                    {expanded && step.outputPreview && (
                      <div className="px-3 pb-2.5">
                        <pre className="m-0 p-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] font-mono text-[var(--ink-secondary)] whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                          {step.outputPreview}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* QA summary */}
        {job.summary && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              QA summary
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 text-[12px] text-[var(--ink-secondary)] whitespace-pre-wrap break-words leading-relaxed max-h-48 overflow-y-auto">
              {job.summary}
            </div>
          </div>
        )}

        {/* Full Live QA log (always inspectable even when summary is populated) */}
        {job.liveLog && job.liveLog.trim() && job.liveLog.trim() !== (job.summary ?? "").trim() && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              <div className="flex items-center gap-1.5">
                <Terminal className="w-3 h-3" />
                <span>{isRunning ? "Live QA log" : "Full QA log"}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  void safeCopyText(job.liveLog!).then((ok) => {
                    if (ok) {
                      setCopiedLog(true);
                      setTimeout(() => setCopiedLog(false), 1400);
                    }
                  });
                }}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-normal normal-case tracking-normal text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
              >
                {copiedLog ? (
                  <>
                    <Check className="w-3 h-3 text-[var(--success)]" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy log</span>
                  </>
                )}
              </button>
            </div>
            <pre className="m-0 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 font-mono text-[11px] text-[var(--ink-secondary)] whitespace-pre-wrap break-words leading-relaxed max-h-60 overflow-y-auto">
              {job.liveLog}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
