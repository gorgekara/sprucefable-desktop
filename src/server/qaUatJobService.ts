import crypto from "node:crypto";
import { acquireJobCheckout, resolveThreadWorkspace } from "./gitSafety.js";
import { childMode } from "./childPermissions.js";
import { checkKind } from "./turnPlanService.js";
import type {
  Message,
  Project,
  QaUatJob,
  QaUatJobStep,
  Thread,
  ToolCallRecord,
} from "../shared/types.js";
import type { HarnessDb } from "./db.js";
import { detectUatVideoIntent, type UatVideoIntent } from "./experts/router.js";
import type { ExpertStore } from "./experts/store.js";
import type { McpService } from "./mcpService.js";
import type { ProviderRegistry } from "./providers/registry.js";
import type { WsHub } from "./wsHub.js";

const UI_CODE_FILE_RE =
  /\.(?:tsx|jsx|vue|svelte|astro|html|htm|css|scss|sass|less|swift|kt|kts|dart|qml|xaml|storyboard|xib)$/i;
const APP_CODE_FILE_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|rb|php|java|cs|cpp|c|h|hpp|swift|kt|dart|vue|svelte|astro|html|css|scss)$/i;
const INTERNAL_META_PATH_RE =
  /(?:^|\/)(?:\.bldy|\.git|node_modules|dist|build)\/|(?:^|\/)(?:HANDOFF|AGENTS|CLAUDE|README|CHANGELOG|LICENSE)\.md$/i;
const MEDIA_GEN_TOOL_RE =
  /\b(?:image[_-]?gen|generate[_-]?image|imagen|nano[_-]?banana|dalle|midjourney|flux|video[_-]?gen|veo|tts|speak)\b/i;
const EDIT_TOOL_NAME_RE =
  /\b(?:edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content|create_file|patch_file|apply_patch|str_replace|file_edit|file_write)\b/i;
const QA_JOB_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_STORED_JOBS = 80;

function extractPathsFromToolCall(tc: ToolCallRecord): string[] {
  const paths = new Set<string>();
  const push = (val: unknown) => {
    if (typeof val !== "string") return;
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > 260) return;
    if (/^[a-z]+:\/\//i.test(trimmed)) return;
    paths.add(trimmed);
  };

  if (tc.locations) {
    for (const loc of tc.locations) {
      push(loc);
    }
  }
  if (tc.rawInput && typeof tc.rawInput === "object") {
    const obj = tc.rawInput as Record<string, unknown>;
    for (const key of [
      "Path",
      "path",
      "filePath",
      "file_path",
      "TargetFile",
      "targetFile",
      "filename",
    ]) {
      push(obj[key]);
    }
  }
  if (tc.title) {
    const matches = tc.title.match(/[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,10}\b/g) ?? [];
    for (const m of matches) push(m);
  }
  return Array.from(paths);
}

function summarizeChangedFiles(message: Message): string[] {
  const files = new Set<string>();
  for (const tc of message.toolCalls ?? []) {
    if (tc.status !== "completed" || (tc.exitCode != null && tc.exitCode !== 0)) continue;
    const isEdit =
      Boolean(tc.diffText) ||
      tc.kind === "edit" ||
      EDIT_TOOL_NAME_RE.test(tc.name ?? "") ||
      /\b(?:edit|write|patch|fileChange)\b/i.test(tc.name ?? "");
    if (!isEdit) continue;
    for (const p of extractPathsFromToolCall(tc)) {
      if (!INTERNAL_META_PATH_RE.test(p)) {
        files.add(p);
      }
    }
  }
  return Array.from(files).slice(0, 24);
}

function derivePhaseFromToolCall(tc: ToolCallRecord): { phase: string; detail: string | null } {
  const combined = `${tc.name ?? ""} ${tc.title ?? ""}`.toLowerCase();
  const shortTitle = (tc.title || tc.name || "").replace(/\s+/g, " ").trim().slice(0, 88) || null;

  if (combined.includes("/api/uat/compose") || combined.includes("uat/compose")) {
    return { phase: "Composing Kokoro narrated video", detail: "Synthesizing voiceover, captions, and MP4" };
  }
  if (combined.includes("playwright") || combined.includes(".spec.") || combined.includes("e2e")) {
    return { phase: "Running Playwright verification", detail: shortTitle };
  }
  if (combined.includes("screenshot") || combined.includes("record") || combined.includes("ffmpeg")) {
    return { phase: "Capturing walkthrough footage", detail: shortTitle };
  }
  if (
    combined.includes("browser") ||
    combined.includes("chrome") ||
    combined.includes("devtools") ||
    combined.includes("navigate") ||
    combined.includes("click")
  ) {
    return { phase: "Inspecting live UI in browser", detail: shortTitle };
  }
  if (combined.includes("dev") || combined.includes("start") || combined.includes("preview") || combined.includes("server")) {
    return { phase: "Starting app preview", detail: shortTitle };
  }
  if (combined.includes("test") || combined.includes("vitest") || combined.includes("jest") || combined.includes("build")) {
    return { phase: "Running automated checks", detail: shortTitle };
  }
  return { phase: "Verifying implementation", detail: shortTitle };
}

// Only an observed test invocation can verify a change. Screenshots, recordings,
// browser navigation and the assistant's final text are separate evidence.
export function qaCheckOutcome(calls: ToolCallRecord[]): Pick<QaUatJob, "checkStatus" | "checkToolCallIds"> {
  const checks = calls.filter(tc => {
    const kind = checkKind(tc);
    return kind === "test" || kind === "assertion";
  });
  const checkStatus = checks.some(tc => tc.status === "failed" || (tc.exitCode != null && tc.exitCode !== 0))
    ? "failed"
    : checks.length && checks.every(tc => tc.status === "completed")
      ? "passed"
      : checks.length ? "running" : "unverified";
  return { checkStatus, checkToolCallIds: checks.map(tc => tc.toolCallId) };
}

function finishEvidence(job: QaUatJob): void {
  if (job.checkStatus === "running") job.checkStatus = "unverified";
  job.recordingStatus = job.videoAttachmentId ? "attached" : job.status === "cancelled" ? "cancelled" : "missing";
  for (const step of job.steps ?? []) {
    if (step.status === "running") {
      step.status = "unverified";
      step.finishedAt = new Date().toISOString();
    }
  }
  job.phase = `Checks ${job.checkStatus} · Recording ${job.recordingStatus}`;
}

export interface QaUatJobServiceDeps {
  serverOrigin: string;
  db: HarnessDb;
  expertStore: ExpertStore;
  mcpService?: McpService;
  providers: ProviderRegistry;
  wsHub: WsHub;
}

export class QaUatJobService {
  private readonly db: HarnessDb;
  private readonly serverOrigin: string;
  private readonly abortByJob = new Map<string, AbortController>();
  private readonly expertStore: ExpertStore;
  private readonly mcpService?: McpService;
  private readonly providers: ProviderRegistry;
  private readonly wsHub: WsHub;

  private jobs = new Map<string, QaUatJob>();
  private activeJobIdByMessage = new Map<string, string>();
  private activeProviderByJob = new Map<string, string>();
  private cancelledJobs = new Set<string>();

  constructor(deps: QaUatJobServiceDeps) {
    this.db = deps.db;
    this.serverOrigin = deps.serverOrigin;
    this.expertStore = deps.expertStore;
    this.mcpService = deps.mcpService;
    this.providers = deps.providers;
    this.wsHub = deps.wsHub;
  }

  public listJobsForThread(threadId: string): QaUatJob[] {
    const out: QaUatJob[] = [];
    const now = Date.now();
    for (const job of this.jobs.values()) {
      if (job.threadId !== threadId) continue;
      if (job.status === "running") {
        out.push({ ...job });
        continue;
      }
      if (job.finishedAt && now - Date.parse(job.finishedAt) < 30 * 60 * 1000) {
        out.push({ ...job });
      }
    }
    return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  public listJobsForProject(projectId: string): QaUatJob[] {
    const out: QaUatJob[] = [];
    const now = Date.now();
    for (const job of this.jobs.values()) {
      if (job.projectId !== projectId) continue;
      if (job.status === "running") {
        out.push({ ...job });
        continue;
      }
      if (job.finishedAt && now - Date.parse(job.finishedAt) < 30 * 60 * 1000) {
        out.push({ ...job });
      }
    }
    return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public getActiveJobForMessage(messageId: string): QaUatJob | null {
    const jobId = this.activeJobIdByMessage.get(messageId);
    if (!jobId) return null;
    const job = this.jobs.get(jobId);
    return job && job.status === "running" ? { ...job } : null;
  }

  public getJob(jobId: string): QaUatJob | null {
    const job = this.jobs.get(jobId);
    return job ? { ...job } : null;
  }

  public isAutoUatVideoEnabled(): boolean {
    const raw = this.db.getSetting("auto_uat_video_enabled");
    return raw === "true";
  }

  /**
   * Determines whether a completed assistant turn merits an automatic background
   * QA Playwright verification and Kokoro-narrated UAT walkthrough video.
   */
  public shouldAutoStartForTurn(params: {
    prompt: string;
    uatIntent: UatVideoIntent;
    message: Message;
    mode: string;
    expertsOnly: boolean;
  }): boolean {
    const { uatIntent, message, mode, expertsOnly } = params;
    if (message.role !== "assistant" || message.status !== "done") return false;
    if (childMode({ mode, expertsOnly }) === "plan") return false;
    const intent = detectUatVideoIntent(params.prompt, expertsOnly, mode);
    if (uatIntent === "skip" || intent === "skip") return false;
    // Skip turns that paused to ask clarifying questions
    if (/```bldy-questions\b/i.test(message.content || "")) return false;
    // Skip if a UAT video is already attached
    if ((message.attachments ?? []).some((a) => a.kind === "video")) return false;
    if ((message.toolCalls ?? []).some((tc) => (tc.videos?.length ?? 0) > 0)) return false;

    if (uatIntent === "manual" && intent === "manual") {
      return true;
    }

    // Respect user preference to skip automatic background QA UAT video runs to save tokens
    if (!this.isAutoUatVideoEnabled()) {
      return false;
    }

    const toolCalls = message.toolCalls ?? [];
    if (toolCalls.length === 0) return false;

    const editedCodeFiles = new Set<string>();
    let touchedUiCode = false;
    let unknownCodeEdits = 0;
    let changedDiffLines = 0;

    for (const tc of toolCalls) {
      if (tc.status !== "completed" || (tc.exitCode != null && tc.exitCode !== 0)) continue;
      const nameTitle = `${tc.name ?? ""} ${tc.title ?? ""}`;
      if (MEDIA_GEN_TOOL_RE.test(nameTitle)) continue;

      const isEditTool =
        Boolean(tc.diffText) ||
        tc.kind === "edit" ||
        EDIT_TOOL_NAME_RE.test(tc.name ?? "") ||
        /\b(?:edit|write|patch|fileChange)\b/i.test(tc.name ?? "");
      if (!isEditTool) continue;

      if (tc.diffText) {
        for (const line of tc.diffText.split("\n")) {
          if (
            (line.startsWith("+") && !line.startsWith("+++")) ||
            (line.startsWith("-") && !line.startsWith("---"))
          ) {
            changedDiffLines++;
          }
        }
      }

      const paths = extractPathsFromToolCall(tc).filter((p) => !INTERNAL_META_PATH_RE.test(p));
      if (paths.length > 0) {
        for (const p of paths) {
          if (UI_CODE_FILE_RE.test(p)) {
            touchedUiCode = true;
            editedCodeFiles.add(p);
          } else if (APP_CODE_FILE_RE.test(p)) {
            editedCodeFiles.add(p);
          } else if (tc.diffText) {
            editedCodeFiles.add(p);
          }
        }
      } else if (tc.diffText) {
        unknownCodeEdits++;
      }
    }

    const totalCodeEdits = editedCodeFiles.size + unknownCodeEdits;
    if (totalCodeEdits === 0) return false;

    // Trigger background QA UAT video for substantial user-facing or multi-file feature builds
    if (touchedUiCode && (totalCodeEdits >= 2 || changedDiffLines >= 18)) {
      return true;
    }
    if (totalCodeEdits >= 3 && changedDiffLines >= 25) {
      return true;
    }
    return false;
  }

  public startBackgroundQaUat(params: {
    project: Project;
    thread: Thread;
    message: Message;
    triggerPrompt?: string;
    manual?: boolean;
  }): QaUatJob {
    const existing = this.getActiveJobForMessage(params.message.id);
    if (existing) {
      return existing;
    }

    const allExperts = this.expertStore.listProjectExperts(params.project);
    const qaSummary = allExperts.find((e) => e.slug === "testing-qa");
    const qaDetail = qaSummary
      ? this.expertStore.getProjectExpert(params.project, qaSummary.slug)
      : null;

    const cleanTitle = (params.thread.title || params.project.name || "Feature verification")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 90);

    const job: QaUatJob = {
      id: crypto.randomUUID(),
      projectId: params.project.id,
      threadId: params.thread.id,
      messageId: params.message.id,
      expertSlug: qaSummary?.slug ?? "testing-qa",
      expertName: qaSummary?.name ?? "Testing, QA & Release",
      expertColor: qaSummary?.color ?? "#D97706",
      title: cleanTitle,
      status: "running",
      checkStatus: "unverified",
      recordingStatus: "pending",
      checkToolCallIds: [],
      phase: "Preparing Playwright verification",
      detail: "Checking workspace and permissions.",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      videoAttachmentId: null,
      summary: null,
      errorMessage: null,
      steps: [],
      liveLog: null,
      screenshotCount: 0,
    };

    this.jobs.set(job.id, job);
    this.activeJobIdByMessage.set(params.message.id, job.id);
    this.pruneOldJobs();
    this.broadcastJob(job);

    const controller = new AbortController();
    this.abortByJob.set(job.id, controller);
    void this.runJobAsync(job, {
      project: params.project,
      thread: params.thread,
      message: params.message,
      triggerPrompt: params.triggerPrompt,
      qaPlaybook: qaDetail?.playbook ?? "",
      controller,
    }).catch((error: unknown) => {
      if (job.status !== "running" || this.cancelledJobs.has(job.id)) return;
      job.status = "error";
      finishEvidence(job);
      job.detail = null;
      job.errorMessage = error instanceof Error ? error.message : String(error);
      job.finishedAt = new Date().toISOString();
      this.broadcastJob(job);
    }).finally(() => {
      controller.abort();
      if (this.activeJobIdByMessage.get(job.messageId) === job.id) this.activeJobIdByMessage.delete(job.messageId);
      this.activeProviderByJob.delete(job.id);
      this.abortByJob.delete(job.id);
      this.cancelledJobs.delete(job.id);
    });

    return { ...job };
  }

  public markVideoAttached(messageId: string, attachmentId: string): void {
    const jobId = this.activeJobIdByMessage.get(messageId);
    if (!jobId) return;
    const job = this.jobs.get(jobId);
    if (!job || job.status !== "running") return;
    job.videoAttachmentId = attachmentId;
    job.recordingStatus = "attached";
    job.phase = "UAT verification video attached";
    job.detail = "Finalizing QA checks";
    this.broadcastJob(job);
  }

  public dismissJob(idOrMessageId: string): boolean {
    let target: QaUatJob | null = this.jobs.get(idOrMessageId) ?? null;
    if (!target) {
      for (const job of this.jobs.values()) {
        if (job.messageId === idOrMessageId) {
          target = job;
          break;
        }
      }
    }
    if (!target || target.status === "running") return false;
    this.jobs.delete(target.id);
    if (this.activeJobIdByMessage.get(target.messageId) === target.id) {
      this.activeJobIdByMessage.delete(target.messageId);
    }
    this.cancelledJobs.delete(target.id);
    return true;
  }

  public async cancelJob(jobId: string): Promise<QaUatJob | null> {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (job.status !== "running") return { ...job };

    this.cancelledJobs.add(jobId);
    this.abortByJob.get(jobId)?.abort();
    const providerId = this.activeProviderByJob.get(jobId);
    if (providerId && this.providers.has(providerId)) {
      const provider = this.providers.get(providerId);
      await provider.cancelTurn(`qa-uat:${jobId}`).catch(() => undefined);
    }

    job.status = "cancelled";
    finishEvidence(job);
    job.detail = null;
    job.finishedAt = new Date().toISOString();
    if (this.activeJobIdByMessage.get(job.messageId) === job.id) this.activeJobIdByMessage.delete(job.messageId);
    this.activeProviderByJob.delete(jobId);
    this.broadcastJob(job);
    return { ...job };
  }

  public async cancelForThread(threadId: string): Promise<void> {
    const toCancel: string[] = [];
    for (const job of this.jobs.values()) {
      if (job.threadId === threadId && job.status === "running") {
        toCancel.push(job.id);
      }
    }
    await Promise.all(toCancel.map((id) => this.cancelJob(id)));
  }

  public shutdown(): void {
    for (const [jobId, providerId] of Array.from(this.activeProviderByJob.entries())) {
      this.cancelledJobs.add(jobId);
      this.abortByJob.get(jobId)?.abort();
      if (this.providers.has(providerId)) {
        void this.providers.get(providerId).cancelTurn(`qa-uat:${jobId}`).catch(() => undefined);
      }
    }
    this.activeJobIdByMessage.clear();
    this.activeProviderByJob.clear();
  }

  private broadcastJob(job: QaUatJob): void {
    this.wsHub.broadcast({
      type: "uat.job_updated",
      job: {
        ...job,
        steps: job.steps ? job.steps.map((s) => ({ ...s })) : [],
      },
    });
  }

  private pruneOldJobs(): void {
    if (this.jobs.size <= MAX_STORED_JOBS) return;
    const finished = Array.from(this.jobs.values())
      .filter((j) => j.status !== "running")
      .sort((a, b) => (a.finishedAt ?? a.startedAt).localeCompare(b.finishedAt ?? b.startedAt));
    while (this.jobs.size > MAX_STORED_JOBS && finished.length > 0) {
      const oldest = finished.shift();
      if (oldest) this.jobs.delete(oldest.id);
    }
  }

  private async runJobAsync(
    job: QaUatJob,
    ctx: {
      project: Project;
      thread: Thread;
      message: Message;
      triggerPrompt?: string;
      qaPlaybook: string;
      controller: AbortController;
    }
  ): Promise<void> {
    const mode = childMode(ctx.thread);
    if (mode === "plan") throw new Error("Recording is unavailable in read-only or experts-only mode.");
    if (ctx.message.status !== "done") throw new Error("QA requires a completed assistant message.");
    if (!this.providers.has(ctx.thread.providerId)) throw new Error("The selected provider is unavailable.");
    const activeCwd = resolveThreadWorkspace(ctx.thread, ctx.project);
    const provider = this.providers.get(ctx.thread.providerId);
    const syntheticThreadId = `qa-uat:${job.id}`;
    const preExistingVideoIds = new Set(
      (ctx.message.attachments ?? []).filter((a) => a.kind === "video").map((a) => a.id)
    );
    this.activeProviderByJob.set(job.id, provider.id);

    const additionalDirs =
      !ctx.thread.worktreePath && ctx.project.folders && ctx.project.folders.length > 1
        ? ctx.project.folders.slice(1)
        : undefined;
    const mcpServers = this.mcpService
      ? this.mcpService.getAcpMcpServersForProject(ctx.project.id)
      : [];

    const changedFiles = summarizeChangedFiles(ctx.message);
    const summaryExcerpt = (ctx.message.content || "").replace(/\s+/g, " ").trim().slice(0, 1400);
    const userPromptExcerpt = (ctx.triggerPrompt || "").replace(/\s+/g, " ").trim().slice(0, 500);

    const systemPromptAppend = [
      `You are @${job.expertSlug} (${job.expertName}), running as SpruceFable's dedicated background QA verification worker for project "${ctx.project.name}" at ${activeCwd}.`,
      "Your ONLY mission is to verify the completed change live in Playwright or the browser and produce a concise, crisp Kokoro-narrated UAT walkthrough video attached directly to the completed assistant message.",
      "Do NOT modify application source code unless strictly necessary to write a temporary Playwright recording script in /tmp (clean up temporary files afterward).",
      ctx.qaPlaybook ? `\n<qa_expert_playbook>\n${ctx.qaPlaybook.slice(0, 2600)}\n</qa_expert_playbook>` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const qaPrompt = [
      `Verify the newly completed work for "${ctx.project.name}" and record a narrated UAT walkthrough video (15 to 45 seconds) demonstrating the live app.`,
      userPromptExcerpt ? `User request: ${userPromptExcerpt}` : "",
      summaryExcerpt ? `Completed work summary:\n${summaryExcerpt}` : "",
      changedFiles.length > 0 ? `Files changed:\n- ${changedFiles.join("\n- ")}` : "",
      "",
      "Required steps:",
      "1. Run relevant Playwright / live browser verification against the running app (start the dev/preview server temporarily if not already listening, and stop any temporary server you started when done).",
      "Report actual checks by running a standalone test command or browser assertion. A screenshot or video alone cannot establish a pass.",
      "2. Capture either a real Playwright video recording (.webm/.mp4) OR 3 to 6 crisp sequential step screenshots showing the initial state, key user interactions, and verified final state.",
      `3. Compose and attach the final Kokoro-narrated UAT video by calling POST ${this.serverOrigin}/api/uat/compose with JSON:`,
      `   - Include: "projectId": "${ctx.project.id}", "threadId": "${ctx.thread.id}", "messageId": "${ctx.message.id}", "recordedBy": "${job.expertSlug}", "title": "UAT: <concise feature title>"`,
      '   - Omit "voice" so SpruceFable uses the user\'s configured natural Kokoro-82M neural voice.',
      '   - Provide either "videoPath" + "chapters" / "narration", OR "steps": [{ "imagePath", "title", "narration" }].',
      "   - Write clear, natural spoken narration (plain English sentences, no em dashes, no raw code symbols).",
      "4. Confirm the compose endpoint returned ok: true, then finish with a 1 to 2 sentence QA verification summary.",
    ]
      .filter(Boolean)
      .join("\n");

    const release = acquireJobCheckout(
      [activeCwd, ...(additionalDirs ?? [])],
      ctx.controller.signal,
      `QA recording for ${ctx.thread.title}`,
    );
    const calls = new Map<string, ToolCallRecord>();
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      if (job.status === "running") {
        timedOut = true;
        ctx.controller.abort();
        void provider.cancelTurn(syntheticThreadId).catch(() => undefined);
      }
    }, QA_JOB_TIMEOUT_MS);
    timeoutHandle.unref();

    let logAcc = "";
    let logFlushTimer: NodeJS.Timeout | null = null;
    const seenImageUrls = new Set<string>();
    const flushLiveLog = () => {
      if (logFlushTimer) {
        clearTimeout(logFlushTimer);
        logFlushTimer = null;
      }
      if (this.cancelledJobs.has(job.id) || job.status !== "running") return;
      const trimmed = logAcc.trim();
      if (trimmed && trimmed !== job.liveLog) {
        job.liveLog = trimmed.length > 2400 ? trimmed.slice(-2400) : trimmed;
        this.broadcastJob(job);
      }
    };
    const scheduleLiveLogFlush = () => {
      if (logFlushTimer) return;
      logFlushTimer = setTimeout(flushLiveLog, 450);
      logFlushTimer.unref();
    };

    try {
      const result = await provider.runTurn(
        {
          projectId: ctx.project.id,
          threadId: syntheticThreadId,
          cwd: activeCwd,
          prompt: qaPrompt,
          sessionId: null,
          systemPromptAppend,
          model: ctx.thread.model,
          thoughtLevel: ctx.thread.thoughtLevel ?? "medium",
          mode: mode === "bypass" ? "auto" : mode,
          signal: ctx.controller.signal,
          additionalDirs,
          mcpServers,
        },
        {
          onTextDelta: (delta) => {
            if (ctx.controller.signal.aborted || job.status !== "running" || !delta) return;
            logAcc = (logAcc + delta).slice(-3200);
            scheduleLiveLogFlush();
          },
          onToolCall: (tc) => {
            if (ctx.controller.signal.aborted || job.status !== "running") return;
            calls.set(tc.toolCallId, tc);
            Object.assign(job, qaCheckOutcome([...calls.values()]));
            const next = derivePhaseFromToolCall(tc);
            const rawStatus = (tc.status ?? "").toLowerCase();
            const stepStatus: QaUatJobStep["status"] =
              rawStatus === "failed" || rawStatus === "error" || (tc.exitCode != null && tc.exitCode !== 0)
                ? "failed"
                : rawStatus === "completed" || rawStatus === "done" || rawStatus === "succeeded"
                  ? "done"
                  : "running";
            const cleanTitle = (tc.title || tc.name || "Running step")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 180);
            const outputPreview = tc.outputText
              ? tc.outputText.trim().slice(0, 420)
              : null;

            const steps = job.steps ?? (job.steps = []);
            const stepId = tc.toolCallId || `step-${steps.length + 1}`;
            const existingIdx = steps.findIndex((s) => s.id === stepId);
            const nowIso = new Date().toISOString();
            if (existingIdx >= 0) {
              const prev = steps[existingIdx];
              steps[existingIdx] = {
                ...prev,
                name: tc.name || prev.name,
                title: cleanTitle || prev.title,
                status: stepStatus,
                phase: next.phase,
                finishedAt: stepStatus !== "running" ? (prev.finishedAt ?? nowIso) : null,
                outputPreview: outputPreview ?? prev.outputPreview ?? null,
              };
            } else {
              steps.push({
                id: stepId,
                name: tc.name || "tool",
                title: cleanTitle,
                status: stepStatus,
                phase: next.phase,
                startedAt: nowIso,
                finishedAt: stepStatus !== "running" ? nowIso : null,
                outputPreview,
              });
              if (steps.length > 35) {
                steps.splice(0, steps.length - 35);
              }
            }

            if (tc.images?.length) {
              for (const img of tc.images) {
                if (img.url) seenImageUrls.add(img.url);
              }
              job.screenshotCount = seenImageUrls.size;
            }

            job.phase = next.phase;
            job.detail = cleanTitle.slice(0, 110);
            this.broadcastJob(job);
          },
          onPermissionRequest: async (permission) => {
            const { signal } = ctx.controller;
            if (signal.aborted || job.status !== "running") return null;
            // The user must decide any extra grant, including requests made in auto mode.
            const request = {
              ...permission,
              threadId: job.threadId,
              title: `Background QA · ${permission.title}`,
              options: permission.options.filter(option => !/always|session/i.test(option.kind)),
            };
            if (!request.options.length) return null;
            const cancel = () => this.wsHub.resolvePermission(request.requestId, null, job.threadId);
            signal.addEventListener("abort", cancel, { once: true });
            try {
              const decision = await this.wsHub.requestPermission(request);
              return signal.aborted ? null : decision;
            } finally {
              signal.removeEventListener("abort", cancel);
            }
          },
        }
      );

      if (this.cancelledJobs.has(job.id)) {
        return;
      }

      for (const tc of result.toolCalls) calls.set(tc.toolCallId, tc);
      Object.assign(job, qaCheckOutcome([...calls.values()]));
      if (result.text && result.text.trim()) {
        job.liveLog = result.text.trim().slice(-2400);
      }

      // Check whether a NEW UAT video was attached to the message during this run
      const refreshedMsg = this.db.getMessage(ctx.message.id);
      const attachedVideo = (refreshedMsg?.attachments ?? []).find(
        (a) => a.kind === "video" && !preExistingVideoIds.has(a.id)
      );
      if (attachedVideo) {
        job.videoAttachmentId = attachedVideo.id;
      }

      job.status = timedOut ? "error"
        : result.stopReason === "cancelled" ? "cancelled"
        : job.checkStatus === "passed" ? "done" : "error";
      finishEvidence(job);
      job.detail = null;
      job.summary = (result.text || "").replace(/\s+/g, " ").trim().slice(0, 220) || null;
      if (timedOut) job.errorMessage = "QA exceeded the 10-minute time limit.";
      else if (job.status === "error") job.errorMessage = job.checkStatus === "failed"
        ? "A test failed. Review the command output."
        : "No completed test or browser assertion was observed.";
      else if (job.recordingStatus === "missing") job.errorMessage = "No video was attached.";
      job.finishedAt = new Date().toISOString();
      this.broadcastJob(job);
    } finally {
      if (logFlushTimer) clearTimeout(logFlushTimer);
      clearTimeout(timeoutHandle);
      release();
    }
  }
}
