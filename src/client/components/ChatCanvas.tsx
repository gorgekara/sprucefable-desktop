import { ContextActionHint } from "./ContextActionHint";
import { useTranscriptFind } from "../lib/useTranscriptFind";
import { useTranscriptHistory, type HistoryLoader } from "../lib/useTranscriptHistory";
import { providerAvailable, resolveComposerProvider } from "../lib/composerProvider";
import { loadOutbox, type OutboxEntry, loadPersistedDraftTexts, missingAttachments, persistDraftTexts, type ComposerDraft } from "../lib/composerDrafts";
import { threadServers } from "../lib/threadServers";
import { displayListText, listEdit } from "../lib/composerLists";
import { loopResults, LoopResults } from "./LoopResults";
import { decisionMode, changeDecision } from "../../shared/decisionMode";
import { isIndentedCode } from "../../shared/loopRequest";
import { LoopStatus } from "./LoopStatus";
import { UsageGuardrail } from "./UsageGuardrail";
import { ProjectStart } from "./ProjectStart";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookmarkCheck,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Image as ImageIcon,
  Compass,
  Copy,
  Cpu,
  Download,
  Eye,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitFork,
  Globe,
  Layers,
  ListChecks,
  Loader2,
  MessageSquare,
  MessagesSquare,
  AudioLines,
  Mic,
  PanelLeftOpen,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Plug,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Undo2,
  Users,
  Video,
  Volume2,
  VolumeX,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import type {
  ConsultationDepth,
  ContextCompactionSettings,
  CustomSlashCommand,
  ExpertConsultationItem,
  ExpertSummary,
  LiveTurnPlan,
  ThreadLoop,
  Message,
  MessageAttachment,
  PendingPermission,
  Project,
  ProviderStatus,
  QaUatJob,
  QueuedCommand,
  RunningServerItem,
  SlashCommand,
  TeamOrchestration,
  Thread,
  ToolCallRecord,
  VoiceStatus,
} from "@shared/types";
import {
  estimateTurnCostUsd,
  getModelContextLimit,
  normalizeTurnUsage,
} from "@shared/usage";
import { api } from "../lib/api";
import {
  matchEmojiAutocomplete,
  replaceEmojiShortcodesInText,
  searchEmojiShortcodes,
  tryAutoReplaceCompletedShortcode,
  type EmojiMatch,
} from "../lib/emojiShortcodes";
import {
  handleMacTitlebarDoubleClick,
  handleMacTitlebarMouseDown,
} from "../lib/macWindow";
import {
  ImageComparison,
  extractPreviewableMediaFromMarkdown,
  MarkdownContent,
  safeCopyText,
} from "../lib/markdown";
import {
  extractQuestionForms,
  type ParsedQuestionForm,
} from "../lib/questionForms";
import { extractVisualBriefs } from "../lib/visualBriefs";
import { PendingVisualBriefBanner, VisualBriefCard } from "./VisualBriefCard";
import { loadVoiceInputPrefs, resolvePreferredMicDeviceId } from "../lib/voicePrefs";
import { useTalk } from "../lib/useTalk";
import { LocalVoiceRecorder } from "../lib/voiceRecorder";
import { BldyLogo } from "./BldyLogo";
import { CustomSelect, type CustomSelectOption } from "./CustomSelect";
import { LiveTodoChecklist, LiveTurnStatus } from "./LiveTodoChecklist";
import { SteppedSlider } from "./SteppedSlider";
import { ExpertRoutingPicker } from "./ExpertRoutingPicker";
import { ThreadActionsMenu } from "./ThreadActionsMenu";
import { CustomVideoPlayer, type CustomVideoPlayerHandle } from "./CustomVideoPlayer";
import { ExpertCharacter } from "./ExpertCharacter";
import type { LightboxImageTarget, LightboxMediaItem } from "./ImageAnnotationLightbox";
import { extractInlineForumBlocks, InlineForumCard } from "./InlineForumCard";
import { extractMcpInstallBlocks, McpInstallCard } from "./McpInstallCard";
import { QuestionStepperDock } from "./QuestionStepperDock";
import {
  ExpertInvocationStage,
  extractExpertDispatches,
} from "./ExpertInvocationStage";

export interface DraftThreadPrefs {
  providerId?: string;
  model: string | null;
  thoughtLevel: string | null;
  mode: string;
  consultationDepth: ConsultationDepth;
  expertsOnly: boolean;
}

interface ChatCanvasProps {
  sidebarOpen: boolean;
  onExpandSidebar: () => void;
  project: Project | null;
  projects: Project[];
  onSelectDraftProject: (projectId: string) => void;
  thread: Thread | null;
  availableSections?: string[];
  onTogglePinThread?: (thread: Thread) => Promise<void> | void;
  onRenameThread?: (threadId: string, title: string) => Promise<void> | void;
  onToggleUnreadThread?: (thread: Thread) => Promise<void> | void;
  onToggleMuteThread?: (thread: Thread) => Promise<void> | void;
  onSynthesizeSubagent?: (thread: Thread) => Promise<void> | void;
  pendingTurn?: { id: string; content: string } | null;
  onLoadHistory?: HistoryLoader;
  jumpToMessageRequest?: { id: number; messageId: string } | null;
  onMoveThreadToProject?: (thread: Thread, targetProjectId: string) => Promise<void> | void;
  onMoveThreadToSection?: (thread: Thread, section: string | null) => Promise<void> | void;
  onForkThread?: (thread: Thread, options?: { useWorktree?: boolean }) => Promise<void> | void;
  onStartHandoverThread?: () => void;
  onOpenSpawnSubagent?: (prefillPrompt?: string) => void;
  onQuickSpawnSubagent?: (prompt: string) => Promise<void> | void;
  onRunBtw?: (prompt: string, attachments?: MessageAttachment[]) => Promise<void> | void;
  btwOpen?: boolean;
  btwRunning?: boolean;
  btwCount?: number;
  onToggleBtwSidebar?: () => void;
  parentThread?: { id: string; title: string } | null;
  onSelectThread?: (threadId: string) => void;
  onArchiveThread?: (thread: Thread) => void;
  onPermanentDeleteThread?: (thread: Thread) => void;
  draftPrefs: DraftThreadPrefs;
  showReplyUsage?: boolean;
  enterToSend?: boolean;
  messages: Message[];
  queuedCommands?: QueuedCommand[];
  experts: ExpertSummary[];
  pendingPermissions: PendingPermission[];
  providerStatus: ProviderStatus | null;
  providersList?: ProviderStatus[];
  activeProviderId?: string;
  voiceStatus: VoiceStatus | null;
  loop?: ThreadLoop;
  onStopLoop?: (loop: ThreadLoop) => Promise<void>;
  livePhase: string | null;
  livePlansByMessageId?: Record<string, LiveTurnPlan>;
  onThreadPlanAction?: (payload: {
    action: "focus" | "skip" | "toggle" | "add";
    stepId?: string;
    title?: string;
  }) => Promise<void> | void;
  qaUatJobsByMessageId?: Record<string, QaUatJob>;
  runningServers?: RunningServerItem[];
  onOpenServerInChrome?: (url: string) => Promise<void> | void;
  onStopRunningServer?: (server: RunningServerItem) => Promise<void> | void;
  onStartBackgroundQaUat?: (messageId: string) => Promise<void> | void;
  onInspectQaUatJob?: (messageId: string) => void;
  onCancelQaUatJob?: (jobId: string) => Promise<void> | void;
  onDismissQaUatJob?: (messageId: string) => void;
  rightSidebarOpen: boolean;
  rightSidebarRunning?: boolean;
  onToggleRightSidebar: () => void;
  onOpenInspectorTab?: (tab: "summary" | "files" | "changes" | "subagents" | "terminal") => void;
  onNewThread?: () => void;
  composerFocusToken?: number;
  injectedDraft?: {
    id: number;
    text: string;
    append?: boolean;
    attachments?: MessageAttachment[];
  } | null;
  onOpenImageLightbox: (target: LightboxImageTarget) => void;
  onOpenAddProject: () => void;
  onOpenAntigravityModal: () => void;
  onSendMessage: (payload: {
    content: string;
    attachments: MessageAttachment[];
    providerId?: string;
    model: string | null;
    thoughtLevel: string | null;
    mode: string;
    consultationDepth: ConsultationDepth;
    expertsOnly: boolean;
    allowLoop?: boolean;
    immediate?: boolean;
  }, onThreadCreated?: (threadId: string) => void, onAccepted?: (id?: string) => void) => Promise<void>;
  terminalEntries?: Array<{
    runId: string;
    command: string;
    output: string;
    running: boolean;
    exitCode: number | null;
  }>;
  onStartTerminalRun?: (runId: string, command: string) => void;
  onSubmitQueuedNow?: (itemId: string) => Promise<void>;
  onEditQueuedCommand?: (itemId: string, content: string) => Promise<void>;
  onDeleteQueuedCommand?: (itemId: string) => Promise<void>;
  onRetryThread: () => void;
  onRecoverWorktree?: (action: "locate" | "recreate" | "detach") => Promise<void>;
  onRewindMessage: (
    messageId: string,
    mode: "composer" | "edit" | "files_only",
    newContent?: string,
    restoreFiles?: boolean
  ) => Promise<{
    restoredContent: string;
    restoredAttachments: MessageAttachment[];
    filesRestored?: boolean;
  } | null>;
  onForkFromMessage: (messageId: string) => void;
  onStopThread: () => void;
  onRespondPermission: (requestId: string, optionId: string | null) => Promise<void>;
  onUpdateThreadPrefs: (patch: Partial<Thread>) => Promise<void> | void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
  onOpenHandoffModal?: () => void;
  onOpenRulesModal?: () => void;
  onInitProjectRules?: () => Promise<void> | void;
  onCompactThread?: (focus?: string) => Promise<void>;
  contextSettings?: ContextCompactionSettings;
  onUpdateContextSettings?: (patch: Partial<ContextCompactionSettings>) => Promise<void> | void;
  onOpenGeneralSettings?: () => void;
  onExportThread?: () => void;
  onStartWorktreeThread?: (branch?: string) => Promise<void> | void;
  onAttachThreadWorktree?: (branch?: string) => Promise<void>;
  onMergeThreadWorktree?: (removeAfterMerge: boolean) => Promise<void>;
  onRemoveThreadWorktree?: (deleteBranch?: boolean) => Promise<void>;
  onOpenAutomations?: () => void;
  onOpenAutomationEditor?: (launchMode: "schedule" | "background", promptPrefill?: string) => void;
  onLaunchBackgroundPrompt?: (prompt: string) => Promise<void> | void;
  onOpenMcpSettings?: () => void;
  taskForumCount?: number;
  taskForumRunning?: boolean;
  onOpenForumTopic: (topicId: string) => void;
  onDiscussInForum: (objective: string, participantSlugs: string[]) => void;
  onRequestConfirm?: (req: {
    focusCancel?: boolean;
    title: string;
    body: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
    onCancel?: () => void;
  }) => void;
}

const PROMPT_HISTORY_STORAGE_KEY = "bldy_prompt_history_v1";

function loadGlobalPromptHistory(): string[] {
  try {
    const raw = window.localStorage.getItem(PROMPT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(-60);
  } catch {
    return [];
  }
}

function pushGlobalPromptHistory(prompt: string): string[] {
  const clean = prompt.trim();
  const prev = loadGlobalPromptHistory();
  if (!clean) return prev;
  const deduped = prev.filter((p) => p !== clean);
  const next = [...deduped, clean].slice(-60);
  try {
    window.localStorage.setItem(PROMPT_HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

type MentionEntry =
  | { kind: "forum" }
  | { kind: "expert"; expert: ExpertSummary }
  | {
      kind: "file";
      file: { relativePath: string; name: string; size: number; kind?: "file" | "folder" };
    };

export const ChatCanvas: React.FC<ChatCanvasProps> = ({
  sidebarOpen,
  onExpandSidebar,
  project,
  projects,
  onSelectDraftProject,
  thread,
  availableSections = [],
  onTogglePinThread,
  onRenameThread,
  onToggleUnreadThread,
  onToggleMuteThread,
  onSynthesizeSubagent,
  pendingTurn,
  onLoadHistory,
  jumpToMessageRequest = null,
  onMoveThreadToProject,
  onMoveThreadToSection,
  onForkThread,
  onStartHandoverThread,
  onOpenSpawnSubagent,
  onQuickSpawnSubagent,
  onRunBtw,
  btwOpen = false,
  btwRunning = false,
  btwCount = 0,
  onToggleBtwSidebar,
  parentThread = null,
  onSelectThread,
  onArchiveThread,
  onPermanentDeleteThread,
  draftPrefs,
  showReplyUsage = false,
  enterToSend = true,
  messages,
  queuedCommands = [],
  experts,
  pendingPermissions,
  providerStatus,
  providersList = [],
  activeProviderId = "antigravity",
  voiceStatus,
  loop,
  onStopLoop,
  livePhase,
  livePlansByMessageId,
  onThreadPlanAction,
  qaUatJobsByMessageId,
  runningServers = [],
  onOpenServerInChrome,
  onStopRunningServer,
  onStartBackgroundQaUat,
  onInspectQaUatJob,
  onCancelQaUatJob,
  onDismissQaUatJob,
  rightSidebarOpen,
  rightSidebarRunning = false,
  onToggleRightSidebar,
  onOpenInspectorTab,
  onNewThread,
  composerFocusToken = 0,
  injectedDraft = null,
  onOpenImageLightbox,
  onOpenAddProject,
  onOpenAntigravityModal,
  onSendMessage,
  terminalEntries = [],
  onStartTerminalRun,
  onSubmitQueuedNow,
  onEditQueuedCommand,
  onDeleteQueuedCommand,
  onRetryThread,
  onRecoverWorktree,
  onRewindMessage,
  onForkFromMessage,
  onStopThread,
  onRespondPermission,
  onUpdateThreadPrefs,
  onNotify,
  onOpenHandoffModal,
  onOpenRulesModal,
  onInitProjectRules,
  onCompactThread,
  contextSettings = { autoCompactEnabled: true, thresholdPct: 80 },
  onUpdateContextSettings,
  onOpenGeneralSettings,
  onExportThread,
  onStartWorktreeThread,
  onAttachThreadWorktree,
  onMergeThreadWorktree,
  onRemoveThreadWorktree,
  onOpenAutomations,
  onOpenAutomationEditor,
  onLaunchBackgroundPrompt,
  onOpenMcpSettings,
  taskForumCount = 0,
  taskForumRunning = false,
  onOpenForumTopic,
  onDiscussInForum,
  onRequestConfirm,
}) => {
  const liveWebServers = useMemo(
    () => threadServers(runningServers, thread?.id, messages),
    [runningServers, thread?.id, messages]
  );

  const [input, setInput] = useState("");
  const lastInjectedDraftIdRef = useRef<number | null>(null);
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [expectedFiles, setExpectedFiles] = useState<string[]>([]);
  const missingFiles = useMemo(() => missingAttachments(expectedFiles, attachments), [expectedFiles, attachments]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const uploadingFiles = uploadingCount > 0;
  const [dragOverComposer, setDragOverComposer] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);
  const [threadMenuAnchorRect, setThreadMenuAnchorRect] = useState<{
    top: number;
    left: number;
    bottom: number;
    right: number;
  } | null>(null);
  const threadMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const [headerRenaming, setHeaderRenaming] = useState(false);
  const [headerRenameDraft, setHeaderRenameDraft] = useState("");
  const headerRenameCancelledRef = useRef(false);

  useEffect(() => {
    setThreadMenuOpen(false);
    setHeaderRenaming(false);
  }, [thread?.id]);

  // Per-thread draft store (lazy-initialized once from localStorage so renders never re-parse JSON)
  const draftsByKeyRef = useRef<Map<string, ComposerDraft>>(null!);
  if (draftsByKeyRef.current === null) {
    draftsByKeyRef.current = loadPersistedDraftTexts();
  }
  const prevDraftKeyRef = useRef<string | null>(null);
  const prevProjectIdRef = useRef<string | null>(project?.id ?? null);

  // @ mentions (Experts + Project files & folders)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionFiles, setMentionFiles] = useState<
    Array<{ relativePath: string; name: string; size: number; kind?: "file" | "folder" }>
  >([]);
  const [mentionIdx, setMentionIdx] = useState(0);

  // Composer attach popover menu (Files/Images, Folder from Finder, Project files/folders)
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [pickingFolders, setPickingFolders] = useState(false);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // / slash commands (built-in + custom workspace commands + provider ACP)
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);
  const [customCommands, setCustomCommands] = useState<CustomSlashCommand[]>([]);

  // Context window meter & Worktree header popovers
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const [contextMenuPos, setContextMenuPos] = useState<{ top: number; right: number } | null>(null);
  const [compactFocus, setCompactFocus] = useState("");
  const [compacting, setCompacting] = useState(false);
  const contextBtnRef = useRef<HTMLButtonElement | null>(null);
  const contextPopoverRef = useRef<HTMLDivElement | null>(null);

  const [worktreeMenuOpen, setWorktreeMenuOpen] = useState(false);
  const [worktreeMenuPos, setWorktreeMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [worktreeBusy, setWorktreeBusy] = useState(false);
  const worktreeBtnRef = useRef<HTMLButtonElement | null>(null);
  const worktreePopoverRef = useRef<HTMLDivElement | null>(null);
  const [questionDockCollapsed, setQuestionDockCollapsed] = useState(false);

  useEffect(() => {
    if (!project?.id) {
      setCustomCommands([]);
      return;
    }
    let active = true;
    void api
      .listCustomCommands(project.id)
      .then((res) => {
        if (active) setCustomCommands(res.commands ?? []);
      })
      .catch(() => {
        if (active) setCustomCommands([]);
      });
    return () => {
      active = false;
    };
  }, [project?.id]);

  useEffect(() => {
    setContextMenuOpen(false);
    setWorktreeMenuOpen(false);
  }, [thread?.id, project?.id]);

  useEffect(() => {
    if (!contextMenuOpen && !worktreeMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        contextMenuOpen &&
        !contextBtnRef.current?.contains(target) &&
        !contextPopoverRef.current?.contains(target)
      ) {
        setContextMenuOpen(false);
      }
      if (
        worktreeMenuOpen &&
        !worktreeBtnRef.current?.contains(target) &&
        !worktreePopoverRef.current?.contains(target)
      ) {
        setWorktreeMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setContextMenuOpen(false);
        setWorktreeMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [contextMenuOpen, worktreeMenuOpen]);

  // :emoji shortcode autocomplete (e.g. :lol:, :rocket:)
  const [emojiQuery, setEmojiQuery] = useState<string | null>(null);
  const [emojiIdx, setEmojiIdx] = useState(0);

  // Power-user composer tools: ! quick local shell, Ctrl+R reverse prompt history, Esc Esc rewind picker
  const [globalPromptHistory, setGlobalPromptHistory] = useState<string[]>(() =>
    loadGlobalPromptHistory()
  );
  const [reverseSearchOpen, setReverseSearchOpen] = useState(false);
  const [reverseSearchQuery, setReverseSearchQuery] = useState("");
  const [reverseSearchIdx, setReverseSearchIdx] = useState(0);
  const reverseSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [quickRewindOpen, setQuickRewindOpen] = useState(false);
  const [quickRewindIdx, setQuickRewindIdx] = useState(0);
  const quickRewindRef = useRef<HTMLDivElement | null>(null);
  const quickRewindItemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const reverseSearchRef = useRef<HTMLDivElement | null>(null);
  const lastEscTimeRef = useRef(0);
  const [stashedPrompt, setStashedPrompt] = useState<ComposerDraft | null>(null);
  const [quickShellRun, setQuickShellRun] = useState<{
    runId: string;
    command: string;
    cwdLabel: string;
  } | null>(null);
  const [quickShellCopied, setQuickShellCopied] = useState(false);
  const quickShellPreRef = useRef<HTMLPreElement | null>(null);
  const reverseSearchItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [showComposerHint, setShowComposerHint] = useState(() => {
    try { return !window.localStorage.getItem("bldy_composer_hint_seen"); }
    catch { return true; }
  });
  const dismissComposerHint = () => {
    setShowComposerHint(false);
    try { window.localStorage.setItem("bldy_composer_hint_seen", "1"); }
    catch { /* Keep dismissed for this session. */ }
  };
  const recentPrompts = useMemo(() => messages.filter(m => m.role === "user" && m.content.trim()).slice(-5).map(m => m.content), [messages]);
  const decision = !thread?.expertsOnly && !input.trimStart().startsWith("/") ? decisionMode(input, recentPrompts) : null;
  const showHint = showComposerHint && !input && !thread?.isRunning && messages.length === 0;
  const [modelSelectOpenToken, setModelSelectOpenToken] = useState(0);
  const [costSummaryCard, setCostSummaryCard] = useState<{
    turns: number;
    totalTokens: number;
    uncachedInput: number;
    cachedRead: number;
    totalOutput: number;
    cacheHitPct: number;
    estUsd: number;
  } | null>(null);
  const [highlightedJumpMessageId, setHighlightedJumpMessageId] = useState<string | null>(null);

  const combinedPromptHistory = useMemo(() => {
    const out: string[] = [...globalPromptHistory];
    for (const m of messages) {
      if (m.role === "user" && m.content.trim()) {
        const clean = m.content.trim();
        const idx = out.indexOf(clean);
        if (idx !== -1) out.splice(idx, 1);
        out.push(clean);
      }
    }
    return out;
  }, [globalPromptHistory, messages]);

  const reverseSearchMatches = useMemo(() => {
    const q = reverseSearchQuery.trim().toLowerCase();
    const reversed = [...combinedPromptHistory].reverse();
    if (!q) return reversed.slice(0, 14);
    return reversed.filter((p) => p.toLowerCase().includes(q)).slice(0, 14);
  }, [combinedPromptHistory, reverseSearchQuery]);

  const rewindCandidateMessages = useMemo(
    () =>
      messages
        .filter((m) => m.role === "user" && (m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0))
        .reverse(),
    [messages]
  );
  const rewindCandidatesRef = useRef(rewindCandidateMessages);
  rewindCandidatesRef.current = rewindCandidateMessages;
  const quickShellRunRef = useRef(quickShellRun);
  quickShellRunRef.current = quickShellRun;
  const costSummaryCardRef = useRef(costSummaryCard);
  costSummaryCardRef.current = costSummaryCard;

  const liveQuickShellEntry = useMemo(
    () =>
      quickShellRun
        ? terminalEntries.find((e) => e.runId === quickShellRun.runId) ?? null
        : null,
    [quickShellRun, terminalEntries]
  );

  useEffect(() => {
    setReverseSearchOpen(false);
    setQuickRewindOpen(false);
    setQuickRewindIdx(0);
    setCostSummaryCard(null);
  }, [thread?.id, project?.id]);

  useEffect(() => {
    if (!quickShellPreRef.current) return;
    quickShellPreRef.current.scrollTop = quickShellPreRef.current.scrollHeight;
  }, [liveQuickShellEntry?.output]);

  useEffect(() => {
    if (!reverseSearchOpen) return;
    reverseSearchItemRefs.current[reverseSearchIdx]?.scrollIntoView({ block: "nearest" });
  }, [reverseSearchOpen, reverseSearchIdx]);

  useEffect(() => {
    if (!quickRewindOpen) return;
    quickRewindItemRefs.current[quickRewindIdx]?.scrollIntoView({ block: "nearest" });
  }, [quickRewindOpen, quickRewindIdx]);

  useEffect(() => {
    if (!highlightedJumpMessageId) return;
    const t = window.setTimeout(() => setHighlightedJumpMessageId(null), 2200);
    return () => window.clearTimeout(t);
  }, [highlightedJumpMessageId]);

  useEffect(() => {
    setQuickShellRun(null);
    setStashedPrompt(null);
  }, [project?.id]);

  useEffect(() => {
    setReverseSearchIdx(0);
  }, [reverseSearchQuery]);

  // Capture Escape, arrows, Enter, and outside clicks cleanly for Ctrl+R and Esc Esc popovers
  useEffect(() => {
    if (!quickRewindOpen && !reverseSearchOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (quickRewindOpen && quickRewindRef.current && !quickRewindRef.current.contains(target)) {
        setQuickRewindOpen(false);
      }
      if (
        reverseSearchOpen &&
        reverseSearchRef.current &&
        !reverseSearchRef.current.contains(target)
      ) {
        setReverseSearchOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (quickRewindOpen) setQuickRewindOpen(false);
        if (reverseSearchOpen) setReverseSearchOpen(false);
        textareaRef.current?.focus();
        return;
      }
      if (quickRewindOpen && rewindCandidateMessages.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          setQuickRewindIdx((i) => (i + 1) % rewindCandidateMessages.length);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          setQuickRewindIdx(
            (i) => (i - 1 + rewindCandidateMessages.length) % rewindCandidateMessages.length
          );
        } else if (e.key === "Enter" && !threadRunningRef.current) {
          const activeEl = document.activeElement as HTMLElement | null;
          if (activeEl?.tagName === "BUTTON") {
            return;
          }
          const targetMsg =
            rewindCandidateMessages[Math.min(quickRewindIdx, rewindCandidateMessages.length - 1)];
          if (targetMsg) {
            e.preventDefault();
            e.stopPropagation();
            const restoreFiles = !e.shiftKey && Boolean(targetMsg.checkpointRef);
            setQuickRewindOpen(false);
            handleMessageRewindToComposer(targetMsg.id, { restoreFiles });
          }
        }
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [
    quickRewindOpen,
    reverseSearchOpen,
    rewindCandidateMessages,
    quickRewindIdx,
  ]);

  // Local Whisper voice dictation state
  const recorderRef = useRef<LocalVoiceRecorder | null>(null);
  const startingVoiceRef = useRef(false);
  const recordingOriginKeyRef = useRef<string>("__none__");
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const partialAbortRef = useRef<AbortController | null>(null);
  const partialInFlightRef = useRef(false);
  const lastPartialSamplesRef = useRef(0);
  const waveformBarRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const lastVoicePcmRef = useRef<Float32Array | null>(null);
  const [hasRetryableVoice, setHasRetryableVoice] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [micLooksSilent, setMicLooksSilent] = useState(false);

  // Prompt history recall (ArrowUp on empty composer) & in-thread Cmd+F search
  const promptHistoryIdxRef = useRef<number | null>(null);
  const promptHistorySavedDraftRef = useRef<string>("");
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadSearchQuery, setThreadSearchQuery] = useState("");
  const [threadSearchIdx, setThreadSearchIdx] = useState(0);
  const threadSearchInputRef = useRef<HTMLInputElement | null>(null);

  const onOpenImageLightboxRef = useRef(onOpenImageLightbox);
  onOpenImageLightboxRef.current = onOpenImageLightbox;
  const onRetryThreadRef = useRef(onRetryThread);
  onRetryThreadRef.current = onRetryThread;
  const onForkFromMessageRef = useRef(onForkFromMessage);
  onForkFromMessageRef.current = onForkFromMessage;
  const onOpenForumTopicRef = useRef(onOpenForumTopic);
  onOpenForumTopicRef.current = onOpenForumTopic;
  const onDiscussInForumRef = useRef(onDiscussInForum);
  onDiscussInForumRef.current = onDiscussInForum;
  const onOpenMcpSettingsRef = useRef(onOpenMcpSettings);
  onOpenMcpSettingsRef.current = onOpenMcpSettings;

  const stableOnRetryThread = useCallback(() => {
    onRetryThreadRef.current();
  }, []);
  const stableOnForkFromMessage = useCallback((messageId: string) => {
    onForkFromMessageRef.current(messageId);
  }, []);
  const stableOnOpenForumTopic = useCallback((topicId: string) => {
    onOpenForumTopicRef.current(topicId);
  }, []);
  const stableOnDiscussInForum = useCallback((objective: string, slugs: string[]) => {
    onDiscussInForumRef.current(objective, slugs);
  }, []);
  const stableOnOpenMcpSettings = useCallback(() => {
    onOpenMcpSettingsRef.current?.();
  }, []);

  const threadMediaGallery = useMemo<LightboxMediaItem[]>(() => {
    const out: LightboxMediaItem[] = [];
    const seen = new Set<string>();
    const pushItem = (item: LightboxMediaItem) => {
      if (!item.src || seen.has(item.src)) return;
      seen.add(item.src);
      out.push(item);
    };

    for (const msg of messages) {
      const mdMedia = extractPreviewableMediaFromMarkdown(msg.content, project?.id);
      if (msg.content) {
        for (const item of mdMedia) {
          pushItem({
            src: item.src,
            name: item.name,
            kind: item.kind,
            downloadUrl: item.downloadUrl,
            localPath: item.localPath,
          });
        }
      }
      for (const img of comparisonImages(msg, project?.id, mdMedia)) {
        pushItem({ src: img.url, name: img.name, kind: "image",
          downloadUrl: `${img.url}${img.url.includes("?") ? "&" : "?"}download=1` });
      }
      for (const tc of msg.toolCalls ?? []) {
        for (const vid of tc.videos ?? []) {
          if (vid.url) {
            pushItem({
              src: vid.url,
              name: vid.name,
              kind: "video",
              downloadUrl: `${vid.url}${vid.url.includes("?") ? "&" : "?"}download=1`,
            });
          }
        }
      }
      for (const att of msg.attachments ?? []) {
        if ((att.kind === "image" || att.kind === "video") && att.url) {
          pushItem({
            src: att.url,
            name: att.uat?.title || att.name,
            kind: att.kind,
            downloadUrl: `${att.url}${att.url.includes("?") ? "&" : "?"}download=1`,
            localPath: att.localPath,
            posterUrl: att.uat?.posterUrl ?? null,
            captionsUrl: att.uat?.captionsUrl ?? null,
          });
        }
      }
    }
    return out;
  }, [messages, project?.id]);

  const threadMediaGalleryRef = useRef<LightboxMediaItem[]>(threadMediaGallery);
  threadMediaGalleryRef.current = threadMediaGallery;

  const openChatImageLightbox = useCallback(
    (url: string, name: string) => {
      let localPath: string | undefined;
      let downloadUrl = url;
      try {
        const parsed = new URL(url, window.location.origin);
        const pathParam = parsed.searchParams.get("path");
        if (pathParam) localPath = pathParam;
        if (
          parsed.pathname.startsWith("/api/attachments/") ||
          parsed.pathname.startsWith("/api/media/local")
        ) {
          parsed.searchParams.set("download", "1");
          downloadUrl = `${parsed.pathname}${parsed.search}`;
        }
      } catch {
        // ignore URL parse errors
      }
      const gallery = threadMediaGalleryRef.current;
      const matched = gallery.find((g) => g.src === url);
      onOpenImageLightboxRef.current({
        src: url,
        name: matched?.name || name,
        kind: matched?.kind ?? "image",
        downloadUrl: matched?.downloadUrl || downloadUrl,
        localPath: matched?.localPath || localPath,
        posterUrl: matched?.posterUrl,
        captionsUrl: matched?.captionsUrl,
        gallery: gallery.length > 1 ? gallery : undefined,
      });
    },
    []
  );

  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [pendingCostThread, setPendingCostThread] = useState<string | null>(null);
  const needsHistory = quickRewindOpen || reverseSearchOpen ||
    Boolean(pendingCostThread && pendingCostThread === thread?.id);
  const history = useTranscriptHistory(messages[0], onLoadHistory, feedScrollRef, isNearBottomRef, needsHistory);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const consultationDepth: ConsultationDepth =
    thread?.consultationDepth ?? draftPrefs.consultationDepth ?? "auto_fast";
  const expertsOnly = thread?.expertsOnly ?? draftPrefs.expertsOnly;
  const catalog = providersList.length ? providersList : providerStatus ? [providerStatus] : [];
  const selection = resolveComposerProvider(thread ?? draftPrefs, activeProviderId, catalog, project?.allowedProviderIds);
  const { id: currentProviderId, provider: activeProviderStatus, model: activeModel,
    thoughtLevel: activeThought, alternate, alternateModel } = selection;
  const activeMode = thread?.mode ?? draftPrefs.mode ?? activeProviderStatus?.defaultMode ?? "default";
  const threadMuted = Boolean(thread?.isMuted);

  // Save/restore per-thread drafts and prevent @file leaks across projects
  const draftKey = project ? `${project.id}:${thread?.id ?? "__new__"}` : "__none__";
  const draftKeyRef = useRef(draftKey);
  const liveDraft = useRef<ComposerDraft>({ text: input, attachments, expectedFiles });
  const [unsentDrafts, setUnsentDrafts] = useState(loadOutbox);
  const outboxRef = useRef(unsentDrafts);
  const inFlightDraft = useRef<OutboxEntry | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const saveDrafts = useCallback((key: string, text: string) => {
    const outbox = inFlightDraft.current ? [...outboxRef.current, inFlightDraft.current] : outboxRef.current;
    setStorageFailed(!persistDraftTexts(draftsByKeyRef.current, key, text, outbox));
  }, []);
  const updateOutbox = (next: OutboxEntry[], active = liveDraft.current) => {
    outboxRef.current = next;
    setUnsentDrafts(next);
    const key = draftKeyRef.current;
    draftsByKeyRef.current.set(key, active);
    saveDrafts(key, active.text);
  };
  const unsent = unsentDrafts.find((draft) => draft.key === draftKey);
  const hasCurrentDraft = Boolean(input || attachments.length || expectedFiles.length);
  // A response may arrive before the debounced storage write, or after a thread switch.
  useLayoutEffect(() => {
    draftKeyRef.current = draftKey;
    liveDraft.current = { text: input, attachments, expectedFiles };
  }, [draftKey, input, attachments, expectedFiles]);
  useLayoutEffect(() => {
    if (prevDraftKeyRef.current && prevDraftKeyRef.current !== draftKey) {
      draftsByKeyRef.current.set(prevDraftKeyRef.current, { text: input, attachments, expectedFiles });
      saveDrafts(prevDraftKeyRef.current, input);
    }
    if (prevProjectIdRef.current !== (project?.id ?? null)) {
      prevProjectIdRef.current = project?.id ?? null;
      if (!project && recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
        setIsRecording(false);
      }
    }
    if (prevDraftKeyRef.current !== draftKey) {
      prevDraftKeyRef.current = draftKey;
      // Cancel active voice recording and clear retryable PCM so audio never crosses threads
      if (recorderRef.current) {
        partialAbortRef.current?.abort();
        partialAbortRef.current = null;
        recorderRef.current.cancel();
        recorderRef.current = null;
        startingVoiceRef.current = false;
        setIsRecording(false);
        setLiveTranscript("");
        setMicLooksSilent(false);
      }
      lastVoicePcmRef.current = null;
      setHasRetryableVoice(false);
      promptHistoryIdxRef.current = null;
      promptHistorySavedDraftRef.current = "";
      setThreadSearchOpen(false);
      setThreadSearchQuery("");
      setThreadSearchIdx(0);
      const saved = draftsByKeyRef.current.get(draftKey);
      setInput(saved?.text ?? "");
      setAttachments(saved?.attachments ?? []);
      setExpectedFiles(saved?.expectedFiles ?? []);
      setComposerError(null);
      setMentionQuery(null);
      setSlashQuery(null);
      setEmojiQuery(null);
      isNearBottomRef.current = true;
      setShowJumpToBottom(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, project?.id]);

  // Focus only on explicit navigation. A delayed retry can steal reading focus.
  useEffect(() => {
    if (composerFocusToken <= 0 || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    const el = textareaRef.current;
    if (el && el.offsetParent !== null) el.focus({ preventScroll: true });
  }, [composerFocusToken]);

  // Apply injected drafts AFTER draftKey switch so new-thread draft injections are never wiped
  useEffect(() => {
    if (!injectedDraft || injectedDraft.id === lastInjectedDraftIdRef.current) return;
    lastInjectedDraftIdRef.current = injectedDraft.id;
    if (!injectedDraft.append) setExpectedFiles([]);
    if (injectedDraft.text) {
      setInput((prev) =>
        injectedDraft.append && prev.trim()
          ? `${prev.trimEnd()}\n\n${injectedDraft.text}`
          : injectedDraft.text
      );
    } else if (!injectedDraft.append) {
      setInput("");
    }
    if (injectedDraft.attachments && injectedDraft.attachments.length > 0) {
      const incoming = injectedDraft.attachments;
      setAttachments((prev) => {
        const base = injectedDraft.append ? prev : [];
        const seen = new Set(base.map((a) => a.id));
        return [...base, ...incoming.filter((a) => !seen.has(a.id))];
      });
    }
    setTimeout(() => textareaRef.current?.focus(), 30);
  }, [injectedDraft, draftKey]);

  // Persist current draft text to localStorage after brief idle so reloads never drop unsent prose
  useEffect(() => {
    if (draftKey === "__none__") return;
    const persist = () => {
      draftsByKeyRef.current.set(draftKey, { text: input, attachments, expectedFiles });
      saveDrafts(draftKey, input);
    };
    const timer = setTimeout(persist, 250);
    window.addEventListener("pagehide", persist);
    return () => {
      window.removeEventListener("pagehide", persist);
      clearTimeout(timer);
    };
  }, [draftKey, input, attachments, expectedFiles]);

  // Active unanswered question form docked above the composer (shown one question at a time)
  const activeQuestionDock = useMemo(() => {
    if (thread?.isRunning || messages.length === 0) return null;
    const latest = messages[messages.length - 1];
    if (!latest || latest.role !== "assistant" || latest.status === "streaming") return null;
    const extracted = extractQuestionForms(latest.content, latest.toolCalls, false);
    if (extracted.forms.length === 0) return null;
    return {
      messageId: latest.id,
      forms: extracted.forms,
    };
  }, [messages, thread?.isRunning]);

  useEffect(() => {
    setQuestionDockCollapsed(false);
  }, [activeQuestionDock?.messageId, thread?.id]);

  // Smart sticky scroll: follow streaming (including live tool stdout/diffs & live server bar) only when user is near the bottom
  const results = useMemo(() => loopResults(messages), [messages]);
  const activeResults = loop && results.groups.get(loop.id);
  const openPass = (id: string, recap = false) => {
    const container = feedScrollRef.current;
    const row = container?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    const target = recap ? row?.querySelector<HTMLElement>('[aria-label="Loop results"]') : row;
    if (!target) return;
    isNearBottomRef.current = false;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
    setHighlightedJumpMessageId(id);
  };
  const lastMsg = messages[messages.length - 1];
  const lastToolOutputLen = (lastMsg?.toolCalls ?? []).reduce(
    (sum, tc) => sum + (tc.outputText?.length ?? 0) + (tc.diffText?.length ?? 0),
    0
  );
  const scrollSignal = `${pendingTurn?.id ?? ""}:${messages.length}:${lastMsg?.content?.length ?? 0}:${lastMsg?.thoughts?.length ?? 0}:${lastMsg?.toolCalls?.length ?? 0}:${lastToolOutputLen}:${lastMsg?.attachments?.length ?? 0}:${lastMsg?.consultations?.length ?? 0}:${lastMsg?.orchestration ? 1 : 0}:${lastMsg?.status ?? ""}:${pendingPermissions.length}:${queuedCommands.length}:${activeQuestionDock?.messageId ?? ""}:${liveWebServers.length}`;
  useEffect(() => {
    if (isNearBottomRef.current && !threadSearchOpen) {
      const container = feedScrollRef.current;
      if (container) {
        container.scrollTop = container.scrollHeight;
      }
    }
  }, [scrollSignal]);

  // Synchronize video/audio players with threadMuted while respecting manual per-player unmute overrides
  useEffect(() => {
    const container = feedScrollRef.current;
    if (!container) return;

    const manuallyOverridden = new WeakSet<HTMLMediaElement>();
    const boundHandlers = new Map<HTMLMediaElement, () => void>();

    const bindListener = (el: HTMLMediaElement) => {
      if (boundHandlers.has(el)) return;
      const handler = () => {
        if (threadMuted && !el.muted) {
          manuallyOverridden.add(el);
        } else if (threadMuted && el.muted) {
          manuallyOverridden.delete(el);
        }
      };
      boundHandlers.set(el, handler);
      el.addEventListener("volumechange", handler);
    };

    const applyMute = (root: ParentNode, force = false) => {
      if (root instanceof HTMLMediaElement) {
        bindListener(root);
        if (force || !manuallyOverridden.has(root)) {
          root.muted = threadMuted;
        }
        return;
      }
      const mediaEls = root.querySelectorAll<HTMLMediaElement>("video, audio");
      for (const el of mediaEls) {
        bindListener(el);
        if (force || !manuallyOverridden.has(el)) {
          el.muted = threadMuted;
        }
      }
    };

    applyMute(container, true);

    let observer: MutationObserver | null = null;
    if (threadMuted) {
      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if (node instanceof HTMLMediaElement) {
              applyMute(node, false);
            } else if (node instanceof Element) {
              applyMute(node, false);
            }
          }
        }
      });
      observer.observe(container, { childList: true, subtree: true });
    }
    return () => {
      observer?.disconnect();
      for (const [el, handler] of boundHandlers.entries()) {
        el.removeEventListener("volumechange", handler);
      }
      boundHandlers.clear();
    };
  }, [threadMuted, thread?.id]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(40, el.scrollHeight))}px`;
  }, [input, sidebarOpen, rightSidebarOpen]);

  // Live timer + silent-mic check while recording voice (auto-stops cleanly at 6:00 before Express 25 MB limit)
  const finishVoiceRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!isRecording) {
      setRecordSeconds(0);
      setMicLooksSilent(false);
      return;
    }
    const id = setInterval(() => {
      const rec = recorderRef.current;
      const capturedSec = rec ? rec.getCapturedDurationSec() : 0;
      setRecordSeconds((s) => {
        const next = Math.max(s + 1, Math.floor(capturedSec));
        if (next >= 3 && rec && rec.getPeakRms() < 0.0025) {
          setMicLooksSilent(true);
        } else if (rec && rec.getPeakRms() >= 0.0025) {
          setMicLooksSilent(false);
        }
        if (capturedSec >= 358 || next >= 360) {
          void finishVoiceRef.current();
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [isRecording]);

  // Smooth rolling live transcript preview while recording (non-blocking, auto-cancelled on stop)
  useEffect(() => {
    if (!isRecording || !voiceStatus?.ready) return;
    let active = true;
    const pollPreview = async () => {
      if (!active || partialInFlightRef.current) return;
      const rec = recorderRef.current;
      if (!rec || !rec.isRecording()) return;
      const capturedSec = rec.getCapturedDurationSec();
      if (capturedSec < 1.1 || rec.getPeakRms() < 0.003) return;
      // Track total monotonically increasing captured samples so previews keep updating past the 24s rolling window
      const totalCapturedSamples = Math.round(capturedSec * 16000);
      if (totalCapturedSamples - lastPartialSamplesRef.current < 6400) return;
      const snapshot = await rec.getSnapshotPcm16k(24);
      if (!active || !rec.isRecording() || snapshot.length < 12000) return;
      lastPartialSamplesRef.current = totalCapturedSamples;

      const ac = new AbortController();
      partialAbortRef.current = ac;
      partialInFlightRef.current = true;
      try {
        const res = await api.transcribePcm16k(snapshot, ac.signal, { partial: true });
        if (active && !ac.signal.aborted && res.text) {
          setLiveTranscript(res.text);
        }
      } catch {
        // Ignore transient or aborted partial preview calls
      } finally {
        if (partialAbortRef.current === ac) partialAbortRef.current = null;
        partialInFlightRef.current = false;
      }
    };

    const intervalId = setInterval(() => {
      void pollPreview();
    }, 1600);
    const firstTimer = setTimeout(() => {
      void pollPreview();
    }, 1250);

    return () => {
      active = false;
      clearInterval(intervalId);
      clearTimeout(firstTimer);
      partialAbortRef.current?.abort();
      partialAbortRef.current = null;
      partialInFlightRef.current = false;
    };
  }, [isRecording, voiceStatus?.ready]);

  // Clean up recorder on unmount
  useEffect(() => {
    return () => {
      partialAbortRef.current?.abort();
      recorderRef.current?.cancel();
    };
  }, []);

  // Debounced workspace file search when typing @query
  useEffect(() => {
    if (mentionQuery === null || !project) {
      setMentionFiles([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void api
        .searchProjectFiles(project.id, mentionQuery)
        .then((files) => {
          if (!cancelled) setMentionFiles(files.slice(0, 8));
        })
        .catch(() => {
          if (!cancelled) setMentionFiles([]);
        });
    }, 90);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mentionQuery, project?.id]);

  const permissionOptions = useMemo<CustomSelectOption[]>(
    () => [
      {
        value: "default",
        label: "Ask permissions",
        description: "Confirm edits and commands",
        icon: <Shield className="w-3.5 h-3.5" />,
      },
      {
        value: "accept-edits",
        label: "Accept edits",
        description: "Auto-approve edits, ask for shell",
        icon: <Pencil className="w-3.5 h-3.5 text-[var(--accent-ink)]" />,
      },
      {
        value: "bypass",
        label: "Full access",
        description: "Run edits & commands without asking",
        icon: <Zap className="w-3.5 h-3.5 text-[var(--warning)]" />,
      },
      {
        value: "plan",
        label: "Read-only",
        description: "Plan & advise without writing files",
        icon: <Eye className="w-3.5 h-3.5" />,
      },
    ],
    []
  );

  const normalizedPermissionMode =
    expertsOnly || activeMode === "plan"
      ? "plan"
      : activeMode === "bypass" || activeMode === "auto"
        ? "bypass"
        : activeMode === "accept-edits"
          ? "accept-edits"
          : "default";

  const choosePermission = (mode: string) => {
    if (mode === normalizedPermissionMode && !expertsOnly) return;
    const applyMode = () => onUpdateThreadPrefs({ expertsOnly: false, mode });
    if (mode !== "bypass") return applyMode();
    onRequestConfirm?.({
      title: "Give this thread full access?",
      focusCancel: true,
      body: "Allow all pending requests and run edits and commands without asking in this thread. New thread defaults stay unchanged.",
      confirmLabel: "Allow in this thread",
      onConfirm: applyMode,
    });
  };

  const thoughtLevelOptions = useMemo<CustomSelectOption[]>(() => {
    const levels = activeProviderStatus?.thoughtLevels ?? [];
    if (levels.length === 0) return [];
    return levels.map((lvl) => ({
      value: lvl.value,
      label: lvl.name,
      description: lvl.description,
      icon: <Brain className="w-3.5 h-3.5" />,
    }));
  }, [activeProviderStatus?.thoughtLevels]);

  const activeThoughtLabel = useMemo(() => {
    if (thoughtLevelOptions.length === 0) return undefined;
    const match = thoughtLevelOptions.find((o) => o.value === activeThought);
    return match?.label ?? activeThought ?? undefined;
  }, [thoughtLevelOptions, activeThought]);

  const compositeModelValue = `${currentProviderId}::${activeModel ?? ""}`;
  const modelOptions = useMemo<CustomSelectOption[]>(() => {
    const sources =
      providersList.length > 0
        ? providersList.filter((p) => p.models.length > 0)
        : providerStatus?.models.length
          ? [providerStatus]
          : [];
    const multipleProviders = sources.length > 1;
    const rawOpts: CustomSelectOption[] = [];
    for (const p of sources) {
      const badge = p.providerId === "codex" ? "Codex" : "AGY";
      for (const m of p.models) {
        rawOpts.push({
          value: `${p.providerId}::${m.value}`,
          label: m.name,
          searchText: `${p.providerName} ${m.description ?? ""}`,
          badge: !providerAvailable(p) ? `${badge} · Offline` : multipleProviders ? badge : undefined,
          icon: <Cpu className="w-3.5 h-3.5" />,
        });
      }
    }

    // Pin flagship Neon (Antigravity) and top Astra (Codex) right at the top
    const pinned: CustomSelectOption[] = [];
    const neonIdx = rawOpts.findIndex(
      (o) =>
        /^gemini[\s-]+neon$/i.test(o.label.trim()) ||
        (o.value.startsWith("antigravity::") &&
          /neon/i.test(o.value) &&
          !/orchestrator/i.test(o.label))
    );
    if (neonIdx !== -1) {
      pinned.push(rawOpts.splice(neonIdx, 1)[0]);
    }
    const astraIdx = rawOpts.findIndex(
      (o) =>
        o.value.startsWith("codex::") &&
        (/astra/i.test(o.label) || /astra/i.test(o.value))
    );
    if (astraIdx !== -1) {
      pinned.push(rawOpts.splice(astraIdx, 1)[0]);
    }
    if (pinned.length > 0 && rawOpts.length > 0) {
      pinned[pinned.length - 1] = {
        ...pinned[pinned.length - 1],
        dividerAfter: true,
      };
    }
    const options = [...pinned, ...rawOpts];
    if (!options.some((o) => o.value === compositeModelValue)) {
      options.unshift({
        label: selection.modelName,
        value: compositeModelValue,
        badge: selection.name,
        description: selection.issue ?? undefined,
      });
    }
    return options;
  }, [providersList, providerStatus, compositeModelValue, selection.modelName, selection.name, selection.issue]);

  const resolveAvailability = () => {
    if (selection.issue === "Model unavailable" && activeProviderStatus?.models.length) {
      setModelSelectOpenToken((n) => n + 1);
    } else {
      onOpenAntigravityModal();
    }
  };

  const filteredMentions = useMemo<MentionEntry[]>(() => {
    if (mentionQuery === null) return [];
    const includeForum =
      !mentionQuery ||
      "forum".includes(mentionQuery) ||
      "team forum".includes(mentionQuery) ||
      "debate".includes(mentionQuery);
    const forumEntry: MentionEntry[] = includeForum ? [{ kind: "forum" }] : [];
    const matchedExperts: MentionEntry[] = experts
      .filter(
        (e) =>
          e.slug.toLowerCase().includes(mentionQuery) ||
          e.name.toLowerCase().includes(mentionQuery) ||
          (e.triggers ?? []).some((t) => t.toLowerCase().startsWith(mentionQuery))
      )
      .slice(0, 6)
      .map((expert) => ({ kind: "expert", expert }));
    const matchedFiles: MentionEntry[] = mentionFiles.map((file) => ({ kind: "file", file }));
    return [...forumEntry, ...matchedExperts, ...matchedFiles];
  }, [mentionQuery, experts, mentionFiles]);

  const filteredSlashCommands = useMemo<SlashCommand[]>(() => {
    if (slashQuery === null) return [];
    const builtIns: SlashCommand[] = [
      {
        name: "btw",
        description: "Run a side command in a big live sidebar without interrupting chat (/btw <task>)",
      },
      {
        name: "forum",
        description: "Convene Team Forum experts to debate and align on a topic",
      },
      {
        name: "loop",
        description: "Repeat a task while the server runs (/loop every 5m for 2h check tests)",
      },
      {
        name: "plan",
        description: "Switch to read-only plan mode or draft a plan first",
      },
      {
        name: "review",
        description: "Review uncommitted workspace changes for bugs and security risks",
      },
      {
        name: "ship",
        description: "Run pre-deploy audit, expert Go/No-Go sign-off, build verification, and ship to production",
      },
      {
        name: "diff",
        description: "Open the Git Changes Workbench in the inspector",
      },
      {
        name: "effort",
        description: "Set reasoning effort (e.g. /effort low, /effort medium, /effort high)",
      },
      {
        name: "model",
        description: "Switch AI model by keyboard (e.g. /model gemini, /model claude, /model gpt)",
      },
      {
        name: "cost",
        description: "Show current thread token usage, cache-hit rate, and estimated spend",
      },
      {
        name: "rewind",
        description: "Open quick rewind & Git checkpoint picker (or double-tap Esc)",
      },
      {
        name: "handoff",
        description: "Continue from .bldy/HANDOFF.md or open the Summary inspector",
      },
      {
        name: "bg",
        description: "Run a prompt asynchronously as a background agent task",
      },
      {
        name: "subagent",
        description: "Run an autonomous parallel subagent in the Subagents sidebar tab",
      },
      {
        name: "schedule",
        description: "Schedule a recurring or one-shot automation task",
      },
      {
        name: "automations",
        description: "Open Automations & Background Tasks",
      },
      {
        name: "mcp",
        description: "Add or manage MCP servers (/mcp add <name> <url-or-command>)",
      },
      {
        name: "compact",
        description: "Summarize older turns and free context window (/compact [focus])",
      },
      {
        name: "export",
        description: "Export the current thread transcript as a Markdown (.md) file",
      },
      {
        name: "memory",
        description: "Open and edit Project Rules (AGENTS.md / CLAUDE.md) and global rules",
      },
      {
        name: "rules",
        description: "Alias for /memory: open Project Rules (AGENTS.md / CLAUDE.md)",
      },
      {
        name: "rename",
        description: "Rename the current thread inline (/rename <new title>)",
      },
      {
        name: "copy",
        description: "Copy the latest assistant response to clipboard",
      },
      {
        name: "init",
        description: "Scan this repository and generate an AGENTS.md instruction file",
      },
      {
        name: "worktree",
        description: "Start or attach an isolated Git worktree branch (/worktree [branch])",
      },
      {
        name: "shortcuts",
        description: "Open keyboard shortcuts reference (Cmd+?)",
      },
      {
        name: "clear",
        description: "Start a fresh thread in the current project",
      },
    ];
    const seenNames = new Set(builtIns.map((c) => c.name));
    const workspaceCmds: SlashCommand[] = [];
    for (const c of customCommands) {
      const lower = c.name.toLowerCase();
      if (seenNames.has(lower)) continue;
      seenNames.add(lower);
      workspaceCmds.push({
        name: c.name,
        description: `${c.description} (${c.source})`,
      });
    }
    const providerCmds = (activeProviderStatus?.commands ?? []).filter(
      (c) => !seenNames.has(c.name.toLowerCase())
    );
    const all = [...builtIns, ...workspaceCmds, ...providerCmds];
    if (!slashQuery) return all;
    return all.filter(
      (c) =>
        c.name.toLowerCase().includes(slashQuery) ||
        c.description.toLowerCase().includes(slashQuery)
    );
  }, [slashQuery, customCommands, activeProviderStatus?.commands]);

  // Context window meter computed from latest assistant turn usage (or fresh compacted estimate)
  const contextUsageInfo = useMemo(() => {
    let lastCompactedIdx = -1;
    let latestUsageIdx = -1;
    let latestUsage: Message["usage"] | null = null;
    let latestMsgProvider: string | null = thread?.providerId ?? activeProviderId ?? null;
    let latestMsgModel: string | null = thread?.model ?? activeModel ?? null;

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (
        m.contextSummary || (m.role === "assistant" &&
        m.content.trim().startsWith("### Compacted Conversation Context"))
      ) {
        lastCompactedIdx = i;
      }
      const u = m.usage;
      if (u && (u.totalTokens > 0 || u.inputTokens > 0)) {
        latestUsageIdx = i;
        latestUsage = u;
        latestMsgProvider = m.providerId ?? latestMsgProvider;
        latestMsgModel = m.model ?? latestMsgModel;
      }
    }

    if (!latestUsage && lastCompactedIdx === -1) return null;
    const limitTokens = getModelContextLimit(latestMsgModel);
    const norm = latestUsage
      ? normalizeTurnUsage(latestUsage, latestMsgProvider, latestMsgModel)
      : null;
    const isFreshlyCompacted =
      lastCompactedIdx >= 0 &&
      ((!thread?.providerSessionId && latestUsageIdx <= lastCompactedIdx + 2) || !norm);

    const usedTokens =
      isFreshlyCompacted || !norm
        ? Math.max(
            1,
            Math.round(
              messages.reduce((sum, m, index) => {
                if (index < lastCompactedIdx) return sum;
                if (m.contextSummary) return sum + m.contextSummary.content.length;
                const cLen = m.content?.length ?? 0;
                const tLen = (m.toolCalls ?? []).reduce(
                  (ts, tc) =>
                    ts + Math.min(2000, (tc.outputText?.length ?? 0) + (tc.title?.length ?? 0)),
                  0
                );
                return sum + cLen + tLen;
              }, 0) / 4
            )
          )
        : norm.totalTokens;

    const pct = Math.min(100, Math.round((usedTokens / limitTokens) * 100));
    const compactLabel =
      usedTokens >= 1_000_000
        ? `${(usedTokens / 1_000_000).toFixed(1)}M`
        : usedTokens >= 1_000
          ? `${Math.round(usedTokens / 1_000)}k`
          : `${usedTokens}`;
    const limitLabel =
      limitTokens >= 1_000_000
        ? `${(limitTokens / 1_000_000).toFixed(0)}M`
        : `${Math.round(limitTokens / 1_000)}k`;
    return {
      usedTokens,
      limitTokens,
      pct,
      compactLabel,
      limitLabel,
      isFreshlyCompacted,
      cachedReadTokens: isFreshlyCompacted || !norm ? 0 : norm.cachedReadTokens,
      outputTokens: isFreshlyCompacted || !norm ? 0 : norm.totalOutputTokens,
      cacheHitRatePct: isFreshlyCompacted || !norm ? 0 : norm.cacheHitRatePct,
      tone: pct >= 85 ? ("danger" as const) : pct >= 65 ? ("warning" as const) : ("normal" as const),
    };
  }, [
    messages,
    thread?.model,
    thread?.providerId,
    thread?.providerSessionId,
    activeModel,
    activeProviderId,
  ]);

  const find = useTranscriptFind(thread?.id, messages, threadSearchOpen, threadSearchQuery,
    threadSearchIdx, jumpToMessageRequest, feedScrollRef, isNearBottomRef);
  const activeThreadSearchMessageId = find.target;
  const closeFind = () => {
    setThreadSearchOpen(false);
    setThreadSearchQuery("");
    setThreadSearchIdx(0);
    find.closeLink();
    textareaRef.current?.focus({ preventScroll: true });
  };

  const isForumTriggerDraft = useMemo(
    () =>
      /(?<![A-Za-z0-9._-])@forum\b/i.test(input) || /^\s*\/forum\b/i.test(input),
    [input]
  );

  const filteredEmojis = useMemo<EmojiMatch[]>(() => {
    if (emojiQuery === null) return [];
    return searchEmojiShortcodes(emojiQuery, 8);
  }, [emojiQuery]);

  const handleUploadFiles = async (files: FileList | File[]) => {
    const fileArr = Array.from(files);
    if (fileArr.length === 0) return;

    const maxBytes = 25 * 1024 * 1024;
    const validFiles: File[] = [];
    const rejectedNames: string[] = [];
    for (const f of fileArr) {
      if (f.size > maxBytes) {
        rejectedNames.push(`${f.name} (> 25 MB)`);
      } else {
        validFiles.push(f);
      }
    }
    if (rejectedNames.length > 0) {
      setComposerError(`Skipped oversized file(s): ${rejectedNames.join(", ")}`);
    }
    if (validFiles.length === 0) return;

    const originKey = draftKeyRef.current;
    setUploadingCount((c) => c + 1);
    if (rejectedNames.length === 0) setComposerError(null);
    try {
      const uploadedAll: MessageAttachment[] = [];
      // Batch in chunks of 10 to respect server Multer file-count limits cleanly
      for (let i = 0; i < validFiles.length; i += 10) {
        const batch = validFiles.slice(i, i + 10);
        const res = await api.uploadAttachments(batch);
        uploadedAll.push(...res.attachments);
      }
      if (draftKeyRef.current === originKey) {
        setAttachments((prev) => [...prev, ...uploadedAll]);
      } else {
        const saved = draftsByKeyRef.current.get(originKey) ?? { text: "", attachments: [] };
        draftsByKeyRef.current.set(originKey, {
          ...saved,
          attachments: [...saved.attachments, ...uploadedAll],
        });
        saveDrafts(originKey, saved.text);
      }
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploadingCount((c) => Math.max(0, c - 1));
    }
  };

  // Close attach popover menu on outside click or Escape
  useEffect(() => {
    if (!attachMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setAttachMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [attachMenuOpen]);

  const handlePickFoldersForChat = async () => {
    if (pickingFolders) return;
    setAttachMenuOpen(false);
    setPickingFolders(true);
    setComposerError(null);
    const originKey = draftKeyRef.current;
    try {
      const picked = await api.pickNativeFolder(
        project?.path,
        "Choose folder(s) to add to chat"
      );
      const selectedPaths =
        picked.paths && picked.paths.length > 0
          ? picked.paths
          : picked.path
            ? [picked.path]
            : [];
      if (selectedPaths.length === 0) return;

      const res = await api.attachFolders(selectedPaths, project?.id);
      if (res.attachments.length === 0) return;
      const mergeFolders = (prev: MessageAttachment[]) => {
        const seenKeys = new Set(
          prev.map((a) => (a.kind === "folder" ? a.localPath || a.workspacePath || a.id : a.id))
        );
        const fresh = res.attachments.filter((a) => {
          const k = a.localPath || a.workspacePath || a.id;
          return !seenKeys.has(k);
        });
        return [...prev, ...fresh];
      };
      if (draftKeyRef.current === originKey) {
        setAttachments(mergeFolders);
        setTimeout(() => textareaRef.current?.focus(), 20);
      } else {
        const saved = draftsByKeyRef.current.get(originKey) ?? { text: "", attachments: [] };
        draftsByKeyRef.current.set(originKey, {
          ...saved,
          attachments: mergeFolders(saved.attachments),
        });
        saveDrafts(originKey, saved.text);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/unavailable on this os/i.test(msg)) {
        folderInputRef.current?.click();
      } else {
        setComposerError(msg);
      }
    } finally {
      setPickingFolders(false);
    }
  };

  const handleOpenProjectMentionPicker = () => {
    setAttachMenuOpen(false);
    const el = textareaRef.current;
    const cursor = el?.selectionStart ?? input.length;
    const before = input.slice(0, cursor);
    const after = input.slice(cursor);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const inserted = `${needsSpace ? " " : ""}@`;
    const nextVal = `${before}${inserted}${after}`;
    const nextPos = before.length + inserted.length;
    setInput(nextVal);
    syncComposerAutocomplete(nextVal, nextPos);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleDropDataTransfer = (dt: DataTransfer | null) => {
    if (!dt) return;
    const IGNORED_DROP_DIRS = new Set([
      ".git",
      "node_modules",
      "dist",
      "build",
      ".next",
      ".turbo",
      ".cache",
      "coverage",
      "__pycache__",
      ".venv",
    ]);
    const MAX_DROPPED_FILES = 24;
    const SENSITIVE_DROP_FILE_RE =
      /^(?:\.env(?:\..+)?|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|\.npmrc|\.netrc|\.pypirc|credentials\.json|service-account.*\.json|.*\.pem|.*\.key|.*\.p12|.*\.pfx|.*\.keystore)$/i;

    const collectDirectoryEntryFiles = async (
      entry: FileSystemEntry,
      prefix: string,
      out: File[],
      state: { capped: boolean }
    ): Promise<void> => {
      if (out.length >= MAX_DROPPED_FILES) {
        state.capped = true;
        return;
      }
      if (entry.isFile) {
        const fileEntry = entry as FileSystemFileEntry;
        const file = await new Promise<File | null>((resolve) => {
          fileEntry.file(
            (f) => resolve(f),
            () => resolve(null)
          );
        });
        if (!file || file.name === ".DS_Store" || SENSITIVE_DROP_FILE_RE.test(file.name)) return;
        const relName = prefix ? `${prefix}/${file.name}` : file.name;
        const labeled =
          relName !== file.name
            ? new File([file], relName, { type: file.type, lastModified: file.lastModified })
            : file;
        out.push(labeled);
        return;
      }
      if (entry.isDirectory) {
        if (IGNORED_DROP_DIRS.has(entry.name) || entry.name.startsWith(".")) return;
        const dirEntry = entry as FileSystemDirectoryEntry;
        const reader = dirEntry.createReader();
        const children: FileSystemEntry[] = [];
        while (true) {
          const batch = await new Promise<FileSystemEntry[]>((resolve) => {
            reader.readEntries(
              (entries) => resolve(entries),
              () => resolve([])
            );
          });
          if (batch.length === 0) break;
          children.push(...batch);
          if (children.length >= 200) break;
        }
        const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        for (const child of children) {
          if (out.length >= MAX_DROPPED_FILES) {
            state.capped = true;
            break;
          }
          await collectDirectoryEntryFiles(child, nextPrefix, out, state);
        }
      }
    };

    const rawFiles: File[] = [];
    const dirEntries: FileSystemEntry[] = [];
    if (dt.items && dt.items.length > 0) {
      for (const item of Array.from(dt.items)) {
        if (item.kind !== "file") continue;
        const entry =
          typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
        if (entry && entry.isDirectory) {
          dirEntries.push(entry);
          continue;
        }
        const f = item.getAsFile();
        if (f) rawFiles.push(f);
      }
    } else if (dt.files?.length) {
      rawFiles.push(...Array.from(dt.files));
    }

    if (dirEntries.length === 0) {
      if (rawFiles.length > 0) void handleUploadFiles(rawFiles);
      return;
    }

    void (async () => {
      const collected = [...rawFiles];
      const state = { capped: false };
      for (const dirEntry of dirEntries) {
        await collectDirectoryEntryFiles(dirEntry, "", collected, state);
      }
      if (collected.length > 0) {
        await handleUploadFiles(collected);
      }
      if (state.capped) {
        onNotify?.(
          "info",
          `Attached the first ${MAX_DROPPED_FILES} files from the dropped folder. Use Paperclip -> Add folder(s) for larger local folders.`
        );
      } else if (collected.length === 0) {
        setComposerError(
          "Dropped folder had no readable files. Use Paperclip -> Add folder(s) to attach a local folder directly."
        );
      }
    })();
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const entry =
          typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
        if (entry && entry.isDirectory) continue;
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length === 0) return;

    // On macOS, copying spreadsheet cells or rich docs attaches both multiline/tabbed plain text AND a preview image;
    // Finder file copies put filenames (with or without hidden extensions) or POSIX paths in text/plain.
    const plainText = (e.clipboardData.getData("text/plain") ?? "").trim();
    const pastedNames = new Set<string>();
    for (const f of pastedFiles) {
      const lower = f.name.trim().toLowerCase();
      pastedNames.add(lower);
      const dotIdx = lower.lastIndexOf(".");
      if (dotIdx > 0) pastedNames.add(lower.slice(0, dotIdx));
    }
    const plainLines = plainText
      ? plainText
          .split(/\r?\n/)
          .map((l) => l.trim().toLowerCase())
          .filter(Boolean)
      : [];
    const plainMatchesFilenames =
      plainLines.length > 0 &&
      plainLines.every((line) => {
        if (pastedNames.has(line)) return true;
        const base = line.split(/[\\/]/).pop() ?? line;
        return pastedNames.has(base);
      });
    const looksLikeRichTextCopy =
      plainText.length > 0 &&
      !plainMatchesFilenames &&
      (plainText.includes("\n") ||
        plainText.includes("\t") ||
        !pastedFiles.some(
          (f) => f.type.startsWith("image/") && plainText.length < 80
        ));
    if (looksLikeRichTextCopy) {
      return;
    }

    e.preventDefault();
    void handleUploadFiles(pastedFiles);
  };

  const formatMicError = (err: unknown): string => {
    const name = err instanceof DOMException ? err.name : (err as { name?: string })?.name ?? "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return "Microphone permission was denied. Enable Microphone access for your browser in System Settings > Privacy & Security > Microphone.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No microphone was found. Connect an audio input device and try again.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "Microphone is busy or could not be opened. Check if another app has exclusive mic access.";
    }
    return err instanceof Error
      ? err.message
      : "Could not access microphone. Check macOS and browser mic permissions.";
  };

  const resetWaveformBars = () => {
    for (const el of waveformBarRefs.current) {
      if (el) el.style.transform = "scaleY(0.2)";
    }
  };

  const startVoiceRecording = async () => {
    if (talk.active.current || startingVoiceRef.current || isRecording || isTranscribing) return;
    startingVoiceRef.current = true;
    recordingOriginKeyRef.current = draftKeyRef.current;
    setComposerError(null);
    setHasRetryableVoice(false);
    setLiveTranscript("");
    setMicLooksSilent(false);
    lastPartialSamplesRef.current = 0;
    try {
      const voicePrefs = loadVoiceInputPrefs();
      const preferredDeviceId = await resolvePreferredMicDeviceId(voicePrefs);
      if (!startingVoiceRef.current) return;
      recorderRef.current?.cancel();
      const recorder = new LocalVoiceRecorder();
      recorderRef.current = recorder;
      await recorder.start(
        (bars) => {
          // Direct GPU-composited DOM updates: zero React re-renders of ChatCanvas while recording
          for (let i = 0; i < bars.length; i++) {
            const el = waveformBarRefs.current[i];
            if (el) {
              el.style.transform = `scaleY(${Math.max(0.18, Math.min(1, bars[i])).toFixed(3)})`;
            }
          }
        },
        {
          deviceId: preferredDeviceId,
          echoCancellation: voicePrefs.echoCancellation,
          noiseSuppression: voicePrefs.noiseSuppression,
          autoGainControl: voicePrefs.autoGainControl,
          onDeviceEnded: () => {
            partialAbortRef.current?.abort();
            setIsRecording(false);
            const activeRec = recorderRef.current;
            recorderRef.current = null;
            resetWaveformBars();
            if (activeRec) {
              void activeRec
                .stopAndGetPcm16k()
                .then((pcm) => {
                  if (pcm.length >= 1600) {
                    lastVoicePcmRef.current = pcm;
                    setHasRetryableVoice(true);
                    setComposerError(
                      "Microphone disconnected during recording. Click Retry transcription to keep what was captured."
                    );
                  } else {
                    setComposerError("Microphone disconnected during recording.");
                  }
                })
                .catch(() => {
                  setComposerError("Microphone disconnected during recording.");
                });
            } else {
              setComposerError("Microphone disconnected during recording.");
            }
          },
        }
      );
      if (recorderRef.current === recorder && recorder.isRecording()) {
        setIsRecording(true);
      } else {
        // Release hardware mic stream cleanly if user cancelled while getUserMedia was resolving
        recorder.cancel();
      }
    } catch (err) {
      recorderRef.current = null;
      setComposerError(formatMicError(err));
    } finally {
      startingVoiceRef.current = false;
    }
  };

  const cancelVoiceRecording = () => {
    startingVoiceRef.current = false;
    partialAbortRef.current?.abort();
    partialAbortRef.current = null;
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setIsRecording(false);
    setLiveTranscript("");
    setMicLooksSilent(false);
    resetWaveformBars();
  };

  const cancelVoiceTranscription = () => {
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
  };

  const runVoiceTranscription = async (pcm: Float32Array, originKey: string) => {
    setIsTranscribing(true);
    setComposerError(null);
    const ac = new AbortController();
    transcribeAbortRef.current = ac;
    try {
      const res = await api.transcribePcm16k(pcm, ac.signal);
      if (res.text) {
        lastVoicePcmRef.current = null;
        setHasRetryableVoice(false);
        if (draftKeyRef.current === originKey) {
          const el = textareaRef.current;
          const selStart = el?.selectionStart ?? null;
          const selEnd = el?.selectionEnd ?? null;
          let nextCaret = res.text.length;
          setInput((prev) => {
            const start = selStart !== null ? Math.min(selStart, prev.length) : prev.length;
            const end = selEnd !== null ? Math.min(Math.max(selEnd, start), prev.length) : start;
            const before = prev.slice(0, start);
            const after = prev.slice(end);
            const needsLeadingSpace = before.length > 0 && !/[\s\n]$/.test(before);
            const needsTrailingSpace = after.length > 0 && !/^[\s\n]/.test(after);
            const inserted = `${needsLeadingSpace ? " " : ""}${res.text}${needsTrailingSpace ? " " : ""}`;
            nextCaret = before.length + inserted.length;
            return `${before}${inserted}${after}`;
          });
          setTimeout(() => {
            const box = textareaRef.current;
            if (box) {
              box.focus();
              box.setSelectionRange(nextCaret, nextCaret);
            }
          }, 20);
        } else {
          const saved = draftsByKeyRef.current.get(originKey) ?? { text: "", attachments: [] };
          const needsSpace = saved.text.length > 0 && !/[\s\n]$/.test(saved.text);
          draftsByKeyRef.current.set(originKey, {
            ...saved,
            text: saved.text ? `${saved.text}${needsSpace ? " " : ""}${res.text}` : res.text,
          });
        }
      } else {
        lastVoicePcmRef.current = pcm;
        setHasRetryableVoice(true);
        setComposerError(
          "No clear speech detected. Check your microphone in Settings or click Retry transcription."
        );
      }
    } catch (err) {
      if (ac.signal.aborted) {
        // Intentional cancel: keep captured audio retryable without flashing a red error alert
        lastVoicePcmRef.current = pcm;
        setHasRetryableVoice(true);
      } else {
        lastVoicePcmRef.current = pcm;
        setHasRetryableVoice(true);
        setComposerError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (transcribeAbortRef.current === ac) {
        transcribeAbortRef.current = null;
      }
      setIsTranscribing(false);
      setLiveTranscript("");
      resetWaveformBars();
    }
  };

  const finishVoiceRecording = async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    const originKey =
      recordingOriginKeyRef.current !== "__none__"
        ? recordingOriginKeyRef.current
        : draftKeyRef.current;
    partialAbortRef.current?.abort();
    partialAbortRef.current = null;
    setIsRecording(false);
    setComposerError(null);
    try {
      const pcm = await recorder.stopAndGetPcm16k();
      recorderRef.current = null;
      if (pcm.length < 2400) {
        setLiveTranscript("");
        setComposerError("Recording was too short. Speak naturally, then click Done.");
        return;
      }
      await runVoiceTranscription(pcm, originKey);
    } catch (err) {
      recorderRef.current = null;
      setLiveTranscript("");
      setComposerError(err instanceof Error ? err.message : String(err));
    }
  };
  finishVoiceRef.current = finishVoiceRecording;

  const voiceShortcutRef = useRef<() => void>(() => {});
  voiceShortcutRef.current = () => {
    if (isRecording) void finishVoiceRecording();
    else if (!isTranscribing) void startVoiceRecording();
  };
  const cancelVoiceRef = useRef<() => void>(() => {});
  cancelVoiceRef.current = cancelVoiceRecording;
  const isRecordingRef = useRef(false);
  isRecordingRef.current = isRecording;

  const stopThreadRef = useRef<() => void>(onStopThread);
  stopThreadRef.current = onStopThread;
  const threadRunningRef = useRef<boolean>(false);
  threadRunningRef.current = Boolean(thread?.isRunning);
  const rightSidebarOpenRef = useRef<boolean>(rightSidebarOpen);
  rightSidebarOpenRef.current = rightSidebarOpen;
  const threadSearchOpenRef = useRef(threadSearchOpen);
  threadSearchOpenRef.current = threadSearchOpen;
  const threadSearchMatchesLenRef = useRef(find.total);
  threadSearchMatchesLenRef.current = find.total;
  const composerPopoverOpenRef = useRef(false);
  composerPopoverOpenRef.current =
    slashQuery !== null || mentionQuery !== null || emojiQuery !== null || attachMenuOpen;

  // Global voice shortcuts, Cmd+F/Cmd+G in-thread search, and Escape to stop active run
  useEffect(() => {
    if (!project) return;
    const isCanvasVisible = () =>
      Boolean(textareaRef.current && textareaRef.current.offsetParent !== null);
    const openFindInThread = () => {
      if (!isCanvasVisible()) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (!threadSearchOpenRef.current) {
        setThreadSearchOpen(true);
        setThreadSearchIdx(0);
      }
      setTimeout(() => {
        threadSearchInputRef.current?.focus();
        threadSearchInputRef.current?.select();
      }, 20);
    };
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (talk.active.current && e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        talk.end();
        return;
      }
      if (!isCanvasVisible()) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === "f" || e.code === "KeyF")) {
        if (!document.querySelector('[role="dialog"][aria-modal="true"]')) {
          e.preventDefault();
          openFindInThread();
          return;
        }
      }
      if (
        mod &&
        !e.altKey &&
        threadSearchOpenRef.current &&
        threadSearchMatchesLenRef.current > 0 &&
        (e.key.toLowerCase() === "g" || e.code === "KeyG") &&
        !document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        e.preventDefault();
        const len = threadSearchMatchesLenRef.current;
        setThreadSearchIdx((i) => (e.shiftKey ? (i - 1 + len) % len : (i + 1) % len));
        return;
      }
      if (isRecordingRef.current) {
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          cancelVoiceRef.current();
          return;
        }
        if (
          e.key === "Enter" &&
          !e.repeat &&
          !e.shiftKey &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey
        ) {
          const focused = document.activeElement as HTMLElement | null;
          if (focused && (focused.tagName === "BUTTON" || focused.tagName === "A")) {
            return;
          }
          e.preventDefault();
          void finishVoiceRef.current();
          return;
        }
      }
      // Escape closes Find in Thread first if open, otherwise stops an actively streaming thread when no modal/popover/editor owns Escape
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !isRecordingRef.current
      ) {
        if (
          document.querySelector('[role="dialog"][aria-modal="true"]') ||
          document.querySelector('[role="listbox"]') ||
          document.querySelector('[role="menu"]') ||
          composerPopoverOpenRef.current ||
          (rightSidebarOpenRef.current && window.innerWidth < 1024)
        ) {
          return;
        }
        const activeEl = document.activeElement as HTMLElement | null;
        const inOtherInput =
          activeEl &&
          activeEl !== textareaRef.current &&
          activeEl !== threadSearchInputRef.current &&
          (activeEl.tagName === "INPUT" ||
            activeEl.tagName === "TEXTAREA" ||
            activeEl.isContentEditable);
        if (inOtherInput) {
          return;
        }
        if (threadSearchOpenRef.current) {
          e.preventDefault();
          setThreadSearchOpen(false);
          setThreadSearchQuery("");
          textareaRef.current?.focus();
          return;
        }
        if (threadRunningRef.current) {
          e.preventDefault();
          stopThreadRef.current();
          return;
        }
        if (costSummaryCardRef.current) {
          e.preventDefault();
          setCostSummaryCard(null);
          return;
        }
        if (quickShellRunRef.current) {
          e.preventDefault();
          setQuickShellRun(null);
          return;
        }
        // Double-Escape on idle empty composer opens the quick rewind / checkpoint picker
        if (e.repeat) return;
        const escActiveEl = document.activeElement as HTMLElement | null;
        const insideOtherInput =
          escActiveEl &&
          escActiveEl !== textareaRef.current &&
          (escActiveEl.tagName === "INPUT" ||
            escActiveEl.tagName === "TEXTAREA" ||
            escActiveEl.isContentEditable);
        if (
          !insideOtherInput &&
          !textareaRef.current?.value.trim() &&
          rewindCandidatesRef.current.length > 0
        ) {
          const now = Date.now();
          if (now - lastEscTimeRef.current <= 650) {
            lastEscTimeRef.current = 0;
            setQuickRewindIdx(0);
            setQuickRewindOpen(true);
            e.preventDefault();
            return;
          }
          lastEscTimeRef.current = now;
        }
      }
      const isAltSpace = e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === "Space";
      const isModShiftM =
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        (e.key.toLowerCase() === "m" || e.code === "KeyM");
      if (!isAltSpace && !isModShiftM) return;
      if (e.repeat) return;
      // Only trigger when ChatCanvas composer is currently visible and no modal/other input owns focus
      if (!textareaRef.current || textareaRef.current.offsetParent === null) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        activeEl !== textareaRef.current &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      voiceShortcutRef.current();
    };
    const onOpenModelPicker = () => {
      if (!isCanvasVisible()) return;
      setModelSelectOpenToken((n) => n + 1);
    };
    const onOpenRewind = () => {
      if (!isCanvasVisible()) return;
      if (rewindCandidatesRef.current.length === 0) {
        onNotifyRef.current?.("info", "No user turns to rewind in this thread yet.");
      } else {
        setQuickRewindIdx(0);
        setQuickRewindOpen(true);
      }
    };
    const onShowCost = () => {
      if (!isCanvasVisible()) return;
      showCostSummaryRef.current();
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    window.addEventListener("bldy:find-in-thread", openFindInThread);
    window.addEventListener("bldy:open-model-picker", onOpenModelPicker);
    window.addEventListener("bldy:open-rewind", onOpenRewind);
    window.addEventListener("bldy:show-cost", onShowCost);
    return () => {
      window.removeEventListener("keydown", onGlobalKeyDown);
      window.removeEventListener("bldy:find-in-thread", openFindInThread);
      window.removeEventListener("bldy:open-model-picker", onOpenModelPicker);
      window.removeEventListener("bldy:open-rewind", onOpenRewind);
      window.removeEventListener("bldy:show-cost", onShowCost);
    };
  }, [project?.id]);

  const syncComposerAutocomplete = (val: string, rawCursor: number) => {
    const before = val.slice(0, rawCursor);

    // Check /slash command at start of input
    const slashMatch = before.match(/^\/([a-z0-9_-]*)$/i);
    if (slashMatch) {
      setSlashQuery(slashMatch[1].toLowerCase());
      setSlashIdx(0);
      setMentionQuery(null);
      setEmojiQuery(null);
      return;
    }
    setSlashQuery(null);

    // Check @expert or @file mention (supports brackets, parens, plus signs in Next.js/SvelteKit routes)
    const m = before.match(/(?:^|\s)@([a-z0-9_./[\]()+-]*)$/i);
    if (m) {
      setMentionQuery(m[1].toLowerCase());
      setMentionIdx(0);
      setEmojiQuery(null);
      return;
    }
    setMentionQuery(null);

    // Check :emoji shortcode query (e.g. :lo -> 😂)
    const emojiMatch = matchEmojiAutocomplete(before);
    if (emojiMatch) {
      setEmojiQuery(emojiMatch.query);
      setEmojiIdx(0);
    } else {
      setEmojiQuery(null);
    }
  };

  const handleInputChange = (val: string) => {
    promptHistoryIdxRef.current = null;
    const rawCursor = textareaRef.current?.selectionStart ?? val.length;

    // Immediately convert completed :shortcode: (e.g. :lol: -> 😂) outside code blocks
    const autoReplaced = tryAutoReplaceCompletedShortcode(val, rawCursor);
    if (autoReplaced) {
      setInput(autoReplaced.nextValue);
      setEmojiQuery(null);
      setMentionQuery(null);
      setSlashQuery(null);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.setSelectionRange(autoReplaced.nextCursor, autoReplaced.nextCursor);
        }
      });
      return;
    }

    setInput(val);
    syncComposerAutocomplete(val, rawCursor);
  };

  const selectEmoji = (entry?: EmojiMatch) => {
    if (!entry) return;
    const cursor = textareaRef.current?.selectionStart ?? input.length;
    const before = input.slice(0, cursor);
    const after = input.slice(cursor);
    const match = matchEmojiAutocomplete(before);
    if (!match) return;

    const replaced = `${before.slice(0, match.startIndex)}${entry.emoji} `;
    setInput(replaced + after);
    setEmojiQuery(null);
    const nextPos = replaced.length;
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const selectMention = (entry?: MentionEntry) => {
    if (!entry) return;
    const cursor = textareaRef.current?.selectionStart ?? input.length;
    const before = input.slice(0, cursor);
    const after = input.slice(cursor);

    let replaced: string;
    if (entry.kind === "forum") {
      replaced = before.replace(/@([a-z0-9_./[\]()+-]*)$/i, "@forum ");
      setInput(replaced + after);
    } else if (entry.kind === "expert") {
      replaced = before.replace(/@([a-z0-9_./[\]()+-]*)$/i, `@${entry.expert.slug} `);
      setInput(replaced + after);
    } else {
      const isFolder = entry.file.kind === "folder";
      const displayRef = isFolder ? `${entry.file.relativePath}/` : entry.file.relativePath;
      replaced = before.replace(/@([a-z0-9_./[\]()+-]*)$/i, `${displayRef} `);
      setInput(replaced + after);
      setAttachments((prev) => {
        if (prev.some((a) => a.workspacePath === entry.file.relativePath)) return prev;
        return [
          ...prev,
          {
            id: `${isFolder ? "wsdir" : "ws"}-${entry.file.relativePath}`,
            kind: isFolder ? "folder" : "file",
            name: entry.file.name,
            mimeType: isFolder ? "inode/directory" : "text/plain",
            sizeBytes: entry.file.size,
            url: "",
            workspacePath: entry.file.relativePath,
          },
        ];
      });
    }
    setMentionQuery(null);
    const nextPos = replaced.length;
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const selectSlashCommand = (cmd?: SlashCommand) => {
    if (!cmd) return;
    setInput(`/${cmd.name} `);
    setSlashQuery(null);
    textareaRef.current?.focus();
  };

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const expertsRef = useRef(experts);
  expertsRef.current = experts;
  const onRewindMessageRef = useRef(onRewindMessage);
  onRewindMessageRef.current = onRewindMessage;
  const onRequestConfirmRef = useRef(onRequestConfirm);
  onRequestConfirmRef.current = onRequestConfirm;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const handleSubmitRef = useRef<(overrideContent?: string) => Promise<boolean>>(async () => false);

  const handleMessageRewindToComposer = useCallback(
    async (
      messageId: string,
      opts?: { restoreFiles?: boolean; filesOnly?: boolean }
    ) => {
      const list = messagesRef.current;
      const msgIdx = list.findIndex((m) => m.id === messageId);
      const laterCount = msgIdx >= 0 ? list.length - 1 - msgIdx : 0;

      if (opts?.filesOnly) {
        const performFilesOnly = async () => {
          try {
            await onRewindMessageRef.current(messageId, "files_only", undefined, true);
          } catch (err) {
            onNotifyRef.current?.(
              "error",
              err instanceof Error ? err.message : "Could not restore Git checkpoint."
            );
          }
        };
        await performFilesOnly();
        return;
      }

      const restoreFiles = Boolean(opts?.restoreFiles);
      const performRewind = async () => {
        try {
          const res = await onRewindMessageRef.current(
            messageId,
            "composer",
            undefined,
            restoreFiles
          );
          if (res) {
            setInput(res.restoredContent);
            setAttachments(res.restoredAttachments);
            setExpectedFiles([]);
            setTimeout(() => textareaRef.current?.focus(), 20);
          }
        } catch (err) {
          onNotifyRef.current?.(
            "error",
            err instanceof Error ? err.message : "Could not rewind thread."
          );
        }
      };
      if (laterCount > 0 && !restoreFiles && onRequestConfirmRef.current) {
        onRequestConfirmRef.current({
          title: "Rewind conversation to here?",
          body: `This will delete ${laterCount} later ${laterCount === 1 ? "message" : "messages"} from this thread and move this prompt back to the composer. Use Branch instead if you want to keep both paths.`,
          confirmLabel: "Rewind",
          destructive: true,
          onConfirm: performRewind,
        });
        return;
      }
      await performRewind();
    },
    []
  );

  const handleMessageEditAndResend = useCallback(
    async (messageId: string, newContent: string): Promise<boolean> => {
      const list = messagesRef.current;
      const msgIdx = list.findIndex((m) => m.id === messageId);
      const laterCount = msgIdx >= 0 ? list.length - 1 - msgIdx : 0;
      if (laterCount > 0 && onRequestConfirmRef.current) {
        return new Promise<boolean>((resolve, reject) => {
          onRequestConfirmRef.current?.({
            title: "Edit and rewind later turns?",
            body: `Resending this edited prompt will remove ${laterCount} later ${laterCount === 1 ? "message" : "messages"} and clear any queued commands in this thread.`,
            confirmLabel: "Save and resend",
            destructive: true,
            onConfirm: async () => {
              try {
                await onRewindMessageRef.current(messageId, "edit", newContent);
                resolve(true);
              } catch (err) {
                reject(err);
              }
            },
            onCancel: () => resolve(false),
          });
        });
      }
      await onRewindMessageRef.current(messageId, "edit", newContent);
      return true;
    },
    []
  );

  const handleMessageRequestUatVideo = useCallback(
    (messageId: string) => {
      if (onStartBackgroundQaUat) {
        void onStartBackgroundQaUat(messageId);
        return;
      }
      const hasQaExpert = expertsRef.current.some((e) => e.slug === "testing-qa");
      const prefix = hasQaExpert ? "@testing-qa " : "";
      setInput(
        `${prefix}Record a narrated UAT validation video demonstrating and verifying what we just built.`
      );
      textareaRef.current?.focus();
    },
    [onStartBackgroundQaUat]
  );

  const handleMessageDraftPrompt = useCallback((promptText: string) => {
    setInput(promptText);
    textareaRef.current?.focus();
  }, []);

  const handleMessageSubmitQuestionAnswers = useCallback(
    (formattedReply: string) => handleSubmitRef.current(formattedReply),
    []
  );

  const handleOpenQuestionDock = useCallback(() => {
    setQuestionDockCollapsed(false);
  }, []);

  const runQuickLocalShell = async (shellCmd: string): Promise<boolean> => {
    const cleanCmd = shellCmd.trim();
    if (!cleanCmd || !project) return false;
    const targetCwd = thread?.worktreePath || project.path;
    const cwdLabel = thread?.worktreeBranch
      ? `wt:${thread.worktreeBranch}`
      : project.name;
    try {
      const { runId } = await api.runTerminalCommand(project.id, cleanCmd, targetCwd);
      onStartTerminalRun?.(runId, cleanCmd);
      setQuickShellRun({ runId, command: cleanCmd, cwdLabel });
      setGlobalPromptHistory(pushGlobalPromptHistory(`!${cleanCmd}`));
      setInput("");
      setComposerError(null);
      return true;
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : "Could not run local shell command.");
      return false;
    }
  };

  const handleSubmit = async (
    overrideContent?: string,
    submitOpts?: { immediate?: boolean; created?: (scope: string) => void; accepted?: (id?: string) => void }
  ): Promise<boolean> => {
    const rawText = overrideContent ?? input;
    const trimmed = overrideContent ? rawText.trim() : replaceEmojiShortcodesInText(rawText.trim());
    if (!overrideContent && missingFiles.length) return false;
    const pendingAtts = overrideContent ? [] : attachments;
    if ((!trimmed && pendingAtts.length === 0) || sending || uploadingFiles) return false;

    // `!command` quick local shell mode (runs directly in workspace/worktree without burning an LLM turn)
    if (!overrideContent && trimmed.startsWith("!") && trimmed.length > 1 && pendingAtts.length === 0) {
      const shellCmd = trimmed.slice(1).trim();
      if (shellCmd) {
        return await runQuickLocalShell(shellCmd);
      }
    }

    // Built-in client-side utility slash commands (work across all providers, even if attachments are staged)
    if (!overrideContent) {
      if (/^\/clear$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        onNewThread?.();
        return true;
      }
      if (/^\/diff$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        onOpenInspectorTab?.("changes");
        return true;
      }
      if (/^\/handoff$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        if (onOpenHandoffModal) {
          onOpenHandoffModal();
        } else {
          onOpenInspectorTab?.("summary");
          onNotify?.("info", "Opened Summary & .bldy/HANDOFF.md in the inspector.");
        }
        return true;
      }
      const effortMatch = trimmed.match(/^\/effort(?:\s+([\s\S]*))?$/i);
      if (effortMatch) {
        const requested = (effortMatch[1] ?? "").trim().toLowerCase();
        const compactReq = requested.replace(/[\s_-]+/g, "");
        const fallbackLevels = [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
        ];
        const levels =
          activeProviderStatus?.thoughtLevels && activeProviderStatus.thoughtLevels.length > 0
            ? activeProviderStatus.thoughtLevels
            : fallbackLevels;
        const matched = requested
          ? levels.find((l) => {
              const v = l.value.toLowerCase();
              const n = l.name.toLowerCase();
              return (
                v === requested ||
                n === requested ||
                n.replace(/[\s_-]+/g, "") === compactReq ||
                (compactReq.length >= 3 && (n.startsWith(requested) || v.startsWith(requested)))
              );
            })
          : undefined;
        if (matched) {
          onUpdateThreadPrefs({ thoughtLevel: matched.value });
          setInput("");
          setSlashQuery(null);
          setComposerError(null);
          onNotify?.("success", `Reasoning effort set to ${matched.name}.`);
          return true;
        }
        if (!requested) {
          setInput("");
          setSlashQuery(null);
          setComposerError(null);
          setModelSelectOpenToken((n) => n + 1);
          return true;
        }
        const optionsLabel = levels.map((l) => l.name || l.value).join(", ");
        setComposerError(`Choose a reasoning effort level: ${optionsLabel}`);
        return false;
      }
      if (/^\/shortcuts$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        window.dispatchEvent(new CustomEvent("bldy:open-shortcuts"));
        return true;
      }
      if (/^\/rewind$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        if (rewindCandidateMessages.length === 0) {
          onNotify?.("info", "No user turns to rewind in this thread yet.");
        } else {
          setQuickRewindIdx(0);
          setQuickRewindOpen(true);
        }
        return true;
      }
      if (/^\/cost$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        showCostSummaryRef.current();
        return true;
      }
      const modelMatch = trimmed.match(/^\/model(?:\s+([\s\S]*))?$/i);
      if (modelMatch) {
        const reqModel = (modelMatch[1] ?? "").trim().toLowerCase();
        if (!reqModel) {
          setInput("");
          setSlashQuery(null);
          setComposerError(null);
          setModelSelectOpenToken((n) => n + 1);
          return true;
        }
        const catalog = (providersList.length > 0 ? providersList : providerStatus ? [providerStatus] : []).flatMap((p) =>
          (p.models ?? []).map((m) => ({
            providerId: p.providerId,
            providerName: p.providerName,
            authenticated: providerAvailable(p),
            value: m.value,
            name: m.name,
            defaultThoughtLevel: p.defaultThoughtLevel ?? null,
          }))
        );
        const authedCatalog = catalog.filter((m) => m.authenticated);
        const matchIn = (list: typeof catalog) =>
          list.find((m) => m.value.toLowerCase() === reqModel || m.name.toLowerCase() === reqModel) ??
          list.find((m) => m.name.toLowerCase().startsWith(reqModel) || m.value.toLowerCase().startsWith(reqModel)) ??
          list.find((m) => m.name.toLowerCase().includes(reqModel) || m.value.toLowerCase().includes(reqModel));
        const found = matchIn(authedCatalog);
        if (found) {
          onUpdateThreadPrefs({
            providerId: found.providerId,
            model: found.value,
            ...(found.providerId !== currentProviderId && { thoughtLevel: found.defaultThoughtLevel }),
          });
          setInput("");
          setSlashQuery(null);
          setComposerError(null);
          onNotify?.("success", `Switched model to ${found.name} (${found.providerName}).`);
          return true;
        }
        const unauthedMatch = matchIn(catalog.filter((m) => !m.authenticated));
        if (unauthedMatch) {
          setComposerError(
            `${unauthedMatch.name} (${unauthedMatch.providerName}) is not signed in yet. Connect ${unauthedMatch.providerName} in Settings -> Providers.`
          );
          return false;
        }
        const sample = authedCatalog
          .slice(0, 6)
          .map((m) => m.name)
          .join(", ");
        setComposerError(
          sample
            ? `Model not found. Try /model <name>, e.g.: ${sample}`
            : "No signed-in models available yet."
        );
        return false;
      }
      if (/^\/automations$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        onOpenAutomations?.();
        return true;
      }
      const scheduleMatch = trimmed.match(/^\/schedule(?:\s+([\s\S]*))?$/i);
      if (scheduleMatch) {
        const prefillPrompt = (scheduleMatch[1] ?? "").trim();
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        onOpenAutomationEditor?.("schedule", prefillPrompt || undefined);
        return true;
      }
      const bgMatch = trimmed.match(/^\/bg(?:\s+([\s\S]*))?$/i);
      if (selection.issue && (/^\/(?:btw|bg|subagent)\s+\S/i.test(trimmed) ||
          (/^\/btw$/i.test(trimmed) && pendingAtts.length))) {
        resolveAvailability();
        return false;
      }
      if (bgMatch) {
        const bgPrompt = (bgMatch[1] ?? "").trim();
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        if (bgPrompt && onLaunchBackgroundPrompt) {
          void onLaunchBackgroundPrompt(bgPrompt);
        } else {
          onOpenAutomationEditor?.("background", undefined);
        }
        return true;
      }
      const btwMatch = trimmed.match(/^\/btw(?:\s+([\s\S]*))?$/i);
      if (btwMatch) {
        const btwPrompt = (btwMatch[1] ?? "").trim();
        const stagedAtts = [...pendingAtts];
        setInput("");
        setAttachments([]);
        setExpectedFiles([]);
        setSlashQuery(null);
        setComposerError(null);
        if (onRunBtw) {
          void onRunBtw(btwPrompt, stagedAtts);
        }
        return true;
      }
      const subagentMatch = trimmed.match(/^\/subagent(?:\s+([\s\S]*))?$/i);
      if (subagentMatch) {
        const subPrompt = (subagentMatch[1] ?? "").trim();
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        if (subPrompt && onQuickSpawnSubagent) {
          void onQuickSpawnSubagent(subPrompt);
        } else {
          onOpenSpawnSubagent?.(subPrompt || undefined);
        }
        return true;
      }
      const mcpMatch = trimmed.match(/^\/mcp(?:\s+([\s\S]*))?$/i);
      if (mcpMatch) {
        const rest = (mcpMatch[1] ?? "").trim();
        setSlashQuery(null);
        setComposerError(null);
        if (!rest || /^list$/i.test(rest) || /^settings$/i.test(rest)) {
          setInput("");
          onOpenMcpSettings?.();
          return true;
        }
        const removeMatch = rest.match(/^(?:remove|rm|delete|del)\s+(\S+)$/i);
        if (removeMatch) {
          const targetName = removeMatch[1];
          setInput("");
          try {
            await api.deleteMcpServer(targetName, project?.id ?? null);
            onNotify?.("info", `Removed MCP server "${targetName}".`);
          } catch (err) {
            onNotify?.(
              "error",
              err instanceof Error ? err.message : `Could not remove MCP server "${targetName}".`
            );
          }
          return true;
        }
        try {
          const imported = await api.importMcpServers({
            text: trimmed,
            scope: "global",
            projectId: project?.id ?? null,
          });
          setInput("");
          const names = imported.servers.map((s) => s.name).join(", ");
          const synced = Array.from(
            new Set(imported.servers.flatMap((s) => s.syncedProviders))
          );
          onNotify?.(
            "success",
            `Connected MCP ${imported.servers.length === 1 ? "server" : "servers"}: ${names}${
              synced.length > 0 ? ` (${synced.join(", ")})` : ""
            }.`
          );
          return true;
        } catch (err) {
          setComposerError(
            err instanceof Error
              ? err.message
              : "Usage: /mcp add <name> <url-or-command> [args...] or /mcp"
          );
          return false;
        }
      }
      if (/^\/plan$/i.test(trimmed)) {
        onUpdateThreadPrefs({ expertsOnly: false, mode: "plan" });
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        onNotify?.("info", "Switched to Read-only plan mode.");
        return true;
      }
      const compactMatch = trimmed.match(/^\/compact(?:\s+([\s\S]*))?$/i);
      if (compactMatch) {
        const focus = (compactMatch[1] ?? "").trim();
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        if (onCompactThread) {
          void onCompactThread(focus || undefined);
        }
        return true;
      }
      if (/^\/export$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        onExportThread?.();
        return true;
      }
      if (/^\/copy$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        const lastAssistant = [...messages]
          .reverse()
          .find((m) => m.role === "assistant" && m.content.trim().length > 0);
        if (!lastAssistant) {
          onNotify?.("info", "No assistant response in this thread to copy yet.");
        } else {
          void safeCopyText(lastAssistant.content).then((ok) => {
            onNotify?.(
              ok ? "success" : "error",
              ok ? "Copied latest response to clipboard." : "Could not access clipboard."
            );
          });
        }
        return true;
      }
      const renameMatch = trimmed.match(/^\/rename(?:\s+([\s\S]*))?$/i);
      if (renameMatch) {
        const nextTitle = (renameMatch[1] ?? "").trim();
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        if (!thread) {
          onNotify?.("info", "Send a message first before renaming this thread.");
        } else if (nextTitle && onRenameThread) {
          void onRenameThread(thread.id, nextTitle);
        } else {
          headerRenameCancelledRef.current = false;
          setHeaderRenameDraft(thread.title);
          setHeaderRenaming(true);
        }
        return true;
      }
      if (/^\/(?:memory|rules)$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        onOpenRulesModal?.();
        return true;
      }
      if (/^\/init$/i.test(trimmed)) {
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        if (onInitProjectRules) {
          void onInitProjectRules();
        } else {
          onOpenRulesModal?.();
        }
        return true;
      }
      const worktreeMatch = trimmed.match(/^\/worktree(?:\s+([\s\S]*))?$/i);
      if (worktreeMatch) {
        const requestedBranch = (worktreeMatch[1] ?? "").trim() || undefined;
        setInput("");
        setSlashQuery(null);
        setComposerError(null);
        if (thread && messages.length === 0 && !thread.worktreePath && onAttachThreadWorktree) {
          void onAttachThreadWorktree(requestedBranch);
        } else if (onStartWorktreeThread) {
          void onStartWorktreeThread(requestedBranch);
        }
        return true;
      }
    }

    let sendContent = trimmed;
    let sendMode = activeMode;
    let sendExpertsOnly = expertsOnly;
    if (!overrideContent) {
      const planWithPrompt = trimmed.match(/^\/plan\s+([\s\S]+)$/i);
      const customCmdMatch = trimmed.match(/^\/([a-zA-Z0-9._-]+)(?:\s+([\s\S]*))?$/);
      const matchedCustomCmd = customCmdMatch && customCmdMatch[1].toLowerCase() !== "loop"
        ? customCommands.find((c) => c.name.toLowerCase() === customCmdMatch[1].toLowerCase())
        : undefined;
      if (planWithPrompt) {
        sendContent = planWithPrompt[1].trim();
        sendMode = "plan";
        sendExpertsOnly = false;
        onUpdateThreadPrefs({ expertsOnly: false, mode: "plan" });
      } else if (/^\/review\b/i.test(trimmed)) {
        const extra = trimmed.replace(/^\/review\b/i, "").trim();
        sendContent = extra
          ? `Review the workspace changes focusing on: ${extra}. Identify bugs, security issues, and missing edge cases with exact file paths.`
          : "Review the current uncommitted workspace changes. Identify concrete bugs, security risks, regressions, and missing edge cases with exact file paths.";
      } else if (/^\/ship\b/i.test(trimmed)) {
        const extra = trimmed.replace(/^\/ship\b/i, "").trim();
        sendContent = extra
          ? `@release-deploy Run the full pre-deployment release gate (diff audit, security and secrets check, clean build/typecheck/tests, multi-expert Go/No-Go sign-off), then ship and verify live production. Extra instructions: ${extra}`
          : "@release-deploy Run the full pre-deployment release gate (diff audit, security and secrets check, clean build/typecheck/tests, multi-expert Go/No-Go sign-off), then commit/sync main, deploy to production, verify live health, and share the rollback command.";
      } else if (/^\/handoff\s+([\s\S]+)$/i.test(trimmed)) {
        const extra = trimmed.replace(/^\/handoff\s+/i, "").trim();
        sendContent = `Read .bldy/HANDOFF.md first, then proceed: ${extra}`;
      } else if (matchedCustomCmd) {
        const rawArgs = (customCmdMatch?.[2] ?? "").trim();
        if (matchedCustomCmd.template.includes("$ARGUMENTS")) {
          sendContent = matchedCustomCmd.template.replace(/\$ARGUMENTS/g, rawArgs).trim();
        } else {
          sendContent = rawArgs
            ? `${matchedCustomCmd.template.trim()}\n\n${rawArgs}`
            : matchedCustomCmd.template.trim();
        }
      }
    }

    if (selection.issue) {
      resolveAvailability();
      return false;
    }
    if (find.browsing) closeFind();
    const originKey = draftKeyRef.current;
    let recoveryKey = originKey;
    setSending(true);
    setComposerError(null);
    promptHistoryIdxRef.current = null;
    promptHistorySavedDraftRef.current = "";
    if (!overrideContent) {
      setInput("");
      setAttachments([]);
      setExpectedFiles([]);
      liveDraft.current = { text: "", attachments: [] };
      draftsByKeyRef.current.delete(originKey);
      inFlightDraft.current = { key: originKey, text: rawText, attachments: pendingAtts, deliveryUnknown: true };
      saveDrafts(originKey, "");
    }
    setMentionQuery(null);
    setSlashQuery(null);
    setEmojiQuery(null);
    isNearBottomRef.current = true;
    try {
      await onSendMessage({
        content: sendContent,
        // Never interpret code blocks, template expansions or injected sends as loop commands.
        allowLoop: !overrideContent && sendContent === trimmed && !isIndentedCode(rawText),
        attachments: pendingAtts,
        providerId: currentProviderId,
        model: activeModel,
        thoughtLevel: activeThought,
        mode: sendMode,
        consultationDepth,
        expertsOnly: sendExpertsOnly,
        ...(submitOpts?.immediate ? { immediate: true } : {}),
      }, (threadId) => {
        if (!thread && project) {
          recoveryKey = project.id + ":" + threadId;
          submitOpts?.created?.(recoveryKey);
          if (inFlightDraft.current) {
            inFlightDraft.current.key = recoveryKey;
            saveDrafts(draftKeyRef.current, liveDraft.current.text);
          }
        }
      }, submitOpts?.accepted);
      if (!overrideContent) {
        inFlightDraft.current = null;
        draftsByKeyRef.current.set(draftKeyRef.current, liveDraft.current);
        saveDrafts(draftKeyRef.current, liveDraft.current.text);
      }
      if (showComposerHint && !overrideContent) dismissComposerHint();
      if (!overrideContent && trimmed) {
        setGlobalPromptHistory(pushGlobalPromptHistory(trimmed));
      }
      // The submitted draft was cleared before sending. Any later draft is independent.
      return true;
    } catch (err) {
      const active = draftKeyRef.current === recoveryKey;
      if (!overrideContent) {
        inFlightDraft.current = null;
        const current = active ? liveDraft.current : draftsByKeyRef.current.get(recoveryKey);
        if (current && (current.text || current.attachments.length || current.expectedFiles?.length)) {
          // Never merge two prompts or silently add files to the next message.
          updateOutbox([...outboxRef.current, { key: recoveryKey, text: rawText, attachments: pendingAtts }]);
        } else {
          draftsByKeyRef.current.set(recoveryKey, { text: rawText, attachments: pendingAtts });
          saveDrafts(recoveryKey, rawText);
          if (active) {
            setInput(rawText);
            setAttachments(pendingAtts);
          }
        }
      }
      if (active) setComposerError(err instanceof Error ? err.message : String(err));
      else onNotify?.("error", overrideContent
        ? "A message in another thread could not be sent."
        : "A message could not be sent. Your draft is in its original thread.");
      return false;
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Leave reverse traversal to the browser, including when autocomplete is open.
    if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.key === "Tab" && e.shiftKey)) return;
    if (e.repeat && (e.key === "Tab" || e.key === "Enter") && composerPopoverOpenRef.current) {
      e.preventDefault();
      return;
    }
    if (slashQuery !== null && filteredSlashCommands.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashIdx((i) => (i + 1) % filteredSlashCommands.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashIdx((i) => (i - 1 + filteredSlashCommands.length) % filteredSlashCommands.length);
        return;
      }
      if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        const chosen = filteredSlashCommands[Math.min(slashIdx, filteredSlashCommands.length - 1)];
        const exactZeroArg =
          e.key === "Enter" &&
          chosen &&
          [
            "btw",
            "clear",
            "copy",
            "cost",
            "diff",
            "effort",
            "handoff",
            "model",
            "plan",
            "rewind",
            "shortcuts",
            "compact",
            "export",
            "memory",
            "rules",
            "init",
            "automations",
          ].includes(chosen.name.toLowerCase()) &&
          input.trim().toLowerCase() === `/${chosen.name.toLowerCase()}`;
        if (exactZeroArg) {
          setSlashQuery(null);
          void handleSubmit();
        } else {
          selectSlashCommand(chosen);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSlashQuery(null);
        return;
      }
    }

    if (mentionQuery !== null && filteredMentions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIdx((i) => (i + 1) % filteredMentions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIdx((i) => (i - 1 + filteredMentions.length) % filteredMentions.length);
        return;
      }
      if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        selectMention(filteredMentions[Math.min(mentionIdx, filteredMentions.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMentionQuery(null);
        return;
      }
    }

    if (emojiQuery !== null && filteredEmojis.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setEmojiIdx((i) => (i + 1) % filteredEmojis.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setEmojiIdx((i) => (i - 1 + filteredEmojis.length) % filteredEmojis.length);
        return;
      }
      if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        selectEmoji(filteredEmojis[Math.min(emojiIdx, filteredEmojis.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setEmojiQuery(null);
        return;
      }
    }

    // Ctrl+R opens reverse prompt history search (Claude Code / readline workflow)
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "r") {
      e.preventDefault();
      setReverseSearchOpen((open) => {
        const next = !open;
        if (next) {
          setReverseSearchQuery(input.trim());
          setReverseSearchIdx(0);
          requestAnimationFrame(() => reverseSearchInputRef.current?.focus());
        }
        return next;
      });
      return;
    }

    // Ctrl+S stashes or restores the current composer draft (Claude Code prompt stash)
    if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      promptHistoryIdxRef.current = null;
      promptHistorySavedDraftRef.current = "";
      const hasDraft = Boolean(input.trim() || attachments.length > 0 || expectedFiles.length > 0);
      if (hasDraft) {
        const prevStash = stashedPrompt;
        setStashedPrompt({ text: input, attachments, expectedFiles });
        if (prevStash) {
          setInput(prevStash.text);
          setAttachments(prevStash.attachments);
          setExpectedFiles(prevStash.expectedFiles ?? []);
          onNotify?.("info", "Swapped composer draft with stashed prompt.");
        } else {
          setInput("");
          setAttachments([]);
          setExpectedFiles([]);
          onNotify?.("info", "Draft stashed. Press Ctrl+S to restore.");
        }
      } else if (stashedPrompt) {
        setInput(stashedPrompt.text);
        setAttachments(stashedPrompt.attachments);
        setExpectedFiles(stashedPrompt.expectedFiles ?? []);
        setStashedPrompt(null);
        requestAnimationFrame(() => textareaRef.current?.focus());
      }
      return;
    }

    // ArrowUp on empty composer or first line recalls cross-thread persistent prompt history; ArrowDown steps back toward draft
    if (e.key === "ArrowUp" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const userPrompts = combinedPromptHistory;
      const selStart = e.currentTarget.selectionStart ?? 0;
      const selEnd = e.currentTarget.selectionEnd ?? 0;
      const isEmptyOrCycling =
        input.length === 0 || promptHistoryIdxRef.current !== null;
      const onFirstLine = selStart === selEnd && !input.slice(0, selStart).includes("\n");
      if (userPrompts.length > 0 && isEmptyOrCycling && onFirstLine) {
        e.preventDefault();
        if (promptHistoryIdxRef.current === null) {
          promptHistorySavedDraftRef.current = input;
          promptHistoryIdxRef.current = userPrompts.length - 1;
        } else {
          const clamped = Math.min(promptHistoryIdxRef.current, userPrompts.length - 1);
          promptHistoryIdxRef.current = Math.max(0, clamped - 1);
        }
        const recalled = userPrompts[promptHistoryIdxRef.current];
        setInput(recalled);
        requestAnimationFrame(() => {
          const caretPos = recalled.includes("\n") ? 0 : recalled.length;
          textareaRef.current?.setSelectionRange(caretPos, caretPos);
        });
        return;
      }
    }

    if (
      e.key === "ArrowDown" &&
      promptHistoryIdxRef.current !== null &&
      !e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      const userPrompts = combinedPromptHistory;
      const selStart = e.currentTarget.selectionStart ?? input.length;
      const selEnd = e.currentTarget.selectionEnd ?? input.length;
      const onLastLine = selStart === selEnd && !input.slice(selEnd).includes("\n");
      if (onLastLine) {
        e.preventDefault();
        if (promptHistoryIdxRef.current < userPrompts.length - 1) {
          promptHistoryIdxRef.current += 1;
          const recalled = userPrompts[promptHistoryIdxRef.current];
          setInput(recalled);
          requestAnimationFrame(() => {
            const caretPos = recalled.includes("\n") ? recalled.length : recalled.length;
            textareaRef.current?.setSelectionRange(caretPos, caretPos);
          });
        } else {
          promptHistoryIdxRef.current = null;
          const restored = promptHistorySavedDraftRef.current;
          setInput(restored);
          requestAnimationFrame(() => {
            textareaRef.current?.setSelectionRange(restored.length, restored.length);
          });
        }
        return;
      }
    }

    const shouldSend = enterToSend ? !e.shiftKey && !e.altKey : e.metaKey || e.ctrlKey;
    const listKey = e.key === " " || e.key === "Backspace" || (e.key === "Enter" && !shouldSend);
    if (listKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const box = e.currentTarget;
      if (box.selectionStart === box.selectionEnd && typeof box.selectionStart === "number") {
        const edit = listEdit(box.value, box.selectionStart, e.key);
        if (edit) {
          e.preventDefault();
          box.setRangeText(edit.text, edit.start, box.selectionStart, "end");
          promptHistoryIdxRef.current = null;
          setInput(box.value);
          syncComposerAutocomplete(box.value, box.selectionStart);
          return;
        }
      }
    }

    if (e.key === "Enter") {
      // Alt+Enter or Cmd/Ctrl+Shift+Enter while streaming immediately steers the active turn
      const isSteerCombo =
        Boolean(thread?.isRunning) &&
        ((e.altKey && !e.metaKey && !e.ctrlKey) ||
          ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey));
      if (isSteerCombo && (input.trim() || attachments.length > 0)) {
        e.preventDefault();
        if (!e.repeat) void handleSubmit(undefined, { immediate: true });
        return;
      }
      if (shouldSend) {
        e.preventDefault();
        if (!e.repeat) void handleSubmit();
      }
    }
  };
  handleSubmitRef.current = handleSubmit;

  const talkBlocked = !project || uploadingFiles || isRecording || isTranscribing ||
    Boolean(input.trim() || attachments.length || missingFiles.length || queuedCommands.length ||
      pendingPermissions.length || activeQuestionDock);
  const talkBusy = Boolean(thread?.isRunning || sending || pendingTurn);
  const talkButton = useRef<HTMLButtonElement>(null);
  const wasTalking = useRef(false);
  const talk = useTalk({
    scope: draftKey, messages, language: voiceStatus?.language,
    busy: talkBusy, blocked: talkBlocked, error: setComposerError,
    send: (text, created, accepted) => handleSubmit(text, { created, accepted }),
  });

  useLayoutEffect(() => {
    if (wasTalking.current && !talk.phase && document.activeElement === document.body) {
      talkButton.current?.focus({ preventScroll: true });
    }
    wasTalking.current = Boolean(talk.phase);
  }, [talk.phase]);

  const showCostSummaryRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!pendingCostThread) return;
    if (pendingCostThread !== thread?.id) setPendingCostThread(null);
    else if (messages.length && !history.count) {
      setPendingCostThread(null);
      showCostSummaryRef.current();
    }
  }, [pendingCostThread, history.count, thread?.id, messages.length]);
  showCostSummaryRef.current = () => {
    if (thread && history.count) {
      setPendingCostThread(thread.id);
      return;
    }
    let turns = 0;
    let totalTokens = 0;
    let uncachedInput = 0;
    let cachedRead = 0;
    let totalOutput = 0;
    let estUsd = 0;
    for (const m of messages) {
      if (m.role !== "assistant" || !m.usage) continue;
      const mProv = m.providerId ?? thread?.providerId ?? activeProviderId ?? null;
      const mMod = m.model ?? thread?.model ?? activeModel ?? null;
      const norm = normalizeTurnUsage(m.usage, mProv, mMod);
      if (norm.totalTokens === 0) continue;
      turns += 1;
      totalTokens += norm.totalTokens;
      uncachedInput += norm.uncachedInputTokens;
      cachedRead += norm.cachedReadTokens;
      totalOutput += norm.totalOutputTokens;
      estUsd += estimateTurnCostUsd(m.usage, mMod, mProv);
    }
    if (totalTokens === 0) {
      onNotify?.("info", "No model token usage recorded in this thread yet.");
    } else {
      const totalIn = uncachedInput + cachedRead;
      const cacheHitPct = totalIn > 0 ? Math.round((cachedRead / totalIn) * 100) : 0;
      setCostSummaryCard({
        turns,
        totalTokens,
        uncachedInput,
        cachedRead,
        totalOutput,
        cacheHitPct,
        estUsd,
      });
    }
  };

  // First-run welcome screen when no project is open
  if (!project) {
    const anyWelcomeAuthed = catalog.some(providerAvailable);
    return (
      <main className="studio-canvas relative flex-1 min-w-0 h-full flex items-center justify-center p-8">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={onExpandSidebar}
            aria-label="Expand sidebar"
            title="Expand sidebar (Cmd+B)"
            className="mac-collapsed-expand absolute top-3.5 left-4 p-2 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}
        <div className="max-w-lg w-full space-y-7">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <BldyLogo size={40} className="shadow-[0_6px_22px_rgba(0,0,0,0.22)] rounded-[11px]" />
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent-ink)] text-xs font-medium">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Local expert harness</span>
              </div>
            </div>
            <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-[var(--ink)] leading-tight">
              Build with a team of specialists in every folder.
            </h1>
            <p className="text-[14.5px] text-[var(--ink-secondary)] leading-relaxed">
              Connect Google Antigravity or Codex once, pick any local project folder, and SpruceFable routes your
              prompts through deep, searchable domain experts automatically.
            </p>
          </div>

          <div className="space-y-3">
            <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    anyWelcomeAuthed
                      ? "bg-[var(--success-soft)] text-[var(--success)]"
                      : "bg-[var(--warning-soft)] text-[var(--warning)]"
                  }`}
                >
                  <Zap className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-[var(--ink)]">
                    Connect Antigravity or Codex
                  </div>
                  <div className="text-xs text-[var(--ink-muted)] truncate mt-0.5">
                    {anyWelcomeAuthed
                      ? catalog.filter(providerAvailable).map((p) => p.providerName).join(" & ") + " ready"
                      : "Auto-detect local agy or ChatGPT Codex CLI"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAntigravityModal}
                className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] text-[var(--ink)] cursor-pointer shrink-0 transition-colors"
              >
                {anyWelcomeAuthed ? "Connected" : "Connect"}
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-ink)] flex items-center justify-center shrink-0">
                  <FolderOpen className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-[var(--ink)]">
                    Create a project
                  </div>
                  <div className="text-xs text-[var(--ink-muted)] mt-0.5">
                    Name your project and attach one or more local folders
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAddProject}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer shrink-0 transition-colors"
              >
                Add project
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id ?? null;

  return (
    <main
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setDragOverComposer(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOverComposer(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOverComposer(false);
        handleDropDataTransfer(e.dataTransfer);
      }}
      className="studio-canvas flex-1 min-w-0 h-full flex flex-col"
    >
      {/* Desktop titlebar */}
      <header
        onMouseDown={handleMacTitlebarMouseDown}
        onDoubleClick={handleMacTitlebarDoubleClick}
        className={`thread-titlebar h-12 px-4 flex items-center justify-between gap-3 shrink-0 overflow-hidden ${
          !sidebarOpen ? "mac-collapsed-header" : ""
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {!sidebarOpen && (
            <div className="flex items-center gap-1.5 pr-1 shrink-0">
              <button
                type="button"
                onClick={onExpandSidebar}
                aria-label="Expand sidebar"
                title="Expand sidebar (Cmd+B)"
                className="w-8 h-8 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-center cursor-pointer transition-colors"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
              <BldyLogo size={21} className="rounded-[5px]" />
            </div>
          )}
          {thread && headerRenaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = headerRenameDraft.trim();
                setHeaderRenaming(false);
                if (trimmed && trimmed !== thread.title) {
                  void onRenameThread?.(thread.id, trimmed);
                }
              }}
              className="flex items-center gap-1 min-w-0 max-w-[420px]"
            >
              <input
                type="text"
                autoFocus
                value={headerRenameDraft}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setHeaderRenameDraft(e.target.value)}
                onBlur={() => {
                  if (headerRenameCancelledRef.current) {
                    headerRenameCancelledRef.current = false;
                    setHeaderRenaming(false);
                    return;
                  }
                  const trimmed = headerRenameDraft.trim();
                  setHeaderRenaming(false);
                  if (trimmed && trimmed !== thread.title) {
                    void onRenameThread?.(thread.id, trimmed);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    headerRenameCancelledRef.current = true;
                    setHeaderRenaming(false);
                  }
                }}
                aria-label="Rename active thread"
                className="h-7 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[13.5px] font-medium text-[var(--ink)] min-w-[200px] max-w-[380px]"
              />
              <button
                type="submit"
                aria-label="Save thread title"
                className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[var(--success)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </form>
          ) : thread ? (
            <button
              ref={threadMenuBtnRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={threadMenuOpen}
              aria-label={`Thread options for ${thread.title}`}
              title="Thread options (Pin, Rename, Share, Copy, Move, Fork, Open in, Archive, Delete)"
              onClick={() => {
                if (!threadMenuOpen && threadMenuBtnRef.current) {
                  const r = threadMenuBtnRef.current.getBoundingClientRect();
                  setThreadMenuAnchorRect({
                    top: r.top,
                    left: r.left,
                    bottom: r.bottom,
                    right: r.right,
                  });
                }
                setThreadMenuOpen((o) => !o);
                setWorktreeMenuOpen(false);
                setContextMenuOpen(false);
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 -ml-2 rounded-lg text-[14px] font-medium tracking-[-0.01em] text-[var(--ink)] max-w-[440px] min-w-0 cursor-pointer transition-colors ${
                threadMenuOpen
                  ? "bg-[var(--bg-subtle-hover)]"
                  : "hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <span dir="auto" className="truncate">
                {thread.title}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0 transition-transform duration-150 ${
                  threadMenuOpen ? "rotate-180 text-[var(--ink)]" : ""
                }`}
              />
            </button>
          ) : (
            <h1 className="text-[14px] font-medium tracking-[-0.01em] text-[var(--ink)] truncate">
              {project.name}
            </h1>
          )}
          {thread?.isSubagent && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent-soft)] text-[11px] font-medium text-[var(--accent-ink)] shrink-0">
              <Cpu className="w-3 h-3 shrink-0" />
              <span>{thread.subagentRole || "Subagent"}</span>
            </span>
          )}
          {thread?.isSubagent && parentThread && onSelectThread && (
            <button
              type="button"
              onClick={() => onSelectThread(parentThread.id)}
              title={`Back to parent thread: ${parentThread.title}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] max-w-[160px] shrink-0 cursor-pointer transition-colors"
            >
              <span className="truncate">Parent: {parentThread.title}</span>
            </button>
          )}
          {thread?.isSubagent && !thread.isRunning && onSynthesizeSubagent && messages.some((m) => m.role === "assistant" && m.content.trim()) && (
            <button
              type="button"
              onClick={() => void onSynthesizeSubagent(thread)}
              title="Send this subagent's findings into the parent thread composer"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent-soft)] hover:bg-[var(--accent)] text-[11px] font-medium text-[var(--accent-ink)] hover:text-[var(--on-accent)] shrink-0 cursor-pointer transition-colors"
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>Synthesize into parent</span>
            </button>
          )}
          {thread?.worktreeBranch ? (
            <button
              ref={worktreeBtnRef}
              type="button"
              onClick={() => {
                if (!worktreeMenuOpen && worktreeBtnRef.current) {
                  const r = worktreeBtnRef.current.getBoundingClientRect();
                  setWorktreeMenuPos({
                    top: r.bottom + 6,
                    left: Math.max(12, Math.min(r.left, window.innerWidth - 270)),
                  });
                }
                setWorktreeMenuOpen((o) => !o);
                setContextMenuOpen(false);
              }}
              title={`Isolated Git worktree: ${thread.worktreeBranch} (${thread.worktreePath ?? ""})`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent-soft)] border border-[var(--accent-ring)]/30 text-[11.5px] font-mono text-[var(--accent-ink)] max-w-[180px] shrink-0 cursor-pointer hover:border-[var(--accent-ring)]/60 transition-colors"
            >
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{thread.worktreeBranch}</span>
              <ChevronDown className="w-2.5 h-2.5 opacity-70 shrink-0" />
            </button>
          ) : project.gitBranch ? (
            <button
              type="button"
              onClick={() => {
                if (onOpenInspectorTab) onOpenInspectorTab("changes");
              }}
              title={`Git branch: ${project.gitBranch}. Click to open Changes workbench.`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[11.5px] font-mono text-[var(--ink-muted)] hover:text-[var(--ink)] max-w-[150px] shrink-0 cursor-pointer transition-colors"
            >
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{project.gitBranch}</span>
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && contextUsageInfo && (
            <button
              ref={contextBtnRef}
              type="button"
              onClick={() => {
                if (!contextMenuOpen && contextBtnRef.current) {
                  const r = contextBtnRef.current.getBoundingClientRect();
                  setContextMenuPos({
                    top: r.bottom + 6,
                    right: Math.max(12, window.innerWidth - r.right),
                  });
                }
                setContextMenuOpen((o) => !o);
                setWorktreeMenuOpen(false);
              }}
              aria-label="Context window usage and compact"
              title={
                contextUsageInfo.isFreshlyCompacted
                  ? `Compacted context (~${contextUsageInfo.compactLabel} / ${contextUsageInfo.limitLabel}). Next turn starts a fresh provider session.`
                  : `Context window: ${contextUsageInfo.compactLabel} / ${contextUsageInfo.limitLabel} (${contextUsageInfo.pct}%). Click to compact or export.`
              }
              className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-md text-[11px] font-mono tabular-nums cursor-pointer transition-colors ${
                contextUsageInfo.tone === "danger"
                  ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                  : contextUsageInfo.tone === "warning"
                    ? "bg-[var(--warning-soft)] text-[var(--warning)]"
                    : contextMenuOpen
                      ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-current opacity-75 shrink-0" />
              {contextUsageInfo.isFreshlyCompacted ? (
                <span>Compacted · ~{contextUsageInfo.compactLabel}</span>
              ) : (
                <>
                  <span>{contextUsageInfo.compactLabel}</span>
                  <span className="opacity-70">{contextUsageInfo.pct}%</span>
                </>
              )}
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (threadSearchOpen) closeFind();
                else {
                  setThreadSearchOpen(true);
                  setTimeout(() => threadSearchInputRef.current?.focus(), 20);
                }
              }}
              aria-label="Find in thread"
              title="Find in thread (Cmd+F)"
              className={`inline-flex items-center justify-center w-7 h-7 rounded-md cursor-pointer transition-colors ${
                threadSearchOpen
                  ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          )}
          {(btwCount > 0 || btwRunning) && !btwOpen && onToggleBtwSidebar && (
            <button
              type="button"
              onClick={onToggleBtwSidebar}
              aria-label="Open /btw sidebar"
              title="Reopen /btw side command sidebar"
              className="inline-flex items-center gap-1.5 h-7 px-2 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[11.5px] font-mono font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors shrink-0"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  btwRunning ? "bg-[var(--success)] animate-pulse" : "bg-[var(--accent)]"
                }`}
              />
              <span>/btw</span>
            </button>
          )}
          {(!rightSidebarOpen || btwOpen) && (
            <button
              type="button"
              onClick={onToggleRightSidebar}
              aria-label="Open inspector sidebar"
              aria-expanded={false}
              title="Open inspector sidebar: Summary, Files, Changes (Cmd+Shift+])"
              className="relative inline-flex items-center justify-center w-7 h-7 rounded-md cursor-pointer transition-colors text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
            >
              <PanelRightOpen className="w-4 h-4" />
              {(rightSidebarRunning || taskForumRunning) && (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--success)] animate-pulse" />
              )}
            </button>
          )}
        </div>
      </header>

      {/* Portaled Codex-style Thread Actions Menu */}
      {thread && project && (
        <ThreadActionsMenu
          open={threadMenuOpen}
          anchorRect={threadMenuAnchorRect}
          thread={thread}
          project={project}
          projects={projects.length > 0 ? projects : [project]}
          availableSections={availableSections}
          messages={messages}
          onClose={() => setThreadMenuOpen(false)}
          onTogglePin={(t) => onTogglePinThread?.(t)}
          onStartRename={(t) => {
            headerRenameCancelledRef.current = false;
            setHeaderRenameDraft(t.title);
            setHeaderRenaming(true);
          }}
          onToggleUnread={(t) => onToggleUnreadThread?.(t)}
          onToggleMute={onToggleMuteThread ? (t) => onToggleMuteThread(t) : undefined}
          onMoveToProject={(t, targetProjectId) =>
            onMoveThreadToProject?.(t, targetProjectId)
          }
          onMoveToSection={(t, section) => onMoveThreadToSection?.(t, section)}
          onForkThread={(t, opts) => onForkThread?.(t, opts)}
          onStartHandoverThread={onStartHandoverThread}
          onSpawnSubagent={() => onOpenSpawnSubagent?.()}
          onArchive={(t) => onArchiveThread?.(t)}
          onPermanentDelete={(t) => onPermanentDeleteThread?.(t)}
          onNotify={onNotify}
        />
      )}

      {/* Portaled Worktree Actions Popover */}
      {worktreeMenuOpen &&
        worktreeMenuPos &&
        thread?.worktreeBranch &&
        createPortal(
          <div
            ref={worktreePopoverRef}
            style={{ top: worktreeMenuPos.top, left: worktreeMenuPos.left }}
            className="studio-popover fixed z-[85] w-[264px] rounded-xl p-2.5 space-y-2"
          >
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                  Isolated Worktree
                </span>
                <span className="text-[10.5px] font-mono text-[var(--accent-ink)] truncate max-w-[130px]">
                  {thread.worktreeBranch}
                </span>
              </div>
              {thread.worktreeProjectPath && thread.worktreeProjectPath !== project.path && (
                <p className="text-xs break-all text-[var(--ink-secondary)]">
                  Merges go to the original repository at {thread.worktreeProjectPath}
                </p>
              )}
              {thread.worktreePath && (
                <div
                  title={thread.worktreePath}
                  className="text-[10.5px] font-mono text-[var(--ink-muted)] truncate"
                >
                  {thread.worktreePath}
                </div>
              )}
            </div>
            <div className="space-y-1 pt-1 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => {
                  setWorktreeMenuOpen(false);
                  onOpenInspectorTab?.("changes");
                }}
                className="w-full px-2 py-1.5 rounded-lg text-left text-[12px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
              >
                Inspect worktree changes
              </button>
              {onRecoverWorktree && (["locate", "recreate", "detach"] as const).map(action => (
                <button key={action} type="button" disabled={thread.isRunning}
                  onClick={() => { setWorktreeMenuOpen(false); void onRecoverWorktree(action); }}
                  className="w-full px-2 py-1.5 rounded-lg text-left text-[12px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-50">
                  {action === "locate" ? "Locate worktree…" : action === "recreate" ? "Recreate missing worktree…" : "Detach and keep files…"}
                </button>
              ))}
              {onMergeThreadWorktree && (
                <>
                  <button
                    type="button"
                    disabled={worktreeBusy || thread.isRunning}
                    onClick={() => {
                      setWorktreeBusy(true);
                      void onMergeThreadWorktree(false)
                        .finally(() => {
                          setWorktreeBusy(false);
                          setWorktreeMenuOpen(false);
                        });
                    }}
                    className="w-full px-2 py-1.5 rounded-lg text-left text-[12px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    Merge branch into workspace
                  </button>
                  <button
                    type="button"
                    disabled={worktreeBusy || thread.isRunning}
                    onClick={() => {
                      setWorktreeBusy(true);
                      void onMergeThreadWorktree(true)
                        .finally(() => {
                          setWorktreeBusy(false);
                          setWorktreeMenuOpen(false);
                        });
                    }}
                    className="w-full px-2 py-1.5 rounded-lg text-left text-[12px] text-[var(--accent-ink)] hover:bg-[var(--accent-soft)]/60 font-medium cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    Merge & remove worktree
                  </button>
                </>
              )}
              {onRemoveThreadWorktree && (
                <>
                  <button
                    type="button"
                    disabled={worktreeBusy || thread.isRunning}
                    onClick={() => {
                      setWorktreeBusy(true);
                      void onRemoveThreadWorktree(false)
                        .finally(() => {
                          setWorktreeBusy(false);
                          setWorktreeMenuOpen(false);
                        });
                    }}
                    className="w-full px-2 py-1.5 rounded-lg text-left text-[12px] text-[var(--danger)] hover:bg-[var(--danger-soft)]/50 cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    Remove worktree (keep branch)
                  </button>
                  <button
                    type="button"
                    disabled={worktreeBusy || thread.isRunning}
                    onClick={() => {
                      setWorktreeBusy(true);
                      void onRemoveThreadWorktree(true)
                        .finally(() => {
                          setWorktreeBusy(false);
                          setWorktreeMenuOpen(false);
                        });
                    }}
                    className="w-full px-2 py-1.5 rounded-lg text-left text-[12px] text-[var(--danger)] hover:bg-[var(--danger-soft)]/50 cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    Remove worktree & delete branch
                  </button>
                </>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Portaled Context Window Meter & Compact Popover */}
      {contextMenuOpen &&
        contextMenuPos &&
        contextUsageInfo &&
        createPortal(
          <div
            ref={contextPopoverRef}
            style={{ top: contextMenuPos.top, right: contextMenuPos.right }}
            className="studio-popover fixed z-[85] w-[280px] rounded-xl p-3 space-y-2.5"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-medium text-[var(--ink)]">Context Window</span>
                <span className="font-mono text-[11px] text-[var(--ink-secondary)]">
                  {contextUsageInfo.compactLabel} / {contextUsageInfo.limitLabel} ({contextUsageInfo.pct}%)
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-subtle-hover)] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    contextUsageInfo.tone === "danger"
                      ? "bg-[var(--danger)]"
                      : contextUsageInfo.tone === "warning"
                        ? "bg-[var(--warning)]"
                        : "bg-[var(--accent)]"
                  }`}
                  style={{ width: `${Math.max(4, contextUsageInfo.pct)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--ink-muted)]">
                {contextUsageInfo.isFreshlyCompacted ? (
                  <span className="text-[var(--success)]">Compacted · ready for next turn</span>
                ) : (
                  <>
                    <span>Cached: {(contextUsageInfo.cachedReadTokens ?? 0).toLocaleString()}</span>
                    <span>Output: {(contextUsageInfo.outputTokens ?? 0).toLocaleString()}</span>
                  </>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between gap-2 text-[11.5px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[var(--ink-secondary)] truncate">
                  {contextSettings.autoCompactEnabled
                    ? `Auto-compact at ${contextSettings.thresholdPct}%`
                    : "Auto-compact off"}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenGeneralSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenuOpen(false);
                      onOpenGeneralSettings();
                    }}
                    className="text-[10.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] underline cursor-pointer"
                  >
                    Settings
                  </button>
                )}
                {onUpdateContextSettings && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={contextSettings.autoCompactEnabled}
                    aria-label="Toggle auto-compact context"
                    onClick={() =>
                      void onUpdateContextSettings({
                        autoCompactEnabled: !contextSettings.autoCompactEnabled,
                      })
                    }
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors cursor-pointer ${
                      contextSettings.autoCompactEnabled
                        ? "bg-[var(--accent)]"
                        : "bg-[var(--bg-subtle-hover)] border border-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${
                        contextSettings.autoCompactEnabled ? "translate-x-3.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                )}
              </div>
            </div>

            {onCompactThread && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (compacting || thread?.isRunning || messages.length < 3) return;
                  setCompacting(true);
                  const focusVal = compactFocus.trim() || undefined;
                  void onCompactThread(focusVal)
                    .then(() => {
                      setCompactFocus("");
                      setContextMenuOpen(false);
                    })
                    .finally(() => setCompacting(false));
                }}
                className="space-y-1.5 pt-2 border-t border-[var(--border)]"
              >
                <input
                  type="text"
                  value={compactFocus}
                  onChange={(e) => setCompactFocus(e.target.value)}
                  placeholder="Optional focus (e.g. auth refactor)..."
                  className="w-full h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
                <button
                  type="submit"
                  disabled={compacting || Boolean(thread?.isRunning) || messages.length < 3}
                  title={
                    messages.length < 3
                      ? "Thread needs at least 3 messages before compacting"
                      : "Summarize older turns and free context"
                  }
                  className="w-full h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
                >
                  {compacting ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>{compacting ? "Compacting..." : "Compact context (/compact)"}</span>
                </button>
              </form>
            )}

            {onExportThread && (
              <div className="pt-1.5 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuOpen(false);
                    onExportThread();
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export thread as Markdown (/export)</span>
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      {/* In-thread Cmd+F search bar */}
      {threadSearchOpen && (
        <div
          role="search"
          aria-label="Find in thread"
          className="px-4 py-1.5 border-b border-[var(--border)] bg-[var(--bg-surface)] flex items-center gap-2 shrink-0"
        >
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          <input
            ref={threadSearchInputRef}
            type="text"
            aria-label="Search messages in thread"
            value={threadSearchQuery}
            onChange={(e) => {
              setThreadSearchQuery(e.target.value);
              setThreadSearchIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeFind();
              } else if (e.key === "Enter" && find.total > 0) {
                e.preventDefault();
                setThreadSearchIdx((i) =>
                  e.shiftKey
                    ? (i - 1 + find.total) % find.total
                    : (i + 1) % find.total
                );
              }
            }}
            maxLength={512}
            placeholder="Find in thread..."
            className="min-w-0 flex-1 min-w-0 bg-transparent text-[12.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />
          {threadSearchQuery.trim() && (
            <span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
              {find.busy ? "Searching…" : find.error ? "Search failed" : find.total === 0
                ? "0 matches"
                : `${Math.min(threadSearchIdx + 1, find.total)} / ${find.total}`}
            </span>
          )}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={find.total === 0}
              onClick={() =>
                setThreadSearchIdx(
                  (i) => (i - 1 + find.total) % find.total
                )
              }
              aria-label="Previous match"
              className="p-1 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-30 cursor-pointer"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={find.total === 0}
              onClick={() =>
                setThreadSearchIdx((i) => (i + 1) % find.total)
              }
              aria-label="Next match"
              className="p-1 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-30 cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={closeFind}
              aria-label="Close find bar"
              className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {find.browsing && (find.error || find.target || find.linked) && (
        <div className="flex flex-wrap gap-2 items-center border-b border-[var(--border)] px-4 py-1.5 text-xs text-[var(--ink-secondary)]">
          {find.error ? <span role="alert">{find.error} <button type="button" className="underline" onClick={find.retry}>Retry search</button></span>
            : find.linked ? <span>{find.busy ? "Opening message…" : "Linked message"}</span>
            : <select className="min-w-0 max-w-[65%] flex-1 truncate bg-transparent" aria-label="Nearby search results"
                value={find.selected} onChange={e => setThreadSearchIdx(Number(e.target.value))}>
                {find.hits.map(hit => <option key={hit.id} value={hit.index}>{hit.index + 1}. {hit.excerpt}</option>)}
              </select>}
          <button type="button" onClick={closeFind} className="ml-auto min-h-6 cursor-pointer text-[var(--accent-ink)] hover:underline">Back to reading position</button>
        </div>
      )}

      {/* Compact desktop message feed with sticky scroll tracking */}
      <div
        ref={feedScrollRef}
        key={thread?.id ?? "draft"}
        onScroll={(e) => {
          const el = e.currentTarget;
          el.toggleAttribute("data-scrolled", el.scrollTop > 0);
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          const near = distFromBottom < 80;
          if (find.browsing) return;
          isNearBottomRef.current = near;
          setShowJumpToBottom(!near && messages.length > 0);
        }}
        className="thread-feed relative flex-1 min-h-0 overflow-y-auto px-5 py-5"
      >
        <div className={!pendingTurn && messages.length === 0
          ? "mx-auto grid min-h-full max-w-[680px] place-items-center"
          : "max-w-[680px] mx-auto space-y-6"}>
          {find.display === messages && history.count > 0 && (
            <div className="text-center text-[12px] text-[var(--ink-secondary)]">
              {history.error && <p role="alert">{history.error}</p>}
              <button type="button" className="modal-button" disabled={history.busy}
                onClick={() => void history.request(needsHistory)}>
                {history.busy ? "Loading history…" : history.error ? "Retry loading history" : `Load earlier messages (${history.count})`}
              </button>
            </div>
          )}
          {!pendingTurn && messages.length === 0 ? (
            <ProjectStart
              project={project}
              projects={projects}
              onSelectProject={onSelectDraftProject}
              disabled={sending || uploadingFiles || isRecording || isTranscribing}
            />
          ) : (
            find.display.map((msg) => (
              <div
                key={msg.id}
                data-message-id={msg.id}
                tabIndex={msg.loopPass ? -1 : undefined}
                className={
                  activeThreadSearchMessageId === msg.id || highlightedJumpMessageId === msg.id
                    ? "rounded-xl ring-1 ring-[var(--accent-ring)] bg-[var(--accent-soft)]/35 px-2.5 py-2 -mx-2.5 transition-colors"
                    : undefined
                }
              >
              <MessageRow
                message={msg}
                projectId={project.id}
                experts={experts}
                isThreadRunning={Boolean(thread?.isRunning)}
                isThreadMuted={threadMuted}
                livePhase={msg.status === "streaming" ? livePhase : null}
                livePlan={livePlansByMessageId?.[msg.id] ?? msg.turnPlan ?? null}
                onPlanAction={msg.status === "streaming" ? onThreadPlanAction : undefined}
                qaUatJob={qaUatJobsByMessageId?.[msg.id] ?? null}
                isLatestMessage={msg.id === lastMsg?.id}
                isLatestAssistant={msg.id === lastAssistantId && !thread?.isRunning}
                liveWebServers={
                  msg.id === lastAssistantId &&
                  !thread?.isRunning &&
                  msg.status === "done" &&
                  liveWebServers.length > 0
                    ? liveWebServers
                    : undefined
                }
                onOpenServerInChrome={onOpenServerInChrome}
                onStopRunningServer={onStopRunningServer}
                onRetry={stableOnRetryThread}
                onRewindToComposer={handleMessageRewindToComposer}
                onEditAndResend={handleMessageEditAndResend}
                onForkFromMessage={stableOnForkFromMessage}
                onOpenLightbox={openChatImageLightbox}
                onOpenForumTopic={stableOnOpenForumTopic}
                onDiscussInForum={stableOnDiscussInForum}
                showReplyUsage={showReplyUsage}
                onRequestUatVideo={handleMessageRequestUatVideo}
                onInspectQaUatJob={onInspectQaUatJob}
                onCancelQaUatJob={onCancelQaUatJob}
                onDismissQaUatJob={onDismissQaUatJob}
                onDraftPrompt={handleMessageDraftPrompt}
                onOpenQuestionDock={handleOpenQuestionDock}
                onOpenMcpSettings={stableOnOpenMcpSettings}
                onNotify={onNotify}
              />
              {msg.contextSummary && (
                <details className="mt-4 rounded-lg border border-[var(--border)] p-3 text-[12px] text-[var(--ink-secondary)]">
                  <summary className="cursor-pointer font-medium">Model summary · {msg.contextSummary.covered} original messages kept</summary>
                  <p className="mt-2 whitespace-pre-wrap">{msg.contextSummary.content}</p>
                </details>
              )}
              {results.byMessage.has(msg.id) && (
                <LoopResults entries={results.byMessage.get(msg.id)!} onOpen={openPass} />
              )}
              </div>
            ))
          )}

          {find.display === messages && pendingTurn && !messages.some(m => m.id === pendingTurn.id) && (
            <div role="status" className="pending-turn ml-auto w-fit max-w-[85%] rounded-xl bg-[var(--bg-subtle)] px-4 py-3 text-[13px]">
              <p className="break-words whitespace-pre-wrap">{pendingTurn.content}</p>
              <span className="text-[12px] text-[var(--ink-secondary)]">Sending…</span>
            </div>
          )}
          {thread?.isRunning && livePhase && !find.browsing &&
            !messages.some(m => m.role === "assistant" && m.status === "streaming") && (
              <div role="status" className="flex items-center gap-2 py-1 text-xs text-[var(--ink-secondary)]">
                <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{livePhase}</span>
              </div>
            )}
          {messages.length > 0 && <div ref={feedEndRef} className="h-5 shrink-0" />}
        </div>
      </div>

      {/* Compact Codex-style composer dock */}
      <div className="px-4 pb-3 pt-1.5 shrink-0">
        <div className="max-w-[680px] mx-auto relative">
          {/* Floating Jump-to-bottom button when scrolled up */}
          {showJumpToBottom && !find.browsing && (
            <div className="absolute -top-9 left-1/2 -translate-x-1/2 z-20">
              <button
                type="button"
                onClick={() => {
                  isNearBottomRef.current = true;
                  setShowJumpToBottom(false);
                  const el = feedScrollRef.current;
                  if (el) el.scrollTop = el.scrollHeight;
                }}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-md text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--bg-surface-hover)] cursor-pointer transition-colors"
              >
                <ArrowDown className="w-3 h-3" />
                <span>Jump to latest</span>
              </button>
            </div>
          )}

          {loop && loop.threadId === thread?.id && onStopLoop && (
            <LoopStatus
              loop={loop}
              activity={pendingPermissions.length ? "Waiting for approval"
                : livePlansByMessageId?.[lastMsg?.id]?.steps.find(step => step.status === "in_progress")?.title
                  || livePhase}
              onResults={activeResults?.length
                ? () => openPass(activeResults[activeResults.length - 1].id, true)
                : undefined}
              onStop={() => onStopLoop(loop)}
            />
          )}

          <UsageGuardrail
            providers={providersList}
            currentId={currentProviderId}
            running={sending || Boolean(thread?.isRunning)}
            update={onUpdateThreadPrefs}
          />

          {selection.issue && (
            <div role="status" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-[var(--ink-secondary)]">
              <span>{selection.name} · {selection.issue}</span>
              <button type="button" onClick={resolveAvailability}
                className="cursor-pointer font-medium text-[var(--accent-ink)] hover:underline">
                {selection.issue === "Disabled for this project" ? "Review project access"
                  : selection.issue === "Signed out" ? `Sign in to ${selection.name}`
                  : selection.issue === "Model unavailable" && activeProviderStatus?.models.length ? "Choose a model"
                  : selection.issue === "Not installed" ? `Set up ${selection.name}`
                  : `Reconnect ${selection.name}`}
              </button>
              {alternate && alternateModel && !thread?.isRunning && (
                <button type="button" disabled={sending} onClick={() => onUpdateThreadPrefs({
                  providerId: alternate.providerId, model: alternateModel.value, thoughtLevel: alternate.defaultThoughtLevel,
                })} className="cursor-pointer font-medium text-[var(--accent-ink)] hover:underline">
                  Switch to {alternate.providerName} · {alternateModel.name}
                </button>
              )}
            </div>
          )}

          {/* Pinned Permission approval cards directly above composer */}
          {pendingPermissions.length > 0 && (
            <div className="mb-2 space-y-2">
              {pendingPermissions.map((perm) => (
                <PermissionCard
                  key={perm.requestId}
                  permission={perm}
                  onRespond={onRespondPermission}
                  onAllowAllInThread={
                    onRequestConfirm && thread && perm.threadId === thread.id
                      ? () => choosePermission("bypass")
                      : undefined
                  }
                />
              ))}
            </div>
          )}

          {/* Question and options dock above the composer */}
          {activeQuestionDock && pendingPermissions.length === 0 && (
            <QuestionStepperDock
              key={`${thread?.id ?? "__new__"}:${activeQuestionDock.messageId}`}
              forms={activeQuestionDock.forms}
              disabled={sending || uploadingFiles || Boolean(thread?.isRunning)}
              collapsed={questionDockCollapsed}
              onCollapsedChange={setQuestionDockCollapsed}
              onSubmitAnswers={handleMessageSubmitQuestionAnswers}
            />
          )}
          {/* / slash command palette */}
          {slashQuery !== null && filteredSlashCommands.length > 0 && (
            <div
              role="listbox"
              aria-label="Slash commands"
              className="studio-popover absolute bottom-full left-0 mb-2.5 w-96 max-w-full rounded-2xl p-1.5 z-30"
            >
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink-muted)] flex items-center justify-between">
                <span>Commands</span>
                <span className="font-mono text-[10px]">
                  {filteredSlashCommands.length} available
                </span>
              </div>
              <div className="max-h-60 overflow-y-auto space-y-0.5">
                {filteredSlashCommands.map((cmd, i) => (
                  <button
                    key={cmd.name}
                    role="option"
                    aria-selected={i === slashIdx}
                    ref={(el) => {
                      if (i === slashIdx && el) el.scrollIntoView({ block: "nearest" });
                    }}
                    type="button"
                    onMouseEnter={() => setSlashIdx(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectSlashCommand(cmd);
                    }}
                    className={`w-full px-2.5 py-2 rounded-xl text-left flex items-start gap-2.5 text-xs cursor-pointer transition-colors ${
                      i === slashIdx
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <Terminal className="w-3.5 h-3.5 text-[var(--accent-ink)] mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-mono font-medium text-[var(--ink)]">/{cmd.name}</div>
                      {cmd.description && (
                        <div className="text-[11px] text-[var(--ink-muted)] line-clamp-1 mt-0.5">
                          {cmd.description}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Unified @ mention palette (Experts + Workspace Files) */}
          {mentionQuery !== null && filteredMentions.length > 0 && (
            <div
              role="listbox"
              aria-label="Mention experts and workspace files"
              className="studio-popover absolute bottom-full left-0 mb-2.5 w-96 max-w-full rounded-2xl p-1.5 z-30"
            >
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink-muted)]">
                Experts & workspace files
              </div>
              <div className="max-h-60 overflow-y-auto space-y-0.5">
                {filteredMentions.map((entry, i) => {
                  const key =
                    entry.kind === "forum"
                      ? "forum-trigger"
                      : entry.kind === "expert"
                        ? `ex-${entry.expert.slug}`
                        : `file-${entry.file.relativePath}`;
                  return (
                    <button
                      key={key}
                      ref={(el) => {
                        if (i === mentionIdx && el) el.scrollIntoView({ block: "nearest" });
                      }}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectMention(entry);
                      }}
                      className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center gap-2.5 text-xs cursor-pointer transition-colors ${
                        i === mentionIdx
                          ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                          : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      {entry.kind === "forum" ? (
                        <>
                          <span className="w-6 h-6 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-ring)]/40 text-[var(--accent-ink)] inline-flex items-center justify-center shrink-0">
                            <MessagesSquare className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-[var(--ink)] truncate flex items-center gap-1.5">
                              <span>Team Forum</span>
                              <span className="text-[10px] px-1.5 py-0.25 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                                Debate
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--ink-muted)] truncate">
                              Convene experts to debate tradeoffs and align
                            </div>
                          </div>
                          <span className="font-mono text-[11px] text-[var(--accent-ink)] shrink-0">
                            @forum
                          </span>
                        </>
                      ) : entry.kind === "expert" ? (
                        <>
                          <ExpertCharacter
                            slug={entry.expert.slug}
                            color={entry.expert.color}
                            avatar={entry.expert.avatar}
                            category={entry.expert.category}
                            role={entry.expert.role}
                            size={24}
                            framed
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-[var(--ink)] truncate flex items-center gap-1.5">
                              <span>{entry.expert.name}</span>
                              {entry.expert.role === "manager" && (
                                <span className="text-[10px] px-1.5 py-0.25 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                                  Lead
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--ink-muted)] truncate">
                              {entry.expert.field}
                            </div>
                          </div>
                          <span className="font-mono text-[11px] text-[var(--ink-muted)] shrink-0">
                            @{entry.expert.slug}
                          </span>
                        </>
                      ) : (
                        <>
                          {entry.file.kind === "folder" ? (
                            <Folder className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                          ) : (
                            <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="font-mono text-[12px] text-[var(--ink)] truncate">
                              {entry.file.kind === "folder" ? `${entry.file.name}/` : entry.file.name}
                            </div>
                            <div className="font-mono text-[10.5px] text-[var(--ink-muted)] truncate">
                              {entry.file.relativePath}
                            </div>
                          </div>
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)] shrink-0">
                            {entry.file.kind === "folder" ? "Folder" : "File"}
                          </span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Ctrl+R reverse prompt history search popover */}
          {reverseSearchOpen && (
            <div
              ref={reverseSearchRef}
              role="listbox"
              aria-label="Prompt history search"
              data-popover-open="true"
              className="studio-popover absolute bottom-full left-0 right-0 mb-2 rounded-xl overflow-hidden z-30"
            >
              <div className="px-3 py-2 border-b border-[var(--border)] flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                <input
                  ref={reverseSearchInputRef}
                  type="text"
                  value={reverseSearchQuery}
                  onChange={(e) => setReverseSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setReverseSearchOpen(false);
                      textareaRef.current?.focus();
                    } else if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "r") {
                      e.preventDefault();
                      e.stopPropagation();
                      setReverseSearchIdx((i) =>
                        reverseSearchMatches.length > 0 ? (i + 1) % reverseSearchMatches.length : 0
                      );
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setReverseSearchIdx((i) =>
                        reverseSearchMatches.length > 0 ? (i + 1) % reverseSearchMatches.length : 0
                      );
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setReverseSearchIdx((i) =>
                        reverseSearchMatches.length > 0
                          ? (i - 1 + reverseSearchMatches.length) % reverseSearchMatches.length
                          : 0
                      );
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      const chosen = reverseSearchMatches[reverseSearchIdx];
                      if (chosen) {
                        setInput(chosen);
                        setReverseSearchOpen(false);
                        requestAnimationFrame(() => textareaRef.current?.focus());
                      }
                    }
                  }}
                  placeholder="Reverse search prompt history (Ctrl+R)..."
                  aria-label="Reverse search prompt history"
                  className="flex-1 bg-transparent text-[12.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setReverseSearchOpen(false);
                    textareaRef.current?.focus();
                  }}
                  aria-label="Close prompt history search"
                  className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="max-h-48 overflow-y-auto p-1 space-y-0.5">
                {reverseSearchMatches.length === 0 ? (
                  <div className="px-3 py-4 text-center text-[12px] text-[var(--ink-muted)]">
                    No matching prompts in history.
                  </div>
                ) : (
                  reverseSearchMatches.map((entry, idx) => (
                    <button
                      ref={(el) => {
                        reverseSearchItemRefs.current[idx] = el;
                      }}
                      key={`${idx}-${entry.slice(0, 24)}`}
                      type="button"
                      role="option"
                      aria-selected={idx === reverseSearchIdx}
                      onMouseEnter={() => setReverseSearchIdx(idx)}
                      onClick={() => {
                        setInput(entry);
                        setReverseSearchOpen(false);
                        requestAnimationFrame(() => textareaRef.current?.focus());
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[12px] truncate cursor-pointer transition-colors ${
                        idx === reverseSearchIdx
                          ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                          : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      {entry}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Esc Esc Quick Rewind & Checkpoint Picker */}
          {quickRewindOpen && rewindCandidateMessages.length > 0 && (
            <div
              ref={quickRewindRef}
              role="menu"
              aria-label="Quick rewind and checkpoints"
              data-popover-open="true"
              className="studio-popover absolute bottom-full left-0 right-0 mb-2 rounded-xl overflow-hidden z-30"
            >
              <div className="px-3 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink)]">
                  <Undo2 className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                  <span>Quick Rewind & Checkpoints (Esc Esc)</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuickRewindOpen(false);
                    textareaRef.current?.focus();
                  }}
                  aria-label="Close rewind picker"
                  className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border)]">
                {rewindCandidateMessages.map((m, idx) => {
                  const hasCp = Boolean(m.checkpointRef);
                  const active = idx === quickRewindIdx;
                  return (
                    <div
                      key={m.id}
                      ref={(el) => {
                        quickRewindItemRefs.current[idx] = el;
                      }}
                      onMouseEnter={() => setQuickRewindIdx(idx)}
                      className={`px-3 py-2 flex items-center justify-between gap-3 ${
                        active ? "bg-[var(--bg-subtle-hover)]/75" : "hover:bg-[var(--bg-subtle)]/60"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] text-[var(--ink)] truncate">
                          {m.content.trim() || "(attachment turn)"}
                        </div>
                        <div className="text-[10.5px] text-[var(--ink-muted)] flex items-center gap-2 mt-0.5">
                          <span>{new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                          {hasCp && (
                            <span className="font-mono text-[var(--accent-ink)]">
                              checkpoint {m.checkpointRef!.slice(0, 7)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {hasCp && (
                          <button
                            type="button"
                            disabled={Boolean(thread?.isRunning)}
                            onClick={() => {
                              setQuickRewindOpen(false);
                              handleMessageRewindToComposer(m.id, { filesOnly: true, restoreFiles: true });
                            }}
                            className="h-6 px-2 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-40"
                          >
                            Files only
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(thread?.isRunning)}
                          onClick={() => {
                            setQuickRewindOpen(false);
                            handleMessageRewindToComposer(m.id, { restoreFiles: hasCp });
                          }}
                          className="h-6 px-2 rounded-md bg-[var(--accent-soft)] hover:bg-[var(--accent)] text-[var(--accent-ink)] hover:text-[var(--on-accent)] text-[10.5px] font-medium cursor-pointer disabled:opacity-40 transition-colors"
                        >
                          {hasCp ? "Rewind + files" : "Rewind"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* `/cost` Inline Thread Usage & Cost Card (Esc to dismiss) */}
          {costSummaryCard && (
            <div className="mb-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2.5 flex items-center justify-between gap-3 text-[12px]">
              <div className="min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-[var(--ink)]">Thread Usage</span>
                <span className="font-mono text-[11.5px] text-[var(--ink-secondary)] tabular-nums">
                  {costSummaryCard.totalTokens.toLocaleString()} tokens
                </span>
                <span className="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums">
                  {costSummaryCard.cacheHitPct}% cached
                </span>
                <span className="font-mono text-[11px] text-[var(--accent-ink)] tabular-nums">
                  est. ~${costSummaryCard.estUsd < 0.01 ? costSummaryCard.estUsd.toFixed(4) : costSummaryCard.estUsd.toFixed(2)}
                </span>
                <span className="font-mono text-[10.5px] text-[var(--ink-muted)] tabular-nums">
                  ({costSummaryCard.turns} {costSummaryCard.turns === 1 ? "turn" : "turns"} · in {costSummaryCard.uncachedInput.toLocaleString()} · cached {costSummaryCard.cachedRead.toLocaleString()} · out {costSummaryCard.totalOutput.toLocaleString()})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCostSummaryCard(null)}
                aria-label="Dismiss thread cost summary"
                className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* `!command` Quick Local Shell Card (runs locally without burning an LLM turn) */}
          {quickShellRun && (
            <div className="mb-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden">
              <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--code-header)] flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 min-w-0 font-mono">
                  <Terminal className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                  <span className="text-[var(--ink)] truncate">$ {quickShellRun.command}</span>
                  <span className="text-[10px] text-[var(--ink-muted)] shrink-0">
                    ({quickShellRun.cwdLabel})
                  </span>
                  {(!liveQuickShellEntry || liveQuickShellEntry.running) ? (
                    <span className="inline-flex items-center gap-1 text-[var(--accent-ink)] shrink-0">
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      <span>running</span>
                    </span>
                  ) : (
                    <span
                      className={`px-1.5 py-0.25 rounded text-[10px] font-medium shrink-0 ${
                        liveQuickShellEntry.exitCode === 0
                          ? "bg-[var(--success-soft)] text-[var(--success)]"
                          : "bg-[var(--danger-soft)] text-[var(--danger)]"
                      }`}
                    >
                      exit {liveQuickShellEntry.exitCode ?? "?"}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {(!liveQuickShellEntry || liveQuickShellEntry.running) && project && (
                    <button
                      type="button"
                      onClick={() => void api.stopTerminalRun(quickShellRun.runId).catch(() => undefined)}
                      title="Stop running command"
                      className="inline-flex items-center gap-1 h-5 px-2 rounded bg-[var(--danger-soft)] text-[var(--danger)] text-[10.5px] font-medium cursor-pointer"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span>Stop</span>
                    </button>
                  )}
                  {liveQuickShellEntry?.output && (
                    <button
                      type="button"
                      onClick={() => {
                        const snippet = liveQuickShellEntry.output.slice(-6000).trim();
                        const block = `Local shell command \`${quickShellRun.command}\` (exit ${liveQuickShellEntry.exitCode ?? "?"}):\n\`\`\`\n${snippet}\n\`\`\`\n\n`;
                        setInput((prev) => (prev.trim() ? `${prev}\n\n${block}` : block));
                        requestAnimationFrame(() => textareaRef.current?.focus());
                      }}
                      className="h-5 px-2 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] text-[10.5px] font-medium cursor-pointer transition-colors"
                    >
                      Attach to prompt
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void runQuickLocalShell(quickShellRun.command)}
                    title="Re-run command"
                    className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                  {liveQuickShellEntry?.output && (
                    <button
                      type="button"
                      onClick={() => {
                        void safeCopyText(liveQuickShellEntry.output).then((ok) => {
                          if (ok) {
                            setQuickShellCopied(true);
                            setTimeout(() => setQuickShellCopied(false), 1400);
                          }
                        });
                      }}
                      title="Copy output"
                      className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                    >
                      {quickShellCopied ? (
                        <Check className="w-3 h-3 text-[var(--success)]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setQuickShellRun(null)}
                    aria-label="Dismiss shell output"
                    className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <pre
                ref={quickShellPreRef}
                className="m-0 px-3 py-2 max-h-40 overflow-y-auto font-mono text-[11px] leading-[1.45] text-[var(--ink-secondary)] whitespace-pre-wrap break-words bg-[var(--bg-app)]"
              >
                {liveQuickShellEntry?.output
                  ? liveQuickShellEntry.output.slice(-6000)
                  : !liveQuickShellEntry || liveQuickShellEntry.running
                    ? "Running..."
                    : "(no output)"}
              </pre>
            </div>
          )}

          {/* :emoji shortcode autocomplete palette */}
          {emojiQuery !== null && filteredEmojis.length > 0 && (
            <div
              role="listbox"
              aria-label="Emoji suggestions"
              className="studio-popover absolute bottom-full left-0 mb-2 w-72 max-w-full rounded-xl p-1 z-30"
            >
              <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--ink-muted)] flex items-center justify-between">
                <span>Emoji matching :{emojiQuery}</span>
                <span className="font-mono text-[10px]">Tab / Enter</span>
              </div>
              <div className="max-h-56 overflow-y-auto space-y-0.5">
                {filteredEmojis.map((entry, i) => (
                  <button
                    key={`${entry.shortcode}-${entry.displayCode}`}
                    ref={(el) => {
                      if (i === emojiIdx && el) el.scrollIntoView({ block: "nearest" });
                    }}
                    type="button"
                    role="option"
                    aria-selected={i === emojiIdx}
                    onMouseEnter={() => setEmojiIdx(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectEmoji(entry);
                    }}
                    className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center gap-2.5 text-[12.5px] cursor-pointer transition-colors ${
                      i === emojiIdx
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <span className="text-[17px] leading-none w-5 text-center shrink-0">
                      {entry.emoji}
                    </span>
                    <span className="font-mono text-[12px] text-[var(--ink)] truncate">
                      :{entry.displayCode}:
                    </span>
                    {entry.displayCode !== entry.shortcode && (
                      <span className="ml-auto text-[10.5px] font-mono text-[var(--ink-muted)] truncate">
                        :{entry.shortcode}:
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(composerError || (hasRetryableVoice && lastVoicePcmRef.current && !isTranscribing)) && (
            <div
              role={composerError ? "alert" : "status"}
              className={`mb-2 px-3.5 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                composerError
                  ? "bg-[var(--danger-soft)] border-[var(--danger)]/25 text-[var(--danger)]"
                  : "bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--ink-secondary)]"
              }`}
            >
              <span className="break-words leading-relaxed">
                {composerError ?? "Voice recording paused before transcription finished."}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {hasRetryableVoice && lastVoicePcmRef.current && !isTranscribing && (
                  <button
                    type="button"
                    onClick={() => {
                      if (lastVoicePcmRef.current) {
                        void runVoiceTranscription(lastVoicePcmRef.current, draftKeyRef.current);
                      }
                    }}
                    className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--ink)] text-[11px] font-medium cursor-pointer"
                  >
                    Retry transcription
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Dismiss notice"
                  onClick={() => {
                    setComposerError(null);
                    setHasRetryableVoice(false);
                    lastVoicePcmRef.current = null;
                  }}
                  className="p-0.5 rounded hover:bg-[var(--bg-subtle-hover)] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {missingFiles.length > 0 && (
            <div role="alert" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--warning)]/40 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1 break-words">
                Reattach {missingFiles.join(", ")} before sending this restored draft.
              </span>
              <button type="button" onClick={() => fileInputRef.current?.click()}
                className="cursor-pointer font-medium text-[var(--accent-ink)] hover:underline">
                Choose files
              </button>
              <button type="button" onClick={() => setExpectedFiles([])}
                className="cursor-pointer text-[var(--ink-secondary)] hover:underline">
                Continue without missing files
              </button>
            </div>
          )}

          {storageFailed && (
            <div role="alert" className="mb-2 text-xs text-[var(--warning)]">
              Drafts could not be saved on this device. Copy your text before closing.
            </div>
          )}
          {unsent && (
            <div className="mb-2 flex items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs">
              <span className="shrink-0 font-medium">{unsent.deliveryUnknown ? "Delivery unknown · check chat first" : "Unsent draft"}</span>
              <span className="min-w-0 flex-1 truncate text-[var(--ink-secondary)]">
                {unsent.text.trim() || [...unsent.attachments.map((a) => a.name), ...(unsent.expectedFiles ?? [])].join(", ")}
              </span>
              <button
                type="button"
                disabled={sending || uploadingFiles}
                onClick={() => {
                  const remaining = outboxRef.current.filter(draft => draft !== unsent);
                  if (hasCurrentDraft) remaining.push({ key: draftKey, text: input, attachments, expectedFiles });
                  updateOutbox(remaining, unsent);
                  setInput(unsent.text);
                  setAttachments(unsent.attachments);
                  setExpectedFiles(unsent.expectedFiles ?? []);
                  setComposerError(null);
                  textareaRef.current?.focus();
                }}
                className="min-h-6 shrink-0 rounded px-2 bg-[var(--accent-soft)] text-[var(--accent-ink)] disabled:opacity-50"
              >
                {hasCurrentDraft ? "Swap drafts" : "Restore draft"}
              </button>
              <button
                type="button"
                aria-label="Discard unsent draft"
                onClick={() => updateOutbox(outboxRef.current.filter(draft => draft !== unsent))}
                className="grid size-6 shrink-0 place-items-center rounded hover:bg-[var(--bg-subtle-hover)]"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}

          {stashedPrompt && (
            <div className="mb-2 px-3 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] flex items-center justify-between gap-2 text-[11.5px]">
              <div className="min-w-0 flex items-center gap-2">
                <span className="px-1.5 py-0.25 rounded bg-[var(--bg-subtle-hover)] font-mono text-[10px] text-[var(--ink-muted)] shrink-0">
                  Stashed
                </span>
                <span className="text-[var(--ink-secondary)] truncate">
                  {stashedPrompt.text.trim() ||
                    `${stashedPrompt.attachments.length} attached ${stashedPrompt.attachments.length === 1 ? "file" : "files"}`}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const currentHasDraft = Boolean(input.trim() || attachments.length > 0 || expectedFiles.length > 0);
                    const nextRestore = stashedPrompt;
                    if (currentHasDraft) {
                      setStashedPrompt({ text: input, attachments, expectedFiles });
                    } else {
                      setStashedPrompt(null);
                    }
                    setInput(nextRestore.text);
                    setAttachments(nextRestore.attachments);
                    setExpectedFiles(nextRestore.expectedFiles ?? []);
                    requestAnimationFrame(() => textareaRef.current?.focus());
                  }}
                  className="h-5 px-2 rounded bg-[var(--accent-soft)] hover:bg-[var(--accent)] text-[var(--accent-ink)] hover:text-[var(--on-accent)] text-[10.5px] font-medium cursor-pointer transition-colors"
                >
                  Restore (Ctrl+S)
                </button>
                <button
                  type="button"
                  onClick={() => setStashedPrompt(null)}
                  aria-label="Discard stashed draft"
                  className="p-0.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          <div
            className={`composer-shell rounded-xl relative ${
              dragOverComposer ? "border-[var(--accent)] ring-1 ring-[var(--accent-soft)]" : ""
            }`}
          >
            {queuedCommands.length > 0 && (
              <div className="overflow-hidden rounded-t-[inherit]">
                <QueuedCommandsTray
                  key={thread?.id ?? "__new__"}
                  items={queuedCommands}
                  isThreadRunning={Boolean(thread?.isRunning)}
                  onSubmitNow={onSubmitQueuedNow}
                  onEdit={onEditQueuedCommand}
                  onDelete={onDeleteQueuedCommand}
                  onNotify={onNotify}
                />
              </div>
            )}
            {/* Hidden multimodal file picker */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,video/*,audio/*,.pdf,.md,.txt,.csv,.tsv,.log,.xml,.toml,.sh,.env,.json,.ts,.tsx,.js,.jsx,.py,.rb,.java,.c,.cpp,.h,.swift,.kt,.rs,.go,.css,.html,.vue,.svelte,.yaml,.yml,.sql"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleUploadFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />

            {/* Fallback browser directory input when OS native folder picker is unavailable */}
            <input
              ref={folderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  const chosen = Array.from(e.target.files)
                    .filter((f) => {
                      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
                      return !/(?:^|\/)(?:\.git|node_modules|dist|build|\.next|\.DS_Store)(?:\/|$)/.test(rel);
                    })
                    .slice(0, 30);
                  if (chosen.length > 0) {
                    void handleUploadFiles(chosen);
                  }
                  e.target.value = "";
                }
              }}
            />

            {/* Drag-and-drop overlay indicator */}
            {dragOverComposer && (
              <div className="absolute inset-0 z-10 rounded-2xl bg-[var(--bg-surface)]/92 backdrop-blur-xs flex items-center justify-center pointer-events-none">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--accent-ink)]">
                  <Paperclip className="w-4 h-4" />
                  <span>Drop files, images, or folders to attach</span>
                </div>
              </div>
            )}

            {/* Staged attachments strip */}
            {(attachments.length > 0 || uploadingFiles) && (
              <div className="px-3.5 pt-3 pb-1 flex flex-wrap items-center gap-2">
                {attachments.map((att) =>
                  att.kind === "image" && att.url ? (
                    <div
                      key={att.id}
                      className="group relative w-14 h-14 rounded-xl overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-canvas)] shrink-0"
                    >
                      <button
                        type="button"
                        onClick={() => openChatImageLightbox(att.url, att.name)}
                        className="w-full h-full cursor-pointer"
                        title={att.name}
                      >
                        <img
                          src={att.url}
                          alt={att.name}
                          className="w-full h-full object-cover"
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${att.name}`}
                        onClick={() => {
                          setAttachments((prev) => prev.filter((a) => a.id !== att.id));
                          if (!att.workspacePath && att.id) {
                            void api.deleteAttachment(att.id).catch(() => undefined);
                          }
                        }}
                        className="absolute top-1 right-1 w-4 h-4 rounded-full bg-black/75 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer transition-opacity"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      key={att.id}
                      title={att.localPath ?? att.workspacePath ?? att.name}
                      className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[11.5px] text-[var(--ink)] max-w-[260px]"
                    >
                      {att.kind === "folder" ? (
                        <Folder className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                      ) : att.kind === "video" ? (
                        <Film className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
                      ) : att.kind === "audio" ? (
                        <Volume2 className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                      ) : att.workspacePath ? (
                        <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                      )}
                      <span className="truncate font-mono text-[11px]">
                        {att.kind === "folder"
                          ? `${att.workspacePath ?? att.name}/`
                          : (att.workspacePath ?? att.name)}
                      </span>
                      {att.kind === "folder" && typeof att.folderFileCount === "number" && (
                        <span className="text-[10px] text-[var(--ink-muted)] shrink-0">
                          {att.folderFileCount}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${att.name}`}
                        onClick={() => {
                          setAttachments((prev) => prev.filter((a) => a.id !== att.id));
                          if (!att.workspacePath && att.kind !== "folder" && att.id) {
                            void api.deleteAttachment(att.id).catch(() => undefined);
                          }
                        }}
                        className="p-0.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )
                )}
                {uploadingFiles && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-subtle)] text-[11.5px] text-[var(--ink-muted)]">
                    <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-ink)]" />
                    <span>Uploading...</span>
                  </span>
                )}
              </div>
            )}

            {talk.phase && (
              <div className="talk-live">
                <div className="flex items-center gap-3">
                  <span role="status" className="flex items-center gap-2 text-xs font-medium shrink-0">
                    <span className="talk-dot" aria-hidden />
                    {talk.phase === "Waiting for reply" ? "Thinking" : talk.phase}
                  </span>
                  <div ref={talk.wave} aria-hidden="true" className="talk-wave" key={talk.phase} data-live={talk.phase === "Listening"}>
                    {Array.from({ length: 48 }, (_, i) => (
                      <i key={i} style={{ animationDelay: `${-i * 65}ms` }} />
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {talk.phase === "Speaking" && (
                      <button type="button" className="text-xs font-medium cursor-pointer text-[var(--accent-ink)]" onClick={talk.skip}>Skip reply</button>
                    )}
                    <button autoFocus type="button" className="talk-end" aria-label="End talk" title="End talk (Esc)" onClick={() => talk.end()}>
                      <X className="size-4" />
                    </button>
                    {talk.phase === "Listening" && (
                      <button type="button" className="talk-send" aria-label="Send now" title="Send now" onClick={talk.sendNow}>
                        <ArrowUp className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
                {(talk.phase === "Listening" || talk.phase === "Transcribing") && (
                  <div dir="auto" className="text-[13px] leading-5 mt-1 break-words">
                    {talk.transcript && <span>{talk.transcript} </span>}
                    <span className="text-[var(--ink-muted)] text-xs">{talk.micHint || (talk.phase === "Listening" ? "Pause to send" : "Finishing transcript…")}</span>
                  </div>
                )}
              </div>
            )}

            {/* Live local voice recording or transcribing strip (keep ticking timer outside aria-live so VoiceOver never speaks into the mic) */}
            {(isRecording || isTranscribing) && (
              <div className="mx-3.5 mt-3 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-strong)] space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  {isRecording ? (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-[var(--danger)] animate-pulse shrink-0" />
                        <span className="text-xs font-medium text-[var(--ink)] shrink-0">
                          Listening
                        </span>
                        <span
                          aria-live="off"
                          className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0"
                        >
                          {Math.floor(recordSeconds / 60)}:
                          {String(recordSeconds % 60).padStart(2, "0")}
                        </span>
                        {recordSeconds >= 330 && (
                          <span className="px-1.5 py-0.5 rounded bg-[var(--warning-soft)] text-[var(--warning)] text-[10px] font-medium shrink-0">
                            Max 6:00 soon
                          </span>
                        )}
                        <div className="flex items-center gap-[3px] h-5 pl-1 shrink-0">
                          {Array.from({ length: 14 }).map((_, idx) => (
                            <span
                              key={idx}
                              ref={(el) => {
                                waveformBarRefs.current[idx] = el;
                              }}
                              className="w-[2.5px] h-4 rounded-full bg-[var(--ink-secondary)] origin-center will-change-transform transition-transform duration-75"
                              style={{ transform: "scaleY(0.2)" }}
                            />
                          ))}
                        </div>
                        {micLooksSilent && (
                          <span className="text-[11px] text-[var(--warning)] truncate">
                            No mic signal detected
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={cancelVoiceRecording}
                          className="px-2.5 py-1 rounded-lg text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void finishVoiceRecording()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 cursor-pointer transition-opacity"
                        >
                          <Check className="w-3 h-3" />
                          <span>Done</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <div
                      role="status"
                      className="w-full flex items-center justify-between gap-2 text-xs text-[var(--ink-secondary)]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--ink-secondary)] shrink-0" />
                        <span className="truncate">
                          {voiceStatus?.loading && voiceStatus.progressLabel
                            ? voiceStatus.progressLabel
                            : liveTranscript
                              ? "Polishing transcript..."
                              : "Transcribing locally..."}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={cancelVoiceTranscription}
                        className="px-2 py-0.5 rounded-md text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                {liveTranscript && (
                  <p
                    dir="auto"
                    className="text-[12px] text-[var(--ink-secondary)] leading-relaxed line-clamp-2 pl-4 border-l-2 border-[var(--border-strong)]"
                  >
                    {liveTranscript}
                  </p>
                )}
              </div>
            )}

            {showHint && (
              <div className="flex items-center gap-2 pl-3.5 pr-2 pt-1.5 text-[11.5px] text-[var(--ink-muted)]">
                <span id="composer-commands" className="flex-1">
                  <kbd>/</kbd> commands · <kbd>@</kbd> files or experts · <kbd>⌘K</kbd> command palette
                </span>
                <button type="button" aria-label="Dismiss composer tips" onClick={dismissComposerHint}
                  className="p-1 rounded cursor-pointer hover:bg-[var(--bg-subtle-hover)]">
                  <X className="size-3" />
                </button>
              </div>
            )}
            {!decision && !thread?.isRunning && !sending && !composerError && !unsent && !missingFiles.length && (
              <ContextActionHint text={input} actions={{
                "show-cost": thread ? () => showCostSummaryRef.current() : undefined,
                inspector: onOpenInspectorTab ? () => onOpenInspectorTab("changes") : undefined,
                handoff: onOpenHandoffModal,
                "find-in-thread": messages.length ? () => window.dispatchEvent(new CustomEvent("bldy:find-in-thread")) : undefined,
                "switch-model": () => setModelSelectOpenToken(n => n + 1),
                shortcuts: () => window.dispatchEvent(new CustomEvent("bldy:open-shortcuts")),
              }} />
            )}
            {decision && !expertsOnly && (
              <div className="flex flex-wrap items-center gap-2 px-3.5 pt-2 text-[11.5px] text-[var(--ink-secondary)]">
                <span role="status">{decision === "ask" ? "Ask before proceeding" : "Use recommended defaults"}</span>
                <button type="button" className="min-h-6 text-[var(--accent-ink)] underline cursor-pointer"
                  title="Add an editable instruction to your message"
                  onClick={() => {
                    setInput(changeDecision(input, decision === "ask" ? "defaults" : "ask"));
                    textareaRef.current?.focus();
                  }}>
                  {decision === "ask" ? "Use defaults" : "Ask first"}
                </button>
              </div>
            )}
            {isForumTriggerDraft && (
              <div className="px-3.5 pt-2.5 pb-0 flex items-center gap-1.5 text-[11px] text-[var(--accent-ink)]">
                <MessagesSquare className="w-3 h-3 shrink-0" />
                <span>
                  Team Forum triggered: your expert squad will debate and align directly in chat.
                </span>
              </div>
            )}

            <textarea
              ref={textareaRef}
              rows={1}
              dir="auto"
              hidden={Boolean(talk.phase)}
              aria-label="Message composer"
              aria-describedby={showHint ? "composer-commands" : undefined}
              value={input}
              onChange={(e) => handleInputChange(e.target.value)}
              onClick={(e) =>
                syncComposerAutocomplete(
                  e.currentTarget.value,
                  e.currentTarget.selectionStart ?? e.currentTarget.value.length
                )
              }
              onKeyUp={(e) => {
                if (
                  e.key === "ArrowLeft" ||
                  e.key === "ArrowRight" ||
                  e.key === "Home" ||
                  e.key === "End"
                ) {
                  syncComposerAutocomplete(
                    e.currentTarget.value,
                    e.currentTarget.selectionStart ?? e.currentTarget.value.length
                  );
                }
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              onBlur={() => {
                setTimeout(() => {
                  setMentionQuery(null);
                  setSlashQuery(null);
                  setEmojiQuery(null);
                }, 120);
              }}
              placeholder={
                thread?.isRunning
                  ? "Queue next command..."
                  : normalizedPermissionMode === "plan"
                    ? "Ask for a read-only plan or review..."
                    : "Ask anything..."
              }
              className="w-full min-h-[42px] px-3.5 pt-2.5 pb-1 bg-transparent text-[14.5px] leading-snug text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-none focus:outline-none"
            />

            <div className="px-2 pb-1.5 pt-0 flex items-center justify-between gap-1">
              <div className="flex flex-wrap items-center gap-0.5 min-w-0">
                {/* Attach files, images, or folders menu */}
                <div ref={attachMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    aria-label="Attach files or folders"
                    aria-expanded={attachMenuOpen}
                    aria-haspopup="menu"
                    title="Add files, images, or folders to chat (or paste with Cmd+V)"
                    disabled={pickingFolders}
                    onClick={() => setAttachMenuOpen((open) => !open)}
                    className={`inline-flex items-center justify-center w-6 h-6 rounded cursor-pointer transition-colors disabled:opacity-45 ${
                      attachMenuOpen
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    {pickingFolders ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Paperclip className="w-3 h-3" />
                    )}
                  </button>

                  {attachMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Add files or folders"
                      className="studio-popover absolute bottom-full left-0 mb-2 w-60 rounded-xl p-1 z-30"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          fileInputRef.current?.click();
                        }}
                        className="w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5 text-[var(--ink-secondary)] mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-[var(--ink)] leading-snug">
                            Add files or images
                          </div>
                          <div className="text-[10.5px] text-[var(--ink-muted)] leading-snug">
                            Images, PDFs, code, audio
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handlePickFoldersForChat()}
                        className="w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-[var(--ink-secondary)] mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-[var(--ink)] leading-snug">
                            Add folder(s)
                          </div>
                          <div className="text-[10.5px] text-[var(--ink-muted)] leading-snug">
                            Pick local folder(s) from Finder
                          </div>
                        </div>
                      </button>

                      {project && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={handleOpenProjectMentionPicker}
                          className="w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-[var(--ink-secondary)] mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-[12px] font-medium text-[var(--ink)] leading-snug">
                              Project files & folders
                            </div>
                            <div className="text-[10.5px] text-[var(--ink-muted)] leading-snug">
                              Search workspace with @
                            </div>
                          </div>
                        </button>
                      )}

                      {onOpenMcpSettings && (
                        <>
                          <div className="my-1 border-t border-[var(--border)]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setAttachMenuOpen(false);
                              onOpenMcpSettings();
                            }}
                            className="w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                          >
                            <Plug className="w-3.5 h-3.5 text-[var(--accent-ink)] mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-[12px] font-medium text-[var(--ink)] leading-snug">
                                Add MCP server
                              </div>
                              <div className="text-[10.5px] text-[var(--ink-muted)] leading-snug">
                                Connect external tools or type /mcp add
                              </div>
                            </div>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {modelOptions.length > 0 && (
                  <CustomSelect
                    compact
                    ariaLabel={`Model and reasoning effort for ${selection.name}`}
                    placement="up"
                    value={compositeModelValue}
                    triggerMeta={activeThoughtLabel}
                    options={modelOptions}
                    openTriggerToken={modelSelectOpenToken}
                    onCloseReturnFocus={() => requestAnimationFrame(() => textareaRef.current?.focus())}
                    onChange={(v) => {
                      const sep = v.indexOf("::");
                      if (sep !== -1) {
                        const nextProviderId = v.slice(0, sep);
                        const nextModel = v.slice(sep + 2);
                        const targetProv = catalog.find((p) => p.providerId === nextProviderId);
                        if (!targetProv?.models.some((m) => m.value === nextModel)) {
                          onOpenAntigravityModal();
                          return;
                        }
                        onUpdateThreadPrefs({
                          providerId: nextProviderId,
                          model: nextModel,
                          ...(nextProviderId !== currentProviderId && { thoughtLevel: targetProv.defaultThoughtLevel }),
                        });
                      } else {
                        onUpdateThreadPrefs({ model: v });
                      }
                    }}
                    minMenuWidth={248}
                    searchable
                    searchPlaceholder="Search models..."
                    emptySearchLabel="No matching models"
                    footer={
                      thoughtLevelOptions.length > 0 ? (
                        <SteppedSlider
                          label="Reasoning"
                          ariaLabel="Reasoning effort"
                          icon={<Brain className="w-3 h-3" />}
                          value={activeThought ?? thoughtLevelOptions[0].value}
                          options={thoughtLevelOptions.map((lvl) => ({
                            value: lvl.value,
                            label: lvl.label,
                            description: lvl.description,
                          }))}
                          onChange={(val) => onUpdateThreadPrefs({ thoughtLevel: val })}
                        />
                      ) : undefined
                    }
                  />
                )}

                <CustomSelect
                  compact
                  ariaLabel="Permissions for this thread"
                  placement="up"
                  value={normalizedPermissionMode}
                  options={permissionOptions}
                  onChange={choosePermission}
                  minMenuWidth={236}
                />
                <ExpertRoutingPicker
                  projectId={project.id}
                  prompt={input.trim()}
                  depth={consultationDepth}
                  onChange={(depth) => onUpdateThreadPrefs({ consultationDepth: depth })}
                />
              </div>

              <div className="shrink-0 flex items-center gap-1">
                {!talk.phase && <>
                <button
                  type="button"
                  ref={talkButton}
                  aria-label="Talk hands-free. Sends after a pause and reads replies aloud."
                  aria-pressed={Boolean(talk.phase)}
                  title={talk.phase ? "End talk" : input.trim() || attachments.length ? "Clear your draft to talk" : "Start Talk · Sends after a pause and reads replies aloud"}
                  disabled={!talk.phase && (talkBlocked || talkBusy)}
                  onClick={() => {
                    if (talk.phase) talk.end();
                    else if (!startingVoiceRef.current) talk.open();
                  }}
                  className="inline-flex items-center justify-center size-6 rounded cursor-pointer text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle-hover)] aria-pressed:text-[var(--accent-ink)] disabled:opacity-40"
                >
                  <AudioLines className="size-3.5" />
                </button>
                {/* Local Whisper Voice Dictation button */}
                <button
                  type="button"
                  aria-pressed={isRecording}
                  aria-label={isRecording ? "Stop voice dictation" : "Voice dictation (local model)"}
                  title={
                    isRecording
                      ? "Click to stop and transcribe locally"
                      : "Voice dictation (local Whisper, Alt+Space)"
                  }
                  disabled={isTranscribing || Boolean(talk.phase)}
                  onClick={() => {
                    if (isRecording) void finishVoiceRecording();
                    else void startVoiceRecording();
                  }}
                  className={`inline-flex items-center justify-center w-6 h-6 rounded cursor-pointer transition-colors disabled:opacity-40 ${
                    isRecording
                      ? "bg-[var(--danger-soft)] text-[var(--danger)] ring-1 ring-[var(--danger)]/40"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                  }`}
                >
                  {isTranscribing ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-ink)]" />
                  ) : (
                    <Mic className="w-3 h-3" />
                  )}
                </button>

                </>}
                {talk.phase && !thread?.isRunning ? null : thread?.isRunning && !input.trim() && attachments.length === 0 ? (
                  <button
                    type="button"
                    onClick={onStopThread}
                    className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-medium bg-[var(--danger-solid)] text-white cursor-pointer hover:opacity-90 transition-opacity"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <>
                    {thread?.isRunning && (
                      <>
                        {!/^(?:!|\/btw\b)/i.test(input.trim()) && (
                          <button
                            type="button"
                            onClick={() => void handleSubmit(undefined, { immediate: true })}
                            disabled={(!input.trim() && attachments.length === 0) || sending || uploadingFiles || missingFiles.length > 0}
                            aria-label="Steer active turn immediately"
                            title="Steer active turn immediately (Alt+Enter or Cmd+Shift+Enter)"
                            className="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-[var(--accent-soft)] hover:bg-[var(--accent)] text-[var(--accent-ink)] hover:text-[var(--on-accent)] text-[10.5px] font-medium cursor-pointer disabled:opacity-35 transition-colors"
                          >
                            <Zap className="w-2.5 h-2.5" />
                            <span>Steer</span>
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label="Stop generation"
                          title="Stop generation"
                          onClick={onStopThread}
                          className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] hover:bg-[var(--danger-solid)] hover:text-white cursor-pointer transition-colors"
                        >
                          <Square className="w-2.5 h-2.5 fill-current" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSubmit()}
                      disabled={(!input.trim() && attachments.length === 0) || sending || uploadingFiles || missingFiles.length > 0}
                      aria-label={
                        /^!./.test(input.trim())
                          ? "Run local shell command"
                          : /^\/btw\b/i.test(input.trim())
                            ? "Run /btw in side sidebar"
                            : thread?.isRunning
                              ? "Queue next command"
                              : "Send message"
                      }
                      title={
                        uploadingFiles
                          ? "Wait for attachment upload to finish"
                          : /^!./.test(input.trim())
                            ? "Run local shell command in workspace (no AI turn)"
                            : /^\/btw\b/i.test(input.trim())
                              ? "Run /btw command in the side sidebar"
                              : thread?.isRunning
                                ? "Queue next command (runs after current task finishes)"
                                : "Send message"
                      }
                      className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed transition-opacity"
                    >
                      {/^!./.test(input.trim()) ? (
                        <Terminal className="w-3 h-3" />
                      ) : (
                        <ArrowUp className="w-3 h-3 stroke-[2.25]" />
                      )}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
};

const UI_CODE_FILE_RE =
  /\.(?:tsx|jsx|vue|svelte|astro|html|htm|css|scss|sass|less|swift|dart|kt|kts|storyboard|xib|qml)$/i;
const APP_CODE_FILE_RE =
  /\.(?:tsx?|jsx?|mjs|cjs|vue|svelte|astro|html|htm|css|scss|sass|less|swift|dart|kt|kts|py|rb|go|rs|php|java|cs|c|cpp|h|m|mm|sql|graphql|prisma)$/i;
const NON_CODE_ASSET_RE =
  /\.(?:md|mdx|txt|png|jpe?g|webp|gif|bmp|ico|svg|mp4|mov|webm|mp3|wav|ogg|m4a|pdf|csv|log|json|ya?ml|toml|lock)$/i;
const EDIT_TOOL_NAME_RE =
  /^(?:edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content|apply_patch|patch|fileChange|str_replace_editor|create_file)$/i;
const MEDIA_GEN_TOOL_RE =
  /image[-_]?gen|generate[-_]?image|nano[-_]?banana|imagen|dalle|video[-_]?gen|tts|audio[-_]?gen/i;
const INTERNAL_META_PATH_RE = /(?:^|[/\\])\.(?:bldy|harness)(?:[/\\]|$)/i;

function extractPathsFromToolCall(tc: ToolCallRecord): string[] {
  const paths = new Set<string>();
  const push = (val: unknown) => {
    if (typeof val !== "string") return;
    const trimmed = val.trim().replace(/^["'`]|["'`]$/g, "");
    if (trimmed && !/^https?:\/\//i.test(trimmed)) paths.add(trimmed);
  };

  for (const loc of tc.locations ?? []) push(loc);

  if (tc.rawInput && typeof tc.rawInput === "object" && !Array.isArray(tc.rawInput)) {
    const inp = tc.rawInput as Record<string, unknown>;
    for (const key of ["Path", "path", "TargetFile", "filePath", "FilePath", "file", "AbsolutePath"]) {
      push(inp[key]);
    }
  }

  if (tc.diffText) {
    const diffHeaderRe = /^(?:\+\+\+|---)\s+(?:[ab]\/)?([^\t\r\n]+)/gm;
    let m: RegExpExecArray | null;
    while ((m = diffHeaderRe.exec(tc.diffText)) !== null) {
      const candidate = m[1].trim();
      if (candidate && candidate !== "/dev/null") push(candidate);
    }
  }

  if (paths.size === 0 && tc.title) {
    const titlePathMatches = tc.title.match(/[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,10}\b/g) ?? [];
    for (const m of titlePathMatches) push(m);
  }

  return Array.from(paths);
}

/**
 * Only offer "Record UAT" when the turn actually implemented or changed runnable UI/app features
 * (never on image generation, pure Q&A, plans/audits, docs-only edits, or clarifying forms).
 */
function shouldOfferUatRecording(message: Message, hasQuestionForms: boolean): boolean {
  if (message.role !== "assistant" || message.status !== "done") return false;
  if (hasQuestionForms) return false;
  if ((message.attachments ?? []).some((a) => a.kind === "video")) return false;
  if (message.toolCalls.some((tc) => (tc.videos?.length ?? 0) > 0)) return false;
  if (message.toolCalls.length === 0) return false;

  const editedCodeFiles = new Set<string>();
  let touchedUiCode = false;
  let unknownCodeEdits = 0;
  let changedDiffLines = 0;
  let hasBuildOrBrowserCheck = false;

  for (const tc of message.toolCalls) {
    if (tc.status === "failed") continue;
    const nameTitle = `${tc.name ?? ""} ${tc.title ?? ""}`;

    if (
      /browser|chrome|devtools|navigate_page|take_screenshot|playwright|\b(build|test|dev|start|preview)\b/i.test(
        nameTitle
      ) &&
      !MEDIA_GEN_TOOL_RE.test(nameTitle)
    ) {
      hasBuildOrBrowserCheck = true;
    }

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
        } else if (!NON_CODE_ASSET_RE.test(p) && tc.diffText) {
          editedCodeFiles.add(p);
        }
      }
    } else if (tc.diffText) {
      unknownCodeEdits++;
    }
  }

  const totalCodeEdits = editedCodeFiles.size + unknownCodeEdits;
  if (totalCodeEdits === 0) return false;

  return (
    touchedUiCode ||
    totalCodeEdits >= 2 ||
    changedDiffLines >= 25 ||
    (totalCodeEdits >= 1 && hasBuildOrBrowserCheck)
  );
}

const MessageRow: React.FC<{
  message: Message;
  projectId: string;
  experts: ExpertSummary[];
  isThreadRunning: boolean;
  isThreadMuted?: boolean;
  livePhase?: string | null;
  livePlan?: LiveTurnPlan | null;
  onPlanAction?: (payload: {
    action: "focus" | "skip" | "toggle" | "add";
    stepId?: string;
    title?: string;
  }) => Promise<void> | void;
  qaUatJob?: QaUatJob | null;
  isLatestMessage: boolean;
  isLatestAssistant: boolean;
  liveWebServers?: RunningServerItem[];
  onOpenServerInChrome?: (url: string) => Promise<void> | void;
  onStopRunningServer?: (server: RunningServerItem) => Promise<void> | void;
  onRetry: () => void;
  onRewindToComposer: (
    messageId: string,
    opts?: { restoreFiles?: boolean; filesOnly?: boolean }
  ) => Promise<void>;
  onEditAndResend: (messageId: string, newContent: string) => Promise<boolean | void>;
  onForkFromMessage: (messageId: string) => void;
  onOpenLightbox: (url: string, name: string) => void;
  onOpenForumTopic: (topicId: string) => void;
  onDiscussInForum: (objective: string, participantSlugs: string[]) => void;
  showReplyUsage: boolean;
  onRequestUatVideo?: (messageId: string) => void;
  onInspectQaUatJob?: (messageId: string) => void;
  onCancelQaUatJob?: (jobId: string) => Promise<void> | void;
  onDismissQaUatJob?: (messageId: string) => void;
  onDraftPrompt?: (promptText: string) => void;
  onOpenQuestionDock?: () => void;
  onOpenMcpSettings?: () => void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}> = React.memo(({
  message,
  projectId,
  experts,
  isThreadRunning,
  isThreadMuted = false,
  livePhase = null,
  livePlan = null,
  onPlanAction,
  qaUatJob = null,
  isLatestMessage,
  isLatestAssistant,
  liveWebServers,
  onOpenServerInChrome,
  onStopRunningServer,
  onRetry,
  onRewindToComposer,
  onEditAndResend,
  onForkFromMessage,
  onOpenLightbox,
  onOpenForumTopic,
  onDiscussInForum,
  showReplyUsage,
  onRequestUatVideo,
  onInspectQaUatJob,
  onCancelQaUatJob,
  onDismissQaUatJob,
  onDraftPrompt,
  onOpenQuestionDock,
  onOpenMcpSettings,
  onNotify,
}) => {
  const [expandedPanel, setExpandedPanel] = useState<string | null>(null);
  const [showThoughts, setShowThoughts] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);
  const [busyAction, setBusyAction] = useState(false);
  const [rewindMenuOpen, setRewindMenuOpen] = useState(false);
  const [savingMemoryFor, setSavingMemoryFor] = useState<string | null>(null);
  const [memorySavedSlugs, setMemorySavedSlugs] = useState<Set<string>>(new Set());
  const [openingServerId, setOpeningServerId] = useState<string | null>(null);
  const [stoppingServerId, setStoppingServerId] = useState<string | null>(null);
  const [copiedServerId, setCopiedServerId] = useState<string | null>(null);
  const expertBySlug = useMemo(() => {
    const map = new Map<string, ExpertSummary>();
    for (const ex of experts) map.set(ex.slug, ex);
    return map;
  }, [experts]);

  const questionExtraction = useMemo(
    () =>
      message.role === "assistant"
        ? extractQuestionForms(
            message.content,
            message.toolCalls,
            message.status === "streaming"
          )
        : {
            cleanedContent: message.content,
            forms: [],
            hasPendingFormBlock: false,
            consumedToolCallIds: new Set<string>(),
          },
    [message.role, message.content, message.toolCalls, message.status]
  );

  const expertDispatchData = useMemo(
    () =>
      message.role === "assistant"
        ? extractExpertDispatches(
            message.toolCalls,
            message.consultations,
            message.orchestration,
            experts
          )
        : {
            dispatches: [],
            consumedToolCallIds: new Set<string>(),
            matchedExpertSlugs: [],
          },
    [message.role, message.toolCalls, message.consultations, message.orchestration, experts]
  );

  const forumExtraction = useMemo(
    () =>
      message.role === "assistant"
        ? extractInlineForumBlocks(questionExtraction.cleanedContent)
        : { forums: [], cleanedContent: questionExtraction.cleanedContent },
    [message.role, questionExtraction.cleanedContent]
  );

  const mcpExtraction = useMemo(
    () =>
      message.role === "assistant"
        ? extractMcpInstallBlocks(forumExtraction.cleanedContent)
        : { cleanedContent: forumExtraction.cleanedContent, blocks: [] },
    [message.role, forumExtraction.cleanedContent]
  );

  const visualExtraction = useMemo(
    () =>
      message.role === "assistant"
        ? extractVisualBriefs(mcpExtraction.cleanedContent, message.status === "streaming")
        : {
            segments: mcpExtraction.cleanedContent
              ? [{ type: "markdown" as const, content: mcpExtraction.cleanedContent }]
              : [],
            hasPendingVisualBlock: false,
            dispatchNotes: [],
            hasVisualBrief: false,
          },
    [message.role, mcpExtraction.cleanedContent, message.status]
  );

  const offerUatRecording = useMemo(
    () => shouldOfferUatRecording(message, questionExtraction.forms.length > 0),
    [message, questionExtraction.forms.length]
  );

  const visibleToolCalls = useMemo(
    () =>
      message.toolCalls.filter(
        (tc) =>
          !questionExtraction.consumedToolCallIds.has(tc.toolCallId) &&
          !expertDispatchData.consumedToolCallIds.has(tc.toolCallId)
      ),
    [
      message.toolCalls,
      questionExtraction.consumedToolCallIds,
      expertDispatchData.consumedToolCallIds,
    ]
  );

  const { commandsByStep, remainingTools } = useMemo(() => {
    const owners = new Map<string, string>();
    for (const step of livePlan?.steps ?? []) {
      for (const id of step.toolCallIds ?? []) owners.set(id, step.id);
    }
    const commandsByStep = new Map<string, ToolCallRecord[]>();
    const remainingTools = visibleToolCalls.filter(call => {
      const owner = owners.get(call.toolCallId);
      if (!owner || !classifyToolCall(call).isTerminal) return true;
      const commands = commandsByStep.get(owner) ?? [];
      commands.push(call);
      commandsByStep.set(owner, commands);
      return false;
    });
    return { commandsByStep, remainingTools };
  }, [visibleToolCalls, livePlan]);

  const handleCopyMessage = async () => {
    const ok = await safeCopyText(message.content);
    if (ok) {
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 1600);
    }
  };

  if (message.role === "system") {
    return (
      <div className="px-3 py-1.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border)] text-[11.5px] text-[var(--ink-muted)] text-center">
        {message.content}
      </div>
    );
  }

  if (message.role === "user") {
    const atts = message.attachments ?? [];
    const images = atts.filter((a) => a.kind === "image" && a.url);
    const otherAtts = atts.filter((a) => a.kind !== "image" || !a.url);

    return (
      <div className="group flex justify-end">
        <div className="max-w-[82%] space-y-2 flex flex-col items-end">
          {images.length > 0 && (
            <div
              className={
                images.length >= 2
                  ? "comparison-grid grid gap-2 w-full max-w-[640px]"
                  : "flex flex-wrap justify-end gap-2"
              }
            >
              {images.map((img) => (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => onOpenLightbox(img.url, img.name)}
                  className={
                    images.length >= 2
                      ? "rounded-xl overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--accent)] transition-colors cursor-zoom-in aspect-square w-full"
                      : "rounded-xl overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--accent)] transition-colors cursor-zoom-in"
                  }
                >
                  <img
                    src={img.url}
                    alt={img.name}
                    className={
                      images.length >= 2
                        ? "w-full h-full object-contain block"
                        : "max-w-[220px] max-h-[160px] object-contain block"
                    }
                  />
                </button>
              ))}
            </div>
          )}

          {otherAtts.length > 0 && (
            <div className="flex flex-wrap justify-end gap-1.5">
              {otherAtts.map((att) =>
                att.kind === "video" && att.url ? (
                  <div
                    key={att.id}
                    className="rounded-xl overflow-hidden border border-[var(--border-strong)] bg-[#09090b] max-w-[340px] w-full"
                  >
                    <CustomVideoPlayer
                      src={att.url}
                      title={att.name}
                      threadMuted={isThreadMuted}
                      compact
                      maxHeightClass="max-h-[210px]"
                      downloadUrl={`${att.url}?download=1`}
                    />
                  </div>
                ) : att.kind === "audio" && att.url ? (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[11px] text-[var(--ink-secondary)]"
                  >
                    {isThreadMuted ? (
                      <VolumeX className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                    )}
                    <span className="font-mono truncate max-w-[140px]">{att.name}</span>
                    <audio
                      controls
                      muted={isThreadMuted}
                      preload="metadata"
                      src={att.url}
                      className="h-7 max-w-[180px]"
                    />
                  </div>
                ) : att.kind === "folder" ? (
                  <span
                    key={att.id}
                    title={att.localPath ?? att.workspacePath ?? att.name}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[11px] font-mono text-[var(--ink-secondary)]"
                  >
                    <Folder className="w-3 h-3 text-[var(--accent-ink)] shrink-0" />
                    <span>{`${att.workspacePath ?? att.name}/`}</span>
                    {typeof att.folderFileCount === "number" && (
                      <span className="text-[10px] text-[var(--ink-muted)]">
                        {att.folderFileCount} {att.folderFileCount === 1 ? "file" : "files"}
                      </span>
                    )}
                  </span>
                ) : att.url && !att.workspacePath ? (
                  <a
                    key={att.id}
                    href={att.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open or download ${att.name}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[11px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink)] transition-colors"
                  >
                    <FileText className="w-3 h-3 text-[var(--ink-muted)]" />
                    <span>{att.name}</span>
                  </a>
                ) : (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[11px] font-mono text-[var(--ink-secondary)]"
                  >
                    <FileCode2 className="w-3 h-3 text-[var(--accent-ink)]" />
                    <span>{att.workspacePath ?? att.name}</span>
                  </span>
                )
              )}
            </div>
          )}

          {isEditing ? (
            <div className="w-full max-w-full min-w-0 p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] space-y-2">
              <textarea
                rows={4}
                autoFocus
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setIsEditing(false);
                    setEditDraft(message.content);
                  } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    if ((!editDraft.trim() && atts.length === 0) || busyAction) return;
                    setBusyAction(true);
                    void onEditAndResend(message.id, editDraft)
                      .then((committed) => {
                        if (committed !== false) setIsEditing(false);
                      })
                      .catch((err) =>
                        onNotify?.(
                          "error",
                          err instanceof Error ? err.message : "Could not resend edited message."
                        )
                      )
                      .finally(() => setBusyAction(false));
                  }
                }}
                className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] focus:border-[var(--border-strong)] text-[13px] leading-snug text-[var(--ink)] resize-y"
              />
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] text-[var(--ink-muted)]">
                  Rewinds later turns and reruns cleanly
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setEditDraft(message.content);
                    }}
                    className="h-7 px-2.5 rounded-md text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={(!editDraft.trim() && atts.length === 0) || busyAction}
                    onClick={() => {
                      setBusyAction(true);
                      void onEditAndResend(message.id, editDraft)
                        .then((committed) => {
                          if (committed !== false) setIsEditing(false);
                        })
                        .catch((err) =>
                          onNotify?.(
                            "error",
                            err instanceof Error ? err.message : "Could not resend edited message."
                          )
                        )
                        .finally(() => setBusyAction(false));
                    }}
                    className="h-7 px-3 rounded-md text-[11.5px] font-medium bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)] cursor-pointer disabled:opacity-45"
                  >
                    {busyAction ? "Sending..." : "Save and resend"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            message.content && (
              <div
                dir="auto"
                className="max-w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[14.5px] leading-snug text-[var(--ink)] whitespace-pre-wrap break-words"
              >
                {displayListText(message.content)}
              </div>
            )
          )}

          {/* User message hover action bar: Copy, Edit, Rewind, Branch */}
          {!isEditing && (
            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 pr-1">
              {message.content && (
                <button
                  type="button"
                  onClick={() => void handleCopyMessage()}
                  title="Copy message"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                >
                  {copiedMsg ? (
                    <Check className="w-3 h-3 text-[var(--success)]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedMsg ? "Copied" : "Copy"}</span>
                </button>
              )}

              <button
                type="button"
                disabled={busyAction || isThreadRunning}
                onClick={() => {
                  setEditDraft(message.content);
                  setIsEditing(true);
                }}
                title="Edit and resend from here"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors disabled:opacity-40"
              >
                <Pencil className="w-3 h-3" />
                <span>Edit</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  disabled={busyAction || isThreadRunning}
                  onClick={() => {
                    if (message.checkpointRef) {
                      setRewindMenuOpen((o) => !o);
                    } else {
                      setBusyAction(true);
                      void onRewindToComposer(message.id).finally(() => setBusyAction(false));
                    }
                  }}
                  title={
                    message.checkpointRef
                      ? "Rewind conversation or restore pre-turn Git file checkpoint"
                      : "Rewind conversation to here and restore into composer"
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors disabled:opacity-40"
                >
                  <Undo2 className="w-3 h-3" />
                  <span>Rewind</span>
                  {message.checkpointRef && <ChevronDown className="w-2.5 h-2.5 opacity-70" />}
                </button>
                {rewindMenuOpen && message.checkpointRef && (
                  <div
                    role="menu"
                    aria-label="Rewind options"
                    onMouseLeave={() => setRewindMenuOpen(false)}
                    className="studio-popover absolute right-0 bottom-full mb-1.5 z-40 w-[216px] rounded-xl p-1 space-y-0.5 text-left"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setRewindMenuOpen(false);
                        setBusyAction(true);
                        void onRewindToComposer(message.id, { restoreFiles: false }).finally(() =>
                          setBusyAction(false)
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-[11.5px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer text-left"
                    >
                      Rewind chat only
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRewindMenuOpen(false);
                        setBusyAction(true);
                        void onRewindToComposer(message.id, { restoreFiles: true }).finally(() =>
                          setBusyAction(false)
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)]/60 cursor-pointer text-left"
                    >
                      Restore files & rewind chat
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRewindMenuOpen(false);
                        setBusyAction(true);
                        void onRewindToComposer(message.id, { filesOnly: true }).finally(() =>
                          setBusyAction(false)
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer text-left"
                    >
                      Restore files only
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onForkFromMessage(message.id)}
                title="Branch a new thread from this message"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
              >
                <GitFork className="w-3 h-3" />
                <span>Branch</span>
              </button>

              {isLatestMessage && !isThreadRunning && (
                <button
                  type="button"
                  onClick={onRetry}
                  title="Run this message now"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer transition-colors"
                >
                  <Zap className="w-3 h-3" />
                  <span>Run</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const buildMemoryExcerptForSlug = (slug: string): string => {
    // Only prefer consultation.brief for deep_panel teammate briefs (fast_grounded briefs are raw playbook excerpts)
    const consultation = message.consultations.find((c) => c.slug === slug);
    if (
      consultation?.mode === "deep_panel" &&
      consultation.brief &&
      consultation.brief.trim().length > 24
    ) {
      return consultation.brief.trim().slice(0, 900);
    }
    const dispatch = expertDispatchData.dispatches.find((d) => d.slug === slug);
    if (dispatch?.outputPreview && dispatch.outputPreview.trim().length > 24) {
      return dispatch.outputPreview.trim().slice(0, 900);
    }
    return message.content.trim().slice(0, 900);
  };

  const handleSaveToMemory = async (slug: string) => {
    setSavingMemoryFor(slug);
    try {
      const excerpt = buildMemoryExcerptForSlug(slug);
      await api.appendExpertMemory(projectId, slug, excerpt);
      setMemorySavedSlugs((prev) => new Set(prev).add(slug));
      onNotify?.("success", `Saved note to @${slug} memory.`);
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Could not save to memory.");
    } finally {
      setSavingMemoryFor(null);
    }
  };

  const memoryTargets = useMemo(() => {
    if (message.status !== "done") return [];
    const seen = new Set<string>();
    const list: Array<{
      slug: string;
      name: string;
      color: string;
      avatar?: ExpertSummary["avatar"];
      category?: ExpertSummary["category"];
      role: ExpertSummary["role"];
    }> = [];

    if (message.orchestration) {
      const pm = expertBySlug.get(message.orchestration.managerSlug);
      if (pm && !seen.has(pm.slug)) {
        seen.add(pm.slug);
        list.push({
          slug: pm.slug,
          name: pm.name,
          color: pm.color,
          avatar: pm.avatar,
          category: pm.category,
          role: "manager",
        });
      }
    }

    for (const c of message.consultations) {
      const ex = expertBySlug.get(c.slug);
      if (ex && !seen.has(ex.slug)) {
        seen.add(ex.slug);
        list.push({
          slug: ex.slug,
          name: ex.name,
          color: ex.color,
          avatar: ex.avatar,
          category: ex.category,
          role: ex.role,
        });
      }
    }
    for (const slug of expertDispatchData.matchedExpertSlugs) {
      const ex = expertBySlug.get(slug);
      if (ex && !seen.has(ex.slug)) {
        seen.add(ex.slug);
        list.push({
          slug: ex.slug,
          name: ex.name,
          color: ex.color,
          avatar: ex.avatar,
          category: ex.category,
          role: ex.role,
        });
      }
    }
    return list;
  }, [
    message.status,
    message.orchestration,
    message.consultations,
    expertDispatchData.matchedExpertSlugs,
    expertBySlug,
  ]);

  const handleSaveAllToMemory = async () => {
    const remaining = memoryTargets.filter((t) => !memorySavedSlugs.has(t.slug));
    if (remaining.length === 0) return;
    setSavingMemoryFor("__all__");
    try {
      const savedNow: string[] = [];
      for (const target of remaining) {
        const excerpt = buildMemoryExcerptForSlug(target.slug);
        await api.appendExpertMemory(projectId, target.slug, excerpt);
        savedNow.push(target.slug);
      }
      setMemorySavedSlugs((prev) => {
        const next = new Set(prev);
        for (const s of savedNow) next.add(s);
        return next;
      });
      onNotify?.(
        "success",
        `Saved note to ${savedNow.length} expert ${savedNow.length === 1 ? "memory" : "memories"}.`
      );
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Could not save to memory.");
    } finally {
      setSavingMemoryFor(null);
    }
  };

  const hasExperts = Boolean(message.orchestration || expertDispatchData.dispatches.length);
  const checklist = livePlan?.steps.length ? (
    <LiveTodoChecklist
      embedded={hasExperts}
      plan={livePlan}
      isStreaming={message.status === "streaming"}
      startedAt={message.createdAt}
      commandsByStep={commandsByStep}
      renderCommands={commands => (
        <ToolCallGroup
          toolCalls={commands}
          inline
          isStreaming={message.status === "streaming"}
          threadMuted={isThreadMuted}
        />
      )}
      onStepAction={onPlanAction}
    />
  ) : null;

  return (
    <div className="space-y-2.5">
      {/* Animated Expert Squad Stage: unified view for subagent dispatches + PM orchestration & consultations */}
      {hasExperts && (
        <ExpertInvocationStage
          orchestration={message.orchestration}
          dispatches={expertDispatchData.dispatches}
          experts={experts}
          isMessageStreaming={message.status === "streaming"}
          onOpenForumTopic={onOpenForumTopic}
          onDiscussInForum={onDiscussInForum}
        >
          {checklist}
        </ExpertInvocationStage>
      )}

      {/* Optional collapsible reasoning */}
      {message.thoughts && (
        <div>
          <button
            type="button"
            onClick={() => setShowThoughts((s) => !s)}
            className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] cursor-pointer transition-colors"
          >
            {showThoughts ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
            <span>Reasoning</span>
          </button>
          {showThoughts && (
            <div className="mt-2 pl-3.5 border-l-2 border-[var(--border-strong)] text-[12.5px] text-[var(--ink-secondary)] whitespace-pre-wrap leading-relaxed">
              {message.thoughts}
            </div>
          )}
        </div>
      )}

      {/* Compact grouped tool calls (collapsible activity strip, diffs, and inline media) */}
      {remainingTools.length > 0 && (
        <ToolCallGroup
          toolCalls={remainingTools}
          isStreaming={message.status === "streaming"}
          threadMuted={isThreadMuted}
        />
      )}

      {/* Inline Team Forum Deliberation Cards (triggered via @forum in chat) */}
      {forumExtraction.forums.length > 0 && (
        <div className="space-y-3">
          {forumExtraction.forums.map((forum, idx) => (
            <InlineForumCard
              key={`${forum.topicId}-${idx}`}
              forum={forum}
              experts={experts}
              renderMarkdown={(md, compact) => (
                <MarkdownContent
                  content={md}
                  compact={compact}
                  projectId={projectId}
                  threadMuted={isThreadMuted}
                  onOpenLightbox={onOpenLightbox}
                />
              )}
              onOpenInForum={onOpenForumTopic}
              onBuildConsensus={onDraftPrompt}
            />
          ))}
        </div>
      )}

      {!hasExperts && checklist}

      <ImageComparison images={comparisonImages(message, projectId)} onOpenLightbox={onOpenLightbox} />

      {/* Assistant prose & visual overview cards */}
      {visualExtraction.segments.length > 0 || visualExtraction.hasPendingVisualBlock ? (
        <div dir="auto" className="space-y-3">
          {visualExtraction.segments.map((seg, idx) =>
            seg.type === "visual" ? (
              <VisualBriefCard
                key={`${seg.brief.id}-${idx}`}
                brief={seg.brief}
                experts={experts}
                onCopy={safeCopyText}
                renderMarkdown={(md, compact) => (
                  <MarkdownContent
                    content={md}
                    compact={compact}
                    projectId={projectId}
                    threadMuted={isThreadMuted}
                    onOpenLightbox={onOpenLightbox}
                  />
                )}
                onTriggerAction={onDraftPrompt}
                onDiscussInForum={(objective, slugs) =>
                  onDiscussInForum(objective, slugs ?? [])
                }
              />
            ) : (
              <MarkdownContent
                key={`md-${idx}`}
                content={seg.content}
                streaming={message.status === "streaming"}
                projectId={projectId}
                threadMuted={isThreadMuted}
                onOpenLightbox={onOpenLightbox}
              />
            )
          )}
          {visualExtraction.hasPendingVisualBlock && <PendingVisualBriefBanner />}
        </div>
      ) : null}

      {/* 1-click inline MCP server install cards */}
      {mcpExtraction.blocks.length > 0 && (
        <div className="space-y-2.5 pt-0.5">
          {mcpExtraction.blocks.map((block, bIdx) => (
            <McpInstallCard
              key={`mcp-${bIdx}-${block.title}`}
              block={block}
              projectId={projectId}
              onOpenMcpSettings={onOpenMcpSettings}
              onNotify={onNotify}
            />
          ))}
        </div>
      )}

      {/* Interactive Question & Options Forms */}
      {questionExtraction.hasPendingFormBlock && (
        <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-xs text-[var(--ink-muted)]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
          <span>Preparing options form...</span>
        </div>
      )}

      {questionExtraction.forms.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          {questionExtraction.forms.map((form) => (
            <QuestionFormSummaryChip
              key={form.id}
              form={form}
              isActiveDocked={isLatestMessage && !isThreadRunning && message.status !== "streaming"}
              isAnswered={!isLatestMessage}
              onOpenDock={onOpenQuestionDock}
            />
          ))}
        </div>
      )}

      {/* Inline Assistant Image & Audio Attachments */}
      {(() => {
        const imgAtts = (message.attachments ?? []).filter((a) => a.kind === "image" && a.url);
        const audioAtts = (message.attachments ?? []).filter((a) => a.kind === "audio" && a.url);
        if (imgAtts.length === 0 && audioAtts.length === 0) return null;
        return (
          <div className="space-y-2.5 pt-1">
            <ImageComparison images={imgAtts} onOpenLightbox={onOpenLightbox} />
            {audioAtts.length > 0 && (
              <div className="flex flex-wrap items-start gap-2.5">
                {audioAtts.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px] text-[var(--ink-secondary)]"
                  >
                    {isThreadMuted ? (
                      <VolumeX className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                    )}
                    <span className="font-mono truncate max-w-[160px]">{att.name}</span>
                    <audio
                      controls
                      muted={isThreadMuted}
                      preload="metadata"
                      src={att.url}
                      className="h-7 max-w-[220px]"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Non-blocking background QA verification & UAT recording status banner */}
      {qaUatJob &&
        !(qaUatJob.status === "done" && (message.attachments ?? []).some((a) => a.kind === "video")) && (
          <div className="pt-1">
            <QaRecordingStatusCard
              job={qaUatJob}
              qaExpert={expertBySlug.get(qaUatJob.expertSlug ?? "testing-qa")}
              onInspect={() => onInspectQaUatJob?.(message.id)}
              onCancel={onCancelQaUatJob}
              onRetry={() => onRequestUatVideo?.(message.id)}
              onDismiss={() => onDismissQaUatJob?.(message.id)}
            />
          </div>
        )}

      {/* Inline QA Narrated UAT Validation Video Cards */}
      {(message.attachments ?? []).some((a) => a.kind === "video" && a.url) && (
        <div className="space-y-3 pt-1">
          {(message.attachments ?? [])
            .filter((a) => a.kind === "video" && a.url)
            .map((att) => (
              <UatVideoCard
                key={att.id}
                attachment={att}
                messageId={message.id}
                qaExpert={expertBySlug.get(att.uat?.recordedBy ?? "testing-qa")}
                threadMuted={isThreadMuted}
              />
            ))}
        </div>
      )}

      {message.status === "streaming" && (
        <LiveTurnStatus
          plan={livePlan}
          livePhase={livePhase}
          startedAt={message.createdAt}
          experts={experts}
        />
      )}

      {message.status === "cancelled" && (
        <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border)] text-[11.5px] text-[var(--ink-muted)]">
          <span>{message.errorMessage || "Stopped before completion."}</span>
          {isLatestAssistant && !isThreadRunning && onDraftPrompt && (
            <button
              type="button"
              onClick={() =>
                onDraftPrompt("Continue from where you stopped and finish any remaining output.")
              }
              className="px-2 py-0.5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[var(--ink)] text-[11px] font-medium cursor-pointer transition-colors"
            >
              Continue
            </button>
          )}
        </div>
      )}

      {message.status === "error" && (
        <div className="p-3 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/25 text-[12px] text-[var(--danger)] flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="break-words">
              {message.errorMessage || "The turn failed unexpectedly."}
            </span>
          </div>
          {isLatestAssistant && (
            <button
              type="button"
              onClick={onRetry}
              className="px-2 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--ink)] text-[11px] font-medium hover:bg-[var(--bg-surface-hover)] cursor-pointer shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Live web server link banner when the turn is done and a local web server is running */}
      {isLatestAssistant &&
        message.status === "done" &&
        !isThreadRunning &&
        liveWebServers &&
        liveWebServers.length > 0 && (
          <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] overflow-hidden divide-y divide-[var(--border)]">
            {liveWebServers.map((srv) => {
              const isOpening = openingServerId === srv.id;
              const isStopping = stoppingServerId === srv.id;
              const isCopied = copiedServerId === srv.id;
              const handleOpen = async () => {
                if (!onOpenServerInChrome) return;
                setOpeningServerId(srv.id);
                try {
                  await onOpenServerInChrome(srv.url);
                } catch (err) {
                  onNotify?.(
                    "error",
                    err instanceof Error ? err.message : "Could not open server in Chrome."
                  );
                } finally {
                  setOpeningServerId((cur) => (cur === srv.id ? null : cur));
                }
              };
              const handleStop = async () => {
                if (!onStopRunningServer) return;
                setStoppingServerId(srv.id);
                try {
                  await onStopRunningServer(srv);
                  onNotify?.("info", `Stopped ${srv.name} on :${srv.port}.`);
                } catch (err) {
                  onNotify?.(
                    "error",
                    err instanceof Error ? err.message : "Could not stop running server."
                  );
                } finally {
                  setStoppingServerId((cur) => (cur === srv.id ? null : cur));
                }
              };
              return (
                <div
                  key={srv.id}
                  className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full bg-[var(--success)] animate-pulse shrink-0"
                      aria-hidden="true"
                    />
                    <span className="text-[12px] font-medium text-[var(--ink-secondary)] shrink-0">
                      {srv.name} live
                    </span>
                    <span className="text-[var(--ink-faint)] text-[11px] shrink-0">·</span>
                    <a
                      href={srv.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Open ${srv.url} in Google Chrome`}
                      onClick={(e) => {
                        if (onOpenServerInChrome) {
                          e.preventDefault();
                          void handleOpen();
                        }
                      }}
                      className="inline-flex items-center gap-1 min-w-0 text-[12.5px] font-mono font-medium text-[var(--accent-ink)] hover:underline truncate cursor-pointer"
                    >
                      <span className="truncate">{srv.url}</span>
                      <ExternalLink className="w-3 h-3 shrink-0 opacity-80" />
                    </a>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      title={`Copy ${srv.url}`}
                      aria-label={`Copy ${srv.url}`}
                      onClick={async () => {
                        await safeCopyText(srv.url);
                        setCopiedServerId(srv.id);
                        window.setTimeout(
                          () => setCopiedServerId((cur) => (cur === srv.id ? null : cur)),
                          1400
                        );
                      }}
                      className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                    >
                      {isCopied ? (
                        <Check className="w-3 h-3 text-[var(--success)]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>

                    {onOpenServerInChrome && (
                      <button
                        type="button"
                        disabled={isOpening || isStopping}
                        onClick={() => void handleOpen()}
                        title={`Open ${srv.url} in Google Chrome`}
                        className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[11.5px] font-medium text-[var(--ink)] cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {isOpening ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Globe className="w-3 h-3" />
                        )}
                        <span>Open in Chrome</span>
                      </button>
                    )}

                    {onStopRunningServer && (
                      <button
                        type="button"
                        disabled={isStopping}
                        onClick={() => void handleStop()}
                        title={`Stop ${srv.name} (PID ${srv.pid})`}
                        aria-label={`Stop ${srv.name} on port ${srv.port}`}
                        className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)]/70 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {isStopping ? (
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                        ) : (
                          <Square className="w-2.5 h-2.5 fill-current" />
                        )}
                        <span>Stop</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

      {/* Subtle completed action footer */}
      {message.status !== "streaming" && (
        <div className="pt-1 flex flex-wrap items-center gap-3.5 text-[12px] text-[var(--ink-muted)]">
          {message.content && (
            <button
              type="button"
              onClick={() => void handleCopyMessage()}
              className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors"
            >
              {copiedMsg ? (
                <Check className="w-3.5 h-3.5 text-[var(--success)]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedMsg ? "Copied" : "Copy"}</span>
            </button>
          )}

          {isLatestAssistant && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onForkFromMessage(message.id)}
            title="Branch a new thread from this response"
            className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <GitFork className="w-3.5 h-3.5" />
            <span>Branch</span>
          </button>

          {isLatestAssistant &&
            onRequestUatVideo &&
            offerUatRecording &&
            qaUatJob?.status !== "running" && (
              <button
                type="button"
                disabled={isThreadRunning}
                onClick={() => onRequestUatVideo(message.id)}
                title="Have QA verify live and record a Kokoro-narrated UAT video in the background"
                className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors disabled:opacity-40"
              >
                <Video className="w-3.5 h-3.5" />
                <span>Record UAT</span>
              </button>
            )}

          {showReplyUsage && message.usage && (() => {
            const norm = normalizeTurnUsage(message.usage, message.providerId, message.model);
            if (norm.totalTokens <= 0) return null;
            const cost = estimateTurnCostUsd(message.usage, message.model, message.providerId);
            const compactTok =
              norm.totalTokens >= 1_000_000
                ? `${(norm.totalTokens / 1_000_000).toFixed(1)}M`
                : norm.totalTokens >= 1_000
                  ? `${(norm.totalTokens / 1_000).toFixed(1)}k`
                  : `${norm.totalTokens}`;
            const costStr = cost >= 0.01 ? `~$${cost.toFixed(2)}` : cost >= 0.0005 ? `~$${cost.toFixed(3)}` : "";
            return (
              <span
                className="font-mono text-[10.5px] tabular-nums"
                title={`Total: ${norm.totalTokens.toLocaleString()} | Uncached in: ${norm.uncachedInputTokens.toLocaleString()} | Cached: ${norm.cachedReadTokens.toLocaleString()} (${norm.cacheHitRatePct}%) | Output: ${norm.visibleOutputTokens.toLocaleString()} | Thought: ${norm.thoughtTokens.toLocaleString()}${cost > 0 ? ` | Est: ~$${cost.toFixed(4)}` : ""}`}
              >
                {compactTok}
                {norm.cacheHitRatePct >= 10 ? ` · ${Math.round(norm.cacheHitRatePct)}% cached` : ""}
                {costStr ? ` · ${costStr}` : ""}
              </span>
            );
          })()}
          <span className="font-mono text-[11.5px] text-[var(--ink-muted)]">
            {new Date(message.createdAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>

          {memoryTargets.length > 0 && (
            <SaveMemoryDropdown
              targets={memoryTargets}
              savedSlugs={memorySavedSlugs}
              savingFor={savingMemoryFor}
              onSaveOne={handleSaveToMemory}
              onSaveAll={handleSaveAllToMemory}
            />
          )}
        </div>
      )}
    </div>
  );
});
MessageRow.displayName = "MessageRow";

const SaveMemoryDropdown: React.FC<{
  targets: Array<{
    slug: string;
    name: string;
    color: string;
    avatar?: ExpertSummary["avatar"];
    category?: ExpertSummary["category"];
    role: ExpertSummary["role"];
  }>;
  savedSlugs: Set<string>;
  savingFor: string | null;
  onSaveOne: (slug: string) => Promise<void>;
  onSaveAll: () => Promise<void>;
}> = ({ targets, savedSlugs, savingFor, onSaveOne, onSaveAll }) => {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const savedCount = targets.filter((t) => savedSlugs.has(t.slug)).length;
  const allSaved = savedCount === targets.length && targets.length > 0;
  const remainingCount = targets.length - savedCount;

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const edgeMargin = 12;
    const gap = 6;
    const menuWidth = 256;
    const spaceBelow = window.innerHeight - rect.bottom - edgeMargin - gap;
    const spaceAbove = rect.top - edgeMargin - gap;
    const placeUp = spaceBelow < 210 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(300, Math.floor(placeUp ? spaceAbove : spaceBelow)));
    const left = Math.max(edgeMargin, Math.min(rect.left, window.innerWidth - menuWidth - edgeMargin));

    setMenuStyle({
      position: "fixed",
      zIndex: 80,
      left,
      width: menuWidth,
      maxHeight,
      ...(placeUp
        ? { bottom: Math.max(edgeMargin, window.innerHeight - rect.top + gap) }
        : { top: Math.max(edgeMargin, rect.bottom + gap) }),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition, targets.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onReposition = (e: Event) => {
      if (e.type === "scroll" && menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, updatePosition]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 -my-0.5 rounded-md transition-colors cursor-pointer ${
          open
            ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
            : allSaved
              ? "text-[var(--success)] hover:bg-[var(--bg-subtle)]"
              : "hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
        }`}
      >
        {allSaved ? (
          <Check className="w-3.5 h-3.5 text-[var(--success)]" />
        ) : (
          <BookmarkCheck className="w-3.5 h-3.5" />
        )}
        <span>
          {allSaved
            ? "Saved to memory"
            : savedCount > 0
              ? `Saved (${savedCount}/${targets.length})`
              : "Save to memory"}
        </span>
        <ChevronDown
          className={`w-3 h-3 opacity-70 transition-transform duration-150 ${
            open ? "rotate-180 opacity-100" : ""
          }`}
        />
      </button>

      {open &&
        menuStyle &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="Save to expert memory"
            style={menuStyle}
            className="studio-popover rounded-xl p-1.5 overflow-y-auto space-y-0.5"
          >
            <div className="px-2 py-1 flex items-center justify-between text-[10.5px] font-medium text-[var(--ink-muted)]">
              <span>Save excerpt to memory</span>
              <span className="font-mono text-[10px]">
                {savedCount}/{targets.length}
              </span>
            </div>

            {targets.map((target) => {
              const isSaved = savedSlugs.has(target.slug);
              const isBusy = savingFor === target.slug || savingFor === "__all__";
              return (
                <button
                  key={target.slug}
                  type="button"
                  role="menuitem"
                  disabled={isSaved || isBusy}
                  onClick={() => void onSaveOne(target.slug)}
                  className="w-full px-2 py-1.5 rounded-lg text-left flex items-center gap-2 text-[12px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-70 cursor-pointer disabled:cursor-default transition-colors"
                >
                  <ExpertCharacter
                    slug={target.slug}
                    color={target.color}
                    avatar={target.avatar}
                    category={target.category}
                    role={target.role}
                    size={20}
                    framed
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[11.5px] font-medium text-[var(--ink)] truncate">
                      {target.name}
                    </div>
                    <div className="text-[10px] font-mono text-[var(--ink-muted)] truncate">
                      @{target.slug}
                    </div>
                  </div>
                  <span className="shrink-0 inline-flex items-center gap-1 text-[10.5px]">
                    {isBusy && !isSaved ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-ink)]" />
                    ) : isSaved ? (
                      <>
                        <Check className="w-3 h-3 text-[var(--success)]" />
                        <span className="text-[var(--success)] font-medium">Saved</span>
                      </>
                    ) : (
                      <span className="text-[var(--ink-muted)]">Save</span>
                    )}
                  </span>
                </button>
              );
            })}

            {remainingCount > 1 && (
              <div className="pt-1 mt-1 border-t border-[var(--border)]">
                <button
                  type="button"
                  role="menuitem"
                  disabled={savingFor !== null}
                  onClick={() => void onSaveAll()}
                  className="w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-[11.5px] font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {savingFor === "__all__" ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <BookmarkCheck className="w-3.5 h-3.5" />
                    )}
                    <span>Save to all ({remainingCount})</span>
                  </span>
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
};

const OrchestrationBriefPanel: React.FC<{
  orchestration: TeamOrchestration;
  expertBySlug: Map<string, ExpertSummary>;
  onSelectSpecialist: (slug: string) => void;
  onOpenForumTopic: (topicId: string) => void;
  onDiscussInForum: (objective: string, participantSlugs: string[]) => void;
}> = ({ orchestration, expertBySlug, onSelectSpecialist, onOpenForumTopic, onDiscussInForum }) => {
  const pmMeta = expertBySlug.get(orchestration.managerSlug);
  return (
    <div className="relative px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] overflow-hidden space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <ExpertCharacter
            slug={orchestration.managerSlug}
            color={pmMeta?.color ?? orchestration.managerColor}
            avatar={pmMeta?.avatar}
            category={pmMeta?.category}
            role="manager"
            size={26}
            framed
          />
          <span className="text-[12.5px] font-semibold text-[var(--ink)]">
            {orchestration.managerName}
          </span>
          <span className="text-[10px] px-1.5 py-0.25 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] font-medium">
            Lead
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (orchestration.forumTopicId) {
                onOpenForumTopic(orchestration.forumTopicId);
              } else {
                onDiscussInForum(
                  orchestration.objective,
                  orchestration.assignments.map((a) => a.expertSlug)
                );
              }
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--accent-soft)]/70 hover:bg-[var(--accent-soft)] text-[var(--accent-ink)] cursor-pointer transition-colors"
          >
            <MessagesSquare className="w-3 h-3" />
            <span>{orchestration.forumTopicId ? "View in Forum" : "Discuss in Forum"}</span>
          </button>
          <span className="text-[10.5px] font-mono text-[var(--ink-muted)]">
            {orchestration.mode === "deep_panel"
              ? `Deep panel (${(orchestration.durationMs / 1000).toFixed(1)}s)`
              : `Orchestrated (${orchestration.durationMs}ms)`}
          </span>
        </div>
      </div>

      <div className="space-y-1 text-[12px]">
        <div className="text-[var(--ink)] font-medium">{orchestration.objective}</div>
        <div className="text-[var(--ink-secondary)] leading-snug">
          {orchestration.coordinationNotes}
        </div>
      </div>

      {orchestration.assignments.length > 0 && (
        <div className="pt-2 border-t border-[var(--border)] space-y-1">
          <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">
            Delegated specialists
          </div>
          <div className="space-y-1">
            {orchestration.assignments.map((a) => {
              const spMeta = expertBySlug.get(a.expertSlug);
              return (
                <button
                  key={a.expertSlug}
                  type="button"
                  onClick={() => onSelectSpecialist(a.expertSlug)}
                  className="group w-full px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-left flex items-start gap-2 cursor-pointer transition-colors"
                >
                  <ExpertCharacter
                    slug={a.expertSlug}
                    color={spMeta?.color ?? a.color}
                    avatar={spMeta?.avatar}
                    category={spMeta?.category}
                    role={spMeta?.role ?? "specialist"}
                    size={22}
                    framed
                    className="mt-0.5 group-hover:scale-105"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[11.5px] font-medium text-[var(--ink)] flex items-center gap-2">
                      <span>{a.expertName}</span>
                      <span className="text-[10px] font-normal text-[var(--ink-muted)] truncate">
                        {a.reason}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--ink-secondary)] mt-0.5 leading-snug">
                      {a.task}
                    </div>
                  </div>
                  <ChevronRight className="w-3 h-3 text-[var(--ink-muted)] mt-1 shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

const ExpertBriefPanel: React.FC<{
  item: ExpertConsultationItem;
  expertMeta?: ExpertSummary;
  managerName?: string;
}> = ({ item, expertMeta, managerName }) => {
  return (
    <div className="relative px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] overflow-hidden space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <ExpertCharacter
            slug={item.slug}
            color={expertMeta?.color ?? item.color}
            avatar={expertMeta?.avatar}
            category={expertMeta?.category}
            role={item.role}
            size={28}
            framed
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-[var(--ink)]">{item.name}</span>
              <span className="text-[11.5px] text-[var(--ink-muted)] truncate">{item.reason}</span>
            </div>
            <div className="text-[11.5px] text-[var(--ink-muted)] truncate mt-0.5">{item.field}</div>
          </div>
        </div>
        <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--ink-secondary)] shrink-0">
          {item.mode === "deep_panel" ? "Teammate brief" : "Grounded"}
        </span>
      </div>

      {item.assignedTask && (
        <div className="px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] text-[var(--ink-secondary)]">
          <span className="font-medium text-[var(--ink)]">
            Assigned by {managerName ?? "Project Manager"}:{" "}
          </span>
          <span>{item.assignedTask}</span>
        </div>
      )}

      <div className="max-h-56 overflow-y-auto pr-1 text-[var(--ink-secondary)]">
        <MarkdownContent content={item.brief} compact />
      </div>

      {item.citations.length > 0 && (
        <div className="pt-2.5 border-t border-[var(--border)] flex flex-wrap gap-1.5">
          {item.citations.map((cit, i) =>
            cit.sourceUrl ? (
              <a
                key={i}
                href={cit.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[11px] text-[var(--accent-ink)] transition-colors"
              >
                <span className="truncate max-w-[220px]">{cit.title}</span>
                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
              </a>
            ) : (
              <span
                key={i}
                className="px-2.5 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[11px] font-mono text-[var(--ink-muted)]"
              >
                {cit.title}
              </span>
            )
          )}
        </div>
      )}
    </div>
  );
};

function classifyToolCall(tc: ToolCallRecord): {
  isTerminal: boolean;
  isBrowser: boolean;
  isEdit: boolean;
  isFile: boolean;
  failed: boolean;
  running: boolean;
  label: string;
} {
  const isTerminal =
    tc.kind === "execute" ||
    tc.name === "run_command" ||
    tc.name === "command_status";
  const isBrowser = Boolean(
    /browser|chrome|devtools|navigate_page|take_screenshot|take_snapshot|lighthouse|playwright/i.test(
      `${tc.name ?? ""} ${tc.title}`
    )
  );
  const isEdit = Boolean(
    tc.diffText ||
      tc.kind === "edit" ||
      /edit|write|patch|fileChange/i.test(tc.name ?? "")
  );
  const isFile =
    !isTerminal &&
    !isEdit &&
    Boolean(
      tc.kind === "read" ||
        /^(file|read|view|list)\b/i.test(tc.title) ||
        (tc.locations && tc.locations.length > 0)
    );
  const failed =
    tc.status === "failed" ||
    (typeof tc.exitCode === "number" && tc.exitCode !== 0);
  const running = tc.status === "in_progress" || tc.status === "pending";
  const commandLine =
    isTerminal &&
    tc.rawInput &&
    typeof tc.rawInput === "object" &&
    "CommandLine" in (tc.rawInput as Record<string, unknown>)
      ? String((tc.rawInput as Record<string, unknown>).CommandLine)
      : tc.title;
  const label = isTerminal ? `$ ${commandLine}` : tc.title;
  return { isTerminal, isBrowser, isEdit, isFile, failed, running, label };
}

function summarizeToolGroup(toolCalls: ToolCallRecord[]): string {
  let commands = 0;
  let edits = 0;
  let files = 0;
  let browser = 0;
  let other = 0;
  for (const tc of toolCalls) {
    const c = classifyToolCall(tc);
    if (c.isTerminal) commands += 1;
    else if (c.isEdit) edits += 1;
    else if (c.isBrowser) browser += 1;
    else if (c.isFile) files += 1;
    else other += 1;
  }
  const parts: string[] = [];
  if (edits > 0) parts.push(`${edits} ${edits === 1 ? "edit" : "edits"}`);
  if (commands > 0) parts.push(`${commands} ${commands === 1 ? "command" : "commands"}`);
  if (files > 0) parts.push(`${files} ${files === 1 ? "file" : "files"}`);
  if (browser > 0) parts.push(`${browser} browser`);
  if (other > 0) parts.push(`${other} ${other === 1 ? "step" : "steps"}`);
  return parts.join(", ") || `${toolCalls.length} steps`;
}

function comparisonImages(message: Message, projectId?: string | null, media?: ReturnType<typeof extractPreviewableMediaFromMarkdown>) {
  if (!message.toolCalls.some(call => call.images?.length)) return message.previewImages ?? [];
  const explicit = (media ?? extractPreviewableMediaFromMarkdown(message.content, projectId)).filter(item => item.kind === "image");
  const seen = new Set(explicit.map(item => item.src));
  const images = [...(message.previewImages ?? [])];
  const generatedCount = message.toolCalls.reduce((count, call) =>
    count + (call.name === "image_generation" ? call.images?.length ?? 0 : 0), 0);
  const supplied = images.length + explicit.length >= generatedCount;
  for (const call of message.toolCalls) {
    if (supplied && call.name === "image_generation") continue;
    for (const img of call.images ?? []) {
      if (!img.url || seen.has(img.url) || explicit.some(item => item.localPath?.endsWith("/" + img.name))) continue;
      seen.add(img.url);
      images.push(img);
    }
  }
  return images;
}

const ToolCallGroup: React.FC<{
  inline?: boolean;
  toolCalls: ToolCallRecord[];
  isStreaming: boolean;
  threadMuted?: boolean;
}> = ({ toolCalls, inline, isStreaming, threadMuted = false }) => {
  const anyRunning = isStreaming && toolCalls.some((tc) => classifyToolCall(tc).running);
  const failedCalls = toolCalls.filter((tc) => classifyToolCall(tc).failed);
  const [expanded, setExpanded] = useState(false);

  const diffCount = toolCalls.filter((tc) => Boolean(tc.diffText)).length;
  const allVideos = toolCalls.flatMap((tc) => tc.videos ?? []);

  const renderInlineMedia = () => (
    <>
      {allVideos.length > 0 && (
        <div className="space-y-2 pt-1">
          {allVideos.map((vid) => (
            <div
              key={vid.url}
              className="rounded-xl overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-surface)] max-w-[600px]"
            >
              <div className="px-3 py-1.5 border-b border-[var(--border)] flex items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
                <span className="inline-flex items-center gap-1.5 font-mono truncate">
                  <Film className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
                  <span className="truncate">{vid.name}</span>
                  {threadMuted && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.25 rounded text-[10px] font-sans font-medium bg-[var(--warning-soft)] text-[var(--warning)] shrink-0">
                      <VolumeX className="w-2.5 h-2.5" />
                      <span>Muted</span>
                    </span>
                  )}
                </span>
                <a
                  href={`${vid.url}?download=1`}
                  className="inline-flex items-center gap-1 text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
                >
                  <Download className="w-3 h-3" />
                  <span>Download</span>
                </a>
              </div>
              <CustomVideoPlayer
                src={vid.url}
                poster={vid.posterUrl}
                title={vid.name}
                threadMuted={threadMuted}
                maxHeightClass="max-h-[360px]"
                downloadUrl={`${vid.url}?download=1`}
              />
            </div>
          ))}
        </div>
      )}
    </>
  );

  if (inline) {
    return (
      <div className="min-w-0">
        <div className="divide-y divide-[var(--border)] max-h-[300px] overflow-y-auto">
          {toolCalls.map(call => <ToolCallItem key={call.toolCallId} toolCall={call} />)}
        </div>
        {renderInlineMedia()}
      </div>
    );
  }

  // Single tool call: ultra-compact inline row (no redundant wrapper)
  if (toolCalls.length === 1) {
    return (
      <div className="space-y-1.5">
        <div className="rounded-lg border border-[var(--border)]/80 bg-[var(--bg-surface)]/55 overflow-hidden">
          <ToolCallItem toolCall={toolCalls[0]} />
        </div>
        {renderInlineMedia()}
      </div>
    );
  }

  const summary = summarizeToolGroup(toolCalls);

  return (
    <div className="space-y-1.5">
      <div
        data-tool-call-group={expanded ? "expanded" : "collapsed"}
        className="rounded-lg border border-[var(--border)]/75 bg-[var(--bg-surface)]/45 overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
          className="w-full px-2.5 py-1.5 flex items-center gap-2 text-[12px] text-left hover:bg-[var(--bg-surface-hover)]/70 cursor-pointer transition-colors"
        >
          {anyRunning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)] shrink-0" />
          ) : failedCalls.length > 0 ? (
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />
          ) : (
            <Wrench className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
          )}

          <span className="text-[var(--ink-secondary)] font-medium truncate">
            {anyRunning ? `Working: ${summary}` : `Used ${summary}`}
          </span>

          {diffCount > 0 && (
            <span className="text-[10px] font-mono px-1.5 py-0.25 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] shrink-0">
              {diffCount} {diffCount === 1 ? "diff" : "diffs"}
            </span>
          )}

          {failedCalls.length > 0 && (
            <span className="text-[10px] font-mono px-1.5 py-0.25 rounded bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
              {failedCalls.length} failed
            </span>
          )}

          <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)] shrink-0">
            <span className="font-mono">{toolCalls.length}</span>
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </span>
        </button>

        {/* Full compact list when expanded */}
        {expanded && (
          <div className="border-t border-[var(--border)]/70 divide-y divide-[var(--border)]/50 max-h-[300px] overflow-y-auto">
            {toolCalls.map((tc) => (
              <ToolCallItem key={tc.toolCallId} toolCall={tc} compactDefault />
            ))}
          </div>
        )}
      </div>

      {renderInlineMedia()}
    </div>
  );
};

const ToolCallItem: React.FC<{
  toolCall: ToolCallRecord;
  compactDefault?: boolean;
}> = ({ toolCall }) => {
  const { isTerminal, isBrowser, failed, running, label } = classifyToolCall(toolCall);
  const [open, setOpen] = useState(false);
  const [showFullOutput, setShowFullOutput] = useState(false);
  const [copiedOut, setCopiedOut] = useState(false);

  const displayOutput =
    toolCall.outputText ??
    (typeof toolCall.rawOutput === "string"
      ? toolCall.rawOutput
      : toolCall.rawOutput !== undefined
        ? JSON.stringify(toolCall.rawOutput, null, 2)
        : "");

  // Only show secondary location basename when not already echoed in the title
  const extraLocation = (() => {
    if (isTerminal || !toolCall.locations || toolCall.locations.length === 0) return null;
    const loc = toolCall.locations[0];
    const base = loc.split("/").pop() || loc;
    if (label.toLowerCase().includes(base.toLowerCase())) return null;
    return base;
  })();

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="w-full px-2.5 py-1 flex items-center gap-2 text-[11.5px] text-left hover:bg-[var(--bg-surface-hover)]/80 cursor-pointer transition-colors"
      >
        {running ? (
          <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-ink)] shrink-0" />
        ) : failed ? (
          <AlertTriangle className="w-3 h-3 text-[var(--danger)] shrink-0" />
        ) : isTerminal ? (
          <Terminal className="w-3 h-3 text-[var(--accent-ink)] shrink-0" />
        ) : isBrowser ? (
          <Globe className="w-3 h-3 text-[var(--success)] shrink-0" />
        ) : (
          <Wrench className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
        )}

        <span className="font-mono text-[11.5px] text-[var(--ink-secondary)] truncate flex-1">
          {label}
        </span>

        {toolCall.diffText && (
          <span className="text-[10px] font-mono px-1 py-0.25 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] shrink-0">
            diff
          </span>
        )}

        {typeof toolCall.exitCode === "number" && (
          <span
            className={`text-[10px] font-mono px-1.5 py-0.25 rounded shrink-0 ${
              toolCall.exitCode === 0
                ? "bg-[var(--success-soft)] text-[var(--success)]"
                : "bg-[var(--danger-soft)] text-[var(--danger)]"
            }`}
          >
            exit {toolCall.exitCode}
          </span>
        )}

        {extraLocation && (
          <span className="text-[10.5px] font-mono text-[var(--ink-muted)] truncate max-w-[140px]">
            {extraLocation}
          </span>
        )}

        {open ? (
          <ChevronDown className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-3 py-2 border-t border-[var(--border)]/70 bg-[var(--bg-app)] space-y-2">
          {isTerminal && <pre className="whitespace-pre-wrap break-all select-text">{label}</pre>}
          {toolCall.diffText && <DiffViewer diff={toolCall.diffText} />}

          {displayOutput && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10.5px] text-[var(--ink-muted)]">
                <span>{isTerminal ? "Terminal output" : "Result"}</span>
                <button
                  type="button"
                  onClick={() => {
                    void safeCopyText(displayOutput).then((ok) => {
                      if (ok) {
                        setCopiedOut(true);
                        setTimeout(() => setCopiedOut(false), 1400);
                      }
                    });
                  }}
                  className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer"
                >
                  {copiedOut ? (
                    <Check className="w-3 h-3 text-[var(--success)]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedOut ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <pre className="m-0 text-[11px] font-mono leading-relaxed text-[var(--ink-secondary)] whitespace-pre-wrap break-words overflow-x-auto max-h-56">
                {showFullOutput ? displayOutput : displayOutput.slice(0, 6000)}
              </pre>
              {displayOutput.length > 6000 && !showFullOutput && (
                <button
                  type="button"
                  onClick={() => setShowFullOutput(true)}
                  className="text-[11px] text-[var(--accent-ink)] hover:underline cursor-pointer"
                >
                  Show full output ({displayOutput.length.toLocaleString()} chars)
                </button>
              )}
            </div>
          )}

          {!isTerminal && toolCall.rawInput !== undefined && !toolCall.diffText && (
            <pre className="m-0 text-[10.5px] font-mono text-[var(--ink-muted)] overflow-x-auto max-h-36">
              {typeof toolCall.rawInput === "string"
                ? toolCall.rawInput
                : JSON.stringify(toolCall.rawInput, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};

function formatVideoTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const QaRecordingStatusCard: React.FC<{
  job: QaUatJob;
  qaExpert?: ExpertSummary;
  onInspect?: () => void;
  onCancel?: (jobId: string) => Promise<void> | void;
  onRetry?: () => void;
  onDismiss?: () => void;
}> = ({ job, qaExpert, onInspect, onCancel, onRetry, onDismiss }) => {
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - Date.parse(job.startedAt)) / 1000))
  );
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (job.status !== "running") return;
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - Date.parse(job.startedAt)) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [job.status, job.startedAt]);

  const stepCount = job.steps?.length ?? 0;
  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onInspect) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onInspect();
    }
  };

  if (job.status === "running") {
    return (
      <div
        data-qa-recording-card="running"
        role={onInspect ? "button" : undefined}
        tabIndex={onInspect ? 0 : undefined}
        onClick={() => onInspect?.()}
        onKeyDown={handleCardKeyDown}
        title={onInspect ? "Click to open live QA progress in sidebar" : undefined}
        className={`rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden max-w-[700px] shadow-sm transition-colors ${
          onInspect ? "cursor-pointer hover:border-[var(--accent)]/60" : ""
        }`}
      >
        <div className="h-[2px] w-full bg-[var(--bg-subtle)] overflow-hidden">
          <div className="h-full w-1/3 bg-[var(--warning)] rounded-full qa-rec-sweep" />
        </div>
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ExpertCharacter
              slug={qaExpert?.slug ?? job.expertSlug ?? "testing-qa"}
              color={qaExpert?.color ?? job.expertColor ?? "#D97706"}
              avatar={qaExpert?.avatar ?? "scout"}
              category={qaExpert?.category ?? "qa"}
              role="specialist"
              size={30}
              framed
              mood="working"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[12.5px] font-semibold text-[var(--ink)] truncate">
                  {qaExpert?.name ?? job.expertName ?? "Testing, QA & Release"} is recording a verification video
                </span>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-[var(--danger-soft)] text-[var(--danger)] shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--danger)] animate-pulse" />
                  <span>REC</span>
                </span>
                <span className="text-[11px] font-mono text-[var(--ink-muted)] tabular-nums shrink-0">
                  {formatVideoTime(elapsedSec)}
                </span>
              </div>
              <div className="text-[11.5px] text-[var(--ink-muted)] truncate mt-0.5 flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin text-[var(--warning)] shrink-0" />
                <span className="text-[var(--ink-secondary)] font-medium shrink-0">{job.phase}</span>
                {job.detail && (
                  <>
                    <span className="opacity-45">·</span>
                    <span className="truncate">{job.detail}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onInspect && (
              <span className="hidden sm:inline-flex items-center gap-0.5 text-[11px] text-[var(--ink-muted)] pr-0.5">
                <span>{stepCount > 0 ? `${stepCount} ${stepCount === 1 ? "step" : "steps"}` : "Details"}</span>
                <ChevronRight className="w-3 h-3" />
              </span>
            )}
            {onCancel && (
              <button
                type="button"
                disabled={cancelling}
                onClick={async (e) => {
                  e.stopPropagation();
                  setCancelling(true);
                  try {
                    await onCancel(job.id);
                  } finally {
                    setCancelling(false);
                  }
                }}
                title="Stop background QA recording"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] shrink-0 cursor-pointer disabled:opacity-45 transition-colors"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>{cancelling ? "Stopping..." : "Stop"}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (job.status === "error" || (job.status === "done" && !job.videoAttachmentId)) {
    return (
      <div
        data-qa-recording-card="error"
        role={onInspect ? "button" : undefined}
        tabIndex={onInspect ? 0 : undefined}
        onClick={() => onInspect?.()}
        onKeyDown={handleCardKeyDown}
        title={onInspect ? "Click to inspect QA activity log in sidebar" : undefined}
        className={`rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-2.5 max-w-[700px] flex items-center justify-between gap-3 transition-colors ${
          onInspect ? "cursor-pointer hover:border-[var(--border-strong)]" : ""
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <ExpertCharacter
            slug={qaExpert?.slug ?? job.expertSlug ?? "testing-qa"}
            color={qaExpert?.color ?? job.expertColor ?? "#D97706"}
            avatar={qaExpert?.avatar ?? "scout"}
            category={qaExpert?.category ?? "qa"}
            role="specialist"
            size={26}
            framed
          />
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-[var(--ink)] truncate">
              {job.phase}
            </div>
            {job.errorMessage && (
              <div className="text-[11px] text-[var(--ink-muted)] truncate mt-0.5">
                {job.errorMessage}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onRetry && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRetry();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDismiss();
              }}
              aria-label="Dismiss QA status"
              className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  }

  if (job.status === "cancelled") {
    return (
      <div
        data-qa-recording-card="cancelled"
        role={onInspect ? "button" : undefined}
        tabIndex={onInspect ? 0 : undefined}
        onClick={() => onInspect?.()}
        onKeyDown={handleCardKeyDown}
        className={`rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-2 max-w-[700px] flex items-center justify-between gap-3 text-[11.5px] text-[var(--ink-muted)] transition-colors ${
          onInspect ? "cursor-pointer hover:border-[var(--border-strong)]" : ""
        }`}
      >
        <span>QA verification recording was stopped.</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {onRetry && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRetry();
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[var(--ink)] font-medium cursor-pointer transition-colors"
            >
              <Video className="w-3 h-3" />
              <span>Record UAT</span>
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDismiss();
              }}
              aria-label="Dismiss QA status"
              className="p-1 rounded-md hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return null;
};

const UatVideoCard: React.FC<{
  attachment: MessageAttachment;
  messageId?: string;
  qaExpert?: ExpertSummary;
  threadMuted?: boolean;
}> = ({ attachment, messageId, qaExpert, threadMuted = false }) => {
  const playerRef = useRef<CustomVideoPlayerHandle | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [showScript, setShowScript] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [videoLoadFailed, setVideoLoadFailed] = useState(false);
  const [renarrating, setRenarrating] = useState(false);
  const [renarrateError, setRenarrateError] = useState<string | null>(null);

  const uat = attachment.uat;
  const title = uat?.title || attachment.name;
  const chapters = uat?.chapters ?? [];
  const narration = uat?.narration ?? "";
  const durationLabel = uat?.durationSec ? formatVideoTime(uat.durationSec) : null;

  const activeChapterIdx = useMemo(() => {
    if (chapters.length === 0) return -1;
    let found = 0;
    for (let i = 0; i < chapters.length; i++) {
      if (currentTime + 0.15 >= chapters[i].startSec) {
        found = i;
      }
    }
    return found;
  }, [chapters, currentTime]);

  const jumpToChapter = (startSec: number) => {
    playerRef.current?.seekAndPlay(startSec);
  };

  const isKokoroVoice = Boolean(uat?.voice && /^[ab][fm]_([a-z]+)$/i.test(uat.voice));
  const canRenarrateWithKokoro = Boolean(
    messageId && !isKokoroVoice && (narration.trim().length > 0 || chapters.length > 0)
  );

  const handleRenarrateWithKokoro = async () => {
    if (!messageId || renarrating) return;
    setRenarrating(true);
    setRenarrateError(null);
    try {
      await api.renarrateUatVideo({
        messageId,
        attachmentId: attachment.id,
      });
    } catch (err) {
      setRenarrateError(err instanceof Error ? err.message : "Failed to re-narrate with Kokoro.");
    } finally {
      setRenarrating(false);
    }
  };

  const formattedVoice = uat?.voice
    ? isKokoroVoice
      ? `Kokoro ${uat.voice.slice(3, 4).toUpperCase()}${uat.voice.slice(4)}`
      : uat.voice
    : null;

  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden max-w-[700px] shadow-sm">
      {/* Header bar with QA mascot, title, duration, and download */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <ExpertCharacter
            slug={qaExpert?.slug ?? "testing-qa"}
            color={qaExpert?.color ?? "#D97706"}
            avatar={qaExpert?.avatar ?? "scout"}
            category={qaExpert?.category ?? "qa"}
            role="specialist"
            size={28}
            framed
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[13px] font-semibold text-[var(--ink)] truncate">{title}</span>
              <span className="px-1.5 py-0.25 rounded text-[10px] font-medium bg-[var(--warning-soft)] text-[var(--warning)]">
                QA UAT Video
              </span>
              {threadMuted && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.25 rounded text-[10px] font-medium bg-[var(--warning-soft)] text-[var(--warning)]">
                  <VolumeX className="w-2.5 h-2.5" />
                  <span>Muted</span>
                </span>
              )}
              {durationLabel && (
                <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                  {durationLabel}
                </span>
              )}
            </div>
            <div className="text-[11px] text-[var(--ink-muted)] truncate mt-0.5">
              {uat?.summary ||
                `Recorded by ${qaExpert?.name ?? "Testing, QA & Release"}${
                  formattedVoice ? ` with ${formattedVoice} narration` : " with voice narration"
                }`}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {canRenarrateWithKokoro && (
            <button
              type="button"
              disabled={renarrating}
              onClick={() => void handleRenarrateWithKokoro()}
              title="Replace robotic system voice with natural Kokoro-82M neural narration"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--accent-soft)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] border border-[var(--accent)]/30 text-[var(--accent-ink)] shrink-0 cursor-pointer disabled:opacity-55 transition-colors"
            >
              {renarrating ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Volume2 className="w-3 h-3" />
              )}
              <span>{renarrating ? "Re-narrating..." : "Use Kokoro voice"}</span>
            </button>
          )}
          <a
            href={`${attachment.url}?download=1`}
            title={`Download ${attachment.name}`}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] shrink-0 transition-colors"
          >
            <Download className="w-3 h-3" />
            <span>MP4</span>
          </a>
        </div>
      </div>

      {renarrateError && (
        <div className="px-3.5 py-2 bg-[var(--danger-soft)] border-b border-[var(--danger)]/20 text-[11.5px] text-[var(--danger)] flex items-center justify-between gap-2">
          <span className="truncate">{renarrateError}</span>
          <button
            type="button"
            onClick={() => setRenarrateError(null)}
            className="text-[11px] underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Custom Codex-styled video player with chapters, captions, speed, and fullscreen */}
      <div className="bg-[#09090b]">
        {videoLoadFailed ? (
          <div className="p-6 text-center space-y-2 text-[#eceef2]">
            <div className="text-[12.5px] font-medium text-[#eceef2]">
              Could not play UAT recording inline
            </div>
            <p className="text-[11.5px] text-[#a8aeb9] m-0">
              The recording file may have been moved or is still finalizing.
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setVideoLoadFailed(false)}
                className="px-2.5 py-1 rounded-md text-[11.5px] font-medium bg-[#1f222a] hover:bg-[#2a2e38] border border-white/15 text-[#eceef2] cursor-pointer"
              >
                Retry player
              </button>
              <a
                href={`${attachment.url}?download=1`}
                className="px-2.5 py-1 rounded-md text-[11.5px] font-medium bg-[var(--accent)] text-[var(--on-accent)]"
              >
                Download MP4
              </a>
            </div>
          </div>
        ) : (
          <CustomVideoPlayer
            ref={playerRef}
            src={attachment.url}
            poster={uat?.posterUrl ?? undefined}
            title={title}
            captionsUrl={uat?.captionsUrl ?? undefined}
            initialDurationSec={uat?.durationSec}
            chapters={chapters}
            threadMuted={threadMuted}
            maxHeightClass="max-h-[420px]"
            downloadUrl={`${attachment.url}?download=1`}
            onTimeUpdate={setCurrentTime}
            onError={() => setVideoLoadFailed(true)}
          />
        )}
      </div>

      {/* Interactive chapter timeline & collapsible narration script */}
      {(chapters.length > 0 || narration) && (
        <div className="px-3.5 py-2.5 border-t border-[var(--border)] space-y-2 bg-[var(--bg-surface)]">
          {chapters.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {chapters.map((ch, idx) => {
                const isActive = idx === activeChapterIdx;
                return (
                  <button
                    key={`${ch.title}-${idx}`}
                    type="button"
                    onClick={() => jumpToChapter(ch.startSec)}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] border cursor-pointer transition-colors ${
                      isActive
                        ? "bg-[var(--accent-soft)] border-[var(--accent-ring)] text-[var(--ink)] font-medium"
                        : "bg-[var(--bg-canvas)] border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                      {formatVideoTime(ch.startSec)}
                    </span>
                    <span className="truncate max-w-[180px]">{ch.title}</span>
                  </button>
                );
              })}
            </div>
          )}

          {narration && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowScript((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                >
                  {showScript ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <Volume2 className="w-3 h-3" />
                  <span>Narration transcript</span>
                </button>
                {showScript && (
                  <button
                    type="button"
                    onClick={() =>
                      void safeCopyText(narration).then((ok) => {
                        if (ok) {
                          setCopiedScript(true);
                          setTimeout(() => setCopiedScript(false), 1500);
                        }
                      })
                    }
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    {copiedScript ? (
                      <Check className="w-3 h-3 text-[var(--success)]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedScript ? "Copied" : "Copy"}</span>
                  </button>
                )}
              </div>
              {showScript && (
                <div className="mt-1.5 p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[12px] text-[var(--ink-secondary)] leading-relaxed space-y-1.5">
                  {chapters.length > 0 ? (
                    chapters.map((ch, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={() => jumpToChapter(ch.startSec)}
                          className="font-mono text-[10.5px] text-[var(--accent-ink)] hover:underline shrink-0 mt-0.5 cursor-pointer"
                        >
                          {formatVideoTime(ch.startSec)}
                        </button>
                        <div>
                          <span className="font-medium text-[var(--ink)]">{ch.title}: </span>
                          <span>{ch.narration}</span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="m-0">{narration}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const DIFF_INITIAL_CAP = 300;

const DiffViewer: React.FC<{ diff: string }> = ({ diff }) => {
  const [copiedDiff, setCopiedDiff] = useState(false);
  const [showAll, setShowAll] = useState(false);
  if (!diff.trim()) {
    return <div className="text-xs text-[var(--ink-muted)]">No diff output available.</div>;
  }
  const allLines = diff.split("\n");
  const truncated = !showAll && allLines.length > DIFF_INITIAL_CAP;
  const lines = truncated ? allLines.slice(0, DIFF_INITIAL_CAP) : allLines;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10.5px] text-[var(--ink-muted)]">
        <span>Diff ({allLines.length} lines)</span>
        <div className="flex items-center gap-2.5">
          {allLines.length > DIFF_INITIAL_CAP && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="text-[var(--accent-ink)] hover:underline cursor-pointer"
            >
              {showAll ? `Collapse to ${DIFF_INITIAL_CAP}` : `Show all ${allLines.length} lines`}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              void safeCopyText(diff).then((ok) => {
                if (ok) {
                  setCopiedDiff(true);
                  setTimeout(() => setCopiedDiff(false), 1400);
                }
              })
            }
            className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer"
          >
            {copiedDiff ? <Check className="w-3 h-3 text-[var(--success)]" /> : <Copy className="w-3 h-3" />}
            <span>{copiedDiff ? "Copied" : "Copy diff"}</span>
          </button>
        </div>
      </div>
      <pre className="m-0 text-[11.5px] font-mono leading-[1.55] overflow-auto max-h-80 rounded-md bg-[var(--code-bg)] p-1">
        <div className="min-w-max w-full">
          {lines.map((line, i) => {
            let cls = "px-2 block w-full text-[var(--ink-secondary)]";
            if (line.startsWith("+") && !line.startsWith("+++")) {
              cls = "px-2 block w-full bg-[var(--diff-add-bg)] text-[var(--diff-add-ink)]";
            } else if (line.startsWith("-") && !line.startsWith("---")) {
              cls = "px-2 block w-full bg-[var(--diff-del-bg)] text-[var(--diff-del-ink)]";
            } else if (line.startsWith("@@")) {
              cls = "px-2 block w-full text-[var(--accent-ink)] font-medium pt-1";
            } else if (line.startsWith("+++") || line.startsWith("---")) {
              cls = "px-2 block w-full text-[var(--ink-muted)] font-medium";
            }
            return (
              <span key={i} className={cls}>
                {line || " "}
              </span>
            );
          })}
        </div>
      </pre>
      {truncated && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="text-[11px] text-[var(--accent-ink)] hover:underline cursor-pointer"
        >
          Show remaining {allLines.length - DIFF_INITIAL_CAP} diff lines
        </button>
      )}
    </div>
  );
};

function summarizePermissionInput(rawInput: unknown): string | null {
  if (!rawInput) return null;
  if (typeof rawInput === "string") {
    const line = rawInput.trim().split("\n")[0] ?? "";
    return line ? (line.length > 120 ? `${line.slice(0, 117)}...` : line) : null;
  }
  if (typeof rawInput === "object") {
    const rec = rawInput as Record<string, unknown>;
    const cmd = rec.command ?? rec.CommandLine ?? rec.cmd;
    if (typeof cmd === "string" && cmd.trim()) {
      return `Command: ${cmd.trim().slice(0, 120)}`;
    }
    const path = rec.path ?? rec.file_path ?? rec.Path ?? rec.TargetFile ?? rec.target;
    if (typeof path === "string" && path.trim()) {
      return `Path: ${path.trim().slice(0, 120)}`;
    }
    const url = rec.url ?? rec.Url;
    if (typeof url === "string" && url.trim()) {
      return `URL: ${url.trim().slice(0, 120)}`;
    }
  }
  return null;
}

const PermissionCard: React.FC<{
  permission: PendingPermission;
  onRespond: (requestId: string, optionId: string | null) => Promise<void>;
  onAllowAllInThread?: () => Promise<void> | void;
}> = ({ permission, onRespond, onAllowAllInThread }) => {
  const [submitting, setSubmitting] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const handleChoice = async (optionId: string | null) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onRespond(permission.requestId, optionId);
    } finally {
      setSubmitting(false);
    }
  };

  // Only unambiguous, one-time decisions have shortcuts. Session and thread
  // grants must be chosen explicitly, never inferred from the first option.
  const allowOnce = permission.options.find((o) => o.kind.toLowerCase() === "allow_once");
  const rejectOnce = permission.options.find((o) => /^(reject|deny)_once$/i.test(o.kind));
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (submitting || event.repeat || event.defaultPrevented || event.metaKey || event.ctrlKey ||
        event.altKey || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229 ||
        !cardRef.current?.contains(document.activeElement) ||
        document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    const key = event.key.toLowerCase();
    if ((key !== "y" || !allowOnce) && key !== "n") return;
    event.preventDefault();
    event.stopPropagation();
    void handleChoice((key === "y" ? allowOnce : rejectOnce)?.optionId ?? null);
  };

  const summary = useMemo(
    () => summarizePermissionInput(permission.rawInput),
    [permission.rawInput]
  );

  return (
    <div
      ref={cardRef}
      onKeyDown={handleKeyDown}
      role="alert"
      aria-live="assertive"
      className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--warning)]/35 space-y-2.5 shadow-lg"
    >
      <div className="flex items-start gap-2">
        <ShieldAlert className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[12.5px] font-semibold text-[var(--ink)]">
              Permission required: {permission.title}
            </div>
            <span className="text-[11px] text-[var(--ink-muted)]">
              In this card · {allowOnce && "Y allow once · "}N deny
            </span>
          </div>
          {summary && (
            <div className="text-[12px] text-[var(--ink-secondary)] font-mono truncate">
              {summary}
            </div>
          )}
          {permission.rawInput !== undefined && (
            <pre className="p-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[11px] font-mono text-[var(--ink-secondary)] overflow-x-auto max-h-28 m-0">
              {typeof permission.rawInput === "string"
                ? permission.rawInput
                : JSON.stringify(permission.rawInput, null, 2)}
            </pre>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pl-6">
        {permission.options.map((opt) => {
          const lowerKind = opt.kind.toLowerCase();
          const isReject = lowerKind.includes("reject") || lowerKind.includes("deny");
          const isAlways = lowerKind.includes("always");
          return (
            <button
              key={opt.optionId}
              type="button"
              disabled={submitting}
              onClick={() => void handleChoice(opt.optionId)}
              className={`h-7 px-3 rounded-md text-[11.5px] font-medium cursor-pointer disabled:opacity-45 transition-colors ${
                isReject
                  ? "bg-[var(--bg-subtle)] hover:bg-[var(--danger-soft)] text-[var(--ink-secondary)] hover:text-[var(--danger)]"
                  : isAlways
                    ? "bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] border border-[var(--border-strong)] text-[var(--ink)]"
                    : "bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)]"
              }`}
            >
              {opt === allowOnce && opt.name.toLowerCase() === "allow" ? "Allow once" : opt.name}
            </button>
          );
        })}
        {onAllowAllInThread && (
          <button
            type="button"
            disabled={submitting}
            onClick={onAllowAllInThread}
            title="Approve this and skip all remaining permission prompts in this thread"
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--warning-soft)] hover:bg-[var(--warning)]/20 border border-[var(--warning)]/35 text-[var(--warning)] cursor-pointer disabled:opacity-45 transition-colors"
          >
            <Zap className="w-3 h-3" />
            <span>Allow all in thread</span>
          </button>
        )}
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleChoice(null)}
          className="h-7 px-2.5 rounded-md text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-45"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
};

const QueuedCommandsTray: React.FC<{
  items: QueuedCommand[];
  isThreadRunning: boolean;
  onSubmitNow?: (itemId: string) => Promise<void>;
  onEdit?: (itemId: string, content: string) => Promise<void>;
  onDelete?: (itemId: string) => Promise<void>;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}> = ({ items, isThreadRunning, onSubmitNow, onEdit, onDelete, onNotify }) => {
  const COLLAPSED_LIMIT = 3;
  const [expanded, setExpanded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const hasOverflow = items.length > COLLAPSED_LIMIT;
  const isExpanded = hasOverflow && expanded;
  const hiddenCount = hasOverflow && !isExpanded ? items.length - COLLAPSED_LIMIT : 0;
  // Show FIFO head first so item #1 (next to run) is always visible when collapsed
  const visibleItems = hiddenCount > 0 ? items.slice(0, COLLAPSED_LIMIT) : items;

  // Auto-collapse cleanly once queue shrinks to 3 or fewer
  useEffect(() => {
    if (!hasOverflow && expanded) {
      setExpanded(false);
    }
  }, [hasOverflow, expanded]);

  // Clear edit state if the item disappeared (e.g. auto-drained when turn finished)
  useEffect(() => {
    if (editingId && !items.some((it) => it.id === editingId)) {
      setEditingId(null);
      setEditDraft("");
    }
  }, [items, editingId]);

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      if (!next && editingId) {
        const firstThreeIds = new Set(items.slice(0, COLLAPSED_LIMIT).map((it) => it.id));
        if (!firstThreeIds.has(editingId)) {
          setEditingId(null);
          setEditDraft("");
        }
      }
      return next;
    });
  };

  const startEdit = (item: QueuedCommand) => {
    setEditingId(item.id);
    setEditDraft(item.content);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft("");
  };

  const commitEdit = async (item: QueuedCommand) => {
    if (!onEdit || busyId) return;
    const trimmed = editDraft.trim();
    if (!trimmed && item.attachments.length === 0) {
      onNotify?.("error", "Queued command cannot be empty.");
      return;
    }
    setBusyId(item.id);
    try {
      await onEdit(item.id, trimmed);
      setEditingId(null);
      setEditDraft("");
    } catch (err) {
      onNotify?.(
        "error",
        err instanceof Error ? err.message : "Could not update queued command."
      );
    } finally {
      setBusyId(null);
    }
  };

  const triggerSubmitNow = async (itemId: string) => {
    if (!onSubmitNow || busyId) return;
    setBusyId(itemId);
    try {
      await onSubmitNow(itemId);
    } finally {
      setBusyId(null);
    }
  };

  const triggerDelete = async (itemId: string) => {
    if (!onDelete || busyId) return;
    setBusyId(itemId);
    try {
      await onDelete(itemId);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      role="region"
      aria-label="Queued commands"
      className="composer-queue bg-[var(--bg-subtle)] border-b border-[var(--border-strong)]"
    >
      {!isThreadRunning && (
        <p className="px-3 py-1.5 border-b border-[var(--border)] text-[11px] text-[var(--ink-secondary)]">
          Paused. Click Submit now to run.
        </p>
      )}
      {hasOverflow && (
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={toggleExpanded}
          className="w-full px-3 py-1.5 border-b border-[var(--border)] hover:bg-[var(--bg-subtle)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] flex items-center justify-between gap-2 cursor-pointer transition-colors"
        >
          {isExpanded ? "Show next 3" : `Show ${hiddenCount} more ${hiddenCount === 1 ? "message" : "messages"}`}
          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      )}

      <div
        className={`divide-y divide-[var(--border)] ${
          isExpanded ? "max-h-72 overflow-y-auto" : ""
        }`}
      >
        {visibleItems.map((item, idx) => {
          const count = item.attachments.length;
          const attachmentLabel = `${count} attachment${count === 1 ? "" : "s"}`;
          const isEditing = editingId === item.id;
          const isBusy = busyId === item.id;
          return (
            <div key={item.id} className="composer-queue-row px-3 py-2">
              {isEditing ? (
                <div className="space-y-2">
                  <textarea
                    rows={2}
                    autoFocus
                    aria-label="Edit queued command"
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        cancelEdit();
                      } else if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!isBusy && (editDraft.trim() || item.attachments.length > 0)) {
                          void commitEdit(item);
                        }
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[13px] leading-snug text-[var(--ink)] resize-y"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] text-[var(--ink-muted)]">
                      Enter to save, Shift+Enter for new line, Esc to cancel
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={cancelEdit}
                        disabled={isBusy}
                        className="h-6 px-2 rounded-md text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-45"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || (!editDraft.trim() && item.attachments.length === 0)}
                        onClick={() => void commitEdit(item)}
                        className="h-6 px-2.5 rounded-md text-[11px] font-medium bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)] cursor-pointer disabled:opacity-45"
                      >
                        {isBusy ? "Saving..." : "Save"}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0 flex-1 pt-0.5">
                    {count > 0 ? (
                      <span role="img" aria-label={`Position ${idx + 1}, ${attachmentLabel}`} title={attachmentLabel}
                        className="w-4 h-4 mt-0.5 inline-flex items-center justify-center shrink-0 text-[var(--accent-ink)]">
                        <ImageIcon size={15} aria-hidden="true" />
                      </span>
                    ) : (
                      <span className="w-4 h-4 rounded text-[10px] font-mono font-medium bg-[var(--bg-subtle)] text-[var(--ink-muted)] inline-flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                    )}
                    <div className="min-w-0 flex-1 text-[12.5px] leading-snug text-[var(--ink)] line-clamp-2 whitespace-pre-wrap wrap-anywhere">
                      {item.content || attachmentLabel}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void triggerSubmitNow(item.id)}
                      title={
                        isThreadRunning
                          ? "Submit immediately (steer current task or run now)"
                          : "Submit now"
                      }
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-[var(--accent-soft)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] text-[var(--accent-ink)] cursor-pointer disabled:opacity-45 transition-colors"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Zap className="w-3 h-3" />
                      )}
                      <span>Submit now</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label="Edit queued command"
                      title="Edit queued command"
                      onClick={() => startEdit(item)}
                      className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-45 transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label="Delete queued command"
                      title="Delete queued command"
                      onClick={() => void triggerDelete(item.id)}
                      className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer disabled:opacity-45 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const QuestionFormSummaryChip: React.FC<{
  form: ParsedQuestionForm;
  isActiveDocked: boolean;
  isAnswered: boolean;
  onOpenDock?: () => void;
}> = ({ form, isActiveDocked, isAnswered, onOpenDock }) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)]/70 max-w-[560px] overflow-hidden">
      <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[12px]">
        <div className="flex items-center gap-2 min-w-0">
          <ListChecks className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
          <span className="font-medium text-[var(--ink)] truncate">{form.title}</span>
          <span className="text-[11px] font-mono text-[var(--ink-muted)] shrink-0">
            {form.questions.length} {form.questions.length === 1 ? "question" : "questions"}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isActiveDocked ? (
            <button
              type="button"
              onClick={() => onOpenDock?.()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-ink)] hover:underline cursor-pointer"
            >
              <span>Answer below</span>
              <ArrowDown className="w-3 h-3" />
            </button>
          ) : isAnswered ? (
            <>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--success)]">
                <Check className="w-3 h-3" />
                <span>Answered</span>
              </span>
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer transition-colors"
              >
                {expanded ? "Hide" : "View"}
              </button>
            </>
          ) : (
            <span className="text-[11px] text-[var(--ink-muted)]">Queued below</span>
          )}
        </div>
      </div>

      {expanded && !isActiveDocked && (
        <div className="px-3 py-2 border-t border-[var(--border)] bg-[var(--bg-canvas)]/50 space-y-2 text-[11.5px]">
          {form.questions.map((q, idx) => (
            <div key={q.id} className="space-y-0.5">
              <div className="font-medium text-[var(--ink-secondary)]">
                <span className="font-mono text-[10.5px] text-[var(--ink-muted)] mr-1">
                  {idx + 1}.
                </span>
                {q.question}
              </div>
              {q.options.length > 0 && (
                <div className="pl-4 text-[11px] text-[var(--ink-muted)]">
                  Options: {q.options.map((o) => (o.recommended ? `${o.label} (Recommended)` : o.label)).join(" · ")}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
