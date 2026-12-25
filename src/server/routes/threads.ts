import { decisionMode } from "../../shared/decisionMode.js";
import { oncePerTurn } from "../turnReceipts.js";
import { threadLoops } from "../threadLoops.js";
import { parseLoopRequest } from "../../shared/loopRequest.js";
import { withImageComparison } from "../imageComparisons.js";
import crypto from "node:crypto";
import fs from "node:fs";
import { readOnlyTurn } from "../turnAccess.js";
import { acquireCheckout, acquireTurnCheckout, resolveThreadWorkspace } from "../gitSafety.js";
import { listRestoreHistory, previewGitCheckpoint } from "../gitCheckpoints.js";
import { Router } from "express";
import type {
  AppPreferences,
  ConsultationDepth,
  ContextCompactionSettings,
  LivePlanStep,
  LiveStepStatus,
  LiveTurnPlan,
  Message,
  MessageAttachment,
  Project,
  QueuedCommand,
  RunningServerItem,
  Thread,
  ToolCallRecord,
} from "../../shared/types.js";
import {
  buildAcpContentBlocksForAttachments,
  cleanupOrphanedAttachments,
} from "../attachments.js";
import type { HarnessDb } from "../db.js";
import {
  formatAlignedForumContext,
  formatForumInlineBlock,
  parseForumChatTrigger,
  type ForumEngine,
} from "../experts/forumEngine.js";
import {
  buildAugmentedTurnPrompt,
  buildSessionSystemPromptAppend,
  detectUatVideoIntent,
  runTeamOrchestration,
} from "../experts/router.js";
import type { ExpertStore } from "../experts/store.js";
import {
  captureGitCheckpoint,
  countDirtyGitWorktreeEntries,
  createGitWorktree,
  locateGitWorktree,
  mergeGitWorktreeBranch,
  removeGitWorktree,
  restoreGitCheckpoint,
} from "../fsService.js";
import type { AutomationService } from "../automationService.js";
import type { ProjectHandoffService } from "../handoffService.js";
import type { McpService } from "../mcpService.js";
import { childMode } from "../childPermissions.js";
import type { QaUatJobService } from "../qaUatJobService.js";
import { listProjectRunningServers } from "../runningServersService.js";
import type { LocalTerminalService } from "../terminalService.js";
import {
  buildFallbackThreadTitle,
  generateAiThreadTitle,
  scheduleAiThreadTitle,
} from "../threadTitleService.js";
import {
  advancePlanFromToolCalls,
  reconcilePlanSteps,
  buildInitialTurnPlan,
  finalizeTurnPlan,
  generateAiTurnSteps,
  mergeAiStepsIntoPlan,
} from "../turnPlanService.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { AgentProvider } from "../providers/types.js";
import type { WsHub } from "../wsHub.js";
import { getModelContextLimit, normalizeTurnUsage } from "../../shared/usage.js";

const livePhaseByThread = new Map<string, string>();
const livePlanByThread = new Map<string, LiveTurnPlan>();
const activeRunMessageByThread = new Map<string, string>();
const activeRunProjectByThread = new Map<string, string>();
const activeAbortByThread = new Map<string, AbortController>();
// A follow-up requesting edits must get its own write-capable dispatch.
const readOnlyRuns = new WeakSet<AbortController>();
function canSteer(thread: Thread, prompt: string) {
  const run = activeAbortByThread.get(thread.id);
  return !run || !readOnlyRuns.has(run) || readOnlyTurn(thread, prompt);
}
const activeFlushByThread = new Map<string, (cancelled?: boolean) => void>();
const compactingThreads = new Set<string>();
const claimingQueueIds = new Set<string>();
const threadOpInFlight = new Set<string>();
const pendingHandoverByThread = new Map<
  string,
  { model: string | null; providerId: string; createdAt: number }
>();

function prunePendingHandovers(): void {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [tid, entry] of pendingHandoverByThread.entries()) {
    if (entry.createdAt < cutoff || pendingHandoverByThread.size > 200) {
      pendingHandoverByThread.delete(tid);
    }
  }
}

const DEFAULT_AUTO_COMPACT_THRESHOLD_PCT = 80;
const COMPACTED_SUMMARY_HEADER_PREFIX = "### Compacted Conversation Context";

export function getContextCompactionSettings(db: HarnessDb): ContextCompactionSettings {
  const rawEnabled = db.getSetting("auto_compact_enabled");
  const autoCompactEnabled = rawEnabled === null ? true : rawEnabled !== "false";
  const rawThreshold = Number.parseInt(db.getSetting("auto_compact_threshold_pct") ?? "", 10);
  const thresholdPct =
    Number.isFinite(rawThreshold) && rawThreshold >= 60 && rawThreshold <= 95
      ? rawThreshold
      : DEFAULT_AUTO_COMPACT_THRESHOLD_PCT;
  return { autoCompactEnabled, thresholdPct };
}

export function getAppPreferences(db: HarnessDb): AppPreferences {
  const ctx = getContextCompactionSettings(db);
  const rawAutoUat = db.getSetting("auto_uat_video_enabled");
  const autoUatVideoEnabled = rawAutoUat === "true";
  const onboardingCompleted = db.getSetting("onboarding_completed_v1") === "true";
  return {
    onboardingCompleted,
    autoUatVideoEnabled,
    autoCompactEnabled: ctx.autoCompactEnabled,
    autoCompactThresholdPct: ctx.thresholdPct,
  };
}

function isCompactedSummaryMessage(msg: Message | undefined): boolean {
  if (!msg || msg.role !== "assistant") return false;
  return msg.content.trim().startsWith(COMPACTED_SUMMARY_HEADER_PREFIX);
}

function estimateModelContextLimit(model: string | null | undefined): number {
  return getModelContextLimit(model);
}

function estimateThreadContextPct(
  messages: Message[],
  model: string | null | undefined,
  providerSessionId: string | null | undefined,
  providerId?: string | null
): { pct: number; usedTokens: number; limitTokens: number } {
  const limitTokens = estimateModelContextLimit(model);
  const lastCompactedIdx = [...messages]
    .map((m, idx) => (isCompactedSummaryMessage(m) ? idx : -1))
    .filter((idx) => idx >= 0)
    .pop() ?? -1;

  let latestUsageIdx = -1;
  let latestUsage: Message["usage"] | null = null;
  let latestMsgProvider: string | null = providerId ?? null;
  let latestMsgModel: string | null | undefined = model;
  for (let i = messages.length - 1; i >= 0; i--) {
    const u = messages[i]?.usage;
    if (u && (u.totalTokens > 0 || u.inputTokens > 0)) {
      latestUsageIdx = i;
      latestUsage = u;
      latestMsgProvider = messages[i]?.providerId ?? latestMsgProvider;
      latestMsgModel = messages[i]?.model ?? latestMsgModel;
      break;
    }
  }

  // Only fall back to lean text estimate if compaction happened and no subsequent provider session is active
  if (lastCompactedIdx >= 0 && !providerSessionId && latestUsageIdx <= lastCompactedIdx + 2) {
    const totalChars = messages.reduce((sum, m) => {
      const contentLen = m.content?.length ?? 0;
      const toolLen = (m.toolCalls ?? []).reduce(
        (ts, tc) => ts + Math.min(2000, (tc.outputText?.length ?? 0) + (tc.title?.length ?? 0)),
        0
      );
      return sum + contentLen + toolLen;
    }, 0);
    const estTokens = Math.max(1, Math.round(totalChars / 4));
    return {
      pct: Math.min(100, Math.round((estTokens / limitTokens) * 100)),
      usedTokens: estTokens,
      limitTokens,
    };
  }

  if (latestUsage) {
    const norm = normalizeTurnUsage(latestUsage, latestMsgProvider, latestMsgModel);
    const usedTokens = norm.totalTokens;
    return {
      pct: Math.min(100, Math.round((usedTokens / limitTokens) * 100)),
      usedTokens,
      limitTokens,
    };
  }

  const totalChars = messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
  const estTokens = Math.round(totalChars / 4);
  return {
    pct: Math.min(100, Math.round((estTokens / limitTokens) * 100)),
    usedTokens: estTokens,
    limitTokens,
  };
}

async function compactThreadContext(params: {
  db: HarnessDb;
  providers: ProviderRegistry;
  wsHub: WsHub;
  project: Project;
  thread: Thread;
  focus?: string;
  auto?: boolean;
  usedPctBefore?: number;
  keepRecentCount?: number;
  excludeMessageIds?: Set<string>;
  allowWhileRunning?: boolean;
  signal?: AbortSignal;
}): Promise<{
  thread: Thread;
  messages: Message[];
  compactedCount: number;
} | null> {
  const {
    db,
    providers,
    wsHub,
    project,
    thread,
    focus = "",
    auto = false,
    usedPctBefore,
    keepRecentCount = 2,
    excludeMessageIds,
    allowWhileRunning = false,
    signal,
  } = params;

  if (compactingThreads.has(thread.id)) {
    return null;
  }
  compactingThreads.add(thread.id);

  try {
    const allMsgs = db.listContextMessages(thread.id);
    const eligible = excludeMessageIds
      ? allMsgs.filter((m) => !excludeMessageIds.has(m.id))
      : allMsgs;

    const effectiveKeep = Math.max(0, Math.min(keepRecentCount, Math.max(0, eligible.length - 1)));
    const toCompact = eligible.slice(0, eligible.length - effectiveKeep);
    if (toCompact.length === 0) {
      return null;
    }
    if (toCompact.length === 1 && isCompactedSummaryMessage(toCompact[0])) {
      return null;
    }

    const removeIds = toCompact.map((m) => m.id);
    const firstKeptMsg =
      eligible[eligible.length - effectiveKeep] ??
      allMsgs.find((m) => !removeIds.includes(m.id));
    const earliestKeptTime = Date.parse(firstKeptMsg?.createdAt ?? new Date().toISOString());
    const summaryCreatedAt = new Date(Math.max(0, earliestKeptTime - 1000)).toISOString();

    const rawTranscript = toCompact
      .map((m) => {
        const who = m.role === "user" ? "User" : m.role === "system" ? "System" : "Assistant";
        const files = (m.toolCalls ?? [])
          .flatMap((tc) => tc.locations ?? [])
          .filter(Boolean)
          .slice(0, 6);
        const fileNote = files.length > 0 ? ` [files: ${files.join(", ")}]` : "";
        return `${who}${fileNote}: ${m.content.trim().slice(0, 1200)}`;
      })
      .join("\n\n");
    // Preserve opening goal + most recent turns rather than dropping the newest decisions
    const transcript =
      rawTranscript.length <= 16000
        ? rawTranscript
        : `${rawTranscript.slice(0, 3200)}\n\n[... earlier middle turns omitted ...]\n\n${rawTranscript.slice(-12400)}`;

    // Deterministic fallback summary
    const recentDecisions = toCompact.filter(m => m.role === "assistant" && m.content.trim())
      .slice(-4).map(m => `- ${m.content.trim().replace(/\s+/g, " ").slice(-260)}`);
    const userGoals = toCompact
      .filter((m) => m.role === "user" && m.content.trim())
      .map((m) => `- ${m.content.trim().replace(/\s+/g, " ").slice(0, 160)}`)
      .slice(-6);
    const touchedFiles = Array.from(
      new Set(
        toCompact
          .flatMap((m) => m.toolCalls ?? [])
          .flatMap((tc) => tc.locations ?? [])
          .filter(Boolean)
      )
    ).slice(0, 12);
    const headerSuffix = auto ? " (Auto-Compacted)" : "";
    let summaryBody = [
      `${COMPACTED_SUMMARY_HEADER_PREFIX}${headerSuffix}`,
      `Compacted ${toCompact.length} earlier messages into a concise brief${focus ? ` (focus: ${focus})` : ""}.`,
      "",
      ...(userGoals.length > 0 ? ["**Goals discussed:**", ...userGoals, ""] : []),
      ...(recentDecisions.length ? ["**Recent decisions and replies**", ...recentDecisions, ""] : []),
      ...(touchedFiles.length > 0
        ? [`**Key files touched:** ${touchedFiles.map((f) => `\`${f}\``).join(", ")}`, ""]
        : []),
    ].join("\n");

    try {
      const prov = providers.get(thread.providerId);
      const st = prov.getCachedStatus() ?? (await prov.getStatus().catch(() => null));
      if (st?.authenticated && !signal?.aborted) {
        const aiSummary = await prov.runHeadlessPrompt({
          projectId: project.id,
          cwd: resolveThreadWorkspace(thread, project),
          effort: "low",
          timeoutMs: 25000,
          signal,
          prompt: `Summarize these ${toCompact.length} earlier conversation turns into a dense, factual handoff brief for continuing the task.${
            focus ? ` Pay special attention to: ${focus}.` : ""
          }\nInclude: 1) Completed work & decisions, 2) Key files & exact symbols, 3) Pending tasks or constraints. Keep it under 280 words, crisp Markdown bullets, zero em dashes.\n\n${transcript}`,
        });
        const clean = aiSummary.text.replace(/\u2014/g, ", ").trim();
        if (clean.length >= 60) {
          summaryBody = `${COMPACTED_SUMMARY_HEADER_PREFIX} (${toCompact.length} messages${auto ? ", auto" : ""})\n\n${clean}`;
        }
      }
    } catch {
      // Keep deterministic fallback cleanly
    }

    if (signal?.aborted) {
      return null;
    }

    // Re-check thread state before mutating DB so concurrent deletes/runs never race
    const freshThread = db.getThread(thread.id);
    if (!freshThread || freshThread.archivedAt) {
      return null;
    }
    if (!allowWhileRunning && freshThread.isRunning) {
      return null;
    }

    const summaryMessage: Message = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      role: "assistant",
      content: summaryBody,
      thoughts: "",
      attachments: [],
      orchestration: null,
      consultations: [],
      toolCalls: [],
      usage: null,
      providerId: thread.providerId,
      model: thread.model,
      status: "done",
      errorMessage: null,
      createdAt: summaryCreatedAt,
    };

    const nextMessages = db.compactThreadMessages(thread.id, removeIds, summaryMessage);
    const updatedThread = db.updateThread(thread.id, { providerSessionId: null }, { touchUpdatedAt: true })!;
    wsHub.broadcast({ type: "thread.updated", thread: updatedThread });
    wsHub.broadcast({
      type: "thread.messages_replaced",
      threadId: thread.id,
      messages: db.listTranscript(thread.id, 60),
    });
    wsHub.broadcast({
      type: "thread.compacted",
      threadId: thread.id,
      compactedCount: toCompact.length,
      auto,
      usedPctBefore,
    });

    return {
      thread: updatedThread,
      messages: nextMessages,
      compactedCount: toCompact.length,
    };
  } finally {
    compactingThreads.delete(thread.id);
  }
}

export function getActiveRunMessageFor(opts: {
  threadId?: string;
  projectId?: string;
}): { threadId: string; messageId: string } | null {
  if (opts.threadId) {
    const mid = activeRunMessageByThread.get(opts.threadId);
    if (mid) return { threadId: opts.threadId, messageId: mid };
  }
  if (opts.projectId) {
    for (const [tid, pid] of activeRunProjectByThread.entries()) {
      if (pid === opts.projectId) {
        const mid = activeRunMessageByThread.get(tid);
        if (mid) return { threadId: tid, messageId: mid };
      }
    }
  }
  return null;
}

export function abortActiveThreadRun(threadId: string, wsHub?: WsHub): void {
  const loop = threadLoops.get(threadId);
  if (loop) threadLoops.stop(threadId, loop.id, false);
  const flush = activeFlushByThread.get(threadId);
  if (flush) {
    try {
      flush(true);
    } catch {
      // ignore flush error during abort
    }
    activeFlushByThread.delete(threadId);
  }
  const ac = activeAbortByThread.get(threadId);
  if (ac) {
    ac.abort();
    activeAbortByThread.delete(threadId);
  }
  activeRunMessageByThread.delete(threadId);
  activeRunProjectByThread.delete(threadId);
  livePhaseByThread.delete(threadId);
  const abortedPlan = livePlanByThread.get(threadId);
  if (abortedPlan) {
    livePlanByThread.delete(threadId);
    wsHub?.broadcast({
      type: "thread.plan_updated",
      plan: finalizeTurnPlan(abortedPlan, "cancelled"),
    });
  }
  pendingHandoverByThread.delete(threadId);
}

export function abortAllActiveThreadRuns(): void {
  const threadIds = new Set<string>([
    ...activeAbortByThread.keys(),
    ...activeFlushByThread.keys(),
    ...activeRunMessageByThread.keys(),
  ]);
  for (const loop of threadLoops.snapshot()) threadIds.add(loop.threadId);
  for (const tid of threadIds) {
    abortActiveThreadRun(tid);
  }
}

// Never consume or silently reroute a queued prompt after its provider,
// model or workspace becomes unavailable.
function canClaimQueued(
  item: QueuedCommand, providers: ProviderRegistry, project: Project, thread: Thread
): boolean {
  const id = item.providerId || thread.providerId;
  if (thread.projectId !== project.id || !providers.has(id) ||
      (project.allowedProviderIds && !project.allowedProviderIds.includes(id))) return false;
  const models = providers.get(id).getCachedStatus()?.models;
  if (item.model && models?.length && !models.some(m => m.value === item.model)) return false;
  try {
    resolveThreadWorkspace(thread, project);
    return true;
  } catch {
    return false;
  }
}

export function createThreadsRouter(deps: {
  db: HarnessDb;
  expertStore: ExpertStore;
  forumEngine: ForumEngine;
  handoffService: ProjectHandoffService;
  mcpService?: McpService;
  qaUatJobService?: QaUatJobService;
  terminalService?: LocalTerminalService;
  automationService?: AutomationService;
  providers: ProviderRegistry;
  wsHub: WsHub;
}): Router {
  const router = Router();
  const {
    db,
    expertStore,
    forumEngine,
    handoffService,
    mcpService,
    qaUatJobService,
    terminalService,
    automationService,
    providers,
    wsHub,
  } = deps;

  // A peer may have exited after this server started. Reconcile before
  // deciding whether to enqueue, steer or dispatch a new turn.
  function currentThread(id: string) {
    const thread = db.getThread(id);
    if (!thread?.isRunning || activeAbortByThread.has(id) || activeRunMessageByThread.has(id) ||
        threadOpInFlight.has(id) || threadLoops.get(id)) return thread;
    if (!db.recoverInterruptedTurns("shared", id)) return thread;
    wsHub.broadcast({ type: "thread.status", threadId: id, isRunning: false });
    return db.getThread(id);
  }

  router.get("/permissions", (_req, res) => {
    res.json({ permissions: wsHub.listPendingPermissions() });
  });

  router.get("/settings/context", (_req, res) => {
    res.json(getContextCompactionSettings(db));
  });

  router.patch("/settings/context", (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.autoCompactEnabled === "boolean") {
      db.setSetting("auto_compact_enabled", body.autoCompactEnabled ? "true" : "false");
    }
    if (typeof body.thresholdPct === "number" && Number.isFinite(body.thresholdPct)) {
      const clamped = Math.max(60, Math.min(95, Math.round(body.thresholdPct)));
      db.setSetting("auto_compact_threshold_pct", String(clamped));
    }
    wsHub.broadcast({ type: "settings.app_updated", settings: getAppPreferences(db) });
    res.json(getContextCompactionSettings(db));
  });

  router.get("/settings/app", (_req, res) => {
    res.json(getAppPreferences(db));
  });

  router.patch("/settings/app", (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.onboardingCompleted === "boolean") {
      db.setSetting("onboarding_completed_v1", body.onboardingCompleted ? "true" : "false");
    }
    if (typeof body.autoUatVideoEnabled === "boolean") {
      db.setSetting("auto_uat_video_enabled", body.autoUatVideoEnabled ? "true" : "false");
    }
    if (typeof body.autoCompactEnabled === "boolean") {
      db.setSetting("auto_compact_enabled", body.autoCompactEnabled ? "true" : "false");
    }
    if (
      typeof body.autoCompactThresholdPct === "number" &&
      Number.isFinite(body.autoCompactThresholdPct)
    ) {
      const clamped = Math.max(60, Math.min(95, Math.round(body.autoCompactThresholdPct)));
      db.setSetting("auto_compact_threshold_pct", String(clamped));
    }
    const updated = getAppPreferences(db);
    wsHub.broadcast({ type: "settings.app_updated", settings: updated });
    res.json(updated);
  });

  router.get("/sidebar/threads", (_req, res) => {
    const rows = db.db.prepare(`
      SELECT t.id, t.project_id AS projectId, t.title, t.is_running, t.has_unread,
             t.pinned, t.section, t.worktree_branch AS worktreeBranch,
             t.created_at AS createdAt, t.updated_at AS updatedAt
      FROM threads t JOIN projects p ON p.id = t.project_id
      WHERE t.archived_at IS NULL AND p.archived_at IS NULL AND t.is_subagent = 0
      ORDER BY t.pinned DESC, t.updated_at DESC
    `).all();
    res.set("Cache-Control", "no-store").json(rows.map(({ is_running, has_unread, pinned, ...row }) => ({
      ...row, isRunning: Boolean(is_running), hasUnread: Boolean(has_unread), pinned: Boolean(pinned),
    })));
  });

  router.get("/projects/:projectId/threads", (req, res) => {
    res.json(db.listThreads(req.params.projectId));
  });

  router.post("/projects/:projectId/threads", oncePerTurn(db, "create"));
  router.post("/projects/:projectId/threads", async (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    if (project.archivedAt) {
      res
        .status(409)
        .json({ error: "Cannot create a thread inside an archived project. Restore the project first." });
      return;
    }
    const requestedProviderId =
      typeof req.body?.providerId === "string" && providers.has(req.body.providerId.trim())
        ? req.body.providerId.trim()
        : providers.getDefaultId();
    if (req.body?.providerId && req.body.providerId !== requestedProviderId) {
      res.status(400).json({ error: "Selected provider is unavailable." });
      return;
    }
    const provider = providers.get(requestedProviderId);
    // Never block thread creation on a live CLI/network status probe (2-4s stall when TTL expires)
    const status = provider.getCachedStatus();
    if (!status) {
      void provider.getStatus().catch(() => undefined);
    }
    let worktreePath: string | null = null;
    let worktreeBranch: string | null = null;
    if (req.body?.useWorktree) {
      try {
        const wt = await createGitWorktree(
          project.path,
          project.id,
          typeof req.body?.worktreeBranch === "string" ? req.body.worktreeBranch : undefined
        );
        worktreePath = wt.worktreePath;
        worktreeBranch = wt.branch;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        return;
      }
    }

    const now = new Date().toISOString();
    const thread: Thread = db.createThread({
      id: crypto.randomUUID(),
      projectId: project.id,
      title:
        typeof req.body?.title === "string" && req.body.title.trim()
          ? req.body.title.trim()
          : worktreeBranch
            ? `Worktree: ${worktreeBranch}`
            : "New thread",
      providerId: provider.id,
      providerSessionId: null,
      model:
        typeof req.body?.model === "string"
          ? req.body.model
          : status?.defaultModel ?? null,
      thoughtLevel:
        typeof req.body?.thoughtLevel === "string"
          ? req.body.thoughtLevel
          : status?.defaultThoughtLevel ?? "high",
      mode:
        typeof req.body?.mode === "string"
          ? req.body.mode
          : status?.defaultMode ?? "default",
      consultationDepth: (req.body?.consultationDepth as ConsultationDepth) ?? "auto_fast",
      expertsOnly: Boolean(req.body?.expertsOnly),
      isRunning: false,
      hasUnread: false,
      pinned: Boolean(req.body?.pinned),
      isSubagent: Boolean(req.body?.isSubagent),
      parentThreadId:
        typeof req.body?.parentThreadId === "string" && req.body.parentThreadId.trim()
          ? req.body.parentThreadId.trim()
          : null,
      subagentRole:
        typeof req.body?.subagentRole === "string" && req.body.subagentRole.trim()
          ? req.body.subagentRole.trim().slice(0, 60)
          : null,
      worktreePath,
      worktreeProjectPath: worktreePath ? project.path : null,
      worktreeBranch,
      createdAt: now,
      updatedAt: now,
    });
    wsHub.broadcast({ type: "thread.updated", thread });
    const rawHandoverFrom = req.body?.handoverFrom as
      | { model?: unknown; providerId?: unknown }
      | null
      | undefined;
    if (
      rawHandoverFrom &&
      typeof rawHandoverFrom === "object" &&
      typeof rawHandoverFrom.providerId === "string" &&
      rawHandoverFrom.providerId.trim()
    ) {
      const fromProviderId = rawHandoverFrom.providerId.trim();
      const fromProvCached = providers.has(fromProviderId)
        ? providers.get(fromProviderId).getCachedStatus()
        : null;
      const fromModel =
        typeof rawHandoverFrom.model === "string" && rawHandoverFrom.model.trim()
          ? rawHandoverFrom.model.trim()
          : fromProvCached?.defaultModel ?? null;
      prunePendingHandovers();
      pendingHandoverByThread.set(thread.id, {
        model: fromModel,
        providerId: fromProviderId,
        createdAt: Date.now(),
      });
      const resolvedToModel = thread.model ?? status?.defaultModel ?? null;
      const modelChanged =
        fromProviderId !== thread.providerId ||
        Boolean(fromModel && resolvedToModel && fromModel !== resolvedToModel);
      if (modelChanged) {
        void handoffService
          .syncProjectHandoff(project, {
            broadcast: true,
            handoverNote: {
              fromModel: fromModel ?? fromProviderId,
              fromProviderId,
              toModel: resolvedToModel ?? thread.providerId,
              toProviderId: thread.providerId,
              threadTitle: thread.title,
            },
          })
          .catch(() => undefined);
      }
    }
    res.status(201).json(thread);
  });

  // List active and recent background QA subagent jobs for a project
  router.get("/projects/:projectId/qa-jobs", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const jobs = qaUatJobService ? qaUatJobService.listJobsForProject(project.id) : [];
    res.json({ jobs });
  });

  // Spawn an autonomous subagent thread and immediately launch its prompt in parallel
  router.post("/projects/:projectId/subagents", async (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    if (project.archivedAt) {
      res.status(409).json({ error: "Restore the archived project before running a subagent." });
      return;
    }
    const rawPrompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const attachments: MessageAttachment[] = Array.isArray(req.body?.attachments)
      ? (req.body.attachments as MessageAttachment[])
      : [];
    if (!rawPrompt && attachments.length === 0) {
      res.status(400).json({ error: "Subagent prompt is required." });
      return;
    }
    const subagentRole =
      typeof req.body?.role === "string" && req.body.role.trim()
        ? req.body.role.trim().slice(0, 60)
        : "Subagent";
    const expertSlug =
      typeof req.body?.expertSlug === "string" && req.body.expertSlug.trim()
        ? req.body.expertSlug.trim()
        : "";
    const parentThreadId =
      typeof req.body?.parentThreadId === "string" && req.body.parentThreadId.trim()
        ? req.body.parentThreadId.trim()
        : null;
    const parent = parentThreadId ? db.getThread(parentThreadId) : null;
    if (parentThreadId && (!parent || parent.archivedAt || parent.projectId !== project.id)) {
      res.status(409).json({ error: "Choose a parent thread in this project." });
      return;
    }
    const requestedProviderId =
      typeof req.body?.providerId === "string" && req.body.providerId.trim()
        ? req.body.providerId.trim()
        : parent?.providerId ?? providers.getDefaultId();
    if (!providers.has(requestedProviderId)) {
      res.status(400).json({ error: "Selected provider is unavailable." });
      return;
    }
    if (project.allowedProviderIds && !project.allowedProviderIds.includes(requestedProviderId)) {
      res.status(403).json({ error: "This provider is disabled for the project." });
      return;
    }
    const provider = providers.get(requestedProviderId);
    const status = provider.getCachedStatus() ?? (await provider.getStatus().catch(() => null));
    if (!status?.authenticated) {
      res.status(400).json({
        error: `${provider.name} is not connected yet. Sign in from Settings first.`,
      });
      return;
    }

    let worktreePath: string | null = null;
    let worktreeBranch: string | null = null;
    if (req.body?.useWorktree) {
      try {
        const wt = await createGitWorktree(
          project.path,
          project.id,
          typeof req.body?.worktreeBranch === "string" ? req.body.worktreeBranch : undefined
        );
        worktreePath = wt.worktreePath;
        worktreeBranch = wt.branch;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        return;
      }
    }

    const customTitle = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 80) : "";
    const derivedTitle = customTitle || buildFallbackThreadTitle(rawPrompt, attachments) || subagentRole;
    const model =
      typeof req.body?.model === "string" && req.body.model.trim()
        ? req.body.model.trim()
        : status.defaultModel ?? null;
    const thoughtLevel =
      typeof req.body?.thoughtLevel === "string" && req.body.thoughtLevel.trim()
        ? req.body.thoughtLevel.trim()
        : status.defaultThoughtLevel ?? "high";
    const requestedMode =
      typeof req.body?.mode === "string" &&
      ["default", "accept-edits", "plan", "auto", "bypass"].includes(req.body.mode.trim())
        ? req.body.mode.trim()
        : parent?.mode ?? "default";
    const mode = parent ? childMode(parent, requestedMode) : requestedMode;

    const now = new Date().toISOString();
    const subagentThread = db.createThread({
      id: crypto.randomUUID(),
      projectId: project.id,
      title: derivedTitle,
      providerId: provider.id,
      providerSessionId: null,
      model,
      thoughtLevel,
      mode,
      consultationDepth: expertSlug ? "auto_fast" : "off",
      expertsOnly: false,
      isRunning: false,
      hasUnread: false,
      isSubagent: true,
      parentThreadId,
      subagentRole,
      worktreePath,
      worktreeProjectPath: worktreePath ? project.path : null,
      worktreeBranch,
      createdAt: now,
      updatedAt: now,
    });
    wsHub.broadcast({ type: "thread.updated", thread: subagentThread });

    const effectivePrompt =
      expertSlug && !rawPrompt.toLowerCase().includes(`@${expertSlug.toLowerCase()}`)
        ? `@${expertSlug} ${rawPrompt}`
        : rawPrompt;

    const started = launchThreadTurn({
      db,
      expertStore,
      forumEngine,
      handoffService,
      mcpService,
      qaUatJobService,
      terminalService,
      provider,
      providers,
      wsHub,
      project,
      thread: subagentThread,
      prompt: effectivePrompt || "Analyze the attached content and help with it.",
      attachments,
      model,
      thoughtLevel,
      mode,
      consultationDepth: subagentThread.consultationDepth,
      expertsOnly: false,
      autoTitle: !customTitle,
    });

    res.status(201).json(started);
  });

  router.get("/threads/:threadId/messages", (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) return res.status(404).json({ error: "Thread not found." });
    const query = typeof req.query.find === "string" ? req.query.find.trim() : "";
    const around = typeof req.query.around === "string" ? req.query.around : undefined;
    const index = Number(req.query.index ?? 0);
    if ((!query && !around) || query.length > 512 || !Number.isSafeInteger(index) || index < 0) {
      return res.status(400).json({ error: "Enter up to 512 characters to search this conversation." });
    }
    activeFlushByThread.get(thread.id)?.();
    const result = db.findTranscript(thread.id, query, index, around);
    const project = db.getProject(thread.projectId);
    if (project) result.messages = result.messages.map(m => withImageComparison(m, project, thread));
    res.set("Cache-Control", "no-store").json(result);
  });

  router.get("/threads/:threadId", (req, res) => {
    const thread = currentThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    const preserveUnread = req.query.preserveUnread === "1" || req.query.preserveUnread === "true";
    if (thread.hasUnread && !preserveUnread) {
      db.updateThread(thread.id, { hasUnread: false });
      thread.hasUnread = false;
    }
    // Flush any live buffered streaming deltas to SQLite before reading so switches/reconnects never lose output
    try {
      activeFlushByThread.get(thread.id)?.();
    } catch {
      // ignore flush errors
    }
    const project = db.getProject(thread.projectId);
    const pageSize = Number(req.query.pageSize);
    let rows: Message[];
    try {
      rows = db.listTranscript(thread.id,
        Number.isInteger(pageSize) && pageSize > 0 ? Math.min(200, pageSize) : undefined,
        typeof req.query.before === "string" ? req.query.before : undefined);
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Failed to read history." });
      return;
    }
    const messages = rows.map(msg => project ? withImageComparison(msg, project, thread) : msg);
    const pendingPermissions = wsHub.listPendingPermissions(thread.id);
    const queuedCommands = db.listQueuedCommands(thread.id);
    const livePhase = thread.isRunning ? livePhaseByThread.get(thread.id) ?? null : null;
    const livePlan = thread.isRunning ? livePlanByThread.get(thread.id) ?? null : null;
    const qaUatJobs = qaUatJobService ? qaUatJobService.listJobsForThread(thread.id) : [];
    res.json({ thread, messages, pendingPermissions, queuedCommands, livePhase, livePlan, qaUatJobs });
  });

  router.patch("/threads/:threadId/plan", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    const existing = livePlanByThread.get(thread.id);
    if (!existing) {
      res.status(404).json({ error: "No active checklist for this thread." });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const stepId = typeof body.stepId === "string" ? body.stepId.trim() : "";
    const action = typeof body.action === "string" ? body.action.trim() : "";
    const now = new Date().toISOString();
    let nextSteps: LivePlanStep[] = existing.steps.map((s) => ({ ...s }));
    let nextFocus = existing.focus;
    let steerText: string | null = null;

    if (stepId && action === "skip") {
      const target = nextSteps.find((s) => s.id === stepId);
      if (target && target.status !== "done" && target.status !== "failed") {
        target.status = target.status === "skipped" ? "pending" : "skipped";
        if (target.status === "skipped") {
          steerText = `Please skip this step and move on: ${target.title}`;
        }
      }
    } else if (stepId && action === "focus") {
      const target = nextSteps.find((s) => s.id === stepId);
      if (target && target.status !== "done" && target.status !== "failed") {
        nextSteps = nextSteps.map((s) => {
          if (s.id === stepId) return { ...s, status: "in_progress" as LiveStepStatus };
          if (s.status === "in_progress") return { ...s, status: "pending" as LiveStepStatus };
          return s;
        });
        nextFocus = `Prioritizing: ${target.title}`;
        steerText = `Please prioritize this step next: ${target.title}`;
      }
    } else if (stepId && action === "toggle") {
      res.status(400).json({ error: "A step requires observed tool activity to complete." });
      return;
    } else if (action === "add" && typeof body.title === "string" && body.title.trim()) {
      const cleanTitle = body.title.trim().replace(/\u2014/g, ", ").slice(0, 72);
      if (cleanTitle && nextSteps.length < 10) {
        nextSteps.push({
          id: `user-${Date.now().toString(36)}`,
          title: cleanTitle,
          status: "pending",
        });
        steerText = `Also include this step before finishing: ${cleanTitle}`;
      }
    }

    const updated: LiveTurnPlan = {
      ...existing,
      steps: nextSteps,
      focus: nextFocus,
      updatedAt: now,
    };
    livePlanByThread.set(thread.id, updated);
    wsHub.broadcast({ type: "thread.plan_updated", plan: updated });

    let steered = false;
    if (steerText && body.steer !== false && thread.isRunning) {
      try {
        const activeProv = providers.get(thread.providerId);
        steered = await activeProv.steerTurn(thread.id, steerText);
      } catch {
        steered = false;
      }
    }
    res.json({ plan: updated, steered });
  });

  router.patch("/threads/:threadId", (req, res) => {
    const existing = db.getThread(req.params.threadId);
    if (!existing) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    const nextProviderId =
      typeof req.body?.providerId === "string" && providers.has(req.body.providerId.trim())
        ? req.body.providerId.trim()
        : undefined;
    const switchedProvider = Boolean(nextProviderId && nextProviderId !== existing.providerId);
    if (switchedProvider && existing.isRunning) {
      res.status(409).json({ error: "Stop the running turn before switching providers." });
      return;
    }
    const rawTitle =
      typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 140) : undefined;
    const safeModel =
      req.body?.model === null
        ? null
        : typeof req.body?.model === "string"
          ? req.body.model.trim().slice(0, 120) || null
          : undefined;
    const safeThoughtLevel =
      req.body?.thoughtLevel === null
        ? null
        : typeof req.body?.thoughtLevel === "string"
          ? req.body.thoughtLevel.trim().slice(0, 40) || null
          : undefined;
    const safeMode =
      typeof req.body?.mode === "string" &&
      ["default", "accept-edits", "plan", "auto", "bypass"].includes(req.body.mode.trim())
        ? req.body.mode.trim()
        : undefined;
    const parent = existing.parentThreadId ? db.getThread(existing.parentThreadId) : null;
    if (safeMode && parent && childMode(parent, safeMode) !== childMode({ mode: safeMode, expertsOnly: false })) {
      res.status(409).json({ error: "The parent thread limits this task’s permissions." });
      return;
    }
    const safeDepth: ConsultationDepth | undefined =
      req.body?.consultationDepth === "off" ||
      req.body?.consultationDepth === "auto_fast" ||
      req.body?.consultationDepth === "deep_panel"
        ? req.body.consultationDepth
        : undefined;
    const safeSection: string | null | undefined =
      req.body?.section === null
        ? null
        : typeof req.body?.section === "string"
          ? req.body.section.trim().slice(0, 60) || null
          : undefined;
    const rawTargetProjectId =
      typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
    let nextProjectId: string | undefined;
    let movedProject = false;
    if (rawTargetProjectId && rawTargetProjectId !== existing.projectId) {
      if (existing.isRunning || threadOpInFlight.has(existing.id) || threadLoops.get(existing.id)) {
        res.status(409).json({ error: "Stop the loop or wait for the current turn to finish before moving this thread." });
        return;
      }
      const targetProject = db.getProject(rawTargetProjectId);
      if (!targetProject || targetProject.archivedAt) {
        res.status(404).json({ error: "Destination project not found." });
        return;
      }
      nextProjectId = targetProject.id;
      movedProject = true;
    }
    const updated = db.updateThread(req.params.threadId, {
      projectId: nextProjectId,
      title: rawTitle ? rawTitle : undefined,
      providerId: nextProviderId,
      providerSessionId: switchedProvider || movedProject ? null : undefined,
      model: safeModel,
      thoughtLevel: safeThoughtLevel,
      mode: safeMode,
      consultationDepth: safeDepth,
      expertsOnly:
        typeof req.body?.expertsOnly === "boolean" ? req.body.expertsOnly : undefined,
      hasUnread: typeof req.body?.hasUnread === "boolean" ? req.body.hasUnread : undefined,
      isMuted: typeof req.body?.isMuted === "boolean" ? req.body.isMuted : undefined,
      pinned: typeof req.body?.pinned === "boolean" ? req.body.pinned : undefined,
      isSubagent:
        typeof req.body?.isSubagent === "boolean" ? req.body.isSubagent : undefined,
      subagentRole:
        req.body?.subagentRole === null
          ? null
          : typeof req.body?.subagentRole === "string"
            ? req.body.subagentRole.trim().slice(0, 60) || null
            : undefined,
      section: movedProject && safeSection === undefined ? null : safeSection,
      // Moving the conversation never moves or removes a checkout.
      worktreeProjectPath: movedProject && existing.worktreePath
        ? existing.worktreeProjectPath ?? db.getProject(existing.projectId)?.path
        : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (safeMode === "bypass" && updated.mode === "bypass" && !updated.expertsOnly) {
      wsHub.approveThreadPermissions(updated.id);
    }
    const modelChanged =
      (updated.model ?? null) !== (existing.model ?? null) ||
      updated.providerId !== existing.providerId;
    if (modelChanged) {
      const parentProject = db.getProject(updated.projectId);
      const existingMessages = db.listMessages(updated.id);
      if (parentProject && existingMessages.some((m) => m.role === "assistant")) {
        void handoffService
          .syncProjectHandoff(parentProject, {
            broadcast: true,
            handoverNote: {
              fromModel: existing.model ?? existing.providerId,
              fromProviderId: existing.providerId,
              toModel: updated.model ?? updated.providerId,
              toProviderId: updated.providerId,
              threadTitle: updated.title,
            },
          })
          .catch(() => undefined);
      }
    }
    if (movedProject) {
      wsHub.broadcast({
        type: "thread.deleted",
        projectId: existing.projectId,
        threadId: updated.id,
      });
    }
    wsHub.broadcast({ type: "thread.updated", thread: updated });
    res.json(updated);
  });

  const handleArchiveThread = async (threadId: string) => {
    const existing = db.getThread(threadId);
    if (!existing) return null;
    abortActiveThreadRun(threadId);
    await qaUatJobService?.cancelForThread(threadId).catch(() => undefined);
    await providers.get(existing.providerId).cancelTurn(threadId).catch(() => undefined);
    wsHub.cancelThreadPermissions(threadId);
    db.clearThreadQueue(threadId);
    db.cancelStreamingMessagesForThread(threadId, "Thread archived.");
    const archived = db.archiveThread(threadId);
    wsHub.broadcast({ type: "thread.deleted", projectId: existing.projectId, threadId });
    wsHub.broadcast({ type: "archive.updated", totalCount: db.getArchiveTotalCount() });
    return archived;
  };

  router.delete("/threads/:threadId", async (req, res) => {
    if (threadOpInFlight.has(req.params.threadId) || compactingThreads.has(req.params.threadId)) {
      res.status(409).json({ error: "A rewind, compaction, or worktree operation is currently in progress on this thread." });
      return;
    }
    const permanent = req.query.permanent === "1" || req.query.permanent === "true";
    if (permanent) {
      const existing = db.getThread(req.params.threadId);
      if (!existing) {
        res.status(404).json({ error: "Thread not found." });
        return;
      }
      if (existing.worktreePath) {
        res.status(409).json({ error: "Explicitly detach or remove this thread’s worktree before permanent deletion. Restore archived threads first." });
        return;
      }
      abortActiveThreadRun(existing.id);
      await qaUatJobService?.cancelForThread(existing.id).catch(() => undefined);
      await providers.get(existing.providerId).cancelTurn(existing.id).catch(() => undefined);
      wsHub.cancelThreadPermissions(existing.id);
      db.clearThreadQueue(existing.id);
      db.deleteThread(existing.id);
      try {
        // Keep a 10-minute grace window so unsent composer draft uploads in other open tabs are never wiped
        cleanupOrphanedAttachments(db, 10 * 60 * 1000);
      } catch {
        // non-fatal
      }
      wsHub.broadcast({
        type: "thread.deleted",
        projectId: existing.projectId,
        threadId: existing.id,
      });
      wsHub.broadcast({ type: "archive.updated", totalCount: db.getArchiveTotalCount() });
      res.json({ ok: true, deleted: true });
      return;
    }

    const archived = await handleArchiveThread(req.params.threadId);
    if (!archived) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    res.json({ ok: true, archived: true, thread: archived });
  });

  router.post("/threads/:threadId/archive", async (req, res) => {
    if (threadOpInFlight.has(req.params.threadId) || compactingThreads.has(req.params.threadId)) {
      res.status(409).json({ error: "A rewind, compaction, or worktree operation is currently in progress on this thread." });
      return;
    }
    const archived = await handleArchiveThread(req.params.threadId);
    if (!archived) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    res.json({ ok: true, archived: true, thread: archived });
  });

  router.post("/threads/:threadId/restore", (req, res) => {
    const result = db.restoreThread(req.params.threadId);
    if (!result) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (result.restoredProject) {
      automationService?.recomputeProjectSchedules(result.restoredProject.id);
      wsHub.broadcast({ type: "project.created", project: result.restoredProject });
    }
    wsHub.broadcast({ type: "thread.updated", thread: result.thread });
    wsHub.broadcast({ type: "archive.updated", totalCount: db.getArchiveTotalCount() });
    res.json({ ok: true, thread: result.thread, restoredProject: result.restoredProject });
  });

  async function stopTurn(threadId: string) {
    const existing = db.getThread(threadId);
    const activeMsgId = activeRunMessageByThread.get(threadId);
    const interrupted = activeAbortByThread.has(threadId);
    abortActiveThreadRun(threadId, wsHub);
    wsHub.cancelThreadPermissions(threadId);
    await providers.get(existing?.providerId).cancelTurn(threadId).catch(() => undefined);
    if (activeMsgId) {
      const cancelledMsg = db.updateMessage(activeMsgId, { status: "cancelled" });
      if (cancelledMsg) {
        wsHub.broadcast({ type: "message.completed", threadId, message: cancelledMsg });
      }
    }
    if (activeRunMessageByThread.has(threadId)) return;
    // Providers can emit late events against a cancelled session. Never reuse it for the next run.
    const updated = db.updateThread(threadId, {
      isRunning: false,
      ...(interrupted ? { providerSessionId: null } : {}),
    });
    if (updated) {
      wsHub.broadcast({ type: "thread.status", threadId, isRunning: false });
      wsHub.broadcast({ type: "thread.updated", thread: updated });
    }
  }

  router.post("/threads/:threadId/loops/:loopId/stop", (req, res) => {
    // A stale button must never cancel a replacement loop or an unrelated turn.
    threadLoops.stop(req.params.threadId, req.params.loopId);
    res.json({ ok: true });
  });

  router.post("/threads/:threadId/stop", async (req, res) => {
    const threadId = req.params.threadId;
    if (threadOpInFlight.has(threadId)) {
      res.status(409).json({ error: "A rewind or workspace operation is in progress on this thread." });
      return;
    }
    await stopTurn(threadId);
    res.json({ ok: true });
  });

  router.post("/threads/:threadId/permissions/:requestId", (req, res) => {
    const optionId =
      typeof req.body?.optionId === "string" && req.body.optionId.trim()
        ? req.body.optionId.trim()
        : null;
    const resolved = wsHub.resolvePermission(req.params.requestId, optionId, req.params.threadId);
    if (!resolved) {
      res.status(404).json({ error: "Permission request is no longer active." });
      return;
    }
    res.json({ ok: true });
  });

  router.post("/threads/:threadId/messages", oncePerTurn(db, "send"));
  router.post([
    "/threads/:threadId/messages",
    "/threads/:threadId/retry",
    "/threads/:threadId/queue/:itemId/send-now",
    "/threads/:threadId/generate-title",
    "/threads/:threadId/rewind",
  ], (req, res, next) => {
    if (req.path.endsWith("/rewind") && !req.body?.restoreFiles && req.body?.mode !== "files_only" && req.body?.mode !== "edit") return next();
    const thread = currentThread(String(req.params.threadId));
    // Queuing a future prompt or stopping a loop performs no filesystem work.
    // The queued turn must revalidate the workspace when it actually starts.
    if (req.path.endsWith("/messages") && thread?.isRunning && !req.body?.immediate && !thread.worktreePath) return next();
    const project = thread && db.getProject(thread.projectId);
    if (thread && project) {
      try {
        resolveThreadWorkspace(thread, project);
      } catch (err) {
        res.status(409).json({ error: (err as Error).message });
        return;
      }
    }
    next();
  });

  router.post("/threads/:threadId/messages", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.archivedAt) {
      res.status(409).json({ error: "Thread is archived. Restore it before sending messages." });
      return;
    }
    if (threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "A rewind or workspace operation is in progress on this thread. Please retry in a moment." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Parent project not found." });
      return;
    }
    if (project.archivedAt) {
      res.status(409).json({ error: "Project is archived. Restore it before sending messages." });
      return;
    }

    const prompt = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const attachments: MessageAttachment[] = Array.isArray(req.body?.attachments)
      ? (req.body.attachments as MessageAttachment[])
      : [];

    if (!prompt && attachments.length === 0) {
      res.status(400).json({ error: "Message content or attachment is required." });
      return;
    }

    const existingLoop = threadLoops.get(thread.id);
    if (existingLoop && req.body?.allowLoop !== false && /^(?:stop loop|\/loop stop)$/i.test(prompt) && !attachments.length) {
      threadLoops.stop(thread.id, existingLoop.id);
      res.json({ thread: db.getThread(thread.id) });
      return;
    }
    let loop;
    try {
      loop = req.body?.allowLoop === false ? null : parseLoopRequest(typeof req.body?.content === "string" ? req.body.content : "");
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
      return;
    }
    if (loop && (existingLoop || thread.isRunning)) {
      res.status(409).json({ error: existingLoop ? "Stop the current loop first." : "Wait for this turn to finish before starting a loop." });
      return;
    }

    // Apply optional per-turn composer overrides to the thread
    const requestedProviderId =
      typeof req.body?.providerId === "string" && providers.has(req.body.providerId.trim())
        ? req.body.providerId.trim()
        : thread.providerId;
    if ((req.body?.providerId && req.body.providerId !== requestedProviderId) ||
        (providers.has && !providers.has(requestedProviderId)) ||
        (project.allowedProviderIds && !project.allowedProviderIds.includes(requestedProviderId))) {
      res.status(403).json({ error: "Provider unavailable for this project. Check Settings → Providers." });
      return;
    }
    const candidate = providers.get(requestedProviderId);
    const knownModels = candidate.getCachedStatus?.()?.models;
    const requestedModel = req.body?.model ?? (thread.providerId === requestedProviderId ? thread.model : null);
    if (requestedModel && knownModels?.length && !knownModels.some(m => m.value === requestedModel)) {
      res.status(409).json({ error: "The selected model is unavailable. Choose a model and try again." });
      return;
    }
    const activeThread =
      !thread.isRunning && requestedProviderId !== thread.providerId
        ? db.updateThread(thread.id, {
            providerId: requestedProviderId,
            model: requestedModel,
            providerSessionId: null,
          }) ?? thread
        : thread;
    const provider = providers.get(activeThread.providerId);
    const model =
      typeof req.body?.model === "string" ? req.body.model : activeThread.model;
    const thoughtLevel =
      typeof req.body?.thoughtLevel === "string" ? req.body.thoughtLevel : activeThread.thoughtLevel;
    const mode = typeof req.body?.mode === "string" ? req.body.mode : activeThread.mode;
    const consultationDepth: ConsultationDepth =
      (req.body?.consultationDepth as ConsultationDepth) ?? activeThread.consultationDepth;
    const expertsOnly =
      typeof req.body?.expertsOnly === "boolean" ? req.body.expertsOnly : activeThread.expertsOnly;

    // If a task is already ongoing, queue this command by default unless immediate steering was explicitly requested
    const projectRoots = thread.worktreePath ? [thread.worktreePath] : project.folders.length > 0 ? project.folders : [project.path];
    if (activeThread.isRunning) {
      const immediateSteer = req.body?.immediate === true &&
        requestedProviderId === activeThread.providerId && model === activeThread.model &&
        mode === activeThread.mode && expertsOnly === activeThread.expertsOnly && canSteer(activeThread, prompt);
      if (immediateSteer) {
        const steerText = prompt || "Please consider these attached files.";
        const steering = activeAbortByThread.get(activeThread.id);
        const blocks = await buildAcpContentBlocksForAttachments(projectRoots, attachments);
        if (!steering || steering.signal.aborted || activeAbortByThread.get(activeThread.id) !== steering) {
          res.status(409).json({ error: "The active turn changed. Please resend your message." });
          return;
        }
        const steered = await provider.steerTurn(activeThread.id, steerText, blocks);
        if (steering.signal.aborted || (activeAbortByThread.has(activeThread.id) && activeAbortByThread.get(activeThread.id) !== steering)) {
          res.status(409).json({ error: "The turn stopped or changed while steering." });
          return;
        }
        const postSteerThread = db.getThread(activeThread.id);
        const postSteerProj = db.getProject(project.id);
        if (!postSteerThread || postSteerThread.archivedAt || !postSteerProj || postSteerProj.archivedAt) {
          res.status(409).json({ error: "Thread or project was archived or deleted." });
          return;
        }
        if (steered) {
          const activeMid = activeRunMessageByThread.get(activeThread.id);
          const activeAssistant = activeMid ? db.getMessage(activeMid) : null;
          // Order the steered user bubble right before the streaming assistant message so transcript stays chronological
          const steerTs = activeAssistant
            ? new Date(Math.max(0, Date.parse(activeAssistant.createdAt) - 1)).toISOString()
            : new Date().toISOString();
          const steerMessage: Message = db.createMessage({
            id: req.body?.clientTurnId ?? crypto.randomUUID(),
            threadId: activeThread.id,
            role: "user",
            content:
              prompt || `Attached ${attachments.length} file${attachments.length === 1 ? "" : "s"}`,
            thoughts: "",
            attachments,
            orchestration: null,
            consultations: [],
            toolCalls: [],
            usage: null,
            status: "done",
            errorMessage: null,
            createdAt: steerTs,
          });
          wsHub.broadcast({ type: "message.created", message: steerMessage });
          res.status(202).json({ thread: postSteerThread, userMessage: steerMessage, steered: true });
          return;
        }
        // If the prior turn finished while awaiting steerTurn, launch directly instead of stranding in queue
        if (!postSteerThread.isRunning) {
          const fallbackModel =
            requestedProviderId === postSteerThread.providerId ? model : postSteerThread.model;
          const started = launchThreadTurn({
            clientTurnId: req.body?.clientTurnId,
            db,
            expertStore,
            forumEngine,
            handoffService,
            mcpService,
            qaUatJobService,
            terminalService,
            provider: providers.get(postSteerThread.providerId),
            providers,
            wsHub,
            project: postSteerProj,
            thread: postSteerThread,
            prompt,
            attachments,
            model: fallbackModel,
            thoughtLevel,
            mode,
            consultationDepth,
            expertsOnly,
          });
          res.status(202).json(started);
          return;
        }
      }

      const queuedCommand = db.enqueueCommand({
        id: req.body?.clientTurnId ?? crypto.randomUUID(),
        threadId: activeThread.id,
        content: prompt,
        attachments,
        providerId: requestedProviderId,
        model,
        thoughtLevel,
        mode,
        consultationDepth,
        expertsOnly,
        createdAt: new Date().toISOString(),
      });
      const queue = db.listQueuedCommands(activeThread.id);
      wsHub.broadcast({ type: "thread.queue_updated", threadId: activeThread.id, queue });
      res.status(202).json({ thread: activeThread, queued: true, queuedCommand, queue });
      return;
    }

    const turn = {
      clientTurnId: req.body?.clientTurnId,
      db, expertStore, forumEngine, handoffService, mcpService, qaUatJobService,
      terminalService, provider, providers, wsHub, project, thread: activeThread,
      prompt, attachments, model, thoughtLevel, mode, consultationDepth, expertsOnly,
    };
    if (loop) {
      const { goal } = loop;
      let first: ReturnType<typeof launchThreadTurn> | undefined;
      threadLoops.start({
        ...loop,
        threadId: thread.id,
        publish: loops => wsHub.broadcast({ type: "loops.snapshot", loops }),
        cancel: messageId => {
          if (activeRunMessageByThread.get(thread.id) === messageId) void stopTurn(thread.id);
        },
        launch: (pass, finish, loopId) => {
          const latest = db.getThread(thread.id);
          const workspace = db.getProject(project.id);
          if (!latest || latest.archivedAt || latest.isRunning || latest.projectId !== project.id ||
              latest.providerId !== provider.id || !workspace || workspace.archivedAt ||
              threadOpInFlight.has(thread.id) || compactingThreads.has(thread.id)) return null;
          if (pass > 1 && (latest.mode !== mode || latest.expertsOnly !== expertsOnly ||
              latest.model !== model || latest.thoughtLevel !== thoughtLevel ||
              latest.consultationDepth !== consultationDepth || latest.worktreePath !== thread.worktreePath ||
              workspace.path !== project.path || JSON.stringify(workspace.folders) !== JSON.stringify(project.folders))) return null;
          const result = launchThreadTurn({
            ...turn, thread: latest, project: workspace,
            clientTurnId: pass === 1 ? turn.clientTurnId : undefined,
            attachments: pass === 1 ? attachments : [],
            prompt: pass === 1 ? prompt : `Continue with pass ${pass}. ${goal}`,
            loopPass: { id: loopId, pass, goal },
            executionPrompt: `SpruceFable manages repetition and timing. Perform only pass ${pass} now. Do not create schedules, timers, or another loop. Review previous progress, make useful progress and start your final reply with one sentence describing what changed and what you verified. If blocked, begin with "Blocked:" and explain why. Goal: ${goal}`,
            onFinished: result => finish(result.status === "done"),
          });
          if (pass === 1) first = result;
          return result.assistantMessage.id;
        },
      });
      if (!first) res.status(409).json({ error: "This thread is no longer available for a loop." });
      else res.status(202).json(first);
      return;
    }
    const started = launchThreadTurn(turn);

    // Return immediately while streaming execution asynchronously over WebSocket
    res.status(202).json(started);
  });

  router.post("/threads/:threadId/messages/:messageId/uat-qa", (req, res) => {
    if (!qaUatJobService) {
      res.status(503).json({ error: "Background QA service is unavailable." });
      return;
    }
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.archivedAt) {
      res.status(409).json({ error: "Cannot record UAT video in an archived thread." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project || project.archivedAt) {
      res.status(404).json({ error: "Active project not found." });
      return;
    }
    const msg = db.getMessage(req.params.messageId);
    if (!msg || msg.threadId !== thread.id || msg.role !== "assistant") {
      res.status(404).json({ error: "Completed assistant message not found." });
      return;
    }
    const parent = thread.parentThreadId ? db.getThread(thread.parentThreadId) : null;
    const mode = parent ? childMode(parent, thread.mode) : childMode(thread);
    if ((thread.parentThreadId && (!parent || parent.archivedAt || parent.projectId !== project.id)) ||
        mode === "plan" || thread.expertsOnly || msg.status !== "done") {
      res.status(409).json({ error: "QA requires a completed message and an active thread with permission to run checks." });
      return;
    }
    const allMsgs = db.listMessages(thread.id);
    const msgIdx = allMsgs.findIndex((m) => m.id === msg.id);
    let triggerPrompt: string | undefined;
    for (let i = msgIdx - 1; i >= 0; i--) {
      if (allMsgs[i].role === "user" && allMsgs[i].content.trim()) {
        triggerPrompt = allMsgs[i].content.trim();
        break;
      }
    }
    const job = qaUatJobService.startBackgroundQaUat({
      project,
      thread: { ...thread, mode },
      message: msg,
      triggerPrompt,
      manual: true,
    });
    res.status(202).json({ ok: true, job });
  });

  router.get("/threads/:threadId/queue", (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    res.json(db.listQueuedCommands(thread.id));
  });

  router.patch("/threads/:threadId/queue/:itemId", (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "A rewind or workspace operation is in progress on this thread." });
      return;
    }
    const existing = db.getQueuedCommand(req.params.itemId);
    if (!existing || existing.threadId !== thread.id) {
      res.status(404).json({ error: "Queued command not found." });
      return;
    }
    const nextContent =
      typeof req.body?.content === "string" ? req.body.content.trim() : existing.content;
    const nextAttachments = Array.isArray(req.body?.attachments)
      ? (req.body.attachments as MessageAttachment[])
      : existing.attachments;
    if (!nextContent && nextAttachments.length === 0) {
      res.status(400).json({ error: "Queued command cannot be empty." });
      return;
    }
    const updated = db.updateQueuedCommand(existing.id, {
      content: nextContent,
      attachments: nextAttachments,
    });
    const queue = db.listQueuedCommands(thread.id);
    wsHub.broadcast({ type: "thread.queue_updated", threadId: thread.id, queue });
    res.json({ item: updated, queue });
  });

  router.delete("/threads/:threadId/queue/:itemId", (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "A rewind or workspace operation is in progress on this thread." });
      return;
    }
    const existing = db.getQueuedCommand(req.params.itemId);
    if (!existing || existing.threadId !== thread.id) {
      res.status(404).json({ error: "Queued command not found." });
      return;
    }
    db.deleteQueuedCommand(existing.id);
    const queue = db.listQueuedCommands(thread.id);
    wsHub.broadcast({ type: "thread.queue_updated", threadId: thread.id, queue });
    res.json({ ok: true, queue });
  });

  router.post("/threads/:threadId/queue/:itemId/send-now", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.archivedAt) {
      res.status(409).json({ error: "Thread is archived. Restore it before sending messages." });
      return;
    }
    if (threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "A rewind or workspace operation is in progress on this thread. Please retry in a moment." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Parent project not found." });
      return;
    }
    if (project.archivedAt) {
      res.status(409).json({ error: "Project is archived. Restore it before sending messages." });
      return;
    }
    if (threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "A rewind or workspace operation is in progress on this thread." });
      return;
    }
    const existing = db.getQueuedCommand(req.params.itemId);
    if (!existing || existing.threadId !== thread.id) {
      res.status(404).json({ error: "Queued command not found." });
      return;
    }

    const projectRoots = thread.worktreePath ? [thread.worktreePath] : project.folders.length > 0 ? project.folders : [project.path];
    if (!canClaimQueued(existing, providers, project, thread)) {
      res.status(409).json({ error: "Check the workspace, model and provider access. Your command remains queued." });
      return;
    }
    // A model change would otherwise enter the cancel-and-replace path even
    // when another server is the only one able to stop the current turn.
    if (thread.isRunning && !activeAbortByThread.has(thread.id)) {
      res.status(409).json({ error: "This window cannot interrupt the running turn. Your command remains queued." });
      return;
    }
    if (claimingQueueIds.has(existing.id)) {
      res.status(409).json({ error: "Queued command is already being dispatched." });
      return;
    }
    claimingQueueIds.add(existing.id);
    try {
    const runningProvider = providers.get(thread.providerId);
    const sameProviderForSteer =
      (!existing.providerId || existing.providerId === thread.providerId) &&
      (!existing.model || existing.model === thread.model) &&
      existing.mode === thread.mode && existing.expertsOnly === thread.expertsOnly && canSteer(thread, existing.content);

    // If a task is currently running on the same provider, try live mid-turn steering before removing from queue
    if (thread.isRunning && sameProviderForSteer) {
      const steerText = existing.content || "Please consider these attached files.";
      const steering = activeAbortByThread.get(thread.id);
      const blocks = await buildAcpContentBlocksForAttachments(projectRoots, existing.attachments);
      if (!steering || steering.signal.aborted || activeAbortByThread.get(thread.id) !== steering) {
        res.status(409).json({ error: "The active turn changed. Your command remains queued." });
        return;
      }
      const steered = await runningProvider.steerTurn(thread.id, steerText, blocks);
      if (steering.signal.aborted || activeAbortByThread.get(thread.id) !== steering) {
        res.status(409).json({ error: "The active turn changed. Your command remains queued." });
        return;
      }
      if (steered) {
        const claimed = db.deleteQueuedCommand(existing.id);
        const queue = db.listQueuedCommands(thread.id);
        wsHub.broadcast({ type: "thread.queue_updated", threadId: thread.id, queue });
        if (!claimed) {
          res.status(409).json({ error: "Queued command was already dispatched." });
          return;
        }
        const liveThread = db.getThread(thread.id);
        if (!liveThread || liveThread.archivedAt) {
          res.status(409).json({ error: "Thread was archived or deleted." });
          return;
        }
        const activeMid = activeRunMessageByThread.get(thread.id);
        const activeAssistant = activeMid ? db.getMessage(activeMid) : null;
        const steerTs = activeAssistant
          ? new Date(Math.max(0, Date.parse(activeAssistant.createdAt) - 1)).toISOString()
          : new Date().toISOString();
        const steerMessage: Message = db.createMessage({
          id: crypto.randomUUID(),
          threadId: thread.id,
          role: "user",
          content:
            existing.content ||
            `Attached ${existing.attachments.length} file${existing.attachments.length === 1 ? "" : "s"}`,
          thoughts: "",
          attachments: existing.attachments,
          orchestration: null,
          consultations: [],
          toolCalls: [],
          usage: null,
          status: "done",
          errorMessage: null,
          createdAt: steerTs,
        });
        wsHub.broadcast({ type: "message.created", message: steerMessage });
        res.status(202).json({
          ok: true,
          mode: "steered",
          thread: liveThread,
          userMessage: steerMessage,
          queue,
        });
        return;
      }
    }

    const preCancelThread = db.getThread(thread.id);
    if (preCancelThread?.isRunning) {
      // Fallback when active turn cannot steer or provider changed: cancel active run on the LIVE provider
      const activeMsgId = activeRunMessageByThread.get(thread.id);
      abortActiveThreadRun(thread.id);
      wsHub.cancelThreadPermissions(thread.id);
      const liveProv = providers.get(preCancelThread.providerId);
      // Stop can arrive while we are waiting for the previous provider to acknowledge.
      const switching = new AbortController();
      activeAbortByThread.set(thread.id, switching);
      await liveProv.cancelTurn(thread.id).catch(() => undefined);
      if (activeAbortByThread.get(thread.id) === switching) activeAbortByThread.delete(thread.id);
      if (activeMsgId) {
        const cancelledMsg = db.updateMessage(activeMsgId, { status: "cancelled" });
        if (cancelledMsg) {
          wsHub.broadcast({
            type: "message.completed",
            threadId: thread.id,
            message: cancelledMsg,
          });
        }
      }
      if (switching.signal.aborted || activeRunMessageByThread.has(thread.id)) {
        res.status(409).json({ error: "The active turn changed. Your command remains queued." });
        return;
      }
      db.updateThread(thread.id, { isRunning: false, providerSessionId: null });
    }

    if (activeRunMessageByThread.has(thread.id)) {
      res.status(409).json({ error: "Another turn started on this thread while switching commands." });
      return;
    }

    let freshThread = db.getThread(thread.id);
    const freshProject = db.getProject(project.id);
    if (!freshThread || freshThread.archivedAt || !freshProject || freshProject.archivedAt) {
      res.status(409).json({ error: "Thread or project was archived or deleted." });
      return;
    }
    if (!canClaimQueued(existing, providers, freshProject, freshThread)) {
      res.status(409).json({ error: "The destination changed. Your command remains queued." });
      return;
    }
    // Atomically claim queued command so concurrent double-clicks cannot launch duplicate turns
    if (!db.deleteQueuedCommand(existing.id)) {
      res.status(409).json({ error: "Queued command was already sent or removed." });
      return;
    }
    const queue = db.listQueuedCommands(thread.id);
    wsHub.broadcast({ type: "thread.queue_updated", threadId: thread.id, queue });

    const targetProviderId = existing.providerId || freshThread.providerId;
    if (targetProviderId !== freshThread.providerId) {
      freshThread =
        db.updateThread(freshThread.id, {
          providerId: targetProviderId,
          providerSessionId: null,
        }) ?? freshThread;
    }
    const targetProvider = providers.get(targetProviderId);

    const started = launchThreadTurn({
      db,
      expertStore,
      forumEngine,
      handoffService,
      mcpService,
      qaUatJobService,
      terminalService,
      provider: targetProvider,
      providers,
      wsHub,
      project: freshProject,
      thread: freshThread,
      prompt: existing.content,
      attachments: existing.attachments,
      model: existing.model ?? freshThread.model,
      thoughtLevel: existing.thoughtLevel ?? freshThread.thoughtLevel,
      mode: existing.mode || freshThread.mode,
      consultationDepth: existing.consultationDepth ?? freshThread.consultationDepth,
      expertsOnly: existing.expertsOnly,
    });

    res.status(202).json({
      ok: true,
      mode: "started",
      ...started,
      queue,
    });
    } finally {
      claimingQueueIds.delete(existing.id);
    }
  });

  router.post("/threads/:threadId/retry", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.archivedAt) {
      res.status(409).json({ error: "Thread is archived. Restore it before retrying." });
      return;
    }
    if (thread.isRunning || threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "Thread is currently running." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Parent project not found." });
      return;
    }
    if (project.archivedAt) {
      res.status(409).json({ error: "Project is archived. Restore it before retrying." });
      return;
    }

    const msgs = db.listMessages(thread.id);
    // If the thread ends on an unanswered user prompt (e.g. after branching from a user bubble),
    // run that trailing prompt directly without deleting prior turns.
    let lastUserIdx = -1;
    const trailingMsg = msgs[msgs.length - 1];
    if (trailingMsg && trailingMsg.role === "user") {
      lastUserIdx = msgs.length - 1;
    } else {
      let lastAssistantIdx = -1;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === "assistant") {
          lastAssistantIdx = i;
          break;
        }
      }
      const searchEnd = lastAssistantIdx >= 0 ? lastAssistantIdx - 1 : msgs.length - 1;
      for (let i = searchEnd; i >= 0; i--) {
        if (msgs[i].role === "user") {
          lastUserIdx = i;
          break;
        }
      }
      if (lastUserIdx === -1) {
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].role === "user") {
            lastUserIdx = i;
            break;
          }
        }
      }
    }
    if (lastUserIdx === -1) {
      res.status(400).json({ error: "No user prompt found to retry." });
      return;
    }

    const lastUser = msgs[lastUserIdx];
    const { assistantMessage, updatedThread } = db.transaction(() => {
      for (let i = lastUserIdx + 1; i < msgs.length; i++) {
        db.deleteMessage(msgs[i].id);
      }

      const assistantMessage: Message = db.createMessage({
        id: crypto.randomUUID(),
        threadId: thread.id,
        role: "assistant",
        content: "",
        thoughts: "",
        attachments: [],
        orchestration: null,
        consultations: [],
        toolCalls: [],
        usage: null,
        providerId: thread.providerId,
        model: thread.model,
        status: "streaming",
        errorMessage: null,
        createdAt: new Date().toISOString(),
      });

      const updatedThread = db.updateThread(thread.id, {
        isRunning: true,
        providerSessionId: null,
      })!;
      return { assistantMessage, updatedThread };
    });
    const keptMessages = db.listMessages(thread.id);
    wsHub.broadcast({ type: "thread.updated", thread: updatedThread });
    wsHub.broadcast({
      type: "thread.messages_replaced",
      threadId: thread.id,
      messages: keptMessages,
    });
    wsHub.broadcast({
      type: "thread.status",
      threadId: thread.id,
      isRunning: true,
      phase: "Routing experts",
    });

    res.status(202).json({ thread: updatedThread, assistantMessage, messages: keptMessages });

    void executeTurnAsync({
      db,
      expertStore,
      forumEngine,
      handoffService,
      mcpService,
      qaUatJobService,
      provider: providers.get(updatedThread.providerId),
      providers,
      wsHub,
      project,
      thread: updatedThread,
      assistantMessage,
      prompt: lastUser.content || "Analyze the attached content and help with it.",
      attachments: lastUser.attachments ?? [],
      consultationDepth: updatedThread.consultationDepth,
      expertsOnly: updatedThread.expertsOnly,
    });
  });

  router.post("/threads/:threadId/rewind", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.archivedAt) {
      res.status(409).json({ error: "Thread is archived. Restore it before sending messages." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Parent project not found." });
      return;
    }
    if (project.archivedAt) {
      res.status(409).json({ error: "Project is archived. Restore it before sending messages." });
      return;
    }

    const messageId = typeof req.body?.messageId === "string" ? req.body.messageId.trim() : "";
    const mode: "composer" | "edit" | "files_only" =
      req.body?.mode === "edit"
        ? "edit"
        : req.body?.mode === "files_only"
          ? "files_only"
          : "composer";
    const restoreFiles = Boolean(req.body?.restoreFiles) || mode === "files_only";
    if (restoreFiles && (thread.isRunning || !req.body?.selection?.previewToken)) {
      res.status(409).json({ error: "Stop active work and preview the files before restoring." });
      return;
    }
    if (!messageId) {
      res.status(400).json({ error: "messageId is required." });
      return;
    }

    if (threadOpInFlight.has(thread.id) || compactingThreads.has(thread.id)) {
      res.status(409).json({ error: "Another rewind, compaction, or state transition is already in progress on this thread." });
      return;
    }

    // Pre-validate message existence and non-empty edit content BEFORE cancelling active runs or restoring files
    const preMsgs = db.listMessages(thread.id);
    const preTarget = preMsgs.find((m) => m.id === messageId);
    if (!preTarget) {
      res.status(404).json({ error: "Message not found in thread." });
      return;
    }
    if (mode === "edit") {
      if (preTarget.role !== "user") {
        res.status(400).json({ error: "Only user messages can be edited and resent." });
        return;
      }
      const candidateContent =
        typeof req.body?.newContent === "string" ? req.body.newContent.trim() : preTarget.content;
      const candidateAtts = preTarget.attachments ?? [];
      if (!candidateContent && candidateAtts.length === 0) {
        res.status(400).json({ error: "Edited message cannot be empty." });
        return;
      }
    }

    threadOpInFlight.add(thread.id);
    const wasRunning = thread.isRunning;
    let rewindRunningReleased = false;
    const releaseRewindRunningState = () => {
      if (rewindRunningReleased) return db.getThread(thread.id);
      rewindRunningReleased = true;
      const stoppedThread = db.updateThread(thread.id, { isRunning: false });
      wsHub.broadcast({ type: "thread.status", threadId: thread.id, isRunning: false });
      if (stoppedThread) {
        wsHub.broadcast({ type: "thread.updated", thread: stoppedThread });
      }
      return stoppedThread;
    };
    try {
    if (wasRunning) {
      const activeMsgId = activeRunMessageByThread.get(thread.id);
      abortActiveThreadRun(thread.id);
      wsHub.cancelThreadPermissions(thread.id);
      await providers.get(thread.providerId).cancelTurn(thread.id).catch(() => undefined);
      if (activeMsgId) {
        const cancelledMsg = db.updateMessage(activeMsgId, { status: "cancelled" });
        if (cancelledMsg) {
          wsHub.broadcast({
            type: "message.completed",
            threadId: thread.id,
            projectId: thread.projectId,
            message: cancelledMsg,
          });
        }
      }
    } else if (restoreFiles) {
      db.updateThread(thread.id, { isRunning: true });
    }

    const postCancelThread = db.getThread(thread.id);
    const postCancelProject = db.getProject(project.id);
    if (!postCancelThread || postCancelThread.archivedAt || !postCancelProject || postCancelProject.archivedAt) {
      if (wasRunning || restoreFiles) releaseRewindRunningState();
      res.status(409).json({ error: "Thread or project was archived or deleted." });
      return;
    }

    let msgs = db.listMessages(thread.id);
    let targetIdx = msgs.findIndex((m) => m.id === messageId);
    if (targetIdx === -1) {
      if (wasRunning || restoreFiles) releaseRewindRunningState();
      res.status(404).json({ error: "Message not found in thread." });
      return;
    }

    const targetMsg = msgs[targetIdx];
    // Optional file-tree checkpoint restoration (held under threadOpInFlight + isRunning lock)
    let filesRestored = false;
    let safetyCheckpoint: string | null = null;
    if (restoreFiles) {
      const checkpointSha = targetMsg.checkpointRef;
      if (!checkpointSha) {
        releaseRewindRunningState();
        res.status(400).json({
          error: "No Git checkpoint was recorded for this turn (requires a Git repository with at least one commit).",
        });
        return;
      }
      try {
        const cwd = resolveThreadWorkspace(postCancelThread, postCancelProject);
        const restored = await restoreGitCheckpoint(cwd, checkpointSha, thread.id, req.body.selection);
        filesRestored = true;
        safetyCheckpoint = restored.safetyCheckpoint ?? null;
      } catch (err) {
        releaseRewindRunningState();
        res.status(400).json({
          error: err instanceof Error ? err.message : "Could not restore Git checkpoint.",
        });
        return;
      }
      const afterRestoreThread = db.getThread(thread.id);
      if (!afterRestoreThread || afterRestoreThread.archivedAt) {
        rewindRunningReleased = true;
        res.status(409).json({ error: "Thread was archived or deleted during rewind." });
        return;
      }
      msgs = db.listMessages(thread.id);
      targetIdx = msgs.findIndex((m) => m.id === messageId);
      if (targetIdx === -1) {
        releaseRewindRunningState();
        res.status(404).json({ error: "Message no longer exists in thread." });
        return;
      }
    }

    if (mode === "files_only") {
      const finalThread = releaseRewindRunningState() ?? postCancelThread;
      res.json({
        thread: finalThread,
        messages: msgs,
        filesRestored,
        safetyCheckpoint,
      });
      return;
    }

    const editedContent =
      mode === "edit"
        ? typeof req.body?.newContent === "string"
          ? req.body.newContent.trim()
          : targetMsg.content
        : "";
    const preservedAttachments = targetMsg.attachments ?? [];
    if (mode === "edit" && !editedContent && preservedAttachments.length === 0) {
      releaseRewindRunningState();
      res.status(400).json({ error: "Edited message cannot be empty." });
      return;
    }

    const deleteFromIdx = targetMsg.role === "user" ? targetIdx : targetIdx + 1;

    if (mode === "composer") {
      const updatedThread = db.transaction(() => {
        for (let i = deleteFromIdx; i < msgs.length; i++) {
          db.deleteMessage(msgs[i].id);
        }
        db.clearThreadQueue(thread.id);
        return db.updateThread(thread.id, {
          isRunning: false,
          providerSessionId: null,
        });
      });
      if (!updatedThread) {
        releaseRewindRunningState();
        res.status(404).json({ error: "Thread not found." });
        return;
      }
      rewindRunningReleased = true;
      const remaining = db.listMessages(thread.id);
      wsHub.broadcast({ type: "thread.queue_updated", threadId: thread.id, queue: [] });
      wsHub.broadcast({ type: "thread.updated", thread: updatedThread });
      wsHub.broadcast({
        type: "thread.messages_replaced",
        threadId: thread.id,
        messages: remaining,
      });
      wsHub.broadcast({ type: "thread.status", threadId: thread.id, isRunning: false });
      res.json({
        thread: updatedThread,
        messages: remaining,
        filesRestored,
        safetyCheckpoint,
        restoredContent: targetMsg.role === "user" ? targetMsg.content : "",
        restoredAttachments: targetMsg.role === "user" ? targetMsg.attachments ?? [] : [],
      });
      return;
    }

    // Edit & resend from this user message (atomic transaction)
    const now = new Date().toISOString();
    const { editedUserMessage, assistantMessage, updatedThread } = db.transaction(() => {
      for (let i = deleteFromIdx; i < msgs.length; i++) {
        db.deleteMessage(msgs[i].id);
      }
      db.clearThreadQueue(thread.id);
      const uMsg: Message = db.createMessage({
        id: crypto.randomUUID(),
        threadId: thread.id,
        role: "user",
        content: editedContent,
        thoughts: "",
        attachments: preservedAttachments,
        orchestration: null,
        consultations: [],
        toolCalls: [],
        usage: null,
        status: "done",
        errorMessage: null,
        createdAt: now,
      });
      const aMsg: Message = db.createMessage({
        id: crypto.randomUUID(),
        threadId: thread.id,
        role: "assistant",
        content: "",
        thoughts: "",
        attachments: [],
        orchestration: null,
        consultations: [],
        toolCalls: [],
        usage: null,
        providerId: thread.providerId,
        model: thread.model,
        status: "streaming",
        errorMessage: null,
        createdAt: new Date(Date.now() + 1).toISOString(),
      });
      const uThread = db.updateThread(thread.id, {
        isRunning: true,
        providerSessionId: null,
        title:
          deleteFromIdx === 0 && editedContent
            ? editedContent.replace(/\s+/g, " ").slice(0, 54)
            : thread.title,
      });
      return { editedUserMessage: uMsg, assistantMessage: aMsg, updatedThread: uThread };
    });
    if (!updatedThread) {
      releaseRewindRunningState();
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    rewindRunningReleased = true;
    wsHub.broadcast({ type: "thread.queue_updated", threadId: thread.id, queue: [] });

    const nextMessages = db.listMessages(thread.id);
    wsHub.broadcast({ type: "thread.updated", thread: updatedThread });
    wsHub.broadcast({
      type: "thread.messages_replaced",
      threadId: thread.id,
      messages: nextMessages,
    });
    wsHub.broadcast({
      type: "thread.status",
      threadId: thread.id,
      isRunning: true,
      phase: "Routing experts",
    });

    res.status(202).json({
      thread: updatedThread,
      messages: nextMessages,
      userMessage: editedUserMessage,
      assistantMessage,
      filesRestored,
      safetyCheckpoint,
    });

    void executeTurnAsync({
      db,
      expertStore,
      forumEngine,
      handoffService,
      mcpService,
      qaUatJobService,
      provider: providers.get(updatedThread.providerId),
      providers,
      wsHub,
      project,
      thread: updatedThread,
      assistantMessage,
      prompt: editedContent || "Analyze the attached content and help with it.",
      attachments: preservedAttachments,
      consultationDepth: updatedThread.consultationDepth,
      expertsOnly: updatedThread.expertsOnly,
    });
    } catch (err) {
      if ((wasRunning || restoreFiles) && !rewindRunningReleased) {
        try {
          releaseRewindRunningState();
        } catch {
          // ignore secondary release failure
        }
      }
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : "Failed to rewind thread.",
        });
      }
    } finally {
      threadOpInFlight.delete(thread.id);
    }
  });

  router.post("/threads/:threadId/fork", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project || thread.archivedAt || project.archivedAt) {
      res.status(409).json({ error: "Restore the archived thread or project before forking." });
      return;
    }
    // Flush any buffered live streaming deltas before snapshotting messages for the fork
    activeFlushByThread.get(thread.id)?.();
    const messageId = typeof req.body?.messageId === "string" ? req.body.messageId.trim() : "";
    const msgs = db.listMessages(thread.id);
    const targetIdx = messageId ? msgs.findIndex((m) => m.id === messageId) : msgs.length - 1;
    if (messageId && targetIdx === -1) {
      res.status(404).json({ error: "Message not found in thread." });
      return;
    }

    const useWorktree = Boolean(req.body?.useWorktree);
    let worktreePath: string | null = null;
    let worktreeBranch: string | null = null;
    if (useWorktree) {
      try {
        const sourceRepoRoot = resolveThreadWorkspace(thread, project);
        const wt = await createGitWorktree(
          sourceRepoRoot,
          project.id,
          typeof req.body?.worktreeBranch === "string" ? req.body.worktreeBranch : undefined
        );
        worktreePath = wt.worktreePath;
        worktreeBranch = wt.branch;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const postWtThread = db.getThread(thread.id);
      const postWtProject = db.getProject(project.id);
      if (!postWtThread || postWtThread.archivedAt || !postWtProject || postWtProject.archivedAt) {
        if (worktreePath) {
          await removeGitWorktree(thread.worktreeProjectPath ?? project.path, worktreePath, null).catch(() => undefined);
        }
        res.status(409).json({ error: "Thread or project was archived or deleted while creating worktree." });
        return;
      }
    }

    const baseTitle = thread.title.replace(/\s*\((?:branch|fork)\)$/i, "");
    const now = new Date().toISOString();
    let forkedThread: Thread;
    let clonedMessages: Message[];
    try {
      const created = db.transaction(() => {
        const ft: Thread = db.createThread({
          id: crypto.randomUUID(),
          projectId: thread.projectId,
          title: `${baseTitle} (fork)`,
          providerId: thread.providerId,
          providerSessionId: null,
          model: thread.model,
          thoughtLevel: thread.thoughtLevel,
          mode: thread.mode,
          consultationDepth: thread.consultationDepth,
          expertsOnly: thread.expertsOnly,
          isRunning: false,
          hasUnread: false,
          isMuted: thread.isMuted,
          section: thread.section ?? null,
          worktreePath,
          worktreeProjectPath: worktreePath ? thread.worktreeProjectPath ?? project.path : null,
          worktreeBranch,
          createdAt: now,
          updatedAt: now,
        });
        const cloned: Message[] = [];
        for (let i = 0; i <= targetIdx; i++) {
          const m = msgs[i];
          cloned.push(
            db.createMessage({
              ...m,
              id: crypto.randomUUID(),
              threadId: ft.id,
              providerId: m.providerId ?? thread.providerId,
              model: m.model ?? thread.model,
              clonedFromMessageId: m.clonedFromMessageId ?? m.id,
              status: m.status === "streaming" ? "done" : m.status,
            })
          );
        }
        return { ft, cloned };
      });
      forkedThread = created.ft;
      clonedMessages = created.cloned;
    } catch (err) {
      if (worktreePath) {
        await removeGitWorktree(thread.worktreeProjectPath ?? project.path, worktreePath, null).catch(() => undefined);
      }
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fork thread." });
      return;
    }

    wsHub.broadcast({ type: "thread.updated", thread: forkedThread });
    res.status(201).json({ thread: forkedThread, messages: clonedMessages });
  });

  // Compact long conversation history into a lean summary and reset stale provider session
  router.post("/threads/:threadId/compact", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.isRunning || threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "Wait for the current turn to finish before compacting." });
      return;
    }
    if (compactingThreads.has(thread.id)) {
      res.status(409).json({ error: "Context compaction is already in progress for this thread." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const allMsgs = db.listContextMessages(thread.id);
    if (allMsgs.length < 3) {
      res.status(400).json({ error: "Thread needs at least 3 messages before compacting." });
      return;
    }

    const focus = typeof req.body?.focus === "string" ? req.body.focus.trim() : "";
    threadOpInFlight.add(thread.id);
    try {
      const result = await compactThreadContext({
        db,
        providers,
        wsHub,
        project,
        thread,
        focus,
        auto: false,
        keepRecentCount: 2,
      });
      if (!result) {
        res.status(400).json({ error: "Could not compact this thread right now." });
        return;
      }
      res.json({ ...result, messages: db.listTranscript(thread.id, 60) });
    } finally {
      threadOpInFlight.delete(thread.id);
    }
  });

  // Export entire thread transcript as clean Markdown
  router.post("/threads/:threadId/generate-title", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.archivedAt) {
      res.status(409).json({ error: "Cannot rename an archived thread." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const existingMessages = db.listMessages(thread.id);
    const firstUserMsg = existingMessages.find((m) => m.role === "user");
    const promptOverride = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const promptBasis = promptOverride || firstUserMsg?.content || "";
    const attachmentsBasis = firstUserMsg?.attachments ?? [];
    if (!promptBasis && attachmentsBasis.length === 0) {
      res.status(400).json({ error: "Thread has no opening prompt to summarize." });
      return;
    }
    const targetProvider = providers.get(thread.providerId);
    const { title, source } = await generateAiThreadTitle({
      provider: targetProvider,
      providers,
      project,
      prompt: promptBasis,
      attachments: attachmentsBasis,
      cwd: resolveThreadWorkspace(thread, project),
    });
    const updated = db.updateThread(thread.id, { title }, { touchUpdatedAt: false });
    if (!updated) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    wsHub.broadcast({ type: "thread.updated", thread: updated });
    res.json({ thread: updated, title, source });
  });

  router.get("/threads/:threadId/export", (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    const project = db.getProject(thread.projectId);
    const msgs = db.listMessages(thread.id);
    const lines: string[] = [
      `# ${thread.title}`,
      "",
      `- **Project:** ${project?.name ?? thread.projectId}`,
      `- **Provider / Model:** ${thread.providerId}${thread.model ? ` (${thread.model})` : ""}`,
      ...(thread.worktreeBranch ? [`- **Worktree branch:** \`${thread.worktreeBranch}\``] : []),
      `- **Exported:** ${new Date().toISOString()}`,
      "",
      "---",
      "",
    ];
    for (const m of msgs) {
      const label = m.role === "user" ? "User" : m.role === "system" ? "System" : "Assistant";
      const modelNote = m.role === "assistant" && m.model ? ` (${m.model})` : "";
      lines.push(`## ${label}${modelNote} · ${m.createdAt.slice(0, 19).replace("T", " ")} UTC`, "");
      if (m.content.trim()) {
        lines.push(m.content.trim(), "");
      }
      if (m.toolCalls && m.toolCalls.length > 0) {
        lines.push(
          "**Tool calls:**",
          ...m.toolCalls.map((tc) => `- ${tc.title} (${tc.status})`),
          ""
        );
      }
      if (m.errorMessage) {
        lines.push(`> Error: ${m.errorMessage}`, "");
      }
      lines.push("---", "");
    }
    const slug =
      thread.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "thread";
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${slug}.md"`);
    res.send(lines.join("\n"));
  });

  // Thread Git Worktree management (attach, merge, remove)
  router.post("/threads/:threadId/worktree", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.isRunning || threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "Stop the active turn before creating a worktree." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    threadOpInFlight.add(thread.id);
    try {
      if (thread.worktreePath || thread.worktreeBranch) {
        resolveThreadWorkspace(thread, project);
        res.json({ thread });
        return;
      }
      const wt = await createGitWorktree(
        project.path,
        project.id,
        typeof req.body?.branch === "string" ? req.body.branch : undefined
      );
      const updated = db.updateThread(thread.id, {
        worktreePath: wt.worktreePath,
        worktreeProjectPath: project.path,
        worktreeBranch: wt.branch,
        providerSessionId: null,
      })!;
      wsHub.broadcast({ type: "thread.updated", thread: updated });
      res.status(201).json({ thread: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      threadOpInFlight.delete(thread.id);
    }
  });

  router.get("/threads/:threadId/restore-history", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    const project = thread && db.getProject(thread.projectId);
    if (!thread || !project) return res.status(404).json({ error: "Thread not found." });
    try {
      res.json(await listRestoreHistory(resolveThreadWorkspace(thread, project), thread.id));
    } catch (err) {
      res.status(409).json({ error: (err as Error).message });
    }
  });

  router.post("/threads/:threadId/restore-preview", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    const project = thread && db.getProject(thread.projectId);
    if (!thread || !project) return res.status(404).json({ error: "Thread not found." });
    if (thread.isRunning || threadOpInFlight.has(thread.id) || thread.archivedAt || project.archivedAt) {
      return res.status(409).json({ error: "Restore previews require an idle, active thread." });
    }
    try {
      const cwd = resolveThreadWorkspace(thread, project);
      const msg = typeof req.body?.messageId === "string" ? db.getMessage(req.body.messageId) : null;
      const undo = !req.body?.messageId;
      const sha = undo ? req.body?.checkpointRef : msg?.threadId === thread.id && msg.checkpointRef;
      if (!sha || typeof sha !== "string") throw new Error("No checkpoint available for this turn.");
      res.json(await previewGitCheckpoint(cwd, sha, thread.id, undo));
    } catch (err) {
      res.status(409).json({ error: (err as Error).message });
    }
  });

  router.post("/threads/:threadId/worktree/recover", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    const project = thread && db.getProject(thread.projectId);
    if (!thread?.worktreePath || !thread.worktreeBranch || !project) {
      return res.status(404).json({ error: "No worktree is attached." });
    }
    if (thread.isRunning || threadOpInFlight.has(thread.id) || thread.archivedAt || project.archivedAt) {
      return res.status(409).json({ error: "Stop running turns and restore the thread first." });
    }
    threadOpInFlight.add(thread.id);
    try {
      const source = thread.worktreeProjectPath ?? project.path;
      let worktreePath: string | null = null;
      let worktreeBranch: string | null = null;
      if (req.body?.action === "locate" && typeof req.body.folder === "string") {
        worktreePath = await locateGitWorktree(source, thread.worktreePath, req.body.folder, thread.worktreeBranch);
        worktreeBranch = thread.worktreeBranch;
      } else if (req.body?.action === "recreate") {
        if (fs.existsSync(thread.worktreePath)) throw new Error("The original folder still exists. Locate it or detach it first.");
        const created = await createGitWorktree(source, project.id, undefined, thread.worktreeBranch);
        worktreePath = created.worktreePath;
        worktreeBranch = created.branch;
      } else if (req.body?.action !== "detach") {
        throw new Error("Choose Locate, Recreate or Detach.");
      }
      const updated = db.updateThread(thread.id, {
        worktreePath, worktreeBranch, worktreeProjectPath: worktreePath ? source : null, providerSessionId: null,
      });
      if (!updated) throw new Error("Thread no longer exists.");
      wsHub.broadcast({ type: "thread.updated", thread: updated });
      res.json({ thread: updated });
    } catch (err) {
      res.status(409).json({ error: (err as Error).message });
    } finally {
      threadOpInFlight.delete(thread.id);
    }
  });

  router.post("/threads/:threadId/restore-checkpoint", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: "Thread not found." });
      return;
    }
    if (thread.isRunning || threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "Stop the active turn before restoring a file checkpoint." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const checkpointRef =
      typeof req.body?.checkpointRef === "string" ? req.body.checkpointRef.trim() : "";
    if (thread.archivedAt || project.archivedAt) return res.status(409).json({ error: "Restore the archived thread first." });
    threadOpInFlight.add(thread.id);
    try {
      const cwd = resolveThreadWorkspace(thread, project);
      const restored = await restoreGitCheckpoint(cwd, checkpointRef, thread.id, req.body?.selection, true);
      res.json({
        ok: true,
        safetyCheckpoint: restored.safetyCheckpoint ?? null,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Could not restore Git checkpoint.",
      });
    } finally {
      threadOpInFlight.delete(thread.id);
    }
  });

  router.post("/threads/:threadId/worktree/merge", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread || !thread.worktreeBranch) {
      res.status(404).json({ error: "This thread does not have an active Git worktree." });
      return;
    }
    if (thread.isRunning || threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "Stop the running turn before merging its worktree." });
      return;
    }
    const project = db.getProject(thread.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    threadOpInFlight.add(thread.id);
    let release: (() => void) | undefined;
    try {
      const source = thread.worktreeProjectPath ?? project.path;
      const cwd = resolveThreadWorkspace(thread, project);
      release = acquireCheckout(source, cwd);
      if (req.body?.removeAfterMerge && await countDirtyGitWorktreeEntries(cwd, true)) {
        throw new Error("The worktree contains uncommitted or ignored files. Keep the worktree or move those files before merging and removing.");
      }
      const merged = await mergeGitWorktreeBranch(source, thread.worktreeBranch, cwd);
      if (req.body?.removeAfterMerge) {
        await removeGitWorktree(source, cwd, thread.worktreeBranch);
        const updated = db.updateThread(thread.id, {
          worktreePath: null,
          worktreeProjectPath: null,
          worktreeBranch: null,
          providerSessionId: null,
        })!;
        wsHub.broadcast({ type: "thread.updated", thread: updated });
        res.json({ ok: true, ...merged, thread: updated });
        return;
      }
      res.json({ ok: true, ...merged, thread });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      release?.();
      threadOpInFlight.delete(thread.id);
    }
  });

  router.delete("/threads/:threadId/worktree", async (req, res) => {
    const thread = db.getThread(req.params.threadId);
    if (!thread || !thread.worktreePath) {
      res.status(404).json({ error: "This thread does not have an active Git worktree." });
      return;
    }
    if (thread.isRunning || threadOpInFlight.has(thread.id)) {
      res.status(409).json({ error: "Stop the running turn before removing its worktree." });
      return;
    }
    threadOpInFlight.add(thread.id);
    let release: (() => void) | undefined;
    try {
      const project = db.getProject(thread.projectId);
      if (!project) throw new Error("Project not found.");
      const cwd = resolveThreadWorkspace(thread, project);
      release = acquireCheckout(cwd);
      const deleteBranch = req.query.deleteBranch === "1" || req.query.deleteBranch === "true";
      const removed = await removeGitWorktree(
        thread.worktreeProjectPath ?? project.path,
        cwd,
        deleteBranch ? thread.worktreeBranch : null,
        req.query.forceBranch === "1" || req.query.forceBranch === "true"
      );
      const updated = db.updateThread(thread.id, {
        worktreePath: null, worktreeBranch: null, worktreeProjectPath: null, providerSessionId: null,
      });
      if (!updated) throw new Error("Thread no longer exists.");
      wsHub.broadcast({ type: "thread.updated", thread: updated });
      res.json({ ok: true, thread: updated, ...removed });
    } catch (err) {
      res.status(409).json({ error: (err as Error).message });
    } finally {
      release?.();
      threadOpInFlight.delete(thread.id);
    }
  });

  return router;
}

export interface ThreadTurnFinishResult {
  status: "done" | "error" | "cancelled";
  message: Message | null;
  errorMessage?: string | null;
}

export function launchThreadTurn(params: {
  clientTurnId?: string;
  db: HarnessDb;
  expertStore: ExpertStore;
  forumEngine: ForumEngine;
  handoffService: ProjectHandoffService;
  mcpService?: McpService;
  qaUatJobService?: QaUatJobService;
  terminalService?: LocalTerminalService;
  provider: AgentProvider;
  providers: ProviderRegistry;
  wsHub: WsHub;
  project: Project;
  thread: Thread;
  prompt: string;
  executionPrompt?: string;
  loopPass?: Message["loopPass"];
  attachments: MessageAttachment[];
  model: string | null;
  thoughtLevel: string | null;
  mode: string;
  consultationDepth: ConsultationDepth;
  expertsOnly: boolean;
  autoTitle?: boolean;
  onFinished?: (result: ThreadTurnFinishResult) => void;
}): { thread: Thread; userMessage: Message; assistantMessage: Message } {
  const {
    db,
    expertStore,
    forumEngine,
    handoffService,
    mcpService,
    qaUatJobService,
    terminalService,
    provider,
    providers,
    wsHub,
    project,
    thread,
    prompt,
    attachments,
    model,
    thoughtLevel,
    mode: requestedMode,
    consultationDepth,
    expertsOnly,
    autoTitle = false,
    onFinished,
  } = params;

  const parent = thread.parentThreadId ? db.getThread(thread.parentThreadId) : null;
  const mode = parent ? childMode(parent, requestedMode) : requestedMode;

  // A manual or queued turn takes precedence over a scheduled follow-up.
  const waiting = threadLoops.get(thread.id);
  if (waiting?.nextRunAt) threadLoops.stop(thread.id, waiting.id, false);

  const shouldGenerateAiTitle =
    autoTitle ||
    thread.title === "New thread" ||
    thread.title === "Model handover" ||
    /^Worktree:\s*bldy\/wt-/i.test(thread.title);
  const nextTitle = thread.title;

  const now = new Date().toISOString();
  const { userMessage, assistantMessage, updatedThread } = db.transaction(() => {
    const userMessage: Message = db.createMessage({
      id: params.clientTurnId ?? crypto.randomUUID(),
      threadId: thread.id,
      role: "user",
      content: prompt,
      thoughts: "",
      attachments,
      orchestration: null,
      consultations: [],
      toolCalls: [],
      usage: null,
      status: "done",
      errorMessage: null,
      createdAt: now,
    });

    const assistantMessage: Message = db.createMessage({
      id: crypto.randomUUID(),
      threadId: thread.id,
      role: "assistant",
      loopPass: params.loopPass,
      content: "",
      thoughts: "",
      attachments: [],
      orchestration: null,
      consultations: [],
      toolCalls: [],
      usage: null,
      providerId: provider.id,
      model,
      status: "streaming",
      errorMessage: null,
      createdAt: new Date(Date.now() + 1).toISOString(),
    });

    const updatedThread = db.updateThread(
      thread.id,
      {
        title: nextTitle,
        model,
        thoughtLevel,
        mode,
        consultationDepth,
        expertsOnly,
        isRunning: true,
        hasUnread: false,
      },
      { touchUpdatedAt: true }
    )!;
    return { userMessage, assistantMessage, updatedThread };
  });
  wsHub.broadcast({ type: "thread.updated", thread: updatedThread });
  wsHub.broadcast({ type: "message.created", message: userMessage });
  wsHub.broadcast({ type: "message.created", message: assistantMessage });
  wsHub.broadcast({
    type: "thread.status",
    threadId: thread.id,
    isRunning: true,
    phase: "Routing experts",
  });

  void executeTurnAsync({
    db,
    expertStore,
    forumEngine,
    handoffService,
    mcpService,
    qaUatJobService,
    terminalService,
    provider,
    providers,
    wsHub,
    project,
    thread: updatedThread,
    assistantMessage,
    titleRequest: shouldGenerateAiTitle ? { prompt, expectedTitle: nextTitle } : undefined,
    prompt: params.executionPrompt || prompt || "Analyze the attached content and help with it.",
    attachments,
    consultationDepth,
    expertsOnly,
    onFinished,
  });

  return { thread: updatedThread, userMessage, assistantMessage };
}

async function executeTurnAsync(params: {
  titleRequest?: { prompt: string; expectedTitle: string };
  db: HarnessDb;
  expertStore: ExpertStore;
  forumEngine: ForumEngine;
  handoffService: ProjectHandoffService;
  mcpService?: McpService;
  qaUatJobService?: QaUatJobService;
  terminalService?: LocalTerminalService;
  provider: AgentProvider;
  providers: ProviderRegistry;
  wsHub: WsHub;
  project: NonNullable<ReturnType<HarnessDb["getProject"]>>;
  thread: Thread;
  assistantMessage: Message;
  prompt: string;
  attachments: MessageAttachment[];
  consultationDepth: ConsultationDepth;
  expertsOnly: boolean;
  onFinished?: (result: ThreadTurnFinishResult) => void;
}): Promise<void> {
  const {
    db,
    expertStore,
    forumEngine,
    handoffService,
    mcpService,
    qaUatJobService,
    terminalService,
    provider,
    providers,
    wsHub,
    project,
    thread,
    assistantMessage,
    prompt,
    attachments,
    consultationDepth,
    expertsOnly,
    onFinished,
  } = params;

  let notifiedFinished = false;
  const emitFinished = (res: ThreadTurnFinishResult) => {
    if (notifiedFinished) return;
    notifiedFinished = true;
    try {
      onFinished?.(res);
    } catch {
      // ignore callback error
    }
  };

  let textAcc = "";
  let thoughtAcc = "";
  const toolMap = new Map<string, ToolCallRecord>();
  let latestUsage = assistantMessage.usage;
  let currentSessionId = thread.providerSessionId;
  let flushTimer: NodeJS.Timeout | null = null;

  const runAbort = new AbortController();
  activeAbortByThread.set(thread.id, runAbort);
  activeRunMessageByThread.set(thread.id, assistantMessage.id);
  activeRunProjectByThread.set(thread.id, project.id);
  const flushBufferedOutputNow = (cancelled = false) => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!db.getMessage(assistantMessage.id)) return;
    const plan = livePlanByThread.get(thread.id);
    db.updateMessage(assistantMessage.id, {
      turnPlan: cancelled && toolMap.size && plan?.messageId === assistantMessage.id
        ? finalizeTurnPlan(plan, "cancelled") : undefined,
      content: textAcc,
      thoughts: thoughtAcc,
      toolCalls: Array.from(toolMap.values()),
      usage: latestUsage,
    });
  };
  activeFlushByThread.set(thread.id, flushBufferedOutputNow);
  const isStillActiveRun = () =>
    !runAbort.signal.aborted &&
    activeAbortByThread.get(thread.id) === runAbort &&
    activeRunMessageByThread.get(thread.id) === assistantMessage.id &&
    db.ownsStreamingTurn(thread.id, assistantMessage.id);

  const setPhase = (phase: string, activeExperts?: string[]) => {
    if (!isStillActiveRun()) return;
    livePhaseByThread.set(thread.id, phase);
    wsHub.broadcast({
      type: "thread.status",
      threadId: thread.id,
      isRunning: true,
      phase,
      activeExperts,
    });
    const curPlan = livePlanByThread.get(thread.id);
    if (curPlan && curPlan.messageId === assistantMessage.id && toolMap.size === 0) {
      const updatedPlan: LiveTurnPlan = {
        ...curPlan,
        focus: phase,
        updatedAt: new Date().toISOString(),
      };
      livePlanByThread.set(thread.id, updatedPlan);
      wsHub.broadcast({ type: "thread.plan_updated", plan: updatedPlan });
    }
  };

  const broadcastPlan = (plan: LiveTurnPlan) => {
    if (!isStillActiveRun()) return;
    livePlanByThread.set(thread.id, plan);
    wsHub.broadcast({ type: "thread.plan_updated", plan });
  };

  // Display the actual phase while waiting for provider activity or proposed steps.
  const initialPlan = buildInitialTurnPlan({
    threadId: thread.id,
    messageId: assistantMessage.id,
    prompt,
    attachments,
    startedAt: assistantMessage.createdAt,
  });
  livePlanByThread.set(thread.id, initialPlan);
  wsHub.broadcast({ type: "thread.plan_updated", plan: initialPlan });

  const scheduleDbFlush = () => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (!isStillActiveRun()) return;
      db.updateMessage(assistantMessage.id, {
        content: textAcc,
        thoughts: thoughtAcc,
        toolCalls: Array.from(toolMap.values()),
        usage: latestUsage,
      });
    }, 350);
  };

  const readOnly = expertsOnly || readOnlyTurn(thread, prompt);
  if (readOnly) readOnlyRuns.add(runAbort);
  let releaseCheckout: (() => void) | undefined;
  try {
    const activeCwd = resolveThreadWorkspace(thread, project);
    const executionProject = thread.worktreePath
      ? { ...project, path: activeCwd, folders: [activeCwd] }
      : project;
    if (!isStillActiveRun()) return;
    if (params.titleRequest) {
      scheduleAiThreadTitle({
        db, provider, providers, wsHub, project, thread, attachments, ...params.titleRequest,
        signal: runAbort.signal,
      });
    }
    if (!readOnly) void generateAiTurnSteps({
      signal: runAbort.signal,
      provider,
      providers,
      project: executionProject,
      prompt,
      attachments,
      cwd: activeCwd,
    })
      .then((aiTitles) => {
        if (!aiTitles || !isStillActiveRun()) return;
        const current = livePlanByThread.get(thread.id);
        if (!current || current.messageId !== assistantMessage.id || current.source === "provider") return;
        const merged = mergeAiStepsIntoPlan(current, aiTitles, Array.from(toolMap.values()));
        broadcastPlan(merged);
      })
      .catch(() => undefined);

    const allProjectExperts = expertStore.listProjectExperts(project);
    const forumTrigger = parseForumChatTrigger(prompt, allProjectExperts);

    if (forumTrigger) {
      const priorUserMsg = [...db.listMessages(thread.id)]
        .reverse()
        .find((m) => m.role === "user" && m.content.trim() && m.content.trim() !== prompt.trim());
      const resolvedTopicPrompt =
        forumTrigger.topicPrompt ||
        priorUserMsg?.content.trim() ||
        (thread.title && thread.title !== "New thread" ? thread.title : "") ||
        `How can we further improve ${project.name}?`;

      setPhase("Convening Team Forum");
      let forumOrchestration: Message["orchestration"] = null;
      const forumConsultations: Message["consultations"] = [];
      const startedAt = Date.now();

      const { topic: finalTopic, posts: finalPosts } = await forumEngine.runChatTriggeredForum(
        executionProject,
        {
          prompt: resolvedTopicPrompt,
          depth: forumTrigger.depth,
          participantSlugs:
            forumTrigger.participantSlugs.length > 0 ? forumTrigger.participantSlugs : undefined,
          sourceThreadId: thread.id,
          provider,
          signal: runAbort.signal,
          onTopicCreated: (topic, _opening, manager, specialists) => {
            if (!isStillActiveRun()) return;
            forumOrchestration = {
              managerSlug: manager.slug,
              managerName: manager.name,
              managerColor: manager.color,
              objective: topic.title,
              coordinationNotes: `Team Forum (${topic.depth}) debating across ${specialists.length} specialist${specialists.length === 1 ? "" : "s"}.`,
              mode: "deep_panel",
              assignments: specialists.map((sp) => ({
                expertSlug: sp.slug,
                expertName: sp.name,
                color: sp.color,
                task: `Debate tradeoffs and align on: ${topic.title}`,
                reason: "Invited to Team Forum via @forum",
              })),
              durationMs: Math.max(1, Date.now() - startedAt),
              forumTopicId: topic.id,
            };
            db.updateMessage(assistantMessage.id, {
              orchestration: forumOrchestration,
              consultations: [],
            });
            wsHub.broadcast({
              type: "message.consultations",
              threadId: thread.id,
              messageId: assistantMessage.id,
              orchestration: forumOrchestration,
              consultations: [],
            });
          },
          onPhase: (phase, activeExperts) => setPhase(phase, activeExperts),
          onPostSaved: (post) => {
            if (!isStillActiveRun() || post.authorRole !== "specialist") return;
            const existingIdx = forumConsultations.findIndex((c) => c.slug === post.authorSlug);
            const item = {
              expertId: post.authorSlug,
              slug: post.authorSlug,
              name: post.authorName,
              field: post.authorField,
              color: post.authorColor,
              role: "specialist" as const,
              assignedTask: `Forum Round ${post.round} (${post.kind})`,
              reason: "Team Forum contribution",
              mode: "deep_panel" as const,
              brief: post.content,
              citations: post.citations ?? [],
              memoryUsed: false,
              durationMs: Math.max(1, Date.now() - startedAt),
            };
            if (existingIdx >= 0) {
              forumConsultations[existingIdx] = item;
            } else {
              forumConsultations.push(item);
            }
            if (forumOrchestration) {
              forumOrchestration = {
                ...forumOrchestration,
                durationMs: Math.max(1, Date.now() - startedAt),
              };
            }
            db.updateMessage(assistantMessage.id, {
              orchestration: forumOrchestration,
              consultations: [...forumConsultations],
            });
            wsHub.broadcast({
              type: "message.consultations",
              threadId: thread.id,
              messageId: assistantMessage.id,
              orchestration: forumOrchestration,
              consultations: [...forumConsultations],
            });
          },
        }
      );

      if (!isStillActiveRun()) return;

      const finalStatus = runAbort.signal.aborted ? "cancelled" : "done";
      const forumContent = formatForumInlineBlock(finalTopic, finalPosts);
      const finalMsg = db.updateMessage(assistantMessage.id, {
        content: forumContent,
        orchestration: forumOrchestration,
        consultations: forumConsultations,
        status: finalStatus,
      });

      if (activeAbortByThread.get(thread.id) === runAbort) {
        activeAbortByThread.delete(thread.id);
      }
      if (activeRunMessageByThread.get(thread.id) === assistantMessage.id) {
        activeRunMessageByThread.delete(thread.id);
        activeRunProjectByThread.delete(thread.id);
        livePhaseByThread.delete(thread.id);
        const forumPlan = livePlanByThread.get(thread.id);
        if (forumPlan && forumPlan.messageId === assistantMessage.id) {
          livePlanByThread.delete(thread.id);
          wsHub.broadcast({
            type: "thread.plan_updated",
            plan: finalizeTurnPlan(forumPlan, "done"),
          });
        }
      }
      wsHub.cancelThreadPermissions(thread.id);

      const freshForumThread = db.getThread(thread.id);
      const freshForumProject = db.getProject(project.id);
      const canDrainForumQueue =
        finalStatus === "done" &&
        Boolean(freshForumThread) &&
        !freshForumThread?.archivedAt &&
        Boolean(freshForumProject) &&
        !freshForumProject?.archivedAt;
      const nextQueued: QueuedCommand | null = canDrainForumQueue
        ? db.popNextQueuedCommand(thread.id, claimingQueueIds, item =>
            canClaimQueued(item, providers, freshForumProject!, freshForumThread!))
        : null;
      const doneThread = db.updateThread(
        thread.id,
        {
          isRunning: Boolean(nextQueued),
          hasUnread: !nextQueued,
        },
        { touchUpdatedAt: true }
      );
      if (finalMsg) {
        wsHub.broadcast({
          type: "message.completed",
          threadId: thread.id,
          projectId: project.id,
          message: finalMsg,
        });
      }
      emitFinished({ status: finalStatus, message: finalMsg ?? null });
      if (!readOnly) void handoffService.syncProjectHandoff(executionProject, { broadcast: true }).catch(() => undefined);

      if (nextQueued) {
        const remainingQueue = db.listQueuedCommands(thread.id);
        wsHub.broadcast({
          type: "thread.queue_updated",
          threadId: thread.id,
          queue: remainingQueue,
        });
        const latestProject = db.getProject(project.id) ?? project;
        let latestThread = db.getThread(thread.id) ?? doneThread ?? thread;
        const queuedProviderId = nextQueued.providerId || latestThread.providerId;
        if (queuedProviderId !== latestThread.providerId) {
          latestThread =
            db.updateThread(latestThread.id, {
              providerId: queuedProviderId,
              providerSessionId: null,
            }) ?? latestThread;
        }
        launchThreadTurn({
          db,
          expertStore,
          forumEngine,
          handoffService,
          mcpService,
          qaUatJobService,
          terminalService,
          provider: providers.get(queuedProviderId),
          providers,
          wsHub,
          project: latestProject,
          thread: latestThread,
          prompt: nextQueued.content,
          attachments: nextQueued.attachments,
          model: nextQueued.model ?? (queuedProviderId === thread.providerId ? latestThread.model : null),
          thoughtLevel: nextQueued.thoughtLevel ?? latestThread.thoughtLevel,
          mode: nextQueued.mode || latestThread.mode,
          consultationDepth: nextQueued.consultationDepth ?? latestThread.consultationDepth,
          expertsOnly: nextQueued.expertsOnly,
        });
      } else {
        wsHub.broadcast({ type: "thread.status", threadId: thread.id, isRunning: false });
        if (doneThread) {
          wsHub.broadcast({ type: "thread.updated", thread: doneThread });
        }
        if (finalStatus === "done") {
          const targetProject = freshForumProject ?? project;
          const targetThread = doneThread ?? thread;
          void listProjectRunningServers({
            project: targetProject,
            thread: targetThread,
            messages: db.listMessages(thread.id),
            terminalService,
          })
            .then((servers) => {
              wsHub.broadcast({
                type: "project.running_servers",
                projectId: project.id,
                threadId: thread.id,
                servers,
              });
            })
            .catch(() => undefined);
        }
      }
      return;
    }

    setPhase("Routing experts");
    // 1. Project Manager Orchestration & Specialist Delegation
    const { orchestration, consultations, managerBrief } = await runTeamOrchestration({
      db,
      store: expertStore,
      provider,
      project: executionProject,
      prompt,
      depth: consultationDepth,
      signal: runAbort.signal,
      onPhase: (phase, activeExperts) => setPhase(phase, activeExperts),
    });

    if (!isStillActiveRun()) return;

    if (orchestration || consultations.length > 0) {
      if (orchestration && orchestration.mode === "deep_panel" && consultations.length > 0) {
        try {
          const recorded = forumEngine.recordChatDeliberation(
            project,
            thread.id,
            prompt,
            orchestration,
            consultations
          );
          orchestration.forumTopicId = recorded.id;
        } catch {
          // Non-fatal if recording to forum fails
        }
      }
      db.updateMessage(assistantMessage.id, { orchestration, consultations });
      wsHub.broadcast({
        type: "message.consultations",
        threadId: thread.id,
        messageId: assistantMessage.id,
        orchestration,
        consultations,
      });
    }

    // 2. Main provider execution under PM Orchestration
    setPhase(
      orchestration
        ? `${orchestration.managerName} coordinating execution`
        : `${provider.name} working`,
      consultations.map((c) => c.name)
    );

    const allExperts = expertStore.listProjectExperts(project);
    const alignedTopics = db.listAlignedForumTopics(
      project.id,
      thread.id,
      5,
      orchestration?.forumTopicId ?? null
    );
    const forumContext = formatAlignedForumContext(alignedTopics);
    const allThreadMsgs = db.listContextMessages(thread.id);
    const recentUserPrompts = allThreadMsgs
      .filter((m) => m.role === "user" && m.content.trim().length > 0)
      .slice(-6)
      .map((m) => m.content);
    const pendingThreadHandover = pendingHandoverByThread.get(thread.id) ?? null;
    if (pendingThreadHandover) {
      pendingHandoverByThread.delete(thread.id);
    }
    const priorAssistant = [...allThreadMsgs]
      .reverse()
      .find((m) => m.id !== assistantMessage.id && m.role === "assistant" && m.status !== "streaming");
    const handoverSource =
      priorAssistant &&
      ((priorAssistant.providerId && priorAssistant.providerId !== thread.providerId) ||
        (priorAssistant.model && thread.model && priorAssistant.model !== thread.model))
        ? {
            model: priorAssistant.model ?? null,
            providerId: priorAssistant.providerId ?? thread.providerId,
          }
        : pendingThreadHandover &&
            (pendingThreadHandover.providerId !== thread.providerId ||
              (pendingThreadHandover.model &&
                thread.model &&
                pendingThreadHandover.model !== thread.model))
          ? pendingThreadHandover
          : null;
    const isModelHandover = Boolean(handoverSource);
    const isLeadingSlashCommand = /^\s*\/[a-z][a-z0-9_-]*/i.test(prompt);
    const decision = decisionMode(prompt, recentUserPrompts);
    const effectiveMode = readOnly ? "plan" : thread.mode;
    const uatIntent = detectUatVideoIntent(prompt, expertsOnly, effectiveMode);
    const appPrefs = getAppPreferences(db);
    let systemPromptAppend = buildSessionSystemPromptAppend(executionProject, allExperts, thread.id, {
      autoUatVideoEnabled: !readOnly && appPrefs.autoUatVideoEnabled,
    });
    if ((thread.isSubagent || thread.subagentRole) && !currentSessionId) {
      const roleGuidanceMap: Record<string, string> = {
        Researcher:
          "Role: Focused codebase researcher. Prioritize reading files, tracing call sites, and returning exact file paths, line numbers, and concise evidence.",
        "Code Reviewer":
          "Role: Senior code reviewer. Focus on concrete bugs, edge cases, security risks, and regressions with exact file paths and actionable fixes.",
        Debugger:
          "Role: Root-cause debugger. Reproduce or trace the failure path systematically, identify the exact root cause, and verify any fix.",
      };
      const roleNote = thread.subagentRole ? roleGuidanceMap[thread.subagentRole] ?? "" : "";
      let parentSection = "";
      if (thread.parentThreadId) {
        try {
          const parentThread = db.getThread(thread.parentThreadId);
          if (parentThread && !parentThread.archivedAt) {
            const parentMsgs = db
              .listMessages(parentThread.id)
              .filter(
                (m) => (m.role === "user" || m.role === "assistant") && m.content.trim().length > 0
              )
              .slice(-4);
            const excerptLines: string[] = [];
            let charBudget = 2400;
            for (const pm of parentMsgs) {
              const roleLabel = pm.role === "user" ? "User" : "Assistant";
              const collapsed = pm.content.replace(/\s+/g, " ").trim();
              const snippet = collapsed.length > 480 ? `${collapsed.slice(0, 477)}...` : collapsed;
              const line = `- ${roleLabel}: ${snippet}`;
              if (line.length > charBudget) break;
              excerptLines.push(line);
              charBudget -= line.length;
            }
            const label =
              thread.subagentRole === "BTW"
                ? `This is a parallel /btw side task opened alongside the main thread "${parentThread.title}". Help the user directly and concisely without asking them to repeat main-thread context.`
                : `This parallel subagent (${thread.subagentRole || "Subagent"}) was spawned from the parent thread "${parentThread.title}".`;
            parentSection = [
              label,
              excerptLines.length > 0 ? "Recent parent thread context:\n" + excerptLines.join("\n") : "",
            ]
              .filter(Boolean)
              .join("\n");
          }
        } catch {
          // Non-fatal if parent thread context cannot be loaded
        }
      }
      const combinedSubagentContext = [roleNote, parentSection].filter(Boolean).join("\n\n");
      if (combinedSubagentContext) {
        systemPromptAppend += `\n\n<btw_side_task_context>\n${combinedSubagentContext}\n</btw_side_task_context>`;
      }
    }
    if (forumContext) {
      systemPromptAppend += `\n\n<team_forum_alignments>\n${forumContext}\n</team_forum_alignments>`;
    }

    // Always hydrate handoff & prior transcript into systemPromptAppend so expired-session fallback never causes amnesia
    let turnHandoffContext: string | undefined;
    try {
      const handoffBlock = await handoffService.buildHandoffPromptContext(executionProject, {
        autoCreate: false,
        handoverFrom: handoverSource,
        handoverTo: isModelHandover
          ? {
              model: thread.model,
              providerId: thread.providerId,
            }
          : null,
      });
      if (handoffBlock) {
        systemPromptAppend += `\n\n${handoffBlock}`;
        if (thread.providerSessionId && isModelHandover) {
          turnHandoffContext = handoffBlock;
        }
      }
    } catch {
      // Non-fatal if reading handoff fails
    }

    if (!isStillActiveRun()) return;

    // Pre-turn auto-compact safety net: if prior context already reached the user's threshold,
    // fold older turns into a lean summary and reset the provider session before running the new turn.
    let activeThreadMsgs = allThreadMsgs;
    if (!isLeadingSlashCommand && !expertsOnly) {
      const ctxSettings = getContextCompactionSettings(db);
      if (ctxSettings.autoCompactEnabled) {
        const currentUserMsg = [...activeThreadMsgs]
          .reverse()
          .find((m) => m.id !== assistantMessage.id && m.role === "user");
        const excludeIds = new Set<string>([assistantMessage.id]);
        if (currentUserMsg) excludeIds.add(currentUserMsg.id);
        const priorCandidates = activeThreadMsgs.filter((m) => !excludeIds.has(m.id));
        const { pct } = estimateThreadContextPct(
          priorCandidates,
          thread.model,
          currentSessionId,
          thread.providerId
        );
        if (
          pct >= ctxSettings.thresholdPct &&
          priorCandidates.length >= 2 &&
          !(priorCandidates.length === 1 && isCompactedSummaryMessage(priorCandidates[0]))
        ) {
          setPhase("Auto-compacting context");
          const compacted = await compactThreadContext({
            db,
            providers,
            wsHub,
            project,
            thread,
            auto: true,
            usedPctBefore: pct,
            keepRecentCount: 0,
            excludeMessageIds: excludeIds,
            allowWhileRunning: true,
            signal: runAbort.signal,
          });
          if (compacted) {
            currentSessionId = null;
            activeThreadMsgs = compacted.messages;
          }
          if (!isStillActiveRun()) return;
          setPhase(
            orchestration
              ? `${orchestration.managerName} coordinating execution`
              : `${provider.name} working`,
            consultations.map((c) => c.name)
          );
        }
      }
    }

    const priorMsgs = activeThreadMsgs
      .filter((m) => m.id !== assistantMessage.id)
      .slice(0, -1)
      .filter((m) => m.content.trim().length > 0);
    if (priorMsgs.length > 0) {
      const recent = priorMsgs.slice(-12);
      if (isCompactedSummaryMessage(priorMsgs[0]) && !recent.includes(priorMsgs[0])) recent.unshift(priorMsgs[0]);
      const transcript = recent
        .map(
          (m) =>
            `${m.role === "user" ? "User" : "Assistant"}: ${m.content.trim().slice(0, isCompactedSummaryMessage(m) ? 4800 : 1400)}`
        )
        .join("\n\n");
      systemPromptAppend += `\n\n<prior_conversation_history>\nContinue naturally from this established thread history:\n\n${transcript}\n</prior_conversation_history>`;
    }

    // Keep native slash commands raw at position 0 so ACP/Codex CLI slash parsing succeeds
    const augmentedPrompt = isLeadingSlashCommand
      ? prompt.trim()
      : buildAugmentedTurnPrompt(
          prompt,
          orchestration,
          consultations,
          managerBrief,
          expertsOnly,
          currentSessionId && forumContext ? forumContext : undefined,
          { uatIntent, projectId: project.id, threadId: thread.id, oneShotMode: decision === "defaults", askBeforeProceeding: decision === "ask" },
          turnHandoffContext
        );
    const baseProjectRoots = project.folders.length > 0 ? project.folders : [project.path];
    const attachmentRoots = thread.worktreePath ? [activeCwd] : baseProjectRoots;
    const contentBlocks = await buildAcpContentBlocksForAttachments(attachmentRoots, attachments);
    const additionalDirs =
      project.folders && project.folders.length > 1 ? project.folders.slice(1) : undefined;

    if (!isStillActiveRun()) return;

    // Revalidate after routing and again after waiting or taking a checkpoint.
    // A permission change can narrow this turn, never widen it.
    const dispatchMode = (maximum: string) => {
      const latestWorkspace = db.getProject(project.id);
      const latestBinding = db.getThread(thread.id);
      if (!latestWorkspace || !latestBinding || latestBinding.projectId !== project.id ||
          resolveThreadWorkspace(latestBinding, latestWorkspace) !== activeCwd) {
        throw new Error("Workspace changed before dispatch.");
      }
      const parent = thread.parentThreadId ? db.getThread(thread.parentThreadId) : null;
      if (thread.parentThreadId && (!parent || parent.archivedAt || parent.projectId !== project.id)) {
        throw new Error("The parent thread is no longer available in this project.");
      }
      const liveMode = childMode(latestBinding, maximum);
      return parent ? childMode(parent, liveMode) : liveMode;
    };
    const beforeCheckout = dispatchMode(effectiveMode);
    // Providers can write without a permission callback. Hold all roots from
    // checkpoint through completion only when dispatch can edit the checkout.
    if (beforeCheckout !== "plan") {
      const previousPhase = livePhaseByThread.get(thread.id);
      let waited = false;
      releaseCheckout = await acquireTurnCheckout(
        [activeCwd, ...(thread.worktreePath ? [] : additionalDirs ?? [])],
        runAbort.signal,
        (title) => {
          waited = true;
          setPhase(title ? `Waiting for “${title}” to finish editing` : "Waiting for a workspace operation to finish", []);
        },
        {
          title: db.getThread(thread.id)?.title || thread.title || "Untitled conversation",
          isActive: isStillActiveRun,
          onAbandoned: () => {
            if (activeAbortByThread.get(thread.id) !== runAbort ||
                activeRunMessageByThread.get(thread.id) !== assistantMessage.id) return;
            // The database has already closed this turn. Don't flush old output
            // over that decision or cancel a replacement provider session.
            activeFlushByThread.delete(thread.id);
            abortActiveThreadRun(thread.id, wsHub);
            wsHub.cancelThreadPermissions(thread.id);
            void provider.cancelTurn(thread.id).catch(() => undefined);
          },
        }
      );
      if (!isStillActiveRun()) return;
      if (waited) {
        const currentProject = db.getProject(project.id);
        const currentThread = db.getThread(thread.id);
        if (!currentProject || currentProject.archivedAt || !currentThread || currentThread.archivedAt ||
            currentThread.projectId !== project.id ||
            resolveThreadWorkspace(currentThread, currentProject) !== activeCwd ||
            JSON.stringify(currentProject.folders) !== JSON.stringify(project.folders)) {
          throw new Error("Workspace changed while waiting. Review the project and try again.");
        }
        setPhase(previousPhase ?? `${provider.name} working`, consultations.map((c) => c.name));
      }
      // Capture a lightweight non-intrusive Git turn checkpoint on the latest user message before edits begin
      const latestUserMsg = [...activeThreadMsgs].reverse().find((m) => m.role === "user");
      if (latestUserMsg && !latestUserMsg.checkpointRef) {
        const ckpt = await captureGitCheckpoint(activeCwd);
        if (!isStillActiveRun()) return;
        if (ckpt) {
          db.setMessageCheckpoint(latestUserMsg.id, ckpt);
          const refreshedUser = db.getMessage(latestUserMsg.id);
          if (refreshedUser) {
            wsHub.broadcast({ type: "message.completed", threadId: thread.id, message: refreshedUser });
          }
        }
      }
    }

    if (!isStillActiveRun()) return;
    const allowedMode = dispatchMode(beforeCheckout);
    const acpMode = allowedMode === "bypass" ? "auto" : allowedMode;
    if (allowedMode === "plan") {
      readOnlyRuns.add(runAbort);
      releaseCheckout?.();
    }
    const result = await provider.runTurn(
      {
        projectId: project.id,
        threadId: thread.id,
        signal: runAbort.signal,
        cwd: activeCwd,
        additionalDirs: thread.worktreePath ? undefined : additionalDirs,
        mcpServers: allowedMode !== "plan" && mcpService ? mcpService.getAcpMcpServersForProject(project.id) : [],
        // Session instructions persist across turns. Keep this constraint local.
        prompt: allowedMode === "plan" && !isLeadingSlashCommand
          ? augmentedPrompt + "\n\nThis turn is read-only. Answer without modifying files or starting other tasks."
          : augmentedPrompt,
        contentBlocks,
        sessionId: currentSessionId,
        systemPromptAppend,
        model: thread.model,
        thoughtLevel: thread.thoughtLevel,
        mode: acpMode,
      },
      {
        onSessionId: (sid) => {
          if (!isStillActiveRun()) return;
          if (sid && sid !== currentSessionId) {
            currentSessionId = sid;
            const next = db.updateThread(thread.id, { providerSessionId: sid });
            if (next) wsHub.broadcast({ type: "thread.updated", thread: next });
          }
        },
        onTextDelta: (delta) => {
          if (!isStillActiveRun()) return;
          const hadText = textAcc.length > 0;
          textAcc += delta;
          wsHub.broadcast({
            type: "message.delta",
            threadId: thread.id,
            messageId: assistantMessage.id,
            textDelta: delta,
          });
          if (!hadText) {
            const curPlan = livePlanByThread.get(thread.id);
            if (curPlan && curPlan.messageId === assistantMessage.id) {
              broadcastPlan({
                ...curPlan,
                focus: "Drafting response",
                updatedAt: new Date().toISOString(),
              });
            }
          }
          scheduleDbFlush();
        },
        onThoughtDelta: (delta) => {
          if (!isStillActiveRun()) return;
          const hadThoughts = thoughtAcc.length > 0;
          thoughtAcc += delta;
          wsHub.broadcast({
            type: "message.delta",
            threadId: thread.id,
            messageId: assistantMessage.id,
            thoughtDelta: delta,
          });
          if (!hadThoughts && toolMap.size === 0) {
            const curPlan = livePlanByThread.get(thread.id);
            if (curPlan && curPlan.messageId === assistantMessage.id) {
              broadcastPlan({
                ...curPlan,
                focus: "Reasoning through approach",
                updatedAt: new Date().toISOString(),
              });
            }
          }
          scheduleDbFlush();
        },
        onToolCall: (toolCall) => {
          if (!isStillActiveRun()) return;
          toolMap.set(toolCall.toolCallId, toolCall);
          const curPlan = livePlanByThread.get(thread.id);
          if (curPlan && curPlan.messageId === assistantMessage.id) {
            const nextPlan = advancePlanFromToolCalls(
              curPlan,
              Array.from(toolMap.values()),
              toolCall
            );
            broadcastPlan(nextPlan);
          }
          wsHub.broadcast({
            type: "message.tool_call",
            threadId: thread.id,
            messageId: assistantMessage.id,
            toolCall,
          });
          scheduleDbFlush();
        },
        onPlanUpdate: ({ steps, focus }) => {
          if (!isStillActiveRun()) return;
          const curPlan = livePlanByThread.get(thread.id);
          if (!curPlan || curPlan.messageId !== assistantMessage.id) return;
          const nextPlan: LiveTurnPlan = {
            ...curPlan,
            ...(steps && steps.length > 0 ? { steps: reconcilePlanSteps(curPlan.steps, steps), source: "provider" as const } : {}),
            ...(focus !== undefined ? { focus } : {}),
            updatedAt: new Date().toISOString(),
          };
          broadcastPlan(advancePlanFromToolCalls(nextPlan, Array.from(toolMap.values())));
        },
        onUsage: (usage) => {
          if (!isStillActiveRun()) return;
          latestUsage = usage;
          scheduleDbFlush();
        },
        onPermissionRequest: async (permission) => {
          if (!isStillActiveRun()) return null;
          const liveThread = db.getThread(thread.id);
          if (!liveThread || liveThread.archivedAt) return null;
          const activeParent = liveThread.parentThreadId ? db.getThread(liveThread.parentThreadId) : null;
          if (liveThread.parentThreadId && (!activeParent || activeParent.archivedAt)) return null;
          const activeThreadMode = activeParent ? childMode(activeParent, liveThread.mode) : liveThread.mode;
          if (allowedMode === "plan" || activeThreadMode === "plan" || liveThread.expertsOnly) return null;
          const permKind = String(permission.kind ?? "").toLowerCase().trim();
          const rawIn = permission.rawInput;
          const hasCommandPayload =
            rawIn !== null &&
            typeof rawIn === "object" &&
            Object.keys(rawIn as Record<string, unknown>).some((k) => {
              const lk = k.toLowerCase();
              return (
                lk === "command" ||
                lk === "commandline" ||
                lk === "command_line" ||
                lk === "cmd" ||
                lk === "script"
              );
            });
          const isDangerousKind =
            hasCommandPayload ||
            permKind === "execute" ||
            permKind === "delete" ||
            permKind === "fetch" ||
            permKind === "command" ||
            permKind === "shell";
          const isEditPerm =
            !isDangerousKind &&
            (permKind === "edit" ||
              ((!permKind || permKind === "other") &&
                /\b(edit|write|patch|create|modify|save)\b/i.test(permission.title) &&
                !/(shell|command|exec|bash|zsh|terminal|run|delete|remove|\brm\b|curl|wget|fetch|sudo)/i.test(
                  permission.title
                )));
          const autoApprove =
            !expertsOnly &&
            !liveThread.expertsOnly &&
            (activeThreadMode === "bypass" ||
              activeThreadMode === "auto" ||
              (activeThreadMode === "accept-edits" && isEditPerm));
          if (autoApprove) {
            // Even auto-approved edits must not silently grant session-wide access.
            const allow = permission.options.find(option => /^(allow_once|allow)$/i.test(option.kind));
            if (allow) return allow.optionId;
          }
          const selected = await wsHub.requestPermission(permission);
          return isStillActiveRun() ? selected : null;
        },
      }
    );

    releaseCheckout?.();

    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }

    if (!isStillActiveRun()) return;

    const finalStatus = result.stopReason === "cancelled" ? "cancelled" : "done";
    const activePlan = livePlanByThread.get(thread.id);
    for (const call of result.toolCalls) toolMap.set(call.toolCallId, call);
    const savedPlan = activePlan?.messageId === assistantMessage.id && (toolMap.size || activePlan.source === "provider")
      ? finalizeTurnPlan(advancePlanFromToolCalls(activePlan, [...toolMap.values()]), finalStatus) : null;
    const finalMsg = db.updateMessage(assistantMessage.id, {
      turnPlan: savedPlan,
      content: result.text || textAcc,
      thoughts: result.thoughts || thoughtAcc,
      orchestration,
      consultations,
      toolCalls: Array.from(toolMap.values()),
      usage: result.usage ?? latestUsage,
      status: finalStatus,
    });

    // Clear active-run trackers for this turn BEFORE checking and draining the next queued command
    if (activeFlushByThread.get(thread.id) === flushBufferedOutputNow) {
      activeFlushByThread.delete(thread.id);
    }
    if (activeAbortByThread.get(thread.id) === runAbort) {
      activeAbortByThread.delete(thread.id);
    }
    if (activePlan && activePlan.messageId === assistantMessage.id) {
      const donePlan = savedPlan ?? finalizeTurnPlan(activePlan, finalStatus);
      livePlanByThread.delete(thread.id);
      wsHub.broadcast({ type: "thread.plan_updated", plan: donePlan });
    }
    if (activeRunMessageByThread.get(thread.id) === assistantMessage.id) {
      activeRunMessageByThread.delete(thread.id);
      activeRunProjectByThread.delete(thread.id);
      livePhaseByThread.delete(thread.id);
    }
    wsHub.cancelThreadPermissions(thread.id);

    const latestProjectCheck = db.getProject(project.id);
    const latestThreadCheck = db.getThread(thread.id);
    const canDrainQueue =
      finalStatus === "done" &&
      Boolean(latestProjectCheck && !latestProjectCheck.archivedAt) &&
      Boolean(latestThreadCheck && !latestThreadCheck.archivedAt);
    const nextQueued: QueuedCommand | null = canDrainQueue
      ? db.popNextQueuedCommand(thread.id, claimingQueueIds, item =>
          canClaimQueued(item, providers, latestProjectCheck!, latestThreadCheck!))
      : null;

    const doneThread = db.updateThread(
      thread.id,
      {
        isRunning: Boolean(nextQueued),
        hasUnread: !nextQueued,
        providerSessionId: result.sessionId ?? currentSessionId,
      },
      { touchUpdatedAt: true }
    );

    if (finalMsg) {
      wsHub.broadcast({
        type: "message.completed",
        threadId: thread.id,
        projectId: project.id,
        message: withImageComparison(finalMsg, project, thread),
      });
    }
    emitFinished({ status: finalStatus, message: finalMsg ?? null });

    // Refresh the handoff only for write-capable turns.
    if (allowedMode !== "plan") void handoffService.syncProjectHandoff(executionProject, { broadcast: true }).catch(() => undefined);

    if (nextQueued) {
      const remainingQueue = db.listQueuedCommands(thread.id);
      wsHub.broadcast({
        type: "thread.queue_updated",
        threadId: thread.id,
        queue: remainingQueue,
      });
      const latestProject = db.getProject(project.id) ?? project;
      let latestThread = db.getThread(thread.id) ?? doneThread ?? thread;
      const queuedProviderId = nextQueued.providerId || latestThread.providerId;
      if (queuedProviderId !== latestThread.providerId) {
        latestThread =
          db.updateThread(latestThread.id, {
            providerId: queuedProviderId,
            providerSessionId: null,
          }) ?? latestThread;
      }
      const nextProvider = providers.get(queuedProviderId);
      launchThreadTurn({
        db,
        expertStore,
        forumEngine,
        handoffService,
        mcpService,
        qaUatJobService,
        terminalService,
        provider: nextProvider,
        providers,
        wsHub,
        project: latestProject,
        thread: latestThread,
        prompt: nextQueued.content,
        attachments: nextQueued.attachments,
        model: nextQueued.model ?? (queuedProviderId === thread.providerId ? latestThread.model : null),
        thoughtLevel: nextQueued.thoughtLevel ?? latestThread.thoughtLevel,
        mode: nextQueued.mode || latestThread.mode,
        consultationDepth: nextQueued.consultationDepth ?? latestThread.consultationDepth,
        expertsOnly: nextQueued.expertsOnly,
      });
    } else {
      wsHub.broadcast({ type: "thread.status", threadId: thread.id, isRunning: false });
      if (doneThread) {
        wsHub.broadcast({ type: "thread.updated", thread: doneThread });
      }
      // Probe live running servers asynchronously AFTER broadcasting completion so turn completion has zero delay and never clobbers a newly launched turn
      if (finalStatus === "done") {
        const targetProject = latestProjectCheck ?? project;
        const targetThread = doneThread ?? thread;
        void listProjectRunningServers({
          project: targetProject,
          thread: targetThread,
          messages: db.listMessages(thread.id),
          terminalService,
        })
          .then((servers) => {
            wsHub.broadcast({
              type: "project.running_servers",
              projectId: project.id,
              threadId: thread.id,
              servers,
            });
          })
          .catch(() => undefined);
      }
      if (
        finalStatus === "done" &&
        !expertsOnly &&
        latestProjectCheck &&
        !latestProjectCheck.archivedAt &&
        doneThread &&
        !doneThread.archivedAt
      ) {
        const ctxSettings = getContextCompactionSettings(db);
        if (ctxSettings.autoCompactEnabled) {
          const postMsgs = db.listContextMessages(doneThread.id);
          const { pct } = estimateThreadContextPct(
            postMsgs,
            doneThread.model,
            doneThread.providerSessionId,
            doneThread.providerId
          );
          if (pct >= ctxSettings.thresholdPct && postMsgs.length >= 3) {
            void compactThreadContext({
              db,
              providers,
              wsHub,
              project: latestProjectCheck,
              thread: doneThread,
              auto: true,
              usedPctBefore: pct,
              keepRecentCount: 2,
            }).catch(() => undefined);
          }
        }
      }
      if (
        allowedMode !== "plan" &&
        qaUatJobService &&
        finalStatus === "done" &&
        finalMsg &&
        latestProjectCheck &&
        !latestProjectCheck.archivedAt &&
        doneThread &&
        !doneThread.archivedAt &&
        !doneThread.isSubagent &&
        !doneThread.parentThreadId &&
        childMode(doneThread, thread.mode) !== "plan" &&
        qaUatJobService.shouldAutoStartForTurn({
          prompt,
          uatIntent,
          message: finalMsg,
          mode: thread.mode,
          expertsOnly,
        })
      ) {
        qaUatJobService.startBackgroundQaUat({
          project: latestProjectCheck,
          thread: { ...doneThread, mode: childMode(thread, doneThread.mode) },
          message: finalMsg,
          triggerPrompt: prompt,
        });
      }
    }
  } catch (err) {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!isStillActiveRun()) return;
    const errText = err instanceof Error ? err.message : String(err);
    const failedPlan = livePlanByThread.get(thread.id);
    const savedPlan = failedPlan?.messageId === assistantMessage.id && toolMap.size
      ? finalizeTurnPlan(failedPlan, "error") : null;
    const failedMsg = db.updateMessage(assistantMessage.id, {
      turnPlan: savedPlan,
      content: textAcc,
      thoughts: thoughtAcc,
      toolCalls: Array.from(toolMap.values()),
      usage: latestUsage,
      status: "error",
      errorMessage: errText,
    });
    const doneThread = db.updateThread(thread.id, { isRunning: false });
    livePhaseByThread.delete(thread.id);
    if (failedPlan && failedPlan.messageId === assistantMessage.id) {
      const finalized = savedPlan ?? finalizeTurnPlan(failedPlan, "error");
      livePlanByThread.delete(thread.id);
      wsHub.broadcast({ type: "thread.plan_updated", plan: finalized });
    }
    if (failedMsg) {
      wsHub.broadcast({ type: "message.completed", threadId: thread.id, message: failedMsg });
    }
    emitFinished({ status: "error", message: failedMsg ?? null, errorMessage: errText });
    wsHub.broadcast({ type: "thread.status", threadId: thread.id, isRunning: false });
    if (doneThread) {
      wsHub.broadcast({ type: "thread.updated", thread: doneThread });
    }
  } finally {
    releaseCheckout?.();
    if (!notifiedFinished) {
      const latestMsg = db.getMessage(assistantMessage.id);
      emitFinished({
        status: latestMsg?.status === "error" ? "error" : "cancelled",
        message: latestMsg ?? null,
        errorMessage: latestMsg?.errorMessage ?? null,
      });
    }
    if (activeFlushByThread.get(thread.id) === flushBufferedOutputNow) {
      activeFlushByThread.delete(thread.id);
    }
    if (activeAbortByThread.get(thread.id) === runAbort) {
      activeAbortByThread.delete(thread.id);
    }
    if (activeRunMessageByThread.get(thread.id) === assistantMessage.id) {
      activeRunMessageByThread.delete(thread.id);
      activeRunProjectByThread.delete(thread.id);
      livePhaseByThread.delete(thread.id);
      const leftoverPlan = livePlanByThread.get(thread.id);
      if (leftoverPlan && leftoverPlan.messageId === assistantMessage.id) {
        livePlanByThread.delete(thread.id);
      }
      wsHub.cancelThreadPermissions(thread.id);
    }
  }
}
