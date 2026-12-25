import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  CornerDownRight,
  MinusCircle,
  SkipForward,
  XCircle,
} from "lucide-react";
import type { ExpertSummary, LivePlanStep, LiveTurnPlan, ToolCallRecord } from "../../shared/types";
import { ExpertCharacter } from "./ExpertCharacter";

interface LiveTodoChecklistProps {
  embedded?: boolean;
  plan: LiveTurnPlan | null;
  isStreaming: boolean;
  startedAt?: string;
  commandsByStep: ReadonlyMap<string, ToolCallRecord[]>;
  renderCommands: (commands: ToolCallRecord[]) => React.ReactNode;
  onStepAction?: (payload: {
    action: "focus" | "skip" | "toggle" | "add";
    stepId?: string;
    title?: string;
  }) => Promise<void> | void;
}

/**
 * Iconic 2x2 four-dot animated matrix pulse indicator matching calm studio execution checklists.
 */
const MatrixPulseLoader: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
    className="shrink-0"
  >
    <circle cx="4.2" cy="4.2" r="1.7" fill="currentColor" className="sf-matrix-dot-1" />
    <circle cx="9.8" cy="4.2" r="1.7" fill="currentColor" className="sf-matrix-dot-2" />
    <circle cx="9.8" cy="9.8" r="1.7" fill="currentColor" className="sf-matrix-dot-3" />
    <circle cx="4.2" cy="9.8" r="1.7" fill="currentColor" className="sf-matrix-dot-4" />
  </svg>
);

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

export const LiveTodoChecklist: React.FC<LiveTodoChecklistProps> = ({
  embedded = false,
  plan,
  isStreaming,
  startedAt,
  commandsByStep,
  renderCommands,
  onStepAction,
}) => {
  const [collapsed, setCollapsed] = useState(!isStreaming);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [busyStepId, setBusyStepId] = useState<string | null>(null);

  // Auto-expand while streaming and auto-collapse into a compact completed pill once done
  useEffect(() => {
    setCollapsed(!isStreaming);
  }, [isStreaming]);

  const start = Date.parse(plan?.startedAt || startedAt || "");
  const end = Date.parse(plan?.updatedAt || "");
  const elapsedLabel = formatElapsed(Number.isFinite(end - start) ? end - start : 0);

  const steps: LivePlanStep[] = (plan?.steps ?? []).map(step => {
    // Old saved plans can say done over a failed command. The evidence wins.
    const failed = commandsByStep.get(step.id)?.some(call =>
      call.status === "failed" || (call.exitCode != null && call.exitCode !== 0));
    if (failed) return { ...step, status: "failed" };
    if (!isStreaming && (step.status === "pending" || step.status === "in_progress")) {
      return { ...step, status: "unverified" };
    }
    return step;
  });
  const doneCount = steps.filter(step => step.status === "done").length;
  const skippedCount = steps.filter(step => step.status === "skipped").length;
  const failedCount = steps.filter(step => step.status === "failed").length;
  const unverifiedCount = steps.filter(step => step.status === "unverified").length;
  const actionableTotal = steps.length - skippedCount;
  const summary = [
    failedCount && `${failedCount} failed`,
    unverifiedCount && `${unverifiedCount} unverified`,
    skippedCount && `${skippedCount} skipped`,
    doneCount && `${doneCount} completed`,
  ].filter(Boolean).join(" · ");
  const allDone = doneCount === steps.length;
  const counter = failedCount ? `${failedCount} failed` : actionableTotal
    ? `${doneCount}/${actionableTotal}` : "Skipped";

  if (!steps.length) return null;

  const runAction = async (payload: {
    action: "focus" | "skip" | "toggle" | "add";
    stepId?: string;
    title?: string;
  }) => {
    if (!onStepAction) return;
    setBusyStepId(payload.stepId ?? "add");
    try {
      await onStepAction(payload);
    } finally {
      setBusyStepId(null);
    }
  };

  // Compact single-line summary pill when collapsed (either completed or manually collapsed while running)
  const summaryClass = embedded
    ? "w-full border-t border-[var(--border)]/50 px-3 py-2 focus-visible:outline-offset-[-2px]"
    : isStreaming
      ? "px-3 py-1.5 rounded-xl bg-[var(--bg-surface)]/75"
      : "px-2.5 py-1 rounded-lg bg-[var(--bg-surface)]/70";
  if (collapsed) {
    if (isStreaming) {
      return (
        <div data-live-todo-checklist="streaming-collapsed" className={embedded ? "w-full" : "pt-0.5 w-full"}>
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-expanded={false}
            className={`w-full inline-flex items-center justify-between gap-2.5 hover:bg-[var(--bg-surface-hover)] text-[12.5px] cursor-pointer transition-colors ${summaryClass}`}
          >
            <span>Checklist</span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
              <span>
                {counter}
              </span>
              <ChevronRight className="w-3 h-3" />
            </span>
          </button>
        </div>
      );
    }
    return (
      <div data-live-todo-checklist="completed" className={embedded ? undefined : "pt-0.5"}>
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          className={`inline-flex items-center gap-2 hover:bg-[var(--bg-surface-hover)] text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] cursor-pointer transition-colors ${summaryClass}`}
        >
          {failedCount > 0 ? <XCircle className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />
            : allDone ? <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
            : <MinusCircle className="w-3.5 h-3.5 shrink-0" />}
          <span>{allDone ? `Completed ${counter} steps` : summary}</span>
          <span className="text-[var(--ink-muted)]/70 font-mono tabular-nums">
            · {elapsedLabel}
          </span>
          <ChevronRight className="ml-auto w-3 h-3 shrink-0" />
        </button>
      </div>
    );
  }

  return (
    <div
      data-live-todo-checklist={isStreaming ? "streaming" : "expanded"}
      className={embedded ? "w-full bg-[var(--bg-surface)]/75" : "space-y-2 pt-0.5 w-full"}
    >
      {/* Clean studio checklist card */}
      <div className={embedded ? "relative" : "relative rounded-xl bg-[var(--bg-surface)]/75 overflow-hidden"}>
        {plan?.source === "ai" && (
          <div className="px-3.5 pt-2 text-xs text-[var(--ink-muted)]">Proposed steps</div>
        )}

        {/* Checklist rows */}
        <div className="px-3.5 py-2.5 space-y-1.5">
          {steps.map((step, idx) => {
            const isDone = step.status === "done";
            const isActive = step.status === "in_progress";
            const isSkipped = step.status === "skipped";
            const isFailed = step.status === "failed";
            const isPending = step.status === "pending";
            const isExpanded = expandedStepId === step.id;
            const isBusy = busyStepId === step.id;
            const isFirst = idx === 0;
            const commands = commandsByStep.get(step.id) ?? [];
            const failures = commands.filter(call =>
              call.status === "failed" || (typeof call.exitCode === "number" && call.exitCode !== 0)
            ).length;
            const toggleDetails = () => setExpandedStepId(current => current === step.id ? null : step.id);

            return (
              <div key={step.id} className="group/step">
                <div className="flex items-center gap-2.5 min-h-[22px]">
                  {/* Status icon button (clicking toggles check or expands detail) */}
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-label={
                      isDone
                        ? `Completed: ${step.title}`
                        : isActive
                          ? `In progress: ${step.title}`
                          : `${step.status} · ${step.title}`
                    }
                    onClick={() => {
                      if (isStreaming && onStepAction && (isPending || isSkipped)) {
                        void runAction({ action: "focus", stepId: step.id });
                      } else {
                        setExpandedStepId((curr) => (curr === step.id ? null : step.id));
                      }
                    }}
                    className={`shrink-0 inline-flex items-center justify-center w-4 h-4 cursor-pointer transition-colors ${
                      isActive
                        ? "text-[var(--ink)]"
                        : isDone
                          ? "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                          : isFailed
                            ? "text-[var(--danger)]"
                            : "text-[var(--ink-muted)]/60 hover:text-[var(--ink)]"
                    }`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : isActive ? (
                      <MatrixPulseLoader />
                    ) : isSkipped ? (
                      <MinusCircle className="w-3.5 h-3.5" />
                    ) : isFailed ? (
                      <XCircle className="w-3.5 h-3.5" />
                    ) : (
                      <Circle className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {/* Step title (clickable to inspect details) */}
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={toggleDetails}
                    className={`flex-1 min-w-0 text-left text-[13px] leading-snug truncate cursor-pointer transition-colors ${
                      isActive
                        ? "font-medium text-[var(--ink)]"
                        : isDone
                          ? "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                          : isSkipped
                            ? "line-through text-[var(--ink-muted)]/65"
                            : isFailed
                              ? "text-[var(--danger)]"
                              : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                    }`}
                    title={step.title}
                  >
                    {step.title}
                  </button>

                  {(step.status === "unverified" || step.status === "skipped" || (isFailed && !failures)) && (
                    <span className={`text-[11px] capitalize ${isFailed ? "text-[var(--danger)]" : "text-[var(--ink-muted)]"}`}>
                      {step.status}
                    </span>
                  )}

                  {commands.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-label={`${commands.length} commands for ${step.title}, ${failures} failed`}
                      onClick={toggleDetails}
                      className="inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[11px] tabular-nums text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                    >
                      {commands.length} {commands.length === 1 ? "command" : "commands"}
                      {failures > 0 && <span className="text-[var(--danger)]">{failures} failed</span>}
                      {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    </button>
                  )}

                  {/* Subtle hover interactive actions on pending steps while streaming */}
                  {isStreaming && onStepAction && isPending && (
                    <div className="opacity-0 group-hover/step:opacity-100 focus-within:opacity-100 flex items-center gap-1 shrink-0 transition-opacity">
                      <button
                        type="button"
                        disabled={isBusy}
                        title="Prioritize this step next"
                        onClick={() => void runAction({ action: "focus", stepId: step.id })}
                        className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded text-[10.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                      >
                        <CornerDownRight className="w-2.5 h-2.5" />
                        <span>Focus</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        title="Skip this step"
                        onClick={() => void runAction({ action: "skip", stepId: step.id })}
                        className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded text-[10.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                      >
                        <SkipForward className="w-2.5 h-2.5" />
                        <span>Skip</span>
                      </button>
                    </div>
                  )}

                  {/* Unobtrusive progress counter + collapse toggle on row 1 */}
                  {isFirst && (
                    <button
                      type="button"
                      onClick={() => setCollapsed((c) => !c)}
                      aria-expanded={true}
                      title="Collapse checklist"
                      className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[var(--ink-muted)] hover:text-[var(--ink)] px-1 rounded cursor-pointer shrink-0 transition-colors"
                    >
                      <span>
                        {counter}
                      </span>
                      <ChevronDown className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* Expanded interactive step details / actions */}
                {isExpanded && (
                  <div className="ml-6.5 mt-1 mb-1 pl-2.5 border-l border-[var(--border)] space-y-1.5 text-[11.5px] text-[var(--ink-muted)]">
                    {commands.length > 0 && renderCommands(commands)}
                    {step.detail && (commands.length === 0 || plan?.source === "provider") && (
                      <div className="text-[var(--ink-secondary)] truncate">{step.detail}</div>
                    )}
                    {isStreaming && onStepAction && !isDone && !isFailed && (
                      <div className="flex items-center gap-1.5 pt-0.5">
                        {!isActive && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void runAction({ action: "focus", stepId: step.id })}
                            className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] text-[var(--ink)] cursor-pointer transition-colors"
                          >
                            <CornerDownRight className="w-3 h-3" />
                            <span>Focus next</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void runAction({ action: "skip", stepId: step.id })}
                          className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] text-[var(--ink-secondary)] cursor-pointer transition-colors"
                        >
                          <SkipForward className="w-3 h-3" />
                          <span>{isSkipped ? "Restore step" : "Skip step"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

        </div>
      </div>
    </div>
  );
};

export function LiveTurnStatus({ plan, livePhase, startedAt, experts = [] }: {
  plan: LiveTurnPlan | null;
  livePhase?: string | null;
  startedAt?: string;
  experts?: ExpertSummary[];
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const start = Date.parse(plan?.startedAt || startedAt || "");
  const elapsedLabel = formatElapsed(Number.isFinite(start) ? now - start : 0);
  const showExpertAvatars = experts.length > 0 &&
    /expert|manager|consult|team|panel|specialist|forum/i.test(livePhase ?? "");
  const waiting = livePhase?.startsWith("Waiting for ") && livePhase.trim();
  const liveStatusLine =
    waiting ||
    (plan?.focus && plan.focus.trim()) ||
    (livePhase && livePhase.trim()) ||
    plan?.steps.find((s) => s.status === "in_progress")?.title ||
    "Working on your request";

  return (
    <div className="flex items-center justify-between gap-3 py-1 text-[var(--ink-secondary)]">
      <div className="flex items-center gap-2 min-w-0">
        {showExpertAvatars && (
          <div className="flex items-center -space-x-1 shrink-0">
            {experts.slice(0, 3).map((ex) => (
              <span
                key={ex.slug}
                className="inline-flex rounded-full bg-[var(--bg-canvas)] ring-1 ring-[var(--bg-surface)]"
              >
                <ExpertCharacter
                  slug={ex.slug}
                  color={ex.color}
                  avatar={ex.avatar}
                  category={ex.category}
                  role={ex.role}
                  size={16}
                  mood="working"
                />
              </span>
            ))}
          </div>
        )}
        <MatrixPulseLoader />
        <span role="status" className={`text-[12.5px] leading-snug ${waiting ? "break-words" : "truncate"}`}>
          {liveStatusLine}
        </span>
      </div>
      <span
        data-live-elapsed="true"
        className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0"
      >
        {elapsedLabel}
      </span>
    </div>
  );
}
