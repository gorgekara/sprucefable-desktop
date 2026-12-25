import crypto from "node:crypto";
import type {
  AutomationRun,
  AutomationRunStatus,
  AutomationScheduleType,
  AutomationTask,
  AutomationTaskKind,
  AutomationThreadMode,
  AutomationTriggerSource,
  AutomationsSnapshot,
  ConsultationDepth,
  Project,
  Thread,
} from "../shared/types.js";
import type { HarnessDb } from "./db.js";
import type { ForumEngine } from "./experts/forumEngine.js";
import type { ExpertStore } from "./experts/store.js";
import type { ProjectHandoffService } from "./handoffService.js";
import type { McpService } from "./mcpService.js";
import type { ProviderRegistry } from "./providers/registry.js";
import { abortActiveThreadRun, launchThreadTurn } from "./routes/threads.js";
import {
  computeNextRunAt,
  describeSchedule,
  normalizeDaysOfWeek,
  parseTimeOfDay,
  previewSchedule,
  type ScheduleSpec,
} from "./scheduleParser.js";
import type { LocalTerminalService } from "./terminalService.js";
import type { WsHub } from "./wsHub.js";

const TICK_INTERVAL_MS = 15_000;
const MAX_CONCURRENT_BACKGROUND_RUNS = 4;
const MAX_SUMMARY_CHARS = 6_000;
const VALID_MODES = new Set(["default", "accept-edits", "plan", "auto", "bypass"]);
const VALID_SCHEDULE_TYPES = new Set<AutomationScheduleType>([
  "interval",
  "daily",
  "weekly",
  "cron",
  "once",
  "manual",
]);

interface ActiveRunTracker {
  runId: string;
  taskId: string | null;
  projectId: string;
  kind: AutomationTaskKind;
  startedAtMs: number;
  threadId: string | null;
  terminalRunId: string | null;
  cancelled: boolean;
}

interface PendingDispatchItem {
  run: AutomationRun;
  project: Project;
  task: AutomationTask | null;
  config: {
    kind: AutomationTaskKind;
    prompt: string;
    command: string;
    providerId: string;
    model: string | null;
    thoughtLevel: string | null;
    mode: string;
    consultationDepth: ConsultationDepth;
    threadMode: AutomationThreadMode;
    dedicatedThreadId: string | null;
  };
}

export interface CreateAutomationInput {
  projectId: string;
  name: string;
  description?: string;
  kind?: AutomationTaskKind;
  prompt?: string;
  command?: string;
  scheduleType?: AutomationScheduleType;
  intervalMinutes?: number | null;
  timeOfDay?: string | null;
  daysOfWeek?: number[];
  cronExpression?: string | null;
  runAt?: string | null;
  providerId?: string;
  model?: string | null;
  thoughtLevel?: string | null;
  mode?: string;
  consultationDepth?: ConsultationDepth;
  threadMode?: AutomationThreadMode;
  enabled?: boolean;
  notifyOnComplete?: boolean;
  skipIfRunning?: boolean;
}

export interface LaunchBackgroundTaskInput {
  projectId: string;
  name?: string;
  kind?: AutomationTaskKind;
  prompt?: string;
  command?: string;
  providerId?: string;
  model?: string | null;
  thoughtLevel?: string | null;
  mode?: string;
  consultationDepth?: ConsultationDepth;
}

function summarizeText(raw: string, maxChars = MAX_SUMMARY_CHARS): string {
  const clean = raw.replace(/\r\n/g, "\n").trim();
  if (!clean) return "";
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 3).trimEnd()}...`;
}

function summarizeTerminalTail(raw: string, maxChars = MAX_SUMMARY_CHARS): string {
  const clean = raw.replace(/\r\n/g, "\n").trim();
  if (!clean) return "";
  if (clean.length <= maxChars) return clean;
  return `...\n${clean.slice(-(maxChars - 4)).trimStart()}`;
}

function formatRunStamp(d = new Date()): string {
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export class AutomationService {
  private tickTimer: NodeJS.Timeout | null = null;
  private ticking = false;
  private activeRuns = new Map<string, ActiveRunTracker>();
  private activeRunsByTaskId = new Map<string, Set<string>>();
  private pendingQueue: PendingDispatchItem[] = [];

  constructor(
    private readonly deps: {
      db: HarnessDb;
      xQueue?: import("./xSchedule.js").XQueue;
      expertStore: ExpertStore;
      forumEngine: ForumEngine;
      handoffService: ProjectHandoffService;
      mcpService?: McpService;
      providers: ProviderRegistry;
      terminalService: LocalTerminalService;
      wsHub: WsHub;
    }
  ) {}

  public start(): void {
    // 1. Mark any stale running/queued runs left behind from a prior server restart as cancelled
    this.deps.db.recoverInterruptedAutomationRuns();

    // 2. Refresh overdue next_run_at timestamps cleanly so laptop sleep does not trigger a run stampede
    const now = new Date();
    const nowIso = now.toISOString();
    for (const task of this.deps.db.listAutomationTasks(undefined, false)) {
      if (!task.enabled || task.scheduleType === "manual") continue;
      if (!task.nextRunAt || task.nextRunAt <= nowIso) {
        if (task.scheduleType === "once") {
          // One-shot schedule already elapsed while offline; mark disabled instead of firing stale
          this.deps.db.updateAutomationTask(
            task.id,
            { enabled: false, nextRunAt: null },
            { touchUpdatedAt: false }
          );
          continue;
        }
        try {
          const nextRunAt = computeNextRunAt(task, now);
          this.deps.db.updateAutomationTask(task.id, { nextRunAt }, { touchUpdatedAt: false });
        } catch {
          this.deps.db.updateAutomationTask(
            task.id,
            { enabled: false, nextRunAt: null },
            { touchUpdatedAt: false }
          );
        }
      }
    }

    if (this.tickTimer) {
      clearInterval(this.tickTimer);
    }
    this.tickTimer = setInterval(() => {
      void this.deps.xQueue?.tick().catch(() => console.warn("X scheduler unavailable"));
      void this.tickDueTasks();
    }, TICK_INTERVAL_MS);
    this.tickTimer.unref();
  }

  public stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    // Cancel queued background items cleanly
    const nowIso = new Date().toISOString();
    while (this.pendingQueue.length > 0) {
      const item = this.pendingQueue.shift()!;
      this.deps.db.updateAutomationRun(item.run.id, {
        status: "cancelled",
        errorMessage: "Cancelled during server shutdown.",
        finishedAt: nowIso,
        durationMs: 0,
      });
    }
    // Abort active runs cleanly
    for (const tracker of Array.from(this.activeRuns.values())) {
      this.stopRun(tracker.runId);
    }
  }

  public stopProjectRuns(projectId: string): void {
    const nowIso = new Date().toISOString();
    this.pendingQueue = this.pendingQueue.filter((item) => {
      if (item.run.projectId !== projectId) return true;
      const cancelled = this.deps.db.updateAutomationRun(item.run.id, {
        status: "cancelled",
        errorMessage: "Cancelled because project was archived or deleted.",
        finishedAt: nowIso,
        durationMs: 0,
      });
      if (cancelled) {
        this.deps.wsHub.broadcast({ type: "automation.run_updated", run: cancelled });
      }
      return false;
    });
    for (const tracker of Array.from(this.activeRuns.values())) {
      if (tracker.projectId === projectId) {
        this.stopRun(tracker.runId);
      }
    }
  }

  public recomputeProjectSchedules(projectId: string): void {
    const now = new Date();
    const nowIso = now.toISOString();
    for (const task of this.deps.db.listAutomationTasks(projectId, false)) {
      if (!task.enabled || task.scheduleType === "manual") continue;
      if (task.nextRunAt && task.nextRunAt > nowIso) continue;
      if (task.scheduleType === "once") {
        const updated = this.deps.db.updateAutomationTask(
          task.id,
          { enabled: false, nextRunAt: null },
          { touchUpdatedAt: false }
        );
        if (updated) {
          this.deps.wsHub.broadcast({
            type: "automation.task_updated",
            task: this.enrichTask(updated),
          });
        }
        continue;
      }
      try {
        const nextRunAt = computeNextRunAt(task, now);
        const updated = this.deps.db.updateAutomationTask(
          task.id,
          { nextRunAt },
          { touchUpdatedAt: false }
        );
        if (updated) {
          this.deps.wsHub.broadcast({
            type: "automation.task_updated",
            task: this.enrichTask(updated),
          });
        }
      } catch {
        // leave disabled if invalid
      }
    }
  }

  public enrichTask(task: AutomationTask): AutomationTask {
    const activeSet = this.activeRunsByTaskId.get(task.id);
    const activeRunId = activeSet && activeSet.size > 0 ? Array.from(activeSet)[0] : null;
    let nextRuns: string[] = [];
    if (task.enabled && task.scheduleType !== "manual") {
      try {
        const nowMs = Date.now();
        const storedNextMs = task.nextRunAt ? Date.parse(task.nextRunAt) : Number.NaN;
        if (Number.isFinite(storedNextMs) && storedNextMs > nowMs) {
          if (task.scheduleType === "once") {
            nextRuns = [task.nextRunAt!];
          } else {
            const followups = previewSchedule(task, 2, new Date(storedNextMs)).nextRuns;
            nextRuns = [task.nextRunAt!, ...followups];
          }
        } else {
          nextRuns = previewSchedule(task, 3).nextRuns;
        }
      } catch {
        nextRuns = task.nextRunAt ? [task.nextRunAt] : [];
      }
    }
    return {
      ...task,
      scheduleLabel: describeSchedule(task),
      nextRuns,
      isRunning: Boolean(activeRunId),
      activeRunId,
    };
  }

  public getSnapshot(projectId?: string, runsLimit = 80): AutomationsSnapshot {
    const tasks = this.deps.db
      .listAutomationTasks(projectId, false)
      .map((t) => this.enrichTask(t));
    const runs = this.deps.db.listAutomationRuns({
      projectId,
      limit: runsLimit,
    });
    const activeRunCount = projectId
      ? Array.from(this.activeRuns.values()).filter((r) => r.projectId === projectId).length +
        this.pendingQueue.filter((q) => q.run.projectId === projectId).length
      : this.activeRuns.size + this.pendingQueue.length;
    return { tasks, runs, activeRunCount };
  }

  public previewScheduleConfig(spec: ScheduleSpec) {
    return previewSchedule(spec, 3, new Date());
  }

  public createTask(input: CreateAutomationInput): AutomationTask {
    const project = this.deps.db.getProject(input.projectId);
    if (!project || project.archivedAt) {
      throw new Error("Project not found or is archived.");
    }
    const normalized = this.normalizeTaskFields(input);
    const now = new Date();
    const nowIso = now.toISOString();
    const nextRunAt =
      normalized.enabled && normalized.scheduleType !== "manual"
        ? computeNextRunAt(normalized, now)
        : null;
    if (normalized.enabled && normalized.scheduleType === "once" && !nextRunAt) {
      throw new Error("One-shot scheduled time must be in the future.");
    }

    const created = this.deps.db.createAutomationTask({
      id: crypto.randomUUID(),
      projectId: project.id,
      name: normalized.name,
      description: normalized.description,
      kind: normalized.kind,
      prompt: normalized.prompt,
      command: normalized.command,
      scheduleType: normalized.scheduleType,
      intervalMinutes: normalized.intervalMinutes,
      timeOfDay: normalized.timeOfDay,
      daysOfWeek: normalized.daysOfWeek,
      cronExpression: normalized.cronExpression,
      runAt: normalized.runAt,
      providerId: normalized.providerId,
      model: normalized.model,
      thoughtLevel: normalized.thoughtLevel,
      mode: normalized.mode,
      consultationDepth: normalized.consultationDepth,
      threadMode: normalized.threadMode,
      dedicatedThreadId: null,
      enabled: normalized.enabled,
      notifyOnComplete: normalized.notifyOnComplete,
      skipIfRunning: normalized.skipIfRunning,
      lastRunAt: null,
      lastRunStatus: null,
      nextRunAt,
      runCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const enriched = this.enrichTask(created);
    this.deps.wsHub.broadcast({ type: "automation.task_updated", task: enriched });
    return enriched;
  }

  public updateTask(id: string, patch: Partial<CreateAutomationInput>): AutomationTask {
    const existing = this.deps.db.getAutomationTask(id);
    if (!existing) {
      throw new Error("Automation task not found.");
    }
    const targetProjectId = patch.projectId ?? existing.projectId;
    const project = this.deps.db.getProject(targetProjectId);
    if (!project || project.archivedAt) {
      throw new Error("Target project not found or is archived.");
    }

    const mergedInput: CreateAutomationInput = {
      projectId: targetProjectId,
      name: patch.name !== undefined ? patch.name : existing.name,
      description: patch.description !== undefined ? patch.description : existing.description,
      kind: patch.kind !== undefined ? patch.kind : existing.kind,
      prompt: patch.prompt !== undefined ? patch.prompt : existing.prompt,
      command: patch.command !== undefined ? patch.command : existing.command,
      scheduleType: patch.scheduleType !== undefined ? patch.scheduleType : existing.scheduleType,
      intervalMinutes:
        patch.intervalMinutes !== undefined ? patch.intervalMinutes : existing.intervalMinutes,
      timeOfDay: patch.timeOfDay !== undefined ? patch.timeOfDay : existing.timeOfDay,
      daysOfWeek: patch.daysOfWeek !== undefined ? patch.daysOfWeek : existing.daysOfWeek,
      cronExpression:
        patch.cronExpression !== undefined ? patch.cronExpression : existing.cronExpression,
      runAt: patch.runAt !== undefined ? patch.runAt : existing.runAt,
      providerId: patch.providerId !== undefined ? patch.providerId : existing.providerId,
      model: patch.model !== undefined ? patch.model : existing.model,
      thoughtLevel: patch.thoughtLevel !== undefined ? patch.thoughtLevel : existing.thoughtLevel,
      mode: patch.mode !== undefined ? patch.mode : existing.mode,
      consultationDepth:
        patch.consultationDepth !== undefined
          ? patch.consultationDepth
          : existing.consultationDepth,
      threadMode: patch.threadMode !== undefined ? patch.threadMode : existing.threadMode,
      enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
      notifyOnComplete:
        patch.notifyOnComplete !== undefined ? patch.notifyOnComplete : existing.notifyOnComplete,
      skipIfRunning:
        patch.skipIfRunning !== undefined ? patch.skipIfRunning : existing.skipIfRunning,
    };

    const normalized = this.normalizeTaskFields(mergedInput);
    const now = new Date();
    const nextRunAt =
      normalized.enabled && normalized.scheduleType !== "manual"
        ? computeNextRunAt(normalized, now)
        : null;
    if (normalized.enabled && normalized.scheduleType === "once" && !nextRunAt) {
      throw new Error("One-shot scheduled time must be in the future.");
    }

    const projectChanged = targetProjectId !== existing.projectId;
    const updated = this.deps.db.updateAutomationTask(id, {
      projectId: targetProjectId,
      name: normalized.name,
      description: normalized.description,
      kind: normalized.kind,
      prompt: normalized.prompt,
      command: normalized.command,
      scheduleType: normalized.scheduleType,
      intervalMinutes: normalized.intervalMinutes,
      timeOfDay: normalized.timeOfDay,
      daysOfWeek: normalized.daysOfWeek,
      cronExpression: normalized.cronExpression,
      runAt: normalized.runAt,
      providerId: normalized.providerId,
      model: normalized.model,
      thoughtLevel: normalized.thoughtLevel,
      mode: normalized.mode,
      consultationDepth: normalized.consultationDepth,
      threadMode: normalized.threadMode,
      dedicatedThreadId: projectChanged ? null : existing.dedicatedThreadId,
      enabled: normalized.enabled,
      notifyOnComplete: normalized.notifyOnComplete,
      skipIfRunning: normalized.skipIfRunning,
      nextRunAt,
    });
    if (!updated) {
      throw new Error("Automation task not found.");
    }
    const enriched = this.enrichTask(updated);
    this.deps.wsHub.broadcast({ type: "automation.task_updated", task: enriched });
    return enriched;
  }

  public deleteTask(id: string): boolean {
    const existing = this.deps.db.getAutomationTask(id);
    if (!existing) return false;
    const activeRunIds = Array.from(this.activeRunsByTaskId.get(id) ?? []);
    for (const activeRunId of activeRunIds) {
      this.stopRun(activeRunId);
    }
    // Remove any queued entries for this task
    this.pendingQueue = this.pendingQueue.filter((item) => {
      if (item.task?.id !== id) return true;
      const cancelled = this.deps.db.updateAutomationRun(item.run.id, {
        status: "cancelled",
        errorMessage: "Automation task was deleted while queued.",
        finishedAt: new Date().toISOString(),
        durationMs: 0,
      });
      if (cancelled) {
        this.deps.wsHub.broadcast({ type: "automation.run_updated", run: cancelled });
      }
      return false;
    });
    const ok = this.deps.db.deleteAutomationTask(id);
    if (ok) {
      this.deps.wsHub.broadcast({
        type: "automation.task_deleted",
        projectId: existing.projectId,
        taskId: id,
      });
    }
    return ok;
  }

  public async runTaskNow(
    taskId: string,
    triggerSource: AutomationTriggerSource = "manual"
  ): Promise<AutomationRun> {
    const task = this.deps.db.getAutomationTask(taskId);
    if (!task) {
      throw new Error("Automation task not found.");
    }
    const project = this.deps.db.getProject(task.projectId);
    if (!project || project.archivedAt) {
      throw new Error("Project for this automation is missing or archived.");
    }
    if (
      task.skipIfRunning &&
      ((this.activeRunsByTaskId.get(task.id)?.size ?? 0) > 0 ||
        this.pendingQueue.some((q) => q.task?.id === task.id))
    ) {
      throw new Error(`"${task.name}" is already running or queued.`);
    }
    return this.enqueueOrExecute({
      project,
      task,
      taskName: task.name,
      triggerSource,
      config: {
        kind: task.kind,
        prompt: task.prompt,
        command: task.command,
        providerId: task.providerId,
        model: task.model,
        thoughtLevel: task.thoughtLevel,
        mode: task.mode,
        consultationDepth: task.consultationDepth,
        threadMode: task.threadMode,
        dedicatedThreadId: task.dedicatedThreadId,
      },
    });
  }

  public async launchBackgroundTask(input: LaunchBackgroundTaskInput): Promise<AutomationRun> {
    const project = this.deps.db.getProject(input.projectId);
    if (!project || project.archivedAt) {
      throw new Error("Project not found or is archived.");
    }
    const kind: AutomationTaskKind = input.kind === "command" ? "command" : "agent";
    const prompt = String(input.prompt ?? "").trim();
    const command = String(input.command ?? "").trim();
    if (kind === "agent" && !prompt) {
      throw new Error("Enter a prompt for the background agent task.");
    }
    if (kind === "command" && !command) {
      throw new Error("Enter a shell command to run in the background.");
    }

    const fallbackName =
      kind === "command"
        ? command.replace(/\s+/g, " ").slice(0, 48)
        : prompt.replace(/\s+/g, " ").slice(0, 48);
    const name = String(input.name ?? "").trim().slice(0, 90) || fallbackName;
    if (kind === "agent" && input.providerId && !this.deps.providers.has(input.providerId)) {
      throw new Error("Choose an available provider for this automation.");
    }
    const providerId =
      input.providerId && this.deps.providers.has(input.providerId)
        ? input.providerId
        : this.deps.providers.getDefaultId();
    const provider = this.deps.providers.get(providerId);
    const status = await provider.getStatus().catch(() => null);
    const mode =
      typeof input.mode === "string" && VALID_MODES.has(input.mode.trim())
        ? input.mode.trim()
        : "accept-edits";
    const consultationDepth: ConsultationDepth =
      input.consultationDepth === "off" ||
      input.consultationDepth === "deep_panel" ||
      input.consultationDepth === "auto_fast"
        ? input.consultationDepth
        : "auto_fast";

    return this.enqueueOrExecute({
      project,
      task: null,
      taskName: name,
      triggerSource: "background",
      config: {
        kind,
        prompt,
        command,
        providerId,
        model: input.model !== undefined ? input.model : status?.defaultModel ?? null,
        thoughtLevel:
          input.thoughtLevel !== undefined
            ? input.thoughtLevel
            : status?.defaultThoughtLevel ?? "high",
        mode,
        consultationDepth,
        threadMode: "new_thread",
        dedicatedThreadId: null,
      },
    });
  }

  public async rerunPastRun(runId: string): Promise<AutomationRun> {
    const past = this.deps.db.getAutomationRun(runId);
    if (!past) {
      throw new Error("Run record not found.");
    }
    if (past.taskId) {
      const existingTask = this.deps.db.getAutomationTask(past.taskId);
      if (existingTask) {
        return this.runTaskNow(existingTask.id, "manual");
      }
    }
    return this.launchBackgroundTask({
      projectId: past.projectId,
      name: past.taskName,
      kind: past.kind,
      prompt: past.kind === "agent" ? past.promptOrCommand : "",
      command: past.kind === "command" ? past.promptOrCommand : "",
      providerId: past.providerId ?? undefined,
      model: past.model !== undefined ? past.model : undefined,
      thoughtLevel: past.thoughtLevel !== undefined ? past.thoughtLevel : undefined,
      mode: past.mode ?? undefined,
      consultationDepth: past.consultationDepth ?? undefined,
    });
  }

  public stopRun(runId: string): boolean {
    // Check pending queue first
    const qIdx = this.pendingQueue.findIndex((q) => q.run.id === runId);
    if (qIdx >= 0) {
      const [item] = this.pendingQueue.splice(qIdx, 1);
      const finishedAt = new Date().toISOString();
      const updated = this.deps.db.updateAutomationRun(runId, {
        status: "cancelled",
        errorMessage: "Cancelled before execution started.",
        finishedAt,
        durationMs: 0,
      });
      if (updated) {
        this.deps.wsHub.broadcast({ type: "automation.run_updated", run: updated });
      }
      if (item.task) {
        const refreshedTask = this.deps.db.getAutomationTask(item.task.id);
        if (refreshedTask) {
          this.deps.wsHub.broadcast({
            type: "automation.task_updated",
            task: this.enrichTask(refreshedTask),
          });
        }
      }
      return true;
    }

    const tracker = this.activeRuns.get(runId);
    if (!tracker) return false;
    tracker.cancelled = true;

    if (tracker.kind === "command" && tracker.terminalRunId) {
      const stopped = this.deps.terminalService.stopRun(tracker.terminalRunId);
      if (!stopped) {
        this.finalizeRun(runId, {
          status: "cancelled",
          summary: "Stopped by user.",
          errorMessage: null,
          exitCode: null,
        });
      }
      return true;
    }

    if (tracker.kind === "agent" && tracker.threadId) {
      const thread = this.deps.db.getThread(tracker.threadId);
      abortActiveThreadRun(tracker.threadId);
      if (thread && this.deps.providers.has(thread.providerId)) {
        void this.deps.providers.get(thread.providerId).cancelTurn(tracker.threadId).catch(() => undefined);
      }
      this.deps.wsHub.cancelThreadPermissions(tracker.threadId);
      const streamingMsgs = this.deps.db
        .listMessages(tracker.threadId)
        .filter((m) => m.status === "streaming");
      for (const sm of streamingMsgs) {
        const cancelledMsg = this.deps.db.updateMessage(sm.id, { status: "cancelled" });
        if (cancelledMsg) {
          this.deps.wsHub.broadcast({
            type: "message.completed",
            threadId: tracker.threadId,
            projectId: tracker.projectId,
            message: cancelledMsg,
          });
        }
      }
      const updatedThread = this.deps.db.updateThread(tracker.threadId, { isRunning: false });
      this.deps.wsHub.broadcast({
        type: "thread.status",
        threadId: tracker.threadId,
        isRunning: false,
      });
      if (updatedThread) {
        this.deps.wsHub.broadcast({ type: "thread.updated", thread: updatedThread });
      }
      // Guarantee run finalization even if the aborted turn exited early
      this.finalizeRun(runId, {
        status: "cancelled",
        summary: "Stopped by user.",
        errorMessage: null,
        exitCode: null,
      });
      return true;
    }

    this.finalizeRun(runId, {
      status: "cancelled",
      summary: "Stopped by user.",
      errorMessage: null,
      exitCode: null,
    });
    return true;
  }

  public deleteRun(runId: string): boolean {
    if (this.activeRuns.has(runId) || this.pendingQueue.some((q) => q.run.id === runId)) {
      throw new Error("Stop the active run before removing it from history.");
    }
    const ok = this.deps.db.deleteAutomationRun(runId);
    if (ok) {
      this.deps.wsHub.broadcast({ type: "automation.run_deleted", runId });
    }
    return ok;
  }

  private async tickDueTasks(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = new Date();
      const nowMs = now.getTime();
      const nowIso = now.toISOString();
      const dueTasks = this.deps.db.listDueAutomationTasks(nowIso);
      const SLEEP_STALE_WINDOW_MS = 10 * 60 * 1000;

      for (const task of dueTasks) {
        const dueMs = task.nextRunAt ? Date.parse(task.nextRunAt) : nowMs;
        const missedByWake = Number.isFinite(dueMs) && nowMs - dueMs > SLEEP_STALE_WINDOW_MS;
        // Compute & persist next run timestamp FIRST so a long-running task never double-fires on the next tick
        if (task.scheduleType === "once") {
          const updated = this.deps.db.updateAutomationTask(
            task.id,
            { enabled: false, nextRunAt: null },
            { touchUpdatedAt: false }
          );
          if (updated) {
            this.deps.wsHub.broadcast({
              type: "automation.task_updated",
              task: this.enrichTask(updated),
            });
          }
          if (missedByWake) continue;
        } else {
          let nextIso: string | null = null;
          try {
            nextIso = computeNextRunAt(task, now);
          } catch {
            nextIso = null;
          }
          const updated = this.deps.db.updateAutomationTask(
            task.id,
            { nextRunAt: nextIso, enabled: nextIso ? task.enabled : false },
            { touchUpdatedAt: false }
          );
          if (updated) {
            this.deps.wsHub.broadcast({
              type: "automation.task_updated",
              task: this.enrichTask(updated),
            });
          }
          // Avoid sleep/wake stampedes of tasks missed by >10 minutes while laptop slept
          if (missedByWake) continue;
        }

        const alreadyQueued = this.pendingQueue.some((q) => q.task?.id === task.id);
        if (task.skipIfRunning && ((this.activeRunsByTaskId.get(task.id)?.size ?? 0) > 0 || alreadyQueued)) {
          continue;
        }
        try {
          await this.runTaskNow(task.id, "schedule");
        } catch {
          // Non-fatal; individual failure already recorded or skipped
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async enqueueOrExecute(params: {
    project: Project;
    task: AutomationTask | null;
    taskName: string;
    triggerSource: AutomationTriggerSource;
    config: PendingDispatchItem["config"];
  }): Promise<AutomationRun> {
    const nowIso = new Date().toISOString();
    const shouldQueue = this.activeRuns.size >= MAX_CONCURRENT_BACKGROUND_RUNS;
    const promptOrCommand =
      params.config.kind === "command" ? params.config.command : params.config.prompt;

    const run = this.deps.db.createAutomationRun({
      id: crypto.randomUUID(),
      taskId: params.task?.id ?? null,
      projectId: params.project.id,
      taskName: params.taskName,
      kind: params.config.kind,
      triggerSource: params.triggerSource,
      status: shouldQueue ? "queued" : "running",
      threadId: null,
      messageId: null,
      terminalRunId: null,
      promptOrCommand,
      providerId: params.config.providerId,
      model: params.config.model,
      thoughtLevel: params.config.thoughtLevel,
      mode: params.config.mode,
      consultationDepth: params.config.consultationDepth,
      summary: shouldQueue ? "Queued behind active background tasks..." : "",
      errorMessage: null,
      exitCode: null,
      startedAt: nowIso,
      finishedAt: null,
      durationMs: null,
    });

    this.deps.wsHub.broadcast({ type: "automation.run_updated", run });

    const item: PendingDispatchItem = {
      run,
      project: params.project,
      task: params.task,
      config: params.config,
    };

    if (shouldQueue) {
      this.pendingQueue.push(item);
      return run;
    }

    return this.executeDispatchItem(item);
  }

  private async executeDispatchItem(item: PendingDispatchItem): Promise<AutomationRun> {
    const { project, task, config } = item;
    const runId = item.run.id;
    const startedAtMs = Date.now();
    const tracker: ActiveRunTracker = {
      runId,
      taskId: task?.id ?? null,
      projectId: project.id,
      kind: config.kind,
      startedAtMs,
      threadId: null,
      terminalRunId: null,
      cancelled: false,
    };
    this.activeRuns.set(runId, tracker);
    const freshTask = task ? this.deps.db.getAutomationTask(task.id) ?? task : null;
    if (freshTask) {
      const set = this.activeRunsByTaskId.get(freshTask.id) ?? new Set<string>();
      set.add(runId);
      this.activeRunsByTaskId.set(freshTask.id, set);
      const updatedTask = this.deps.db.updateAutomationTask(
        freshTask.id,
        {
          lastRunAt: new Date(startedAtMs).toISOString(),
          lastRunStatus: "running",
          runCount: freshTask.runCount + 1,
        },
        { touchUpdatedAt: false }
      );
      if (updatedTask) {
        this.deps.wsHub.broadcast({
          type: "automation.task_updated",
          task: this.enrichTask(updatedTask),
        });
      }
    }

    try {
      if (config.kind === "command") {
        const { runId: terminalRunId } = this.deps.terminalService.runCommand(
          project.id,
          project.path,
          config.command,
          {
            timeoutMs: 15 * 60_000,
            onFinished: (res) => {
              const status: AutomationRunStatus =
                tracker.cancelled || res.stopped
                  ? "cancelled"
                  : res.exitCode === 0
                    ? "done"
                    : "error";
              this.finalizeRun(runId, {
                status,
                summary:
                  summarizeTerminalTail(res.output) ||
                  (status === "done"
                    ? "Command exited cleanly with code 0."
                    : status === "cancelled"
                      ? "Command stopped."
                      : `Command exited with code ${res.exitCode}.`),
                errorMessage:
                  status === "error"
                    ? res.errorMessage || `Exited with code ${res.exitCode}`
                    : null,
                exitCode: res.exitCode,
              });
            },
          }
        );
        tracker.terminalRunId = terminalRunId;
        if (!this.activeRuns.has(runId)) {
          return this.deps.db.getAutomationRun(runId) ?? item.run;
        }
        const runningRun =
          this.deps.db.updateAutomationRun(runId, {
            status: "running",
            terminalRunId,
            summary: `Running command: ${config.command}`,
          }) ?? item.run;
        this.deps.wsHub.broadcast({ type: "automation.run_updated", run: runningRun });
        return runningRun;
      }

      // Agent background/scheduled execution
      const providerId = config.providerId;
      if (!this.deps.providers.has(providerId) ||
          (project.allowedProviderIds && !project.allowedProviderIds.includes(providerId))) {
        throw new Error("The automation provider is unavailable for this project. Check Settings → Providers.");
      }
      const provider = this.deps.providers.get(providerId);
      const providerStatus = await provider.getStatus().catch(() => null);
      if (tracker.cancelled || !this.activeRuns.has(runId)) {
        return this.deps.db.getAutomationRun(runId) ?? item.run;
      }
      const resolvedModel = config.model ?? providerStatus?.defaultModel ?? null;
      const resolvedThought = config.thoughtLevel ?? providerStatus?.defaultThoughtLevel ?? "high";
      const resolvedMode = VALID_MODES.has(config.mode) ? config.mode : "accept-edits";

      const latestTaskForThread = freshTask
        ? this.deps.db.getAutomationTask(freshTask.id) ?? freshTask
        : null;
      const dedicatedThreadId = latestTaskForThread?.dedicatedThreadId ?? config.dedicatedThreadId;
      let targetThread: Thread | null = null;
      if (latestTaskForThread && config.threadMode === "reuse_thread" && dedicatedThreadId) {
        const candidate = this.deps.db.getThread(dedicatedThreadId);
        if (
          candidate &&
          candidate.projectId === project.id &&
          !candidate.archivedAt &&
          !candidate.isRunning
        ) {
          targetThread = candidate;
        }
      }

      if (!targetThread) {
        const nowIso = new Date().toISOString();
        const prefix = task ? "Auto" : "BG";
        const threadTitle =
          task && config.threadMode === "reuse_thread"
            ? `${prefix}: ${item.run.taskName}`
            : `${prefix}: ${item.run.taskName} (${formatRunStamp()})`;
        targetThread = this.deps.db.createThread({
          id: crypto.randomUUID(),
          projectId: project.id,
          title: threadTitle.slice(0, 110),
          providerId: provider.id,
          providerSessionId: null,
          model: resolvedModel,
          thoughtLevel: resolvedThought,
          mode: resolvedMode,
          consultationDepth: config.consultationDepth,
          expertsOnly: false,
          isRunning: false,
          hasUnread: false,
          isSubagent: !task,
          subagentRole: !task ? "Background Agent" : null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        this.deps.wsHub.broadcast({ type: "thread.updated", thread: targetThread });
        if (task && config.threadMode === "reuse_thread") {
          this.deps.db.updateAutomationTask(
            task.id,
            { dedicatedThreadId: targetThread.id },
            { touchUpdatedAt: false }
          );
        }
      } else if (targetThread.providerId !== provider.id) {
        targetThread =
          this.deps.db.updateThread(targetThread.id, {
            providerId: provider.id,
            providerSessionId: null,
          }) ?? targetThread;
      }

      tracker.threadId = targetThread.id;

      const { assistantMessage } = launchThreadTurn({
        db: this.deps.db,
        expertStore: this.deps.expertStore,
        forumEngine: this.deps.forumEngine,
        handoffService: this.deps.handoffService,
        mcpService: this.deps.mcpService,
        terminalService: this.deps.terminalService,
        provider,
        providers: this.deps.providers,
        wsHub: this.deps.wsHub,
        project,
        thread: targetThread,
        prompt: config.prompt,
        attachments: [],
        model: resolvedModel,
        thoughtLevel: resolvedThought,
        mode: resolvedMode,
        consultationDepth: config.consultationDepth,
        expertsOnly: false,
        onFinished: (res) => {
          const finalStatus: AutomationRunStatus = tracker.cancelled ? "cancelled" : res.status;
          const replyText = res.message?.content ?? "";
          const summary =
            summarizeText(replyText) ||
            (finalStatus === "done"
              ? "Completed cleanly. Open the thread to inspect details."
              : finalStatus === "cancelled"
                ? "Run cancelled."
                : res.errorMessage || "Run failed.");
          this.finalizeRun(runId, {
            status: finalStatus,
            summary,
            errorMessage:
              finalStatus === "error"
                ? res.errorMessage || res.message?.errorMessage || "Agent turn failed."
                : null,
            exitCode: null,
          });
        },
      });

      if (!this.activeRuns.has(runId)) {
        return this.deps.db.getAutomationRun(runId) ?? item.run;
      }
      const runningRun =
        this.deps.db.updateAutomationRun(runId, {
          status: "running",
          threadId: targetThread.id,
          messageId: assistantMessage.id,
          summary: `Running with ${provider.name}...`,
        }) ?? item.run;
      this.deps.wsHub.broadcast({ type: "automation.run_updated", run: runningRun });
      return runningRun;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.finalizeRun(runId, {
        status: "error",
        summary: `Failed to start: ${msg}`,
        errorMessage: msg,
        exitCode: config.kind === "command" ? 1 : null,
      });
      return this.deps.db.getAutomationRun(runId) ?? item.run;
    }
  }

  private finalizeRun(
    runId: string,
    outcome: {
      status: AutomationRunStatus;
      summary: string;
      errorMessage: string | null;
      exitCode: number | null;
    }
  ): void {
    const tracker = this.activeRuns.get(runId);
    if (!tracker) return;
    this.activeRuns.delete(runId);
    if (tracker.taskId) {
      const set = this.activeRunsByTaskId.get(tracker.taskId);
      if (set) {
        set.delete(runId);
        if (set.size === 0) {
          this.activeRunsByTaskId.delete(tracker.taskId);
        }
      }
    }

    const finishedAt = new Date().toISOString();
    const durationMs = Math.max(0, Date.now() - tracker.startedAtMs);
    const updatedRun = this.deps.db.updateAutomationRun(runId, {
      status: outcome.status,
      summary: outcome.summary,
      errorMessage: outcome.errorMessage,
      exitCode: outcome.exitCode,
      finishedAt,
      durationMs,
    });
    if (updatedRun) {
      this.deps.wsHub.broadcast({ type: "automation.run_updated", run: updatedRun });
    }

    if (tracker.taskId) {
      const updatedTask = this.deps.db.updateAutomationTask(
        tracker.taskId,
        {
          lastRunAt: finishedAt,
          lastRunStatus: outcome.status,
        },
        { touchUpdatedAt: false }
      );
      if (updatedTask) {
        this.deps.wsHub.broadcast({
          type: "automation.task_updated",
          task: this.enrichTask(updatedTask),
        });
      }
    }

    // Drain the next queued background task if a slot opened up
    this.drainPendingQueue();
  }

  private drainPendingQueue(): void {
    while (this.activeRuns.size < MAX_CONCURRENT_BACKGROUND_RUNS && this.pendingQueue.length > 0) {
      const next = this.pendingQueue.shift()!;
      void this.executeDispatchItem(next);
    }
  }

  private normalizeTaskFields(input: CreateAutomationInput) {
    const name = String(input.name ?? "").trim().slice(0, 100);
    if (!name) {
      throw new Error("Automation name is required.");
    }
    const kind: AutomationTaskKind = input.kind === "command" ? "command" : "agent";
    const prompt = String(input.prompt ?? "").trim();
    const command = String(input.command ?? "").trim();
    if (kind === "agent" && !prompt) {
      throw new Error("Agent prompt is required.");
    }
    if (kind === "command" && !command) {
      throw new Error("Shell command is required.");
    }

    const scheduleType: AutomationScheduleType =
      input.scheduleType && VALID_SCHEDULE_TYPES.has(input.scheduleType)
        ? input.scheduleType
        : "daily";

    let intervalMinutes: number | null = null;
    let timeOfDay: string | null = null;
    let daysOfWeek: number[] = [];
    let cronExpression: string | null = null;
    let runAt: string | null = null;

    if (scheduleType === "interval") {
      const mins = Math.round(Number(input.intervalMinutes ?? 60));
      if (!Number.isFinite(mins) || mins < 1 || mins > 43200) {
        throw new Error("Interval must be between 1 minute and 30 days.");
      }
      intervalMinutes = mins;
    } else if (scheduleType === "daily") {
      timeOfDay = parseTimeOfDay(input.timeOfDay).normalized;
    } else if (scheduleType === "weekly") {
      timeOfDay = parseTimeOfDay(input.timeOfDay).normalized;
      daysOfWeek = normalizeDaysOfWeek(input.daysOfWeek);
      if (daysOfWeek.length === 0) {
        throw new Error("Select at least one weekday.");
      }
    } else if (scheduleType === "cron") {
      const expr = String(input.cronExpression ?? "").trim();
      if (!expr) {
        throw new Error("Cron expression is required.");
      }
      // Validate via computeNextRunAt
      computeNextRunAt({ scheduleType: "cron", cronExpression: expr });
      cronExpression = expr;
    } else if (scheduleType === "once") {
      const raw = String(input.runAt ?? "").trim();
      const ms = Date.parse(raw);
      if (!raw || !Number.isFinite(ms)) {
        throw new Error("Provide a valid date and time for a one-shot task.");
      }
      runAt = new Date(ms).toISOString();
    }

    if (kind === "agent" && input.providerId?.trim() && !this.deps.providers.has(input.providerId.trim())) {
      throw new Error("Choose an available provider for this automation.");
    }
    const providerId =
      input.providerId && this.deps.providers.has(input.providerId.trim())
        ? input.providerId.trim()
        : this.deps.providers.getDefaultId();
    const model =
      input.model === null
        ? null
        : typeof input.model === "string"
          ? input.model.trim().slice(0, 120) || null
          : null;
    const thoughtLevel =
      input.thoughtLevel === null
        ? null
        : typeof input.thoughtLevel === "string"
          ? input.thoughtLevel.trim().slice(0, 40) || null
          : null;
    const mode =
      typeof input.mode === "string" && VALID_MODES.has(input.mode.trim())
        ? input.mode.trim()
        : "accept-edits";
    const consultationDepth: ConsultationDepth =
      input.consultationDepth === "off" ||
      input.consultationDepth === "deep_panel" ||
      input.consultationDepth === "auto_fast"
        ? input.consultationDepth
        : "auto_fast";
    const threadMode: AutomationThreadMode =
      input.threadMode === "reuse_thread" ? "reuse_thread" : "new_thread";

    return {
      name,
      description: String(input.description ?? "").trim().slice(0, 300),
      kind,
      prompt,
      command,
      scheduleType,
      intervalMinutes,
      timeOfDay,
      daysOfWeek,
      cronExpression,
      runAt,
      providerId,
      model,
      thoughtLevel,
      mode,
      consultationDepth,
      threadMode,
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : true,
      notifyOnComplete:
        input.notifyOnComplete !== undefined ? Boolean(input.notifyOnComplete) : true,
      skipIfRunning: input.skipIfRunning !== undefined ? Boolean(input.skipIfRunning) : true,
    };
  }
}
