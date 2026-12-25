import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Folder,
  History,
  Loader2,
  PanelLeftOpen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import type {
  AutomationRun,
  AutomationTask,
  Project,
  ProviderStatus,
} from "@shared/types";
import { api } from "../lib/api";
import { safeCopyText } from "../lib/markdown";
import {
  handleMacTitlebarDoubleClick,
  handleMacTitlebarMouseDown,
} from "../lib/macWindow";
import type { AutomationDraftPrefill } from "./AutomationEditorModal";
import { CustomSelect, type CustomSelectOption } from "./CustomSelect";
import { ToggleSwitch } from "./ToggleSwitch";

interface AutomationsCanvasProps {
  sidebarOpen: boolean;
  onExpandSidebar: () => void;
  onBackToChat: () => void;
  projects: Project[];
  activeProjectId: string | null;
  providersList: ProviderStatus[];
  tasks: AutomationTask[];
  runs: AutomationRun[];
  terminalEntriesByProject?: Record<
    string,
    Array<{ runId: string; command: string; output: string; running: boolean; exitCode: number | null }>
  >;
  loading: boolean;
  focusTab?: "schedules" | "history" | null;
  focusRunId?: string | null;
  focusToken?: number;
  onRefresh: () => Promise<void>;
  onOpenEditor: (opts: {
    launchMode: "schedule" | "background";
    editingTask?: AutomationTask | null;
    prefill?: AutomationDraftPrefill | null;
    projectId?: string | null;
  }) => void;
  onOpenThread: (projectId: string, threadId: string) => void;
  onRequestConfirm: (req: {
    title: string;
    body: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  }) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

interface StarterBlueprint {
  id: string;
  title: string;
  subtitle: string;
  cadence: string;
  prefill: AutomationDraftPrefill;
}

const STARTER_BLUEPRINTS: StarterBlueprint[] = [
  {
    id: "morning-digest",
    title: "Morning Repo Digest",
    subtitle: "Summarize git changes, open todos in .bldy/HANDOFF.md, and risks.",
    cadence: "Weekdays 09:00",
    prefill: {
      name: "Morning repo digest",
      kind: "agent",
      prompt:
        "Inspect recent git commits, uncommitted changes, and .bldy/HANDOFF.md. Give me a concise morning briefing covering what shipped, what is in progress, and top priorities for today.",
      scheduleType: "weekly",
      daysOfWeek: [1, 2, 3, 4, 5],
      timeOfDay: "09:00",
      mode: "plan",
      consultationDepth: "off",
      threadMode: "reuse_thread",
    },
  },
  {
    id: "nightly-tests",
    title: "Nightly Typecheck & Tests",
    subtitle: "Run your local test and typecheck command with zero LLM tokens.",
    cadence: "Daily 02:00",
    prefill: {
      name: "Nightly typecheck & tests",
      kind: "command",
      command: "npm run typecheck && npm test",
      scheduleType: "daily",
      timeOfDay: "02:00",
    },
  },
  {
    id: "security-audit",
    title: "Weekly Security & Dependency Check",
    subtitle: "Have @security audit outdated packages, auth boundaries, and leaks.",
    cadence: "Mon 09:30",
    prefill: {
      name: "Weekly security & dependency audit",
      kind: "agent",
      prompt:
        "@security Review recent code changes and dependencies for security regressions, exposed secrets, or outdated vulnerable packages. Produce a short prioritized fix list.",
      scheduleType: "weekly",
      daysOfWeek: [1],
      timeOfDay: "09:30",
      mode: "plan",
      consultationDepth: "auto_fast",
      threadMode: "new_thread",
    },
  },
  {
    id: "eod-handoff",
    title: "End-of-Day Handover Summary",
    subtitle: "Distill today's progress into clean next steps for model switching.",
    cadence: "Weekdays 18:00",
    prefill: {
      name: "End-of-day handover summary",
      kind: "agent",
      prompt:
        "Review today's git diff and project activity, verify nothing is left half-broken, and summarize completed work plus exact next steps for tomorrow's session.",
      scheduleType: "weekly",
      daysOfWeek: [1, 2, 3, 4, 5],
      timeOfDay: "18:00",
      mode: "plan",
      consultationDepth: "off",
      threadMode: "reuse_thread",
    },
  },
];

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "";
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return `${hrs}h ${remMin}m`;
}

function formatRelativeFuture(iso: string | null, nowMs: number): string {
  if (!iso) return "Paused";
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return "";
  const diffMin = Math.round((target - nowMs) / 60_000);
  if (diffMin <= 0) return "Due now";
  if (diffMin < 60) return `in ${diffMin}m`;
  const hrs = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  if (hrs < 24) return remMin > 0 ? `in ${hrs}h ${remMin}m` : `in ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? "tomorrow" : `in ${days}d`;
}

function formatRelativePast(iso: string | null, nowMs: number): string {
  if (!iso) return "Never run";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export const AutomationsCanvas: React.FC<AutomationsCanvasProps> = ({
  sidebarOpen,
  onExpandSidebar,
  onBackToChat,
  projects,
  activeProjectId,
  providersList,
  tasks,
  runs,
  terminalEntriesByProject = {},
  loading,
  focusTab = null,
  focusRunId = null,
  focusToken = 0,
  onRefresh,
  onOpenEditor,
  onOpenThread,
  onRequestConfirm,
  onNotify,
}) => {
  const [tab, setTab] = useState<"schedules" | "history">(focusTab ?? "schedules");
  const [scopeProjectId, setScopeProjectId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [historyFilter, setHistoryFilter] = useState<"all" | "running" | "done" | "error">("all");
  const [expandedRunId, setExpandedRunId] = useState<string | null>(focusRunId);
  const [copiedLogRunId, setCopiedLogRunId] = useState<string | null>(null);

  const findLiveTerminalOutput = (run: AutomationRun): string => {
    if (!run.terminalRunId) return "";
    const entries = terminalEntriesByProject[run.projectId] ?? [];
    const hit = entries.find((e) => e.runId === run.terminalRunId);
    return hit?.output ?? "";
  };

  useEffect(() => {
    if (!focusToken) return;
    if (focusTab) setTab(focusTab);
    if (focusRunId) {
      setTab("history");
      setScopeProjectId("");
      setHistoryFilter("all");
      setExpandedRunId(focusRunId);
    }
  }, [focusToken, focusTab, focusRunId]);
  const [showTemplates, setShowTemplates] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyTaskFilter, setHistoryTaskFilter] = useState("");
  const [busyTaskIds, setBusyTaskIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setHistoryTaskFilter("");
  }, [scopeProjectId]);
  const [busyRunIds, setBusyRunIds] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeRuns = useMemo(
    () => runs.filter((r) => r.status === "running" || r.status === "queued"),
    [runs]
  );

  // Tick every 1s when background tasks are actively running (for crisp elapsed counters), else every 30s for "next in..."
  useEffect(() => {
    const intervalMs = activeRuns.length > 0 ? 1000 : 30_000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [activeRuns.length]);

  const projectOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: "", label: "All projects" },
      ...projects.map((p) => ({ value: p.id, label: p.name })),
    ],
    [projects]
  );

  const modelLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of providersList) {
      for (const m of p.models ?? []) {
        map.set(m.value, m.name);
      }
    }
    return map;
  }, [providersList]);

  const scopedTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (scopeProjectId && t.projectId !== scopeProjectId) return false;
      if (q) {
        const hay = `${t.name} ${t.prompt} ${t.command} ${t.projectName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, scopeProjectId, searchQuery]);

  const scopedActiveRuns = useMemo(
    () =>
      activeRuns.filter((r) => !scopeProjectId || r.projectId === scopeProjectId),
    [activeRuns, scopeProjectId]
  );

  const historyTaskOptions = useMemo(() => {
    const names = Array.from(
      new Set(
        runs
          .filter((r) => !scopeProjectId || r.projectId === scopeProjectId)
          .map((r) => r.taskName)
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
    return [
      { value: "", label: "All tasks" },
      ...names.map((n) => ({ value: n, label: n })),
    ];
  }, [runs, scopeProjectId]);

  const scopedRuns = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return runs.filter((r) => {
      if (scopeProjectId && r.projectId !== scopeProjectId) return false;
      if (historyTaskFilter && r.taskName !== historyTaskFilter) return false;
      if (historyFilter === "running" && r.status !== "running" && r.status !== "queued") return false;
      if (historyFilter === "done" && r.status !== "done") return false;
      if (historyFilter === "error" && r.status !== "error" && r.status !== "cancelled") return false;
      if (q) {
        const hay = `${r.taskName} ${r.summary ?? ""} ${r.errorMessage ?? ""} ${r.promptOrCommand ?? ""} ${r.projectName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [runs, scopeProjectId, historyFilter, historyTaskFilter, historyQuery]);

  const markTaskBusy = (id: string, busy: boolean) => {
    setBusyTaskIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const markRunBusy = (id: string, busy: boolean) => {
    setBusyRunIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleToggleEnabled = async (task: AutomationTask, nextEnabled: boolean) => {
    markTaskBusy(task.id, true);
    try {
      await api.updateAutomation(task.id, { enabled: nextEnabled });
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not update schedule.");
    } finally {
      markTaskBusy(task.id, false);
    }
  };

  const handleRunNow = async (task: AutomationTask) => {
    markTaskBusy(task.id, true);
    try {
      await api.runAutomationNow(task.id);
      onNotify("info", `Started "${task.name}" in the background.`);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not start task.");
    } finally {
      markTaskBusy(task.id, false);
    }
  };

  const handleDeleteTask = (task: AutomationTask) => {
    onRequestConfirm({
      title: `Delete "${task.name}"?`,
      body: "This removes the scheduled automation. Past run history and created threads remain safely accessible.",
      confirmLabel: "Delete automation",
      destructive: true,
      onConfirm: async () => {
        await api.deleteAutomation(task.id);
        onNotify("info", `Deleted "${task.name}".`);
      },
    });
  };

  const handleStopRun = async (run: AutomationRun) => {
    markRunBusy(run.id, true);
    try {
      await api.stopAutomationRun(run.id);
      onNotify("info", `Stopped "${run.taskName}".`);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not stop background task.");
    } finally {
      markRunBusy(run.id, false);
    }
  };

  const handleRerun = async (run: AutomationRun) => {
    markRunBusy(run.id, true);
    try {
      await api.rerunAutomationRun(run.id);
      onNotify("info", `Re-running "${run.taskName}" in the background.`);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not re-run task.");
    } finally {
      markRunBusy(run.id, false);
    }
  };

  const handleDeleteRun = async (run: AutomationRun) => {
    markRunBusy(run.id, true);
    try {
      await api.deleteAutomationRun(run.id);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not remove run entry.");
    } finally {
      markRunBusy(run.id, false);
    }
  };

  const enabledCount = tasks.filter((t) => t.enabled && t.scheduleType !== "manual").length;

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-[var(--bg-canvas)] overflow-hidden">
      {/* Unified compact desktop header */}
      <header
        onMouseDown={handleMacTitlebarMouseDown}
        onDoubleClick={handleMacTitlebarDoubleClick}
        className={`h-12 px-4 border-b border-[var(--border)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-canvas)] ${
          !sidebarOpen ? "mac-collapsed-header" : ""
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={onExpandSidebar}
              aria-label="Open sidebar"
              title="Open sidebar"
              className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onBackToChat}
            aria-label="Back to chat"
            className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Chat</span>
          </button>
          <span className="h-3.5 w-px bg-[var(--border)] shrink-0" aria-hidden="true" />
          <h1 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--ink)] truncate">
            Automations
          </h1>
          {activeRuns.length > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent-ink)] shrink-0">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>{activeRuns.length} running</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {projects.length > 1 && (
            <CustomSelect
              value={scopeProjectId}
              options={projectOptions}
              onChange={setScopeProjectId}
              ariaLabel="Filter automations by project"
              variant="ghost"
              className="h-7 min-w-[100px] max-w-[170px]"
              minMenuWidth={200}
              align="right"
              icon={<Folder className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
            />
          )}

          <button
            type="button"
            disabled={projects.length === 0}
            onClick={() =>
              onOpenEditor({
                launchMode: "background",
                projectId: scopeProjectId || activeProjectId,
              })
            }
            title="Dispatch an instant one-off background task"
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[12px] font-medium text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
          >
            <Play className="w-3 h-3 text-[var(--accent-ink)]" />
            <span className="hidden sm:inline">Background task</span>
            <span className="sm:hidden">Run</span>
          </button>

          <button
            type="button"
            disabled={projects.length === 0}
            onClick={() =>
              onOpenEditor({
                launchMode: "schedule",
                projectId: scopeProjectId || activeProjectId,
              })
            }
            title="Create a recurring or one-shot scheduled task"
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[12px] font-medium cursor-pointer disabled:opacity-45 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Schedule</span>
          </button>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true);
              void onRefresh().finally(() => setRefreshing(false));
            }}
            aria-label="Refresh automations"
            title="Refresh schedules and run history"
            className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* Scrollable workspace */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[960px] mx-auto space-y-5 pb-10">
          {projects.length === 0 ? (
            <div className="py-20 text-center space-y-2">
              <CalendarClock className="w-7 h-7 mx-auto text-[var(--ink-muted)]" />
              <p className="text-[13.5px] font-medium text-[var(--ink)]">
                Add a project first to schedule automations
              </p>
              <p className="text-[12px] text-[var(--ink-muted)]">
                Background agents and shell tasks run inside a project workspace.
              </p>
            </div>
          ) : (
            <>
              {/* Live Active Background Tasks Strip */}
              {scopedActiveRuns.length > 0 && (
                <section
                  aria-label="Active background tasks"
                  className="rounded-xl border border-[var(--accent-ring)] bg-[var(--bg-surface)] overflow-hidden"
                >
                  <div className="px-3.5 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[var(--accent)] animate-pulse" />
                      <span className="text-[11px] font-mono uppercase tracking-[0.07em] text-[var(--ink-secondary)]">
                        Active in background ({scopedActiveRuns.length})
                      </span>
                    </div>
                  </div>
                  <div className="divide-y divide-[var(--border)]">
                    {scopedActiveRuns.map((run) => {
                      const elapsed = Math.max(0, nowMs - Date.parse(run.startedAt));
                      const stopping = busyRunIds.has(run.id);
                      return (
                        <div
                          key={run.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <Loader2 className="w-3.5 h-3.5 text-[var(--accent-ink)] animate-spin shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[13px] font-medium text-[var(--ink)] truncate">
                                  {run.taskName}
                                </span>
                                <span className="text-[10.5px] font-mono px-1.5 py-0.25 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)] shrink-0">
                                  {run.kind === "command" ? "Shell" : "Agent"}
                                </span>
                                {!scopeProjectId && run.projectName && (
                                  <span className="text-[11px] text-[var(--ink-muted)] truncate hidden sm:inline">
                                    {run.projectName}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11.5px] text-[var(--ink-muted)] truncate mt-0.5 font-mono">
                                {run.status === "queued"
                                  ? "Queued for next available worker slot..."
                                  : (() => {
                                      const live = findLiveTerminalOutput(run);
                                      if (live) {
                                        const lastLine =
                                          live
                                            .trim()
                                            .split(/\r?\n/)
                                            .filter(Boolean)
                                            .pop() ?? "";
                                        if (lastLine) return lastLine;
                                      }
                                      return run.summary || run.promptOrCommand;
                                    })()}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)]">
                              {run.status === "queued" ? "Queued" : formatDuration(elapsed)}
                            </span>
                            {run.threadId && (
                              <button
                                type="button"
                                onClick={() => onOpenThread(run.projectId, run.threadId!)}
                                className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] text-[11.5px] font-medium text-[var(--ink)] cursor-pointer transition-colors"
                              >
                                <span>Live thread</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={stopping}
                              onClick={() => void handleStopRun(run)}
                              className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] hover:opacity-90 text-[11.5px] font-medium cursor-pointer disabled:opacity-50 transition-opacity"
                            >
                              <Square className="w-2.5 h-2.5 fill-current" />
                              <span>Stop</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Clean underline tabs + summary metadata */}
              <div className="border-b border-[var(--border)] flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-5">
                  <button
                    type="button"
                    onClick={() => setTab("schedules")}
                    className={`pb-2.5 text-[13px] font-medium border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      tab === "schedules"
                        ? "border-[var(--accent)] text-[var(--ink)]"
                        : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <CalendarClock className="w-3.5 h-3.5" />
                    <span>Schedules</span>
                    <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                      {scopedTasks.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("history")}
                    className={`pb-2.5 text-[13px] font-medium border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      tab === "history"
                        ? "border-[var(--accent)] text-[var(--ink)]"
                        : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>Run History</span>
                    <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                      {scopedRuns.length}
                    </span>
                  </button>
                </div>

                <div className="pb-2 flex items-center gap-3 text-[11.5px] text-[var(--ink-muted)]">
                  <span>
                    {enabledCount} active {enabledCount === 1 ? "schedule" : "schedules"}
                  </span>
                  {tab === "schedules" && tasks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowTemplates((s) => !s)}
                      className="text-[var(--accent-ink)] hover:underline cursor-pointer"
                    >
                      {showTemplates ? "Hide templates" : "Templates"}
                    </button>
                  )}
                </div>
              </div>

              {loading && tasks.length === 0 && runs.length === 0 ? (
                <div className="py-16 flex items-center justify-center gap-2 text-[12.5px] text-[var(--ink-muted)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" />
                  <span>Loading automations...</span>
                </div>
              ) : tab === "schedules" ? (
                <div className="space-y-5">
                  {tasks.length >= 5 && (
                    <div className="flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] max-w-xs">
                      <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter automations..."
                        aria-label="Filter automations"
                        className="flex-1 min-w-0 bg-transparent text-[12px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                      />
                    </div>
                  )}

                  {scopedTasks.length > 0 ? (
                    <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                      {scopedTasks.map((task) => {
                        const busy = busyTaskIds.has(task.id);
                        const isRunning = Boolean(task.isRunning);
                        const modelDisplay = task.model
                          ? modelLabelMap.get(task.model) ?? task.model
                          : null;
                        const activeRun = task.activeRunId
                          ? runs.find((r) => r.id === task.activeRunId)
                          : null;

                        return (
                          <div
                            key={task.id}
                            className="py-3 flex items-start sm:items-center justify-between gap-4 group"
                          >
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <div className="pt-0.5 shrink-0">
                                <ToggleSwitch
                                  checked={task.enabled}
                                  disabled={busy || task.scheduleType === "manual"}
                                  ariaLabel={
                                    task.enabled
                                      ? `Pause ${task.name}`
                                      : `Enable ${task.name}`
                                  }
                                  onChange={(nextVal) => void handleToggleEnabled(task, nextVal)}
                                />
                              </div>

                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`text-[13.5px] font-medium truncate ${
                                      task.enabled || task.scheduleType === "manual"
                                        ? "text-[var(--ink)]"
                                        : "text-[var(--ink-muted)]"
                                    }`}
                                  >
                                    {task.name}
                                  </span>
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.25 rounded text-[10.5px] font-mono bg-[var(--bg-subtle)] text-[var(--ink-secondary)] shrink-0">
                                    {task.kind === "command" ? (
                                      <Terminal className="w-2.5 h-2.5" />
                                    ) : (
                                      <Bot className="w-2.5 h-2.5" />
                                    )}
                                    <span>{task.kind === "command" ? "Shell" : "Agent"}</span>
                                  </span>
                                  {!scopeProjectId && task.projectName && (
                                    <span className="text-[11px] text-[var(--ink-muted)]">
                                      {task.projectName}
                                    </span>
                                  )}
                                  {task.kind === "agent" && modelDisplay && (
                                    <span className="text-[11px] text-[var(--ink-muted)] hidden md:inline">
                                      {modelDisplay}
                                    </span>
                                  )}
                                </div>

                                <p className="text-[12px] text-[var(--ink-secondary)] truncate">
                                  {task.kind === "command" ? (
                                    <code className="font-mono text-[11.5px]">{task.command}</code>
                                  ) : (
                                    task.prompt
                                  )}
                                </p>

                                <div className="flex items-center gap-3 flex-wrap text-[11px] text-[var(--ink-muted)] pt-0.5">
                                  <span className="inline-flex items-center gap-1 font-mono">
                                    <Clock className="w-3 h-3 opacity-75" />
                                    <span>{task.scheduleLabel || task.scheduleType}</span>
                                  </span>
                                  {task.enabled && task.nextRunAt && (
                                    <span
                                      title={
                                        task.nextRuns && task.nextRuns.length > 0
                                          ? `Upcoming runs:\n${task.nextRuns
                                              .map((iso, i) => `${i + 1}. ${new Date(iso).toLocaleString()}`)
                                              .join("\n")}`
                                          : new Date(task.nextRunAt).toLocaleString()
                                      }
                                      className="font-mono text-[var(--ink-secondary)] underline decoration-dotted underline-offset-2 cursor-help"
                                    >
                                      Next {formatRelativeFuture(task.nextRunAt, nowMs)}
                                    </span>
                                  )}
                                  {!task.enabled && task.scheduleType !== "manual" && (
                                    <span>Paused</span>
                                  )}
                                  {task.lastRunAt && (
                                    <span className="inline-flex items-center gap-1">
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full ${
                                          task.lastRunStatus === "done"
                                            ? "bg-[var(--success)]"
                                            : task.lastRunStatus === "error"
                                              ? "bg-[var(--danger)]"
                                              : task.lastRunStatus === "running"
                                                ? "bg-[var(--accent)] animate-pulse"
                                                : "bg-[var(--ink-muted)]"
                                        }`}
                                      />
                                      <span>
                                        Last {formatRelativePast(task.lastRunAt, nowMs)}
                                      </span>
                                    </span>
                                  )}
                                  {task.runCount > 0 && (
                                    <span className="font-mono">
                                      {task.runCount} {task.runCount === 1 ? "run" : "runs"}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {isRunning && activeRun ? (
                                <button
                                  type="button"
                                  onClick={() => void handleStopRun(activeRun)}
                                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] text-[11.5px] font-medium cursor-pointer"
                                >
                                  <Square className="w-2.5 h-2.5 fill-current" />
                                  <span>Stop</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRunNow(task)}
                                  title="Run this task now in the background"
                                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[var(--border)] hover:border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[11.5px] font-medium text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
                                >
                                  {busy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Play className="w-2.5 h-2.5 fill-current text-[var(--accent-ink)]" />
                                  )}
                                  <span>Run</span>
                                </button>
                              )}

                              <button
                                type="button"
                                aria-label={`Edit ${task.name}`}
                                title="Edit schedule"
                                onClick={() =>
                                  onOpenEditor({ launchMode: "schedule", editingTask: task })
                                }
                                className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${task.name}`}
                                title="Delete automation"
                                onClick={() => handleDeleteTask(task)}
                                className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-6 text-center space-y-1.5">
                      <p className="text-[13.5px] font-medium text-[var(--ink)]">
                        {searchQuery.trim()
                          ? "No matching automations"
                          : "No scheduled automations yet"}
                      </p>
                      <p className="text-[12px] text-[var(--ink-muted)]">
                        {searchQuery.trim()
                          ? "Try a different search term or project filter."
                          : "Schedule recurring AI agents or local commands, or run an instant background task from here or via /bg in chat."}
                      </p>
                    </div>
                  )}

                  {/* Quick Starter Templates (shown when empty or toggled) */}
                  {(scopedTasks.length === 0 || showTemplates) && !searchQuery.trim() && (
                    <section className="space-y-2.5 pt-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.07em] text-[var(--ink-muted)]">
                        <Sparkles className="w-3 h-3" />
                        <span>Quick templates</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {STARTER_BLUEPRINTS.map((bp) => (
                          <button
                            key={bp.id}
                            type="button"
                            onClick={() =>
                              onOpenEditor({
                                launchMode: "schedule",
                                prefill: bp.prefill,
                                projectId: scopeProjectId || activeProjectId,
                              })
                            }
                            className="p-3 rounded-xl border border-[var(--border)] hover:border-[var(--border-strong)] bg-[var(--bg-surface)]/60 hover:bg-[var(--bg-surface)] text-left cursor-pointer transition-colors space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[12.5px] font-medium text-[var(--ink)]">
                                {bp.title}
                              </span>
                              <span className="text-[10.5px] font-mono text-[var(--ink-muted)] shrink-0">
                                {bp.cadence}
                              </span>
                            </div>
                            <p className="text-[11.5px] text-[var(--ink-secondary)] leading-snug">
                              {bp.subtitle}
                            </p>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              ) : (
                /* Run History Tab */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(
                        [
                          { id: "all", label: "All" },
                          { id: "running", label: "Active" },
                          { id: "done", label: "Completed" },
                          { id: "error", label: "Failed / Stopped" },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setHistoryFilter(f.id)}
                          aria-pressed={historyFilter === f.id}
                          className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                            historyFilter === f.id
                              ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                              : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5 min-w-0">
                      {(historyTaskOptions.length > 2 || Boolean(historyTaskFilter)) && (
                        <CustomSelect
                          value={historyTaskFilter}
                          options={historyTaskOptions}
                          onChange={setHistoryTaskFilter}
                          ariaLabel="Filter run history by task"
                          variant="ghost"
                          className="h-7 min-w-[110px] max-w-[180px]"
                          minMenuWidth={180}
                          align="right"
                        />
                      )}
                      <div className="relative w-44 sm:w-52">
                        <Search className="w-3 h-3 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          aria-label="Search run history"
                          value={historyQuery}
                          onChange={(e) => setHistoryQuery(e.target.value)}
                          placeholder="Search runs & output..."
                          className="w-full h-7 pl-7 pr-6 rounded-md bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                        />
                        {historyQuery && (
                          <button
                            type="button"
                            aria-label="Clear run history search"
                            onClick={() => setHistoryQuery("")}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {scopedRuns.length === 0 ? (
                    <div className="py-14 text-center space-y-1.5">
                      <History className="w-6 h-6 mx-auto text-[var(--ink-muted)] opacity-60" />
                      <p className="text-[13px] font-medium text-[var(--ink)]">
                        {runs.length > 0 && (historyFilter !== "all" || historyTaskFilter || historyQuery.trim())
                          ? "No matching runs"
                          : "No background runs recorded yet"}
                      </p>
                      <p className="text-[12px] text-[var(--ink-muted)]">
                        {runs.length > 0 && (historyFilter !== "all" || historyTaskFilter || historyQuery.trim())
                          ? "Adjust your status, task, or search filter to see earlier runs."
                          : "Run an automation, dispatch a background task, or type /bg in any chat."}
                      </p>
                      {runs.length > 0 && (historyFilter !== "all" || historyTaskFilter || historyQuery.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            setHistoryFilter("all");
                            setHistoryTaskFilter("");
                            setHistoryQuery("");
                          }}
                          className="mt-1 inline-flex items-center h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] text-[11.5px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                        >
                          Reset filters
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                      {scopedRuns.map((run) => {
                        const expanded = expandedRunId === run.id;
                        const isLive = run.status === "running" || run.status === "queued";
                        const busy = busyRunIds.has(run.id);
                        const liveDur = isLive
                          ? Math.max(0, nowMs - Date.parse(run.startedAt))
                          : run.durationMs;

                        return (
                          <div key={run.id} className="py-2.5">
                            <div className="flex items-start sm:items-center justify-between gap-3">
                              <button
                                type="button"
                                onClick={() => setExpandedRunId(expanded ? null : run.id)}
                                className="flex items-start gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                              >
                                <span className="mt-0.5 shrink-0">
                                  {isLive ? (
                                    <Loader2 className="w-3.5 h-3.5 text-[var(--accent-ink)] animate-spin" />
                                  ) : run.status === "done" ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)]" />
                                  ) : run.status === "cancelled" ? (
                                    <XCircle className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                                  ) : (
                                    <AlertCircle className="w-3.5 h-3.5 text-[var(--danger)]" />
                                  )}
                                </span>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-[13px] font-medium text-[var(--ink)] truncate">
                                      {run.taskName}
                                    </span>
                                    <span className="text-[10.5px] font-mono px-1.5 py-0.25 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                                      {run.triggerSource === "schedule"
                                        ? "Scheduled"
                                        : run.triggerSource === "background"
                                          ? "Background"
                                          : "Manual"}
                                    </span>
                                    {run.kind === "command" && run.exitCode !== null && (
                                      <span
                                        className={`text-[10.5px] font-mono ${
                                          run.exitCode === 0
                                            ? "text-[var(--success)]"
                                            : "text-[var(--danger)]"
                                        }`}
                                      >
                                        exit {run.exitCode}
                                      </span>
                                    )}
                                    {!scopeProjectId && run.projectName && (
                                      <span className="text-[11px] text-[var(--ink-muted)]">
                                        {run.projectName}
                                      </span>
                                    )}
                                  </div>

                                  <div className="text-[11.5px] text-[var(--ink-secondary)] truncate mt-0.5">
                                    {run.errorMessage || run.summary || run.promptOrCommand}
                                  </div>

                                  <div className="flex items-center gap-2.5 text-[10.5px] font-mono text-[var(--ink-muted)] mt-0.5">
                                    <span>{formatRelativePast(run.startedAt, nowMs)}</span>
                                    {liveDur !== null && liveDur !== undefined && (
                                      <span>{formatDuration(liveDur)}</span>
                                    )}
                                    <span className="inline-flex items-center gap-0.5">
                                      {expanded ? (
                                        <ChevronDown className="w-3 h-3" />
                                      ) : (
                                        <ChevronRight className="w-3 h-3" />
                                      )}
                                      <span>{expanded ? "Hide output" : "Details"}</span>
                                    </span>
                                  </div>
                                </div>
                              </button>

                              <div className="flex items-center gap-1 shrink-0">
                                {run.threadId && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenThread(run.projectId, run.threadId!)}
                                    className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[11.5px] font-medium text-[var(--ink)] cursor-pointer transition-colors"
                                  >
                                    <span>Thread</span>
                                    <ArrowUpRight className="w-3 h-3" />
                                  </button>
                                )}
                                {isLive ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleStopRun(run)}
                                    className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] text-[11.5px] font-medium cursor-pointer"
                                  >
                                    <Square className="w-2.5 h-2.5 fill-current" />
                                    <span>Stop</span>
                                  </button>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleRerun(run)}
                                      title="Run again"
                                      aria-label={`Re-run ${run.taskName}`}
                                      className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer transition-colors"
                                    >
                                      <RotateCw className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleDeleteRun(run)}
                                      title="Remove from history"
                                      aria-label={`Remove ${run.taskName} from history`}
                                      className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center justify-center cursor-pointer transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>

                            {expanded && (() => {
                              const liveOut = findLiveTerminalOutput(run);
                              const displayLog =
                                liveOut && run.errorMessage
                                  ? `Error: ${run.errorMessage}\n\n${liveOut}`
                                  : liveOut ||
                                    (run.errorMessage
                                      ? `${run.errorMessage}${run.summary ? `\n\n${run.summary}` : ""}`
                                      : run.summary);
                              return (
                              <div className="mt-2.5 ml-6 p-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="text-[11px] font-mono text-[var(--ink-muted)] break-all">
                                    {run.kind === "command" ? `$ ${run.promptOrCommand}` : run.promptOrCommand}
                                  </div>
                                  {displayLog && (
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          void safeCopyText(displayLog).then((ok) => {
                                            if (ok) {
                                              setCopiedLogRunId(run.id);
                                              setTimeout(
                                                () =>
                                                  setCopiedLogRunId((cur) =>
                                                    cur === run.id ? null : cur
                                                  ),
                                                1500
                                              );
                                            }
                                          });
                                        }}
                                        className="inline-flex items-center gap-1 h-6 px-2 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
                                      >
                                        {copiedLogRunId === run.id ? (
                                          <Check className="w-3 h-3 text-[var(--success)]" />
                                        ) : (
                                          <Copy className="w-3 h-3" />
                                        )}
                                        <span>{copiedLogRunId === run.id ? "Copied" : "Copy log"}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const blob = new Blob([displayLog], {
                                            type: "text/plain;charset=utf-8",
                                          });
                                          const url = URL.createObjectURL(blob);
                                          const a = document.createElement("a");
                                          a.href = url;
                                          a.download = `${run.taskName
                                            .toLowerCase()
                                            .replace(/[^a-z0-9]+/g, "-")
                                            .slice(0, 40) || "automation"}-${run.id.slice(0, 8)}.log`;
                                          document.body.appendChild(a);
                                          a.click();
                                          a.remove();
                                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                                        }}
                                        className="inline-flex items-center gap-1 h-6 px-2 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
                                      >
                                        <Download className="w-3 h-3" />
                                        <span>.log</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                                {displayLog && (
                                  <pre
                                    ref={(el) => {
                                      if (!el || !isLive) return;
                                      const distFromBottom =
                                        el.scrollHeight - el.scrollTop - el.clientHeight;
                                      if (distFromBottom < 48) {
                                        el.scrollTop = el.scrollHeight;
                                      }
                                    }}
                                    className="text-[11.5px] font-mono whitespace-pre-wrap break-words text-[var(--ink-secondary)] max-h-[260px] overflow-y-auto leading-relaxed"
                                  >
                                    {displayLog}
                                  </pre>
                                )}
                              </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
};
