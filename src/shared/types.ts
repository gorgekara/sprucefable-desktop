import type { ProjectIconName } from "./projectIcons.js";

export type ProjectKind = "web" | "mobile" | "desktop" | "multi" | "general";

export type ExpertRole = "manager" | "specialist";

export type ExpertCharacterId =
  | "captain"
  | "pixel"
  | "pocket"
  | "macbot"
  | "vault"
  | "muse"
  | "sentinel"
  | "scout"
  | "nova"
  | "bolt"
  | "rocket"
  | "sprout"
  | "astro";

export type ExpertCategory =
  | "management"
  | "web"
  | "mobile"
  | "desktop"
  | "backend"
  | "design"
  | "security"
  | "qa"
  | "devops"
  | "performance"
  | "ai"
  | "growth"
  | "product"
  | "general";

export type ConsultationDepth = "auto_fast" | "deep_panel" | "off";

export interface Project {
  /** Null uses the user's selection. An empty list keeps the project offline. */
  allowedProviderIds?: string[] | null;
  icon?: ProjectIconName | null;
  id: string;
  name: string;
  path: string;
  folders: string[];
  kind: ProjectKind;
  description: string;
  isGitRepo: boolean;
  gitBranch: string | null;
  storeExpertsInRepo: boolean;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Thread {
  id: string;
  projectId: string;
  title: string;
  providerId: string;
  providerSessionId: string | null;
  model: string | null;
  thoughtLevel: string | null;
  mode: string;
  consultationDepth: ConsultationDepth;
  expertsOnly: boolean;
  isRunning: boolean;
  hasUnread: boolean;
  isMuted?: boolean;
  pinned?: boolean;
  section?: string | null;
  isSubagent?: boolean;
  parentThreadId?: string | null;
  subagentRole?: string | null;
  worktreePath?: string | null;
  /** Original repository folder when a conversation moves between projects. */
  worktreeProjectPath?: string | null;
  worktreeBranch?: string | null;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SidebarThread = Pick<Thread,
  "id" | "projectId" | "title" | "isRunning" | "hasUnread" | "pinned" | "section" | "worktreeBranch" | "createdAt" | "updatedAt"
>;

export interface ArchivedProjectSummary extends Project {
  archivedAt: string;
  threadCount: number;
  messageCount: number;
}

export interface ArchivedThreadSummary extends Thread {
  archivedAt: string;
  projectName: string;
  projectKind: ProjectKind;
  projectIcon?: ProjectIconName | null;
  projectArchived: boolean;
  messageCount: number;
  matchedSnippet?: string | null;
}

export interface ArchiveSearchResult {
  projects: ArchivedProjectSummary[];
  threads: ArchivedThreadSummary[];
  totalCount: number;
  projectsCount?: number;
  threadsCount?: number;
}

export interface ArchivedThreadPreview {
  thread: Thread;
  projectName: string;
  projectArchived: boolean;
  totalMessages: number;
  messages: Array<{
    id: string;
    role: "user" | "assistant" | "system";
    content: string;
    attachmentsCount?: number;
    toolCallsCount?: number;
    errorText?: string | null;
    createdAt: string;
  }>;
}

export interface ReferenceCitation {
  expertSlug: string;
  fileName: string;
  title: string;
  sourceUrl: string | null;
  excerpt: string;
}

export interface TeamAssignment {
  expertSlug: string;
  expertName: string;
  color: string;
  task: string;
  reason: string;
}

export interface TeamOrchestration {
  managerSlug: string;
  managerName: string;
  managerColor: string;
  objective: string;
  coordinationNotes: string;
  mode: "fast_orchestrated" | "deep_panel";
  assignments: TeamAssignment[];
  durationMs: number;
  forumTopicId?: string | null;
}

export type ForumTopicStatus = "discussing" | "aligned" | "open";
export type ForumDiscussionDepth = "quick" | "full";
export type ForumPostKind =
  | "opening"
  | "position"
  | "concern"
  | "refinement"
  | "agreement"
  | "decision"
  | "user_note";

export interface ForumParticipant {
  slug: string;
  name: string;
  field: string;
  color: string;
  role: ExpertRole;
}

export interface ForumActionItem {
  ownerSlug: string;
  ownerName: string;
  task: string;
}

export interface ForumConsensus {
  summary: string;
  decisions: string[];
  tradeoffs: string[];
  actionItems: ForumActionItem[];
  alignedAt: string;
}

export interface ForumTopic {
  id: string;
  projectId: string;
  sourceThreadId: string | null;
  title: string;
  prompt: string;
  status: ForumTopicStatus;
  depth: ForumDiscussionDepth;
  participants: ForumParticipant[];
  consensus: ForumConsensus | null;
  pinned: boolean;
  isRunning: boolean;
  postCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ForumPost {
  id: string;
  topicId: string;
  authorType: "expert" | "user";
  authorSlug: string;
  authorName: string;
  authorRole: ExpertRole | "user";
  authorField: string;
  authorColor: string;
  kind: ForumPostKind;
  round: number;
  replyToPostId: string | null;
  mentions: string[];
  content: string;
  citations: ReferenceCitation[];
  createdAt: string;
}

export interface ExpertConsultationItem {
  expertId: string;
  slug: string;
  name: string;
  field: string;
  color: string;
  role: ExpertRole;
  assignedTask?: string;
  reason: string;
  mode: "fast_grounded" | "deep_panel";
  brief: string;
  citations: ReferenceCitation[];
  memoryUsed: boolean;
  durationMs: number;
}

export interface ToolCallRecord {
  toolCallId: string;
  name?: string;
  title: string;
  kind: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  rawInput?: unknown;
  rawOutput?: unknown;
  outputText?: string;
  exitCode?: number | null;
  images?: Array<{ url: string; name: string }>;
  videos?: Array<{
    url: string;
    name: string;
    mimeType?: string;
    posterUrl?: string;
    durationSec?: number;
  }>;
  diffText?: string;
  locations?: string[];
}

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedReadTokens: number;
  totalTokens: number;
}

export interface UatVideoChapter {
  title: string;
  startSec: number;
  durationSec: number;
  narration: string;
}

export interface UatVideoMeta {
  title: string;
  summary?: string;
  durationSec: number;
  posterUrl?: string | null;
  captionsUrl?: string | null;
  narration?: string;
  voice?: string;
  recordedBy?: string;
  chapters?: UatVideoChapter[];
}

export interface MessageAttachment {
  id: string;
  kind: "image" | "audio" | "video" | "file" | "folder";
  name: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  workspacePath?: string;
  localPath?: string;
  folderFileCount?: number;
  uat?: UatVideoMeta;
}

export interface UatVoiceOption {
  id: string;
  name: string;
  accent: string;
  gender: "Female" | "Male";
  description: string;
  grade: string;
}

export interface UatCapabilities {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ttsAvailable: boolean;
  ttsEngine: "kokoro" | "macos-say" | "espeak" | "none";
  defaultVoice: string | null;
  kokoroReady?: boolean;
  voices?: UatVoiceOption[];
}

export type LiveStepStatus = "pending" | "in_progress" | "done" | "failed" | "skipped" | "unverified";

export interface LivePlanStep {
  toolCallIds?: string[];
  id: string;
  title: string;
  status: LiveStepStatus;
  detail?: string | null;
}

export interface LiveTurnPlan {
  threadId: string;
  messageId: string;
  steps: LivePlanStep[];
  focus: string | null;
  startedAt: string;
  source: "provider" | "ai" | "derived";
  updatedAt: string;
}

export interface ContextCompactionSettings {
  autoCompactEnabled: boolean;
  thresholdPct: number;
}

export interface AppPreferences {
  onboardingCompleted: boolean;
  autoUatVideoEnabled: boolean;
  autoCompactEnabled: boolean;
  autoCompactThresholdPct: number;
}

export type QaUatJobStatus = "running" | "done" | "error" | "cancelled";

export interface QaUatJobStep {
  id: string;
  name: string;
  title: string;
  status: "running" | "done" | "failed" | "unverified";
  phase: string;
  startedAt: string;
  finishedAt?: string | null;
  outputPreview?: string | null;
}

export interface QaUatJob {
  id: string;
  projectId: string;
  threadId: string;
  messageId: string;
  expertSlug: string;
  expertName: string;
  expertColor: string;
  title: string;
  status: QaUatJobStatus;
  checkStatus: "unverified" | "running" | "passed" | "failed";
  recordingStatus: "pending" | "attached" | "missing" | "cancelled";
  checkToolCallIds: string[];
  phase: string;
  detail?: string | null;
  startedAt: string;
  finishedAt: string | null;
  videoAttachmentId?: string | null;
  summary?: string | null;
  errorMessage?: string | null;
  steps?: QaUatJobStep[];
  liveLog?: string | null;
  screenshotCount?: number;
}

export interface SlashCommand {
  name: string;
  description: string;
}

export interface VoiceModelOption {
  id: string;
  name: string;
  description: string;
  sizeLabel: string;
}

export interface VoiceStatus {
  activeModelId: string;
  language: string;
  ready: boolean;
  loading: boolean;
  progress: number | null;
  progressLabel: string | null;
  models: VoiceModelOption[];
  lastError: string | null;
}

export interface ProvidersOverview {
  activeProviderId: string;
  providers: ProviderStatus[];
}

export interface Message {
  /** View metadata. Original messages remain independently searchable and exportable. */
  contextSummary?: { covered: number; content: string };
  historyBefore?: number;
  loopPass?: Pick<ThreadLoop, "id" | "pass" | "goal"> | null;
  previewImages?: Array<{ url: string; name: string }>;
  id: string;
  threadId: string;
  role: "user" | "assistant" | "system";
  content: string;
  thoughts: string;
  attachments: MessageAttachment[];
  orchestration: TeamOrchestration | null;
  consultations: ExpertConsultationItem[];
  toolCalls: ToolCallRecord[];
  turnPlan?: LiveTurnPlan | null;
  usage: TurnUsage | null;
  providerId?: string | null;
  model?: string | null;
  clonedFromMessageId?: string | null;
  checkpointRef?: string | null;
  status: "streaming" | "done" | "error" | "cancelled";
  errorMessage?: string | null;
  createdAt: string;
}

export interface QueuedCommand {
  id: string;
  threadId: string;
  content: string;
  attachments: MessageAttachment[];
  providerId?: string;
  model: string | null;
  thoughtLevel: string | null;
  mode: string;
  consultationDepth: ConsultationDepth;
  expertsOnly: boolean;
  createdAt: string;
}

export interface ExpertReferenceDoc {
  fileName: string;
  title: string;
  sourceUrl: string | null;
  fetchedAt: string | null;
  sourceType: "web" | "upload" | "manual";
  sizeBytes: number;
  preview: string;
}

export interface ExpertConfig {
  id: string;
  slug: string;
  name: string;
  role: ExpertRole;
  field: string;
  summary: string;
  category: ExpertCategory;
  color: string;
  avatar?: ExpertCharacterId;
  triggers: string[];
  autoConsult: boolean;
  preferredModel: string | null;
  preferredThoughtLevel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExpertSummary extends ExpertConfig {
  referenceCount: number;
  playbookBytes: number;
  memoryBytes: number;
}

export interface ExpertDetail extends ExpertSummary {
  playbook: string;
  memory: string;
  references: ExpertReferenceDoc[];
  storagePath: string;
}

export interface StarterExpertTemplate {
  slug: string;
  name: string;
  role: ExpertRole;
  field: string;
  summary: string;
  category: ExpertCategory;
  color: string;
  avatar?: ExpertCharacterId;
  triggers: string[];
  playbook: string;
}

export interface SuggestedExpertTeam {
  detectedKind: ProjectKind;
  detectedSignals: string[];
  suggestedSlugs: string[];
  isGitRepo: boolean;
  gitBranch: string | null;
}

export interface ProviderOption {
  value: string;
  name: string;
  description?: string;
}

export interface QuotaBucket {
  id: string;
  name: string;
  window: string;
  remainingFraction: number;
  resetTime: string | null;
}

export interface QuotaGroup {
  name: string;
  description: string;
  buckets: QuotaBucket[];
}

export interface ProviderStatus {
  providerId: string;
  providerName: string;
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  authenticated: boolean;
  accountSummary: string | null;
  tierName: string | null;
  acpConnected: boolean;
  models: ProviderOption[];
  thoughtLevels: ProviderOption[];
  modes: ProviderOption[];
  defaultModel: string | null;
  defaultThoughtLevel: string | null;
  defaultMode: string;
  authMethods: Array<{ id: string; name: string; description?: string }>;
  quotaGroups: QuotaGroup[];
  commands: SlashCommand[];
  lastError: string | null;
}

export interface ProvidersOverview {
  activeProviderId: string;
  providers: ProviderStatus[];
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface PendingPermission {
  requestId: string;
  threadId: string;
  toolCallId: string;
  title: string;
  kind: string;
  rawInput?: unknown;
  options: PermissionOption[];
  createdAt: string;
}

export interface GitFileChange {
  path: string;
  repoPath?: string;
  status: string;
  staged: boolean;
  unstaged?: boolean;
  conflicted?: boolean;
  oldPath?: string;
  additions?: number;
  deletions?: number;
  diff: string;
}

export interface ProjectFileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
}

export interface ProjectHandoffTimelineEntry {
  timestamp: string;
  model: string;
  providerId: string;
  threadId: string | null;
  threadTitle: string;
  goal: string;
  outcome: string;
  filesTouched: string[];
  status: "done" | "cancelled" | "error" | "handover";
}

export interface ProjectHandoffDocument {
  projectId: string;
  filePath: string;
  relativePath: string;
  inWorkspace: boolean;
  exists: boolean;
  updatedAt: string;
  sizeBytes: number;
  lastModel: string | null;
  lastProviderId: string | null;
  gitBranch: string | null;
  dirtyFilesCount: number;
  currentStatus: string;
  hasAiBrief: boolean;
  doneCount: number;
  nextStepsCount: number;
  nextSteps: string[];
  recentEntries: ProjectHandoffTimelineEntry[];
  content: string;
  manualNotes: string;
}

export interface ExpertBuildProgress {
  jobId: string;
  projectId: string;
  stage: "discovering" | "fetching" | "synthesizing" | "indexing" | "done" | "error";
  message: string;
  detail?: string;
  urlsFound?: string[];
  fetchedCount?: number;
  totalUrls?: number;
  expert?: ExpertDetail;
  error?: string;
}

export interface PlaywrightProjectStatus {
  hasConfig: boolean;
  hasDependency: boolean;
  testFiles: string[];
  configFile: string | null;
  configDir?: string | null;
  packageManager?: "npm" | "pnpm" | "yarn" | "bun";
}

export interface ProjectScriptItem {
  name: string;
  command: string;
  runnerCommand: string;
}

export interface TerminalRunSnapshot {
  runId: string;
  projectId: string;
  command: string;
  running: boolean;
  exitCode: number | null;
  signal?: string | null;
  output: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface TerminalRunEvent {
  runId: string;
  projectId: string;
  command: string;
  chunk?: string;
  stream?: "stdout" | "stderr";
  done?: boolean;
  exitCode?: number | null;
  signal?: string | null;
}

export interface ThreadLoop {
  id: string;
  threadId: string;
  goal: string;
  pass: number;
  endsAt: string;
  nextRunAt: string | null;
}

export type ServerWsEvent =
  | { type: "loops.snapshot"; loops: ThreadLoop[] }
  | { type: "project.created"; project: Project }
  | { type: "project.updated"; project: Project }
  | { type: "project.deleted"; projectId: string }
  | { type: "handoff.updated"; projectId: string; handoff: ProjectHandoffDocument }
  | { type: "experts.updated"; projectId: string }
  | { type: "thread.status"; threadId: string; isRunning: boolean; phase?: string; activeExperts?: string[] }
  | { type: "thread.plan_updated"; plan: LiveTurnPlan }
  | { type: "thread.updated"; thread: Thread }
  | { type: "thread.deleted"; projectId: string; threadId: string }
  | { type: "archive.updated"; totalCount: number }
  | { type: "thread.queue_updated"; threadId: string; queue: QueuedCommand[] }
  | { type: "message.created"; message: Message }
  | {
      type: "message.consultations";
      threadId: string;
      messageId: string;
      orchestration: TeamOrchestration | null;
      consultations: ExpertConsultationItem[];
    }
  | { type: "message.delta"; threadId: string; messageId: string; textDelta?: string; thoughtDelta?: string }
  | { type: "message.tool_call"; threadId: string; messageId: string; toolCall: ToolCallRecord }
  | { type: "message.attachments"; threadId: string; messageId: string; attachments: MessageAttachment[] }
  | { type: "uat.job_updated"; job: QaUatJob }
  | { type: "settings.app_updated"; settings: AppPreferences }
  | {
      type: "message.completed";
      threadId: string;
      projectId?: string;
      message: Message;
      runningServers?: RunningServerItem[];
    }
  | { type: "thread.messages_replaced"; threadId: string; messages: Message[] }
  | {
      type: "thread.compacted";
      threadId: string;
      compactedCount: number;
      auto: boolean;
      usedPctBefore?: number;
    }
  | { type: "permission.request"; permission: PendingPermission }
  | { type: "permission.resolved"; requestId: string; threadId: string }
  | { type: "expert.build_progress"; progress: ExpertBuildProgress }
  | { type: "provider.status"; status: ProviderStatus }
  | { type: "providers.active_changed"; activeProviderId: string }
  | { type: "voice.status"; status: VoiceStatus }
  | { type: "terminal.event"; event: TerminalRunEvent }
  | { type: "forum.topic_created"; topic: ForumTopic }
  | { type: "forum.topic_updated"; topic: ForumTopic }
  | { type: "forum.topic_deleted"; projectId: string; topicId: string }
  | { type: "forum.post_created"; projectId: string; topicId: string; post: ForumPost }
  | {
      type: "forum.status";
      projectId: string;
      topicId: string;
      isRunning: boolean;
      phase?: string;
      activeExperts?: string[];
    }
  | { type: "automation.task_updated"; task: AutomationTask }
  | { type: "automation.task_deleted"; projectId: string; taskId: string }
  | { type: "automation.run_updated"; run: AutomationRun }
  | { type: "automation.run_deleted"; runId: string }
  | {
      type: "project.running_servers";
      projectId: string;
      threadId?: string;
      servers: RunningServerItem[];
    }
  | { type: "mcp.updated" };

export type AnalyticsRange = "24h" | "7d" | "30d" | "90d" | "all";

export type AnalyticsToolCategoryKey =
  | "terminal"
  | "edit"
  | "read"
  | "browser"
  | "subagents"
  | "other";

export interface AnalyticsPeriodDeltas {
  tokensPct: number | null;
  turnsPct: number | null;
  estValueUsdPct: number | null;
  cacheHitRatePts: number | null;
  toolSuccessRatePts: number | null;
  prevTotalTokens: number;
  prevAssistantTurns: number;
  prevEstimatedApiValueUsd: number;
  prevCacheHitRatePct: number;
}

export interface AnalyticsOverview {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedReadTokens: number;
  cacheHitRatePct: number;
  reasoningSharePct: number;
  estimatedApiValueUsd: number;
  estimatedCacheSavingsUsd: number;
  assistantTurns: number;
  userMessages: number;
  avgTokensPerTurn: number;
  avgOutputTokensPerTurn: number;
  completionSuccessRatePct: number;
  errorTurns: number;
  cancelledTurns: number;
  totalToolCalls: number;
  toolSuccessRatePct: number;
  failedToolCalls: number;
  orchestratedTurns: number;
  orchestrationRatePct: number;
  expertConsultations: number;
  avgConsultationMs: number;
  forumTopics: number;
  forumAlignedTopics: number;
  forumPosts: number;
  uatVideosCount: number;
  uatTotalDurationSec: number;
  activeProjectsCount: number;
  activeThreadsCount: number;
  archivedCount: number;
  activeDays: number;
  currentStreakDays: number;
  peakHourLocal: number | null;
  deltas?: AnalyticsPeriodDeltas | null;
}

export interface AnalyticsTimeBucket {
  bucket: string;
  label: string;
  inputTokens: number;
  cachedReadTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  turns: number;
  toolCalls: number;
  consultations: number;
  estValueUsd: number;
}

export interface AnalyticsHourlyPoint {
  hour: number;
  label: string;
  turns: number;
  totalTokens: number;
  toolCalls: number;
}

export interface AnalyticsModelStat {
  model: string;
  providerId: string;
  turns: number;
  threads: number;
  inputTokens: number;
  cachedReadTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  cacheHitRatePct: number;
  estValueUsd: number;
  sharePct: number;
}

export interface AnalyticsProviderStat {
  providerId: string;
  turns: number;
  threads: number;
  totalTokens: number;
  cachedReadTokens: number;
  cacheHitRatePct: number;
  estValueUsd: number;
  sharePct: number;
}

export interface AnalyticsProjectStat {
  projectId: string;
  name: string;
  kind: ProjectKind;
  archived: boolean;
  threads: number;
  turns: number;
  totalTokens: number;
  toolCalls: number;
  consultations: number;
  uatVideos: number;
  estValueUsd: number;
  sharePct: number;
  lastActiveAt: string | null;
}

export interface AnalyticsToolCategoryStat {
  category: AnalyticsToolCategoryKey;
  label: string;
  count: number;
  failed: number;
  successRatePct: number;
  sharePct: number;
}

export interface AnalyticsExpertStat {
  slug: string;
  name: string;
  field: string;
  color: string;
  role: ExpertRole;
  consultations: number;
  subagentRuns?: number;
  deepPanelCount: number;
  avgDurationMs: number;
  forumPosts: number;
  knowledgeChunks: number;
}

export interface AnalyticsTopThread {
  threadId: string;
  projectId: string;
  projectName: string;
  title: string;
  providerId: string;
  model: string | null;
  archived: boolean;
  isMuted: boolean;
  turns: number;
  toolCalls: number;
  totalTokens: number;
  cachedReadTokens: number;
  cacheHitRatePct: number;
  estValueUsd: number;
  updatedAt: string;
}

export interface AnalyticsStorageSummary {
  dbBytes: number;
  uploadsBytes: number;
  uploadsCount: number;
  uatVideosCount: number;
  uatVideosBytes: number;
  expertChunksCount: number;
  expertCount: number;
}

export interface UsageAnalyticsResponse {
  generatedAt: string;
  range: AnalyticsRange;
  granularity?: "hour" | "day" | "week" | "month";
  projectId: string | null;
  includeArchived: boolean;
  overview: AnalyticsOverview;
  timeseries: AnalyticsTimeBucket[];
  hourlyProfile: AnalyticsHourlyPoint[];
  byModel: AnalyticsModelStat[];
  byProvider: AnalyticsProviderStat[];
  byProject: AnalyticsProjectStat[];
  byToolCategory: AnalyticsToolCategoryStat[];
  byExpert: AnalyticsExpertStat[];
  topThreads: AnalyticsTopThread[];
  storage: AnalyticsStorageSummary;
  projects: Array<{ id: string; name: string; archived: boolean }>;
}

export type GeneratedFileKind = "image" | "video" | "audio" | "pdf" | "code" | "file";

export interface GeneratedFileItem {
  id: string;
  name: string;
  displayPath: string;
  localPath: string | null;
  kind: GeneratedFileKind;
  action: "generated" | "edited" | "attachment";
  previewUrl: string | null;
  downloadUrl: string | null;
  canPreviewText: boolean;
  existsOnDisk: boolean;
  sizeBytes: number | null;
  threadId: string;
  threadTitle: string;
  messageId: string;
  createdAt: string;
  uatTitle?: string | null;
  uatDurationSec?: number | null;
}

export type AutomationTaskKind = "agent" | "command";

export type AutomationScheduleType =
  | "interval"
  | "daily"
  | "weekly"
  | "cron"
  | "once"
  | "manual";

export type AutomationThreadMode = "new_thread" | "reuse_thread";

export type AutomationRunStatus = "queued" | "running" | "done" | "error" | "cancelled";

export type AutomationTriggerSource = "schedule" | "manual" | "background";

export interface AutomationTask {
  id: string;
  projectId: string;
  projectName?: string;
  name: string;
  description: string;
  kind: AutomationTaskKind;
  prompt: string;
  command: string;
  scheduleType: AutomationScheduleType;
  intervalMinutes: number | null;
  timeOfDay: string | null;
  daysOfWeek: number[];
  cronExpression: string | null;
  runAt: string | null;
  scheduleLabel?: string;
  providerId: string;
  model: string | null;
  thoughtLevel: string | null;
  mode: string;
  consultationDepth: ConsultationDepth;
  threadMode: AutomationThreadMode;
  dedicatedThreadId: string | null;
  enabled: boolean;
  notifyOnComplete: boolean;
  skipIfRunning: boolean;
  lastRunAt: string | null;
  lastRunStatus: AutomationRunStatus | null;
  nextRunAt: string | null;
  nextRuns?: string[];
  runCount: number;
  isRunning?: boolean;
  activeRunId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRun {
  id: string;
  taskId: string | null;
  projectId: string;
  projectName?: string;
  taskName: string;
  kind: AutomationTaskKind;
  triggerSource: AutomationTriggerSource;
  status: AutomationRunStatus;
  threadId: string | null;
  messageId: string | null;
  terminalRunId: string | null;
  promptOrCommand: string;
  providerId?: string | null;
  model?: string | null;
  thoughtLevel?: string | null;
  mode?: string | null;
  consultationDepth?: ConsultationDepth | null;
  summary: string;
  errorMessage: string | null;
  exitCode: number | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface GlobalSearchThreadHit {
  threadId: string;
  projectId: string;
  projectName: string;
  title: string;
  model: string | null;
  providerId: string;
  worktreeBranch: string | null;
  isRunning: boolean;
  updatedAt: string;
}

export interface GlobalSearchMessageHit {
  messageId: string;
  threadId: string;
  threadTitle: string;
  projectId: string;
  projectName: string;
  role: "user" | "assistant" | "system";
  snippet: string;
  createdAt: string;
}

export interface GlobalSearchResponse {
  query: string;
  threads: GlobalSearchThreadHit[];
  messages: GlobalSearchMessageHit[];
}

export interface GitCommitEntry {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  relativeTime: string;
}

export interface GitBranchDiffFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  diff: string;
}

export interface GitBranchDiffResponse {
  isGitRepo: boolean;
  currentBranch: string | null;
  baseBranch: string | null;
  aheadCount: number;
  behindCount: number;
  commits: GitCommitEntry[];
  files: GitBranchDiffFile[];
  truncated?: boolean;
}

export interface AutomationSchedulePreview {
  valid: boolean;
  summary: string;
  nextRuns: string[];
  error?: string;
}

export interface AutomationsSnapshot {
  tasks: AutomationTask[];
  runs: AutomationRun[];
  activeRunCount: number;
}

export type McpTransport = "stdio" | "http";
export type McpScope = "global" | "project";

export interface McpServerRecord {
  id: string;
  name: string;
  transport: McpTransport;
  command: string;
  args: string[];
  url: string;
  envKeys: string[];
  headerKeys: string[];
  scope: McpScope;
  projectId: string | null;
  projectName?: string;
  enabled: boolean;
  syncedProviders: string[];
  syncWarnings?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DetectedCliMcpServer {
  providerId: "antigravity" | "codex";
  name: string;
  transport: McpTransport;
  target: string;
  enabled: boolean;
}

export interface McpOverviewResponse {
  servers: McpServerRecord[];
  detectedCliServers: DetectedCliMcpServer[];
}

export interface McpServerInput {
  name: string;
  transport?: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  scope?: McpScope;
  projectId?: string | null;
  enabled?: boolean;
}

export interface ProjectRulesDocument {
  projectId: string;
  fileName: string;
  filePath: string;
  exists: boolean;
  content: string;
  updatedAt: string | null;
  availableFiles: Array<{ fileName: string; filePath: string; exists: boolean }>;
  globalFilePath: string;
  globalContent: string;
  globalExists: boolean;
}

export interface CustomSlashCommand {
  name: string;
  description: string;
  source: "project-bldy" | "project-claude" | "global";
  filePath: string;
  template: string;
}

export interface OpenInAppTarget {
  id: string;
  name: string;
  kind: "editor" | "terminal" | "finder";
}

export interface RunningServerItem {
  id: string;
  pid: number;
  port: number;
  url: string;
  name: string;
  command: string;
  cwd: string | null;
  isWebApp: boolean;
  source: "thread" | "terminal" | "workspace";
  terminalRunId?: string | null;
}

export interface RestoreSelection {
  previewToken: string;
  paths: string[];
}

export interface RestorePreview {
  previewToken: string;
  checkout: string;
  revision: string;
  files: Array<{ path: string; action: "replace" | "create" | "remove"; staged: boolean; diff?: string }>;
}

export interface RestoreHistoryEntry {
  checkpointRef: string;
  createdAt: string;
  paths: string[];
}
