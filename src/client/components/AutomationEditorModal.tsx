import { ModalHeader } from "./ModalHeader";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  CalendarClock,
  CheckCircle2,
  Clock,
  Cpu,
  Folder,
  Loader2,
  Play,
  Repeat,
  Shield,
  Terminal,
  Users,
} from "lucide-react";
import type {
  AutomationRun,
  AutomationSchedulePreview,
  AutomationScheduleType,
  AutomationTask,
  AutomationTaskKind,
  AutomationThreadMode,
  ConsultationDepth,
  Project,
  ProviderStatus,
} from "@shared/types";
import { api } from "../lib/api";
import { CustomSelect, type CustomSelectOption } from "./CustomSelect";
import { ToggleSwitch } from "./ToggleSwitch";

export interface AutomationDraftPrefill {
  name?: string;
  description?: string;
  kind?: AutomationTaskKind;
  prompt?: string;
  command?: string;
  scheduleType?: AutomationScheduleType;
  intervalMinutes?: number;
  timeOfDay?: string;
  daysOfWeek?: number[];
  cronExpression?: string;
  mode?: string;
  consultationDepth?: ConsultationDepth;
  threadMode?: AutomationThreadMode;
}

interface AutomationEditorModalProps {
  open: boolean;
  /** "schedule" creates or edits a saved automation; "background" launches an instant one-off background task */
  launchMode: "schedule" | "background";
  editingTask: AutomationTask | null;
  prefill?: AutomationDraftPrefill | null;
  projects: Project[];
  defaultProjectId: string | null;
  providersList: ProviderStatus[];
  activeProviderId: string;
  onClose: () => void;
  onSavedTask: (task: AutomationTask, isNew: boolean) => void;
  onLaunchedBackground: (run: AutomationRun) => void;
}

const SCHEDULE_TABS: Array<{ id: AutomationScheduleType; label: string }> = [
  { id: "interval", label: "Interval" },
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "cron", label: "Cron" },
  { id: "once", label: "Once" },
  { id: "manual", label: "Manual" },
];

const INTERVAL_PRESETS = [
  { mins: 15, label: "15m" },
  { mins: 30, label: "30m" },
  { mins: 60, label: "1h" },
  { mins: 180, label: "3h" },
  { mins: 360, label: "6h" },
  { mins: 720, label: "12h" },
];

const WEEKDAY_BUTTONS = [
  { day: 1, short: "M", label: "Monday" },
  { day: 2, short: "T", label: "Tuesday" },
  { day: 3, short: "W", label: "Wednesday" },
  { day: 4, short: "T", label: "Thursday" },
  { day: 5, short: "F", label: "Friday" },
  { day: 6, short: "S", label: "Saturday" },
  { day: 0, short: "S", label: "Sunday" },
];

const CRON_PRESETS = [
  { label: "Weekdays 09:00", expr: "0 9 * * 1-5" },
  { label: "Every 30m", expr: "*/30 * * * *" },
  { label: "Hourly", expr: "0 * * * *" },
  { label: "Monday 09:00", expr: "0 9 * * 1" },
];

const MODE_OPTIONS: CustomSelectOption[] = [
  { value: "accept-edits", label: "Accept edits", description: "Auto-approve file edits, ask on shell commands" },
  { value: "plan", label: "Plan (read-only)", description: "Analyze, inspect, and summarize without editing" },
  { value: "auto", label: "Full auto", description: "Autonomous edits and commands without prompts" },
  { value: "default", label: "Ask permissions", description: "Pause and ask before sensitive tools" },
];

const DEPTH_OPTIONS: CustomSelectOption[] = [
  { value: "auto_fast", label: "Team: Auto", description: "Project Manager consults relevant experts" },
  { value: "deep_panel", label: "Team: Deep panel", description: "Thorough multi-specialist review" },
  { value: "off", label: "Solo agent", description: "Direct model turn without expert routing" },
];

const THREAD_MODE_OPTIONS: CustomSelectOption[] = [
  { value: "new_thread", label: "New thread each run", description: "Fresh isolated thread per execution" },
  { value: "reuse_thread", label: "Reuse single thread", description: "Keep cumulative context in one thread" },
];

function toLocalDateTimeInputValue(isoOrDate?: string | Date | null): string {
  const d =
    isoOrDate instanceof Date
      ? isoOrDate
      : isoOrDate && Number.isFinite(Date.parse(isoOrDate))
        ? new Date(isoOrDate)
        : new Date(Date.now() + 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatPreviewTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sortModelsFeaturedFirst(models: ProviderStatus["models"]): CustomSelectOption[] {
  const rank = (name: string, val: string) => {
    const text = `${name} ${val}`.toLowerCase();
    if (text.includes("neon")) return 0;
    if (text.includes("astra")) return 1;
    return 2;
  };
  return [...models]
    .sort((a, b) => rank(a.name, a.value) - rank(b.name, b.value))
    .map((m) => ({ value: m.value, label: m.name }));
}

export const AutomationEditorModal: React.FC<AutomationEditorModalProps> = ({
  open,
  launchMode,
  editingTask,
  prefill = null,
  projects,
  defaultProjectId,
  providersList,
  activeProviderId,
  onClose,
  onSavedTask,
  onLaunchedBackground,
}) => {
  const isBackground = launchMode === "background" && !editingTask;
  const isEditing = Boolean(editingTask);

  const [projectId, setProjectId] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<AutomationTaskKind>("agent");
  const [prompt, setPrompt] = useState("");
  const [command, setCommand] = useState("");

  const [scheduleType, setScheduleType] = useState<AutomationScheduleType>("daily");
  const [intervalMinutes, setIntervalMinutes] = useState<number>(60);
  const [timeOfDay, setTimeOfDay] = useState("09:00");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 2, 3, 4, 5]);
  const [cronExpression, setCronExpression] = useState("0 9 * * 1-5");
  const [runAtLocal, setRunAtLocal] = useState(() => toLocalDateTimeInputValue());

  const [providerId, setProviderId] = useState(activeProviderId);
  const [model, setModel] = useState<string>("");
  const [thoughtLevel, setThoughtLevel] = useState<string>("high");
  const [mode, setMode] = useState("accept-edits");
  const [consultationDepth, setConsultationDepth] = useState<ConsultationDepth>("auto_fast");
  const [threadMode, setThreadMode] = useState<AutomationThreadMode>("new_thread");
  const [enabled, setEnabled] = useState(true);
  const [skipIfRunning, setSkipIfRunning] = useState(true);
  const [notifyOnComplete, setNotifyOnComplete] = useState(true);

  const [schedulePreview, setSchedulePreview] = useState<AutomationSchedulePreview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const backdropMouseDownRef = useRef(false);
  const wasOpenRef = useRef(false);
  const hydratedTargetKeyRef = useRef<string>("");
  const previewGenRef = useRef(0);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Hydrate form ONLY on closed->open transition or explicit editingTask target change (never wipe user drafts on background provider/quota refresh)
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      hydratedTargetKeyRef.current = "";
      return;
    }
    const targetKey = `${editingTask?.id ?? "new"}:${launchMode}:${prefill?.prompt ?? ""}`;
    if (wasOpenRef.current && hydratedTargetKeyRef.current === targetKey) {
      return;
    }
    wasOpenRef.current = true;
    hydratedTargetKeyRef.current = targetKey;
    setError(null);
    setSubmitting(false);

    if (editingTask) {
      setProjectId(editingTask.projectId);
      setName(editingTask.name);
      setDescription(editingTask.description);
      setKind(editingTask.kind);
      setPrompt(editingTask.prompt);
      setCommand(editingTask.command);
      setScheduleType(editingTask.scheduleType);
      setIntervalMinutes(editingTask.intervalMinutes ?? 60);
      setTimeOfDay(editingTask.timeOfDay ?? "09:00");
      setDaysOfWeek(
        editingTask.daysOfWeek.length > 0 ? editingTask.daysOfWeek : [1, 2, 3, 4, 5]
      );
      setCronExpression(editingTask.cronExpression ?? "0 9 * * 1-5");
      setRunAtLocal(toLocalDateTimeInputValue(editingTask.runAt));
      setProviderId(editingTask.providerId || activeProviderId);
      setModel(editingTask.model ?? "");
      setThoughtLevel(editingTask.thoughtLevel ?? "high");
      setMode(
        editingTask.mode === "bypass" ? "auto" : editingTask.mode || "accept-edits"
      );
      setConsultationDepth(editingTask.consultationDepth || "auto_fast");
      setThreadMode(editingTask.threadMode || "new_thread");
      setEnabled(editingTask.enabled);
      setSkipIfRunning(editingTask.skipIfRunning);
      setNotifyOnComplete(editingTask.notifyOnComplete);
    } else {
      const initialProject =
        (defaultProjectId && projects.some((p) => p.id === defaultProjectId)
          ? defaultProjectId
          : projects[0]?.id) ?? "";
      const defaultProv =
        providersList.find((p) => p.providerId === activeProviderId) ?? providersList[0] ?? null;

      setProjectId(initialProject);
      setName(prefill?.name ?? "");
      setDescription(prefill?.description ?? "");
      setKind(prefill?.kind ?? "agent");
      setPrompt(prefill?.prompt ?? "");
      setCommand(prefill?.command ?? "");
      setScheduleType(prefill?.scheduleType ?? "daily");
      setIntervalMinutes(prefill?.intervalMinutes ?? 60);
      setTimeOfDay(prefill?.timeOfDay ?? "09:00");
      setDaysOfWeek(prefill?.daysOfWeek ?? [1, 2, 3, 4, 5]);
      setCronExpression(prefill?.cronExpression ?? "0 9 * * 1-5");
      setRunAtLocal(toLocalDateTimeInputValue());
      setProviderId(defaultProv?.providerId ?? activeProviderId);
      setModel(defaultProv?.defaultModel ?? "");
      setThoughtLevel(defaultProv?.defaultThoughtLevel ?? "high");
      setMode(prefill?.mode ?? "accept-edits");
      setConsultationDepth(prefill?.consultationDepth ?? "auto_fast");
      setThreadMode(prefill?.threadMode ?? "new_thread");
      setEnabled(true);
      setSkipIfRunning(true);
      setNotifyOnComplete(true);
    }

    requestAnimationFrame(() => {
      if (launchMode === "background" && !editingTask) {
        promptInputRef.current?.focus();
      } else {
        nameInputRef.current?.focus();
      }
    });
  }, [open, editingTask, prefill, launchMode, defaultProjectId, projects, providersList, activeProviderId]);

  // Capture Escape cleanly while modal is open (yielding to open CustomSelect listboxes first)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        if (document.querySelector('[role="listbox"]')) return;
        e.preventDefault();
        e.stopPropagation();
        if (!submitting) onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, submitting, onClose]);

  // Debounced live schedule preview from server scheduleParser
  useEffect(() => {
    if (!open || isBackground) {
      setSchedulePreview(null);
      return;
    }
    const gen = ++previewGenRef.current;
    const timer = window.setTimeout(() => {
      const runAtIso =
        scheduleType === "once" && runAtLocal
          ? (() => {
              const ms = Date.parse(runAtLocal);
              return Number.isFinite(ms) ? new Date(ms).toISOString() : runAtLocal;
            })()
          : null;
      void api
        .previewAutomationSchedule({
          scheduleType,
          intervalMinutes: scheduleType === "interval" ? intervalMinutes : null,
          timeOfDay: scheduleType === "daily" || scheduleType === "weekly" ? timeOfDay : null,
          daysOfWeek: scheduleType === "weekly" ? daysOfWeek : undefined,
          cronExpression: scheduleType === "cron" ? cronExpression : null,
          runAt: runAtIso,
        })
        .then((res) => {
          if (previewGenRef.current === gen) setSchedulePreview(res);
        })
        .catch(() => {
          if (previewGenRef.current === gen) setSchedulePreview(null);
        });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [open, isBackground, scheduleType, intervalMinutes, timeOfDay, daysOfWeek, cronExpression, runAtLocal]);

  const selectedProvider = useMemo(
    () =>
      providersList.find((p) => p.providerId === providerId) ??
      providersList[0] ??
      null,
    [providersList, providerId]
  );

  const projectOptions = useMemo<CustomSelectOption[]>(
    () =>
      projects.map((p) => ({
        value: p.id,
        label: p.name,
        description: p.folders?.[0]?.split("/").filter(Boolean).slice(-2).join("/") || "Managed workspace",
      })),
    [projects]
  );

  const providerOptions = useMemo<CustomSelectOption[]>(
    () =>
      providersList.map((p) => ({
        value: p.providerId,
        label: p.providerId === "codex" ? "Codex / ChatGPT" : p.providerName,
      })),
    [providersList]
  );

  const modelOptions = useMemo<CustomSelectOption[]>(() => {
    const list = selectedProvider?.models ? sortModelsFeaturedFirst(selectedProvider.models) : [];
    const withDefault: CustomSelectOption[] = [
      { value: "", label: "Provider default" },
      ...list,
    ];
    if (model && !withDefault.some((o) => o.value === model)) {
      withDefault.push({ value: model, label: model });
    }
    return withDefault;
  }, [selectedProvider, model]);

  const effortOptions = useMemo<CustomSelectOption[]>(() => {
    const raw = selectedProvider?.thoughtLevels ?? [];
    if (raw.length > 0) {
      return raw.map((l) => ({ value: l.value, label: l.name }));
    }
    return [
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium" },
      { value: "high", label: "High" },
    ];
  }, [selectedProvider]);

  if (!open) return null;

  const toggleWeekday = (day: number) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  };

  const canSubmit =
    Boolean(projectId) &&
    (kind === "agent" ? Boolean(prompt.trim()) : Boolean(command.trim())) &&
    (isBackground || Boolean(name.trim())) &&
    (isBackground ||
      !schedulePreview ||
      schedulePreview.valid ||
      (!enabled && scheduleType === "once"));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (isBackground) {
        const run = await api.launchBackgroundTask({
          projectId,
          name: name.trim() || undefined,
          kind,
          prompt: kind === "agent" ? prompt.trim() : undefined,
          command: kind === "command" ? command.trim() : undefined,
          providerId,
          model: model || null,
          thoughtLevel: thoughtLevel || null,
          mode,
          consultationDepth,
        });
        onLaunchedBackground(run);
        onClose();
        return;
      }

      const runAtIso =
        scheduleType === "once" && runAtLocal
          ? (() => {
              const ms = Date.parse(runAtLocal);
              return Number.isFinite(ms) ? new Date(ms).toISOString() : runAtLocal;
            })()
          : null;

      const payload = {
        projectId,
        name: name.trim(),
        description: description.trim(),
        kind,
        prompt: kind === "agent" ? prompt.trim() : "",
        command: kind === "command" ? command.trim() : "",
        scheduleType,
        intervalMinutes: scheduleType === "interval" ? Math.max(1, Math.round(intervalMinutes)) : null,
        timeOfDay: scheduleType === "daily" || scheduleType === "weekly" ? timeOfDay : null,
        daysOfWeek: scheduleType === "weekly" ? daysOfWeek : [],
        cronExpression: scheduleType === "cron" ? cronExpression.trim() : null,
        runAt: runAtIso,
        providerId,
        model: model || null,
        thoughtLevel: thoughtLevel || null,
        mode,
        consultationDepth,
        threadMode,
        enabled,
        notifyOnComplete,
        skipIfRunning,
      };

      if (editingTask) {
        const updated = await api.updateAutomation(editingTask.id, payload);
        onSavedTask(updated, false);
      } else {
        const created = await api.createAutomation(payload);
        onSavedTask(created, true);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 modal-overlay flex items-center justify-center p-4"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget && !submitting) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          isBackground
            ? "Run background task"
            : isEditing
              ? "Edit scheduled automation"
              : "New scheduled automation"
        }
        onClick={(e) => e.stopPropagation()}
        className="studio-modal w-full max-w-[580px] overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Header */}
        <ModalHeader
          title={isBackground ? "Run background task" : isEditing ? "Edit automation" : "New scheduled automation"}
          onClose={onClose} disabled={submitting} closeLabel="Close modal"
        />

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto modal-padded space-y-3.5">
            {error && (
              <div
                role="alert"
                className="px-3 py-2 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] text-[12px]"
              >
                {error}
              </div>
            )}

            {/* Kind switch + Project selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  Task type
                </label>
                <div
                  role="group"
                  aria-label="Task type"
                  className="grid grid-cols-2 p-0.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] h-8"
                >
                  <button
                    type="button"
                    onClick={() => setKind("agent")}
                    aria-pressed={kind === "agent"}
                    className={`h-full rounded-md text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      kind === "agent"
                        ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>AI Agent</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setKind("command")}
                    aria-pressed={kind === "command"}
                    className={`h-full rounded-md text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      kind === "command"
                        ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    <span>Shell</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  Project
                </label>
                <CustomSelect
                  ariaLabel="Target project"
                  variant="field"
                  placement="down"
                  searchable={projects.length > 5}
                  value={projectId}
                  options={projectOptions}
                  onChange={setProjectId}
                  icon={<Folder className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
                />
              </div>
            </div>

            {/* Name */}
            <div className="space-y-1">
              <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                {isBackground ? "Label (optional)" : "Automation name"}
              </label>
              <input
                ref={nameInputRef}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  kind === "command"
                    ? "e.g. Nightly test suite"
                    : "e.g. Morning repo digest"
                }
                maxLength={100}
                className="w-full h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
              />
            </div>

            {/* Prompt or Command */}
            {kind === "agent" ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                    Prompt instructions
                  </label>
                  <span className="text-[10.5px] text-[var(--ink-muted)]">
                    Supports @expert and @forum mentions
                  </span>
                </div>
                <textarea
                  ref={promptInputRef}
                  rows={4}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe what SpruceFable should inspect, build, test, or summarize..."
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-y min-h-[88px]"
                />
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                    Shell command
                  </label>
                  <span className="text-[10.5px] text-[var(--ink-muted)]">
                    Runs in project root, zero LLM tokens
                  </span>
                </div>
                <input
                  type="text"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="e.g. npm test && npm run typecheck"
                  className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
              </div>
            )}

            {/* Agent Runtime Settings */}
            {kind === "agent" && (
              <div className="pt-2 border-t border-[var(--border)] space-y-2.5">
                <div className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                  Agent Runtime
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {providersList.length > 1 && (
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[var(--ink-muted)]">Provider</label>
                      <CustomSelect
                        ariaLabel="Provider"
                        variant="field"
                        placement="down"
                        value={providerId}
                        options={providerOptions}
                        onChange={(nextProvId) => {
                          setProviderId(nextProvId);
                          const prov = providersList.find((p) => p.providerId === nextProvId);
                          setModel(prov?.defaultModel ?? "");
                          setThoughtLevel(prov?.defaultThoughtLevel ?? "high");
                        }}
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="block text-[11px] text-[var(--ink-muted)]">Model</label>
                    <CustomSelect
                      ariaLabel="Model"
                      variant="field"
                      placement="down"
                      searchable={modelOptions.length > 6}
                      value={model}
                      options={modelOptions}
                      onChange={setModel}
                      icon={<Cpu className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-[var(--ink-muted)]">
                      Permission mode
                    </label>
                    <CustomSelect
                      ariaLabel="Permission mode"
                      variant="field"
                      placement="down"
                      value={mode}
                      options={MODE_OPTIONS}
                      onChange={setMode}
                      icon={<Shield className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
                    />
                    {mode === "default" && (
                      <p className="text-[11px] text-[var(--warning)] leading-snug pt-0.5">
                        Ask permissions pauses unattended runs until you approve tool prompts. Prefer Accept edits or Read-only for hands-free schedules.
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-[var(--ink-muted)]">
                      Reasoning effort
                    </label>
                    <CustomSelect
                      ariaLabel="Reasoning effort"
                      variant="field"
                      placement="down"
                      value={thoughtLevel}
                      options={effortOptions}
                      onChange={setThoughtLevel}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-[var(--ink-muted)]">Expert team</label>
                    <CustomSelect
                      ariaLabel="Expert team routing"
                      variant="field"
                      placement="down"
                      value={consultationDepth}
                      options={DEPTH_OPTIONS}
                      onChange={(v) => setConsultationDepth(v as ConsultationDepth)}
                      icon={<Users className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
                    />
                  </div>

                  {!isBackground && (
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[var(--ink-muted)]">
                        Thread history
                      </label>
                      <CustomSelect
                        ariaLabel="Thread strategy"
                        variant="field"
                        placement="down"
                        value={threadMode}
                        options={THREAD_MODE_OPTIONS}
                        onChange={(v) => setThreadMode(v as AutomationThreadMode)}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Schedule Builder (saved automations only) */}
            {!isBackground && (
              <div className="pt-2 border-t border-[var(--border)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                    Schedule
                  </span>
                  {schedulePreview?.valid && (
                    <span className="text-[11px] text-[var(--ink-secondary)]">
                      {schedulePreview.summary}
                    </span>
                  )}
                </div>

                {/* Schedule type segmented control */}
                <div
                  role="group"
                  aria-label="Schedule cadence"
                  className="grid grid-cols-3 sm:grid-cols-6 gap-1 p-0.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)]"
                >
                  {SCHEDULE_TABS.map((tab) => {
                    const active = scheduleType === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setScheduleType(tab.id)}
                        aria-pressed={active}
                        className={`h-7 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                          active
                            ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                            : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {/* Cadence-specific inputs */}
                {scheduleType === "interval" && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="flex items-center gap-1 flex-wrap">
                      {INTERVAL_PRESETS.map((p) => (
                        <button
                          key={p.mins}
                          type="button"
                          onClick={() => setIntervalMinutes(p.mins)}
                          className={`h-7 px-2 rounded-md text-[11.5px] font-mono border cursor-pointer transition-colors ${
                            intervalMinutes === p.mins
                              ? "bg-[var(--accent-soft)] border-[var(--accent-ring)] text-[var(--accent-ink)]"
                              : "bg-[var(--bg-canvas)] border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5 ml-auto">
                      <span className="text-[11.5px] text-[var(--ink-muted)]">Every</span>
                      <input
                        type="number"
                        min={1}
                        max={43200}
                        value={intervalMinutes || ""}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === "") {
                            setIntervalMinutes(0);
                            return;
                          }
                          const parsed = Number(raw);
                          if (Number.isFinite(parsed)) {
                            setIntervalMinutes(Math.max(0, Math.min(43200, Math.floor(parsed))));
                          }
                        }}
                        onBlur={() => {
                          if (!intervalMinutes || intervalMinutes < 1) {
                            setIntervalMinutes(1);
                          }
                        }}
                        aria-label="Interval in minutes"
                        className="w-20 h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12px] font-mono text-[var(--ink)]"
                      />
                      <span className="text-[11.5px] text-[var(--ink-muted)]">min</span>
                    </div>
                  </div>
                )}

                {(scheduleType === "daily" || scheduleType === "weekly") && (
                  <div className="space-y-2">
                    {scheduleType === "weekly" && (
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1">
                          {WEEKDAY_BUTTONS.map((d) => {
                            const active = daysOfWeek.includes(d.day);
                            return (
                              <button
                                key={d.day}
                                type="button"
                                aria-label={d.label}
                                aria-pressed={active}
                                onClick={() => toggleWeekday(d.day)}
                                className={`w-7 h-7 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                                  active
                                    ? "bg-[var(--accent-soft)] border-[var(--accent-ring)] text-[var(--accent-ink)]"
                                    : "bg-[var(--bg-canvas)] border-[var(--border)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                                }`}
                              >
                                {d.short}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setDaysOfWeek([1, 2, 3, 4, 5])}
                            className="text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                          >
                            Weekdays
                          </button>
                          <span className="text-[var(--border-strong)]">/</span>
                          <button
                            type="button"
                            onClick={() => setDaysOfWeek([0, 1, 2, 3, 4, 5, 6])}
                            className="text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                          >
                            Every day
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                      <label className="text-[12px] text-[var(--ink-secondary)]">Run at</label>
                      <input
                        type="time"
                        value={timeOfDay}
                        onChange={(e) => setTimeOfDay(e.target.value)}
                        aria-label="Run time"
                        className="h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12px] font-mono text-[var(--ink)]"
                      />
                      <span className="text-[11px] text-[var(--ink-muted)]">local time</span>
                    </div>
                  </div>
                )}

                {scheduleType === "cron" && (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={cronExpression}
                      onChange={(e) => setCronExpression(e.target.value)}
                      placeholder="0 9 * * 1-5"
                      aria-label="5-field cron expression"
                      className="w-full h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px] font-mono text-[var(--ink)]"
                    />
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {CRON_PRESETS.map((cp) => (
                        <button
                          key={cp.expr}
                          type="button"
                          onClick={() => setCronExpression(cp.expr)}
                          className="px-2 py-0.5 rounded-md text-[11px] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                        >
                          {cp.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {scheduleType === "once" && (
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                    <input
                      type="datetime-local"
                      value={runAtLocal}
                      onChange={(e) => setRunAtLocal(e.target.value)}
                      aria-label="Scheduled date and time"
                      className="h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12px] font-mono text-[var(--ink)]"
                    />
                  </div>
                )}

                {scheduleType === "manual" && (
                  <p className="text-[11.5px] text-[var(--ink-muted)]">
                    Saved as a reusable task. Trigger anytime from Automations, Command Palette, or Run now.
                  </p>
                )}

                {/* Live next-runs preview */}
                {schedulePreview && scheduleType !== "manual" && (
                  <div
                    className={`px-2.5 py-2 rounded-lg text-[11.5px] border ${
                      schedulePreview.valid
                        ? "bg-[var(--bg-canvas)] border-[var(--border)] text-[var(--ink-secondary)]"
                        : "bg-[var(--danger-soft)] border-[var(--danger)]/35 text-[var(--danger)]"
                    }`}
                  >
                    {schedulePreview.valid ? (
                      <div className="flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <span className="text-[var(--ink-muted)]">Next runs: </span>
                          <span className="font-mono text-[11px] text-[var(--ink)]">
                            {schedulePreview.nextRuns.map(formatPreviewTime).join("  |  ")}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <span>{schedulePreview.error || "Invalid schedule."}</span>
                    )}
                  </div>
                )}

                {/* Compact behavior switches */}
                <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between gap-4 flex-wrap text-[12px]">
                  <label className="inline-flex items-center gap-2 text-[var(--ink-secondary)] cursor-pointer">
                    <ToggleSwitch
                      checked={enabled}
                      onChange={setEnabled}
                      ariaLabel="Schedule enabled"
                    />
                    <span>Enabled</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-[var(--ink-secondary)] cursor-pointer">
                    <ToggleSwitch
                      checked={skipIfRunning}
                      onChange={setSkipIfRunning}
                      ariaLabel="Skip overlapping runs"
                    />
                    <span>Skip if running</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-[var(--ink-secondary)] cursor-pointer">
                    <ToggleSwitch
                      checked={notifyOnComplete}
                      onChange={setNotifyOnComplete}
                      ariaLabel="Notify on completion"
                    />
                    <span>Notify on finish</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="modal-footer between">
            <span className="text-[11px] text-[var(--ink-muted)] truncate">
              {isBackground
                ? "Runs asynchronously while you keep working."
                : "Runs locally while SpruceFable is open."}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="modal-button"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmit || submitting}
                className="modal-button primary"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isBackground ? (
                  <Play className="w-3 h-3 fill-current" />
                ) : (
                  <Repeat className="w-3 h-3" />
                )}
                <span>
                  {submitting
                    ? isBackground
                      ? "Launching..."
                      : "Saving..."
                    : isBackground
                      ? "Run in background"
                      : isEditing
                        ? "Save changes"
                        : "Create automation"}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
