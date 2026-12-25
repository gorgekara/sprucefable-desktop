import { setUsageSharing, trackUsage } from "./lib/productUsage";
import { deferDialog } from "./components/deferDialog";
import { savedProject, startWorkspace } from "./lib/workspaceStartup";
import { prependHistory, refreshLatestPage } from "./lib/useTranscriptHistory";
import { RestoreDialog, type RestoreRequest } from "./components/RestoreDialog";
import type { RestoreSelection } from "@shared/types";
import { threadServers } from "./lib/threadServers";
import { SidebarSize } from "./components/SidebarSize";
import { Spruce } from "./components/Spruce";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, RefreshCw, WifiOff, X } from "lucide-react";
import type {
  AppPreferences,
  AutomationRun,
  AutomationTask,
  ConsultationDepth,
  ContextCompactionSettings,
  ExpertBuildProgress,
  ExpertSummary,
  ForumDiscussionDepth,
  ForumPost,
  ForumTopic,
  LiveTurnPlan,
  ThreadLoop,
  Message,
  MessageAttachment,
  PendingPermission,
  Project,
  ProjectHandoffDocument,
  ProviderStatus,
  QaUatJob,
  QueuedCommand,
  RunningServerItem,
  ServerWsEvent,
  StarterExpertTemplate,
  Thread,
  VoiceStatus,
} from "@shared/types";
import { AnalyticsCanvas } from "./components/AnalyticsCanvas";
import type { SettingsTab } from "./components/AntigravityModal";
import type { AutomationDraftPrefill } from "./components/AutomationEditorModal";
import { AutomationsCanvas } from "./components/AutomationsCanvas";
import { BldyIntroSplash, INTRO_SEEN_STORAGE_KEY } from "./components/BldyIntroSplash";
import {
  ONBOARDING_SEEN_STORAGE_KEY,
  OnboardingSetupModal,
} from "./components/OnboardingSetupModal";
import { BtwSidebar } from "./components/BtwSidebar";
import { resolveComposerProvider } from "./lib/composerProvider";
import { ChatCanvas, type DraftThreadPrefs } from "./components/ChatCanvas";
import { CommandPalette } from "./components/CommandPalette";
import { ForumModal } from "./components/ForumModal";
import { HandoffModal } from "./components/HandoffModal";
import { ProjectRulesModal } from "./components/ProjectRulesModal";
import {
  ImageAnnotationLightbox,
  type ImageIterationRequest,
  type LightboxImageTarget,
} from "./components/ImageAnnotationLightbox";
import { RightSidebar, type RightSidebarTab } from "./components/RightSidebar";
import { Sidebar } from "./components/Sidebar";
import type { InspectedToolSubagent } from "./components/SubagentInspectorPanel";
import {
  applyTerminalEvent,
  snapshotsToTerminalEntries,
  upsertTerminalRun,
  type TerminalEntry,
} from "./components/TerminalPanel";
import { api, connectWs, type WsConnectionHandle } from "./lib/api";
import {
  DEFAULT_THEME_CONFIG,
  LEGACY_THEME_KEY,
  THEME_STORAGE_KEY,
  applyThemeConfig,
  loadThemeConfig,
  resolveThemePalette,
  saveThemeConfig,
  type BldyThemeConfig,
} from "./lib/themes";

const DeferredExpertsDrawer = deferDialog(
  () => import("./components/ExpertsDrawer").then(module => module.ExpertsDrawer),
);
const DeferredArchiveModal = deferDialog(
  () => import("./components/ArchiveModal").then(module => module.ArchiveModal),
);
const DeferredAntigravityModal = deferDialog(
  () => import("./components/AntigravityModal").then(module => module.AntigravityModal),
);
const DeferredAutomationEditorModal = deferDialog(
  () => import("./components/AutomationEditorModal").then(module => module.AutomationEditorModal),
);
const DeferredSpawnSubagentModal = deferDialog(
  () => import("./components/SpawnSubagentModal").then(module => module.SpawnSubagentModal),
);
const DeferredAddProjectModal = deferDialog(
  () => import("./components/AddProjectModal").then(module => module.AddProjectModal),
);

interface ToastItem {
  id: string;
  kind: "info" | "success" | "error";
  text: string;
  action?: {
    label: string;
    onClick: () => Promise<void> | void;
  };
}

const THREAD_BY_PROJECT_KEY = "bldy_thread_by_project_v1";

function sortThreadsForSidebar(list: Thread[]): Thread[] {
  return [...list].sort((a, b) => {
    const pa = a.pinned ? 1 : 0;
    const pb = b.pinned ? 1 : 0;
    if (pa !== pb) return pb - pa;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

function loadSavedThreadForProject(projectId: string): string | null {
  try {
    const raw = window.localStorage.getItem(THREAD_BY_PROJECT_KEY);
    if (raw) {
      const map = JSON.parse(raw) as Record<string, string>;
      if (typeof map[projectId] === "string" && map[projectId]) return map[projectId];
    }
  } catch {
    // ignore storage errors
  }
  return window.localStorage.getItem("bldy_active_thread_id");
}

function saveThreadForProject(projectId: string, threadId: string): void {
  try {
    const raw = window.localStorage.getItem(THREAD_BY_PROJECT_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[projectId] = threadId;
    window.localStorage.setItem(THREAD_BY_PROJECT_KEY, JSON.stringify(map));
    window.localStorage.setItem("bldy_active_thread_id", threadId);
  } catch {
    // ignore storage errors
  }
}

interface ConfirmDialogState {
  focusCancel?: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
  onCancel?: () => void;
}

export const App: React.FC<{ startup?: ReturnType<typeof startWorkspace> }> = ({ startup }) => {
  const [groupedSidebar, setGroupedSidebar] = useState(
    () => localStorage.getItem("bldy_sidebar_layout") === "grouped"
  );
  const [themeConfig, setThemeConfig] = useState<BldyThemeConfig>(() => loadThemeConfig());
  const darkMode = useMemo(
    () => resolveThemePalette(themeConfig).mode === "dark",
    [themeConfig]
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    return window.localStorage.getItem("bldy_sidebar_open") !== "false";
  });

  const [wsState, setWsState] = useState<"connected" | "reconnecting">("connected");
  const [wsBannerDismissed, setWsBannerDismissed] = useState(false);
  const [wsRetrying, setWsRetrying] = useState(false);
  const [sidebarFilterRequested, setSidebarFilterRequested] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const confirmBackdropDownRef = useRef(false);
  const confirmPrimaryBtnRef = useRef<HTMLButtonElement | null>(null);
  const [startupAttempt, retryStartup] = useState(0);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [chatLoad, setChatLoad] = useState<{
    project: string | null; thread: string | null; error?: string;
  } | null>(null);
  const [bootstrapped, setBootstrapped] = useState(false);

  const [providersById, setProvidersById] = useState<Record<string, ProviderStatus>>({});
  const [activeProviderId, setActiveProviderId] = useState<string>("antigravity");
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [starters, setStarters] = useState<StarterExpertTemplate[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<"spruce" | "chat" | "analytics" | "automations">(() => {
    const saved = window.localStorage.getItem("bldy_active_view");
    if (saved === "spruce") return "spruce";
    if (saved === "analytics") return "analytics";
    if (saved === "automations") return "automations";
    return "chat";
  });
  const [spruceNav, setSpruceNav] = useState<HTMLDivElement | null>(null);
  const [analyticsRefreshToken, setAnalyticsRefreshToken] = useState(0);
  const [mcpRefreshToken, setMcpRefreshToken] = useState(0);
  const [automationTasks, setAutomationTasks] = useState<AutomationTask[]>([]);
  const [automationRuns, setAutomationRuns] = useState<AutomationRun[]>([]);
  const [automationsLoading, setAutomationsLoading] = useState(false);
  const [automationsFocus, setAutomationsFocus] = useState<{
    tab: "schedules" | "history" | null;
    runId: string | null;
    token: number;
  }>({ tab: null, runId: null, token: 0 });
  const [automationEditor, setAutomationEditor] = useState<{
    open: boolean;
    launchMode: "schedule" | "background";
    editingTask: AutomationTask | null;
    prefill: AutomationDraftPrefill | null;
    projectId: string | null;
  }>({
    open: false,
    launchMode: "schedule",
    editingTask: null,
    prefill: null,
    projectId: null,
  });
  const notifiedAutomationRunsRef = useRef<Set<string>>(new Set());
  const prevAutomationRunStatusRef = useRef<Map<string, string>>(new Map());
  const [sidebarRevision, updateSidebar] = useState(0);
  const [threads, setThreads] = useState<Thread[]>([]);
  const threadsRef = useRef<Thread[]>([]);
  threadsRef.current = threads;
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [queuedCommands, setQueuedCommands] = useState<QueuedCommand[]>([]);
  const [pendingPermissions, setPendingPermissions] = useState<PendingPermission[]>([]);
  const [pendingPermissionThreadIds, setPendingPermissionThreadIds] = useState<Set<string>>(
    () => new Set()
  );
  const [qaUatJobsByMessageId, setQaUatJobsByMessageId] = useState<Record<string, QaUatJob>>({});
  const [inspectedQaMessageId, setInspectedQaMessageId] = useState<string | null>(null);
  const prevQaJobStatusRef = useRef<Map<string, QaUatJob["status"]>>(new Map());
  const notifiedCompletedMessagesRef = useRef<Set<string>>(new Set());
  const pendingDoneToastTimersRef = useRef<Map<string, number>>(new Map());
  const [experts, setExperts] = useState<ExpertSummary[]>([]);
  const [livePhaseByThread, setLivePhaseByThread] = useState<Record<string, string | null>>({});
  const [loops, setLoops] = useState<ThreadLoop[]>([]);
  const [livePlansByMessageId, setLivePlansByMessageId] = useState<Record<string, LiveTurnPlan>>({});
  const [enterToSend, setEnterToSend] = useState<boolean>(() => {
    return window.localStorage.getItem("bldy_enter_to_send") !== "false";
  });
  const [showReplyUsage, setShowReplyUsage] = useState(
    () => window.localStorage.getItem("bldy_show_reply_usage") === "true"
  );
  const [showTerminalTab, setShowTerminalTab] = useState<boolean>(() => {
    return window.localStorage.getItem("bldy_show_terminal_tab") === "true";
  });
  const [contextSettings, setContextSettings] = useState<ContextCompactionSettings>({
    autoCompactEnabled: true,
    thresholdPct: 80,
  });
  const [appSettings, setAppSettings] = useState<AppPreferences>({
    onboardingCompleted: true,
    autoUatVideoEnabled: false,
    autoCompactEnabled: true,
    autoCompactThresholdPct: 80,
  });
  const [showOnboardingSetup, setShowOnboardingSetup] = useState<boolean>(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get("setup") === "1") return true;
    } catch {
      // ignore
    }
    return false;
  });
  const [draftPrefs, setDraftPrefs] = useState<DraftThreadPrefs>(() => {
    try {
      const raw = window.localStorage.getItem("bldy_default_prefs_v1");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DraftThreadPrefs>;
        return {
          providerId: typeof parsed.providerId === "string" ? parsed.providerId : undefined,
          model: typeof parsed.model === "string" ? parsed.model : null,
          thoughtLevel: typeof parsed.thoughtLevel === "string" ? parsed.thoughtLevel : "high",
          mode: typeof parsed.mode === "string" ? parsed.mode : "default",
          consultationDepth:
            parsed.consultationDepth === "deep_panel" || parsed.consultationDepth === "off"
              ? parsed.consultationDepth
              : "auto_fast",
          expertsOnly: Boolean(parsed.expertsOnly),
        };
      }
    } catch {
      // fall through to defaults
    }
    return {
      model: null,
      thoughtLevel: "high",
      mode: "default",
      consultationDepth: "auto_fast",
      expertsOnly: false,
    };
  });

  // Composer changes are scoped to the current draft, never the new-thread defaults.
  const [composerOverrides, setComposerOverrides] = useState<{
    projectId: string | null;
    prefs: Partial<DraftThreadPrefs>;
  } | null>(null);
  useEffect(() => {
    setComposerOverrides(null);
  }, [activeProjectId, activeThreadId]);
  const composerPrefs = !activeThreadId && composerOverrides?.projectId === activeProjectId
    ? { ...draftPrefs, ...composerOverrides.prefs }
    : draftPrefs;

  const [forumTopics, setForumTopics] = useState<ForumTopic[]>([]);
  const [activeForumTopicId, setActiveForumTopicId] = useState<string | null>(null);
  const [forumPosts, setForumPosts] = useState<ForumPost[]>([]);
  const [liveForumPhaseByTopic, setLiveForumPhaseByTopic] = useState<
    Record<string, string | null>
  >({});

  const [buildProgress, setBuildProgress] = useState<ExpertBuildProgress | null>(null);
  const [handoffByProject, setHandoffByProject] = useState<Record<string, ProjectHandoffDocument>>(
    {}
  );
  const handoffByProjectRef = useRef(handoffByProject);
  handoffByProjectRef.current = handoffByProject;
  const handleHandoffChange = useCallback((doc: ProjectHandoffDocument) => {
    setHandoffByProject((prev) => ({
      ...prev,
      [doc.projectId]: doc,
    }));
  }, []);
  const [expertsModalOpen, setExpertsModalOpen] = useState(false);
  const [forumModalOpen, setForumModalOpen] = useState(false);
  const [handoffModalOpen, setHandoffModalOpen] = useState(false);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [paletteSearch, setPaletteSearch] = useState("");
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  useEffect(() => {
    if (!commandPaletteOpen) setPaletteSearch("");
  }, [commandPaletteOpen]);
  const [inspectedSubagentId, setInspectedSubagentId] = useState<string | null>(null);
  const [spawnSubagentModal, setSpawnSubagentModal] = useState<{
    open: boolean;
    parentThreadId: string | null;
    parentThreadTitle: string | null;
    initialPrompt: string;
  }>({
    open: false,
    parentThreadId: null,
    parentThreadTitle: null,
    initialPrompt: "",
  });
  const deltaBufferRef = useRef<Map<string, { text: string; thought: string }>>(new Map());
  const deltaRafRef = useRef<number | null>(null);
  const clearDeltaBuffer = useCallback(() => {
    deltaBufferRef.current.clear();
    if (deltaRafRef.current !== null) {
      window.cancelAnimationFrame(deltaRafRef.current);
      deltaRafRef.current = null;
    }
  }, []);
  const btwDeltaBufferRef = useRef<Map<string, { text: string; thought: string }>>(new Map());
  const btwDeltaRafRef = useRef<number | null>(null);
  const clearBtwDeltaBuffer = useCallback(() => {
    btwDeltaBufferRef.current.clear();
    if (btwDeltaRafRef.current !== null) {
      window.cancelAnimationFrame(btwDeltaRafRef.current);
      btwDeltaRafRef.current = null;
    }
  }, []);
  const [btwSidebarOpen, setBtwSidebarOpen] = useState(false);
  const btwSidebarOpenRef = useRef(btwSidebarOpen);
  btwSidebarOpenRef.current = btwSidebarOpen;
  const [btwThreadId, setBtwThreadId] = useState<string | null>(null);
  const btwThreadIdRef = useRef<string | null>(btwThreadId);
  btwThreadIdRef.current = btwThreadId;
  const [btwMessages, setBtwMessages] = useState<Message[]>([]);
  const [btwQueuedCommands, setBtwQueuedCommands] = useState<QueuedCommand[]>([]);
  const [btwPendingPermissions, setBtwPendingPermissions] = useState<PendingPermission[]>([]);
  const [btwLaunching, setBtwLaunching] = useState(false);
  const [btwFocusToken, setBtwFocusToken] = useState(0);
  const automationTasksRef = useRef<AutomationTask[]>(automationTasks);
  automationTasksRef.current = automationTasks;
  const lastProviderProbeRef = useRef<number>(0);
  const [rightSidebarOpen, setRightSidebarOpen] = useState<boolean>(() => {
    const saved = window.localStorage.getItem("bldy_right_sidebar_open");
    if (saved === "true") return true;
    if (saved === "false") return false;
    return window.innerWidth >= 1200;
  });
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>(() => {
    const saved = window.localStorage.getItem("bldy_right_sidebar_tab_v2");
    const terminalAllowed = window.localStorage.getItem("bldy_show_terminal_tab") === "true";
    if (
      saved === "summary" ||
      saved === "files" ||
      saved === "changes" ||
      saved === "subagents" ||
      (saved === "terminal" && terminalAllowed)
    ) {
      return saved;
    }
    return "summary";
  });
  const rightSidebarTabRef = useRef<RightSidebarTab>(rightSidebarTab);
  rightSidebarTabRef.current = rightSidebarTab;
  const [composerFocusToken, setComposerFocusToken] = useState(0);
  const [composerDraftInjection, setComposerDraftInjection] = useState<{
    id: number;
    text: string;
    append?: boolean;
    attachments?: MessageAttachment[];
  } | null>(null);
  const [lightboxImage, setLightboxImage] = useState<LightboxImageTarget | null>(null);
  const [terminalEntriesByProject, setTerminalEntriesByProject] = useState<
    Record<string, TerminalEntry[]>
  >({});
  const [runningServers, setRunningServers] = useState<RunningServerItem[]>([]);
  const [refreshingServers, setRefreshingServers] = useState(false);
  const runningServersRef = useRef<RunningServerItem[]>(runningServers);
  runningServersRef.current = runningServers;

  useEffect(() => {
    window.localStorage.setItem("bldy_right_sidebar_open", String(rightSidebarOpen));
  }, [rightSidebarOpen]);

  useEffect(() => {
    window.localStorage.setItem("bldy_right_sidebar_tab_v2", rightSidebarTab);
  }, [rightSidebarTab]);

  useEffect(() => {
    window.localStorage.setItem("bldy_show_terminal_tab", showTerminalTab ? "true" : "false");
    if (!showTerminalTab && rightSidebarTab === "terminal") {
      setRightSidebarTab("summary");
    }
  }, [showTerminalTab, rightSidebarTab]);

  const openRightSidebarTab = useCallback((tab: RightSidebarTab, toggleIfActive = false) => {
    setBtwSidebarOpen(false);
    if (tab === "terminal") {
      setShowTerminalTab(true);
    }
    setRightSidebarOpen((wasOpen) => {
      if (toggleIfActive && wasOpen && rightSidebarTabRef.current === tab) {
        return false;
      }
      return true;
    });
    setRightSidebarTab(tab);
  }, []);
  const [showAddProject, setShowAddProject] = useState(false);
  const [editingFoldersProject, setEditingFoldersProject] = useState<Project | null>(null);
  const [showAntigravityModal, setShowAntigravityModal] = useState(false);
  useEffect(() => {
    if (showAntigravityModal) trackUsage("settings_open");
  }, [showAntigravityModal]);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [archivePreviewThreadId, setArchivePreviewThreadId] = useState<string | null>(null);
  const [archiveCount, setArchiveCount] = useState(0);
  const [introFreezeMs, setIntroFreezeMs] = useState<number | null>(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get("intro") === "1" && qs.has("introFreeze")) {
        const parsed = Number(qs.get("introFreeze"));
        return Number.isFinite(parsed) ? parsed : null;
      }
    } catch {
      // ignore
    }
    return null;
  });
  const [showIntroSplash, setShowIntroSplash] = useState<boolean>(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      return qs.get("intro") === "1";
    } catch {
      return false;
    }
  });
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const [settingsInitialProviderId, setSettingsInitialProviderId] = useState<string | undefined>(
    undefined
  );

  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const activeForumTopicIdRef = useRef<string | null>(activeForumTopicId);
  activeForumTopicIdRef.current = activeForumTopicId;
  const lastTrackedView = useRef<string | null>(null);
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const chatHostRef = useRef<HTMLDivElement | null>(null);
  const deletedThreadIdsRef = useRef<Set<string>>(new Set());
  const manuallyMarkedUnreadRef = useRef<Set<string>>(new Set());
  const deletedForumTopicIdsRef = useRef<Set<string>>(new Set());
  const pendingPermsByReqRef = useRef<Map<string, string>>(new Map());
  const wsHandleRef = useRef<WsConnectionHandle | null>(null);

  const syncPendingPermissionThreads = useCallback(() => {
    setPendingPermissionThreadIds(new Set(pendingPermsByReqRef.current.values()));
  }, []);

  // Stale-request generation counters to prevent race conditions on rapid switching
  const projectLoadGenRef = useRef(0);
  const threadLoadGenRef = useRef(0);
  const forumLoadGenRef = useRef(0);
  const resyncGenRef = useRef(0);
  const [jumpToMessageRequest, setJumpToMessageRequest] = useState<{
    id: number;
    messageId: string;
  } | null>(null);
  const sidebarSearchRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback(
    (
      kind: ToastItem["kind"],
      text: string,
      action?: { label: string; onClick: () => Promise<void> | void }
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const getDedupPrefix = (msg: string) => {
        if (msg.startsWith("Permissions:")) return "Permissions:";
        if (msg.startsWith("Switched model to ")) return "Switched model to ";
        if (msg.startsWith("Reasoning effort set to ")) return "Reasoning effort set to ";
        if (msg.startsWith("/btw mode set to ")) return "/btw mode set to ";
        if (msg.startsWith("Draft stashed")) return "Draft stashed";
        return null;
      };
      const newPrefix = getDedupPrefix(text);
      setToasts((prev) => {
        const filtered = prev.filter((t) => {
          if (t.text === text && t.kind === kind && !t.action) return false;
          if (newPrefix && !t.action && t.text.startsWith(newPrefix)) return false;
          return true;
        });
        const nextList = [...filtered, { id, kind, text, action }];
        while (nextList.length > 4) {
          const dropIdx = nextList.findIndex((t) => !t.action);
          if (dropIdx >= 0) nextList.splice(dropIdx, 1);
          else nextList.shift();
        }
        return nextList;
      });
      setTimeout(
        () => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        },
        action ? 7000 : kind === "error" ? 6000 : 3500
      );
    },
    []
  );

  const handleRefreshRunningServers = useCallback(async () => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    setRefreshingServers(true);
    try {
      const res = await api.listRunningServers(pid, activeThreadIdRef.current ?? null);
      if (activeProjectIdRef.current === pid) {
        setRunningServers(res.servers ?? []);
      }
    } catch {
      // Keep last known list on transient poll failure
    } finally {
      setRefreshingServers(false);
    }
  }, []);

  const handleStopRunningServer = useCallback(async (server: RunningServerItem) => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    const res = await api.stopRunningServer(pid, {
      pid: server.pid,
      terminalRunId: server.terminalRunId ?? null,
      threadId: activeThreadIdRef.current ?? null,
    });
    if (activeProjectIdRef.current === pid) {
      setRunningServers(res.servers ?? []);
    }
  }, []);

  const handleOpenServerInChrome = useCallback(
    async (url: string, projectIdOverride?: string | null) => {
      const pid = projectIdOverride ?? activeProjectIdRef.current;
      if (!pid) return;
      await api.openRunningServerInChrome(pid, url);
    },
    []
  );

  const handleStartBackgroundQaUat = useCallback(
    async (messageId: string, threadIdOverride?: string | null) => {
      const tid = threadIdOverride ?? activeThreadIdRef.current;
      if (!tid) return;
      try {
        const res = await api.startBackgroundQaUat(tid, messageId);
        setQaUatJobsByMessageId((prev) => ({ ...prev, [messageId]: res.job }));
        prevQaJobStatusRef.current.set(res.job.id, res.job.status);
        notify("info", `${res.job.expertName} is recording a verification video in the background.`);
      } catch (err) {
        notify(
          "error",
          err instanceof Error ? err.message : "Could not start QA video recording."
        );
      }
    },
    [notify]
  );

  const handleDismissQaUatJob = useCallback((messageId: string) => {
    setInspectedQaMessageId((cur) => (cur === messageId ? null : cur));
    setQaUatJobsByMessageId((prev) => {
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
    void api.dismissQaUatJob(messageId).catch(() => undefined);
  }, []);

  const handleThreadPlanAction = useCallback(
    async (
      threadId: string,
      payload: {
        action: "focus" | "skip" | "toggle" | "add";
        stepId?: string;
        title?: string;
      }
    ) => {
      try {
        const res = await api.updateThreadPlan(threadId, { ...payload, steer: true });
        setLivePlansByMessageId((prev) => ({
          ...prev,
          [res.plan.messageId]: res.plan,
        }));
        if (payload.action === "add" && payload.title) {
          notify("info", `Added step: ${payload.title}`);
        } else if (payload.action === "focus" && res.steered) {
          notify("info", "Steering active run toward selected step.");
        } else if (payload.action === "skip" && res.steered) {
          notify("info", "Asked active run to skip step.");
        }
      } catch (err) {
        notify("error", err instanceof Error ? err.message : "Could not update live checklist.");
      }
    },
    [notify]
  );

  const handleCancelQaUatJob = useCallback(
    async (jobId: string) => {
      try {
        const res = await api.cancelQaUatJob(jobId);
        setQaUatJobsByMessageId((prev) => ({ ...prev, [res.job.messageId]: res.job }));
        prevQaJobStatusRef.current.set(res.job.id, res.job.status);
      } catch (err) {
        notify(
          "error",
          err instanceof Error ? err.message : "Could not stop QA video recording."
        );
      }
    },
    [notify]
  );

  const handleInspectQaUatJob = useCallback((messageId: string) => {
    setBtwSidebarOpen(false);
    setInspectedSubagentId(null);
    setInspectedQaMessageId(messageId);
    setRightSidebarOpen(true);
  }, []);

  const handleInspectToolSubagent = useCallback((subagent: InspectedToolSubagent) => {
    setInspectedQaMessageId(null);
    setInspectedSubagentId(subagent.id);
    setRightSidebarTab("subagents");
    setRightSidebarOpen(true);
  }, []);

  const handleUpdateContextSettings = useCallback(
    async (patch: Partial<ContextCompactionSettings>) => {
      const prev = contextSettings;
      const optimistic: ContextCompactionSettings = {
        ...prev,
        ...patch,
      };
      setContextSettings(optimistic);
      try {
        const saved = await api.updateContextSettings(patch);
        setContextSettings(saved);
        setAppSettings((prevApp) => ({
          ...prevApp,
          autoCompactEnabled: saved.autoCompactEnabled,
          autoCompactThresholdPct: saved.thresholdPct,
        }));
      } catch (err) {
        setContextSettings(prev);
        notify(
          "error",
          err instanceof Error ? err.message : "Could not save context compaction setting."
        );
      }
    },
    [contextSettings, notify]
  );

  const handleUpdateAppSettings = useCallback(
    async (patch: Partial<AppPreferences>) => {
      const prev = appSettings;
      const optimistic: AppPreferences = {
        ...prev,
        ...patch,
      };
      setAppSettings(optimistic);
      if (
        typeof patch.autoCompactEnabled === "boolean" ||
        typeof patch.autoCompactThresholdPct === "number"
      ) {
        setContextSettings((prevCtx) => ({
          autoCompactEnabled:
            typeof patch.autoCompactEnabled === "boolean"
              ? patch.autoCompactEnabled
              : prevCtx.autoCompactEnabled,
          thresholdPct:
            typeof patch.autoCompactThresholdPct === "number"
              ? patch.autoCompactThresholdPct
              : prevCtx.thresholdPct,
        }));
      }
      try {
        const saved = await api.updateAppSettings(patch);
        setAppSettings(saved);
        setContextSettings({
          autoCompactEnabled: saved.autoCompactEnabled,
          thresholdPct: saved.autoCompactThresholdPct,
        });
      } catch (err) {
        setAppSettings(prev);
        setContextSettings({
          autoCompactEnabled: prev.autoCompactEnabled,
          thresholdPct: prev.autoCompactThresholdPct,
        });
        notify(
          "error",
          err instanceof Error ? err.message : "Could not save SpruceFable setting."
        );
      }
    },
    [appSettings, notify]
  );

  const handleCompleteOnboarding = useCallback(
    async (skipped = false) => {
      setShowOnboardingSetup(false);
      try {
        window.localStorage.setItem(ONBOARDING_SEEN_STORAGE_KEY, "1");
        const url = new URL(window.location.href);
        if (url.searchParams.has("setup")) {
          url.searchParams.delete("setup");
          window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        }
      } catch {
        // ignore storage/history errors
      }
      await handleUpdateAppSettings({ onboardingCompleted: true });
      if (!skipped) {
        notify("success", "Setup saved. You can change any preference in Settings.");
      }
    },
    [handleUpdateAppSettings, notify]
  );

  const handleSetDarkMode = useCallback((wantDark: boolean) => {
    setThemeConfig((prev) => {
      const targetPresetId = wantDark ? prev.lastDarkPresetId : prev.lastLightPresetId;
      return {
        ...prev,
        presetId: targetPresetId,
        customOverrides: {},
      };
    });
  }, []);

  useEffect(() => {
    applyThemeConfig(themeConfig);
    saveThemeConfig(themeConfig);
  }, [themeConfig]);

  // Sync theme presets and custom palettes across open tabs
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY || e.key === LEGACY_THEME_KEY) {
        setThemeConfig(loadThemeConfig());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    window.localStorage.setItem("bldy_enter_to_send", enterToSend ? "true" : "false");
  }, [enterToSend]);

  useEffect(() => {
    try {
      window.localStorage.setItem("bldy_default_prefs_v1", JSON.stringify(draftPrefs));
    } catch {
      // ignore storage errors
    }
  }, [draftPrefs]);

  useEffect(() => {
    window.localStorage.setItem("bldy_sidebar_open", sidebarOpen ? "true" : "false");
  }, [sidebarOpen]);

  useEffect(() => {
    window.localStorage.setItem("bldy_active_view", activeView);
    if (lastTrackedView.current !== activeView) {
      lastTrackedView.current = activeView;
      trackUsage(`view_${activeView}`);
    }
    // Pause any playing chat videos/audio when switching away to Forum or Usage & Stats
    if (activeView !== "chat" && chatHostRef.current) {
      const media = chatHostRef.current.querySelectorAll<HTMLMediaElement>("video, audio");
      for (const el of media) {
        if (!el.paused) el.pause();
      }
    }
  }, [activeView]);

  useEffect(() => {
    if (activeProjectId) {
      window.localStorage.setItem("bldy_active_project_id", activeProjectId);
    }
  }, [activeProjectId]);

  useEffect(() => {
    if (!activeProjectId || !activeThreadId) return;
    // Only persist when the active thread genuinely belongs to the active project (prevents cross-project clobber on switch)
    if (threads.some((t) => t.id === activeThreadId && t.projectId === activeProjectId)) {
      saveThreadForProject(activeProjectId, activeThreadId);
    }
  }, [activeProjectId, activeThreadId, threads]);

  const loadProjectContext = useCallback(
    async (
      projectId: string,
      preferredThreadId?: string | null,
      groupedSwitch = false,
      initialThreads?: Promise<Thread[]>,
    ) => {
      const gen = ++projectLoadGenRef.current;
      // Direct switches change the project immediately. Never leave the previous
      // transcript or permission prompts actionable while the new project loads.
      if (!groupedSwitch) {
        threadLoadGenRef.current += 1;
        clearDeltaBuffer();
        setActiveThreadId(null);
        activeThreadIdRef.current = null;
        setThreads([]);
        setMessages([]);
        setQueuedCommands([]);
        setPendingPermissions([]);
        setExperts([]);
        setForumTopics([]);
        setForumPosts([]);
        setActiveForumTopicId(null);
        activeForumTopicIdRef.current = null;
        setInspectedQaMessageId(null);
        setInspectedSubagentId(null);
      }
      const initialSelection = threadLoadGenRef.current;
      let loadingThread: string | null = null;
      if (!groupedSwitch) setChatLoad({ project: projectId, thread: null });
      try {
        const threadList = await (initialThreads ?? api.listThreads(projectId));
        if (projectLoadGenRef.current !== gen || (!groupedSwitch && activeProjectIdRef.current !== projectId)) return;
        let selected: Awaited<ReturnType<typeof api.getThread>> | undefined;
        if (groupedSwitch) {
          const superseded = () => projectLoadGenRef.current !== gen ||
            initialSelection !== threadLoadGenRef.current || activeViewRef.current !== "chat";
          if (superseded()) return;
          if (preferredThreadId) selected = await api.getThread(preferredThreadId, { pageSize: 60 });
          if (superseded()) return;
          // Commit the destination together. Clearing the list first collapses the
          // entire project under the pointer while its conversation is loading.
          if (selected && (selected.thread.projectId !== projectId ||
              !threadList.some(t => t.id === preferredThreadId))) {
            updateSidebar(n => n + 1);
            notify("error", "This thread is no longer in that project.");
            return;
          }
          clearDeltaBuffer();
          activeProjectIdRef.current = projectId;
          setActiveProjectId(projectId);
          setInspectedQaMessageId(null);
          if (preferredThreadId === null) {
            activeThreadIdRef.current = null;
            setActiveThreadId(null);
            setMessages([]);
            setQueuedCommands([]);
            setPendingPermissions([]);
          }
        }

        setThreads(threadList);
        setInspectedSubagentId(null);
        const current = () => projectLoadGenRef.current === gen && activeProjectIdRef.current === projectId;
        if (groupedSwitch) {
          setExperts([]);
          setForumTopics([]);
          setForumPosts([]);
          setActiveForumTopicId(null);
          activeForumTopicIdRef.current = null;
          setChatLoad(null);
        }
        // Start the visible transcript before secondary panels compete for
        // connections. Never mark a stale selection or a new draft as read.
        const restore = initialSelection === threadLoadGenRef.current && preferredThreadId !== null;
        const savedThreadId = restore && loadSavedThreadForProject(projectId);
        const nextThread = restore && (
          threadList.find(t => t.id === preferredThreadId) ??
          threadList.find(t => t.id === savedThreadId) ??
          threadList.find(t => !t.isSubagent) ??
          threadList[0]
        );
        const page = nextThread && (selected ?? api.getThread(nextThread.id, { pageSize: 60 }));

        void api.listProjectExperts(projectId).then(list => {
          if (current()) setExperts(list);
        }).catch(() => {});
        void api.listTerminalRuns(projectId).then(termRuns => {
          if (!current()) return;
          setTerminalEntriesByProject((prev) => ({
            ...prev,
            [projectId]:
              termRuns.length > 0 ? snapshotsToTerminalEntries(termRuns) : prev[projectId] ?? [],
          }));
        }).catch(() => {});
        void api.listProjectQaJobs(projectId).then(qaJobsRes => {
          if (!current()) return;
          if (qaJobsRes.jobs.length > 0) {
            setQaUatJobsByMessageId((prev) => {
              const next = { ...prev };
              for (const job of qaJobsRes.jobs) {
                next[job.messageId] = job;
                prevQaJobStatusRef.current.set(job.id, job.status);
              }
              return next;
            });
          }
        }).catch(() => {});
        void api.listForumTopics(projectId).then(topicList => {
          if (!current()) return;
          setForumTopics(topicList);
          if (topicList.length > 0) {
            const targetTopicId =
              topicList.find((t) => t.id === activeForumTopicIdRef.current)?.id ?? topicList[0].id;
            setActiveForumTopicId(targetTopicId);
            activeForumTopicIdRef.current = targetTopicId;
            setForumPosts([]);
            void api.getForumTopic(targetTopicId).then((topicDetail) => {
              if (projectLoadGenRef.current !== gen || activeForumTopicIdRef.current !== targetTopicId) return;
              setForumPosts(topicDetail.posts ?? []);
              if (topicDetail.livePhase) {
                setLiveForumPhaseByTopic((prev) => ({
                  ...prev,
                  [targetTopicId]: topicDetail.livePhase,
                }));
              }
            }).catch(() => {});
          } else {
            setActiveForumTopicId(null);
            activeForumTopicIdRef.current = null;
            setForumPosts([]);
          }
        }).catch(() => {});

        // A later click or new draft wins over the saved project selection.
        if (initialSelection !== threadLoadGenRef.current) return;
        if (preferredThreadId === null) {
          setChatLoad(null);
          return;
        }
        if (nextThread && page) {
          const tGen = ++threadLoadGenRef.current;
          loadingThread = nextThread.id;
          setChatLoad({ project: projectId, thread: nextThread.id });
          setActiveThreadId(nextThread.id);
          activeThreadIdRef.current = nextThread.id;
          const detail = await page;
          if (projectLoadGenRef.current !== gen || threadLoadGenRef.current !== tGen) return;
          clearDeltaBuffer();
          setThreads((prev) =>
            prev.map((t) => (t.id === nextThread.id && t.hasUnread ? { ...t, hasUnread: false } : t))
          );
          setChatLoad(null);
          setMessages(detail.messages);
          setQueuedCommands(detail.queuedCommands ?? []);
          setPendingPermissions(detail.pendingPermissions);
          if (detail.qaUatJobs && detail.qaUatJobs.length > 0) {
            setQaUatJobsByMessageId((prev) => {
              const next = { ...prev };
              for (const job of detail.qaUatJobs!) {
                next[job.messageId] = job;
                prevQaJobStatusRef.current.set(job.id, job.status);
              }
              return next;
            });
          }
          if (detail.livePhase) {
            setLivePhaseByThread((prev) => ({ ...prev, [nextThread.id]: detail.livePhase ?? null }));
          }
          if (detail.livePlan) {
            setLivePlansByMessageId((prev) => ({
              ...prev,
              [detail.livePlan!.messageId]: detail.livePlan!,
            }));
          }
        } else {
          setChatLoad(null);
          setActiveThreadId(null);
          activeThreadIdRef.current = null;
          setMessages([]);
          setQueuedCommands([]);
          setPendingPermissions([]);
        }
      } catch (err) {
        if (projectLoadGenRef.current !== gen || (groupedSwitch && initialSelection !== threadLoadGenRef.current)) return;
        if (groupedSwitch) {
          notify("error", "Couldn’t switch projects.", {
            label: "Retry", onClick: () => void loadProjectContext(projectId, preferredThreadId, true),
          });
        } else if (initialSelection + (loadingThread ? 1 : 0) === threadLoadGenRef.current) {
          setChatLoad({ project: projectId, thread: loadingThread, error: err instanceof Error ? err.message : "Request failed" });
        }
      }
    },
    [notify, clearDeltaBuffer]
  );

  const refreshAutomations = useCallback(async () => {
    setAutomationsLoading(true);
    try {
      const snap = await api.listAutomations(undefined, 80);
      setAutomationTasks(snap.tasks);
      setAutomationRuns(snap.runs);
      for (const r of snap.runs) {
        prevAutomationRunStatusRef.current.set(r.id, r.status);
      }
    } catch {
      // non-fatal
    } finally {
      setAutomationsLoading(false);
    }
  }, []);

  const resyncActiveState = useCallback(async () => {
    const gen = ++resyncGenRef.current;
    const pid = activeProjectIdRef.current;
    const tid = activeThreadIdRef.current;
    const btid = btwThreadIdRef.current;
    const fid = activeForumTopicIdRef.current;
    const startThreadGen = threadLoadGenRef.current;

    // Decouple slow CLI auth/provider probes from fast thread, permission, and automation recovery
    void api
      .listProviders()
      .then((providersRes) => {
        if (resyncGenRef.current !== gen) return;
        setActiveProviderId(providersRes.activeProviderId);
        const map: Record<string, ProviderStatus> = {};
        for (const p of providersRes.providers) map[p.providerId] = p;
        setProvidersById(map);
      })
      .catch(() => undefined);

    try {
      const [
        voiceRes,
        projectsRes,
        threadsRes,
        expertsRes,
        topicsRes,
        termRuns,
        autoSnap,
        ctxRes,
        qaJobsRes,
        allPermsRes,
        archiveCountRes,
        activeThreadDetailRes,
        btwThreadDetailRes,
      ] = await Promise.all([
        api.getVoiceStatus().catch(() => null),
        api.listProjects().catch(() => null),
        pid ? api.listThreads(pid).catch(() => null) : Promise.resolve(null),
        pid ? api.listProjectExperts(pid).catch(() => null) : Promise.resolve(null),
        pid ? api.listForumTopics(pid).catch(() => null) : Promise.resolve(null),
        pid ? api.listTerminalRuns(pid).catch(() => null) : Promise.resolve(null),
        api.listAutomations(undefined, 80).catch(() => null),
        api.getAppSettings().catch(() => null),
        pid ? api.listProjectQaJobs(pid).catch(() => null) : Promise.resolve(null),
        api.listPendingPermissions().catch(() => null),
        api.getArchiveCount().catch(() => null),
        tid
          ? api.getThread(tid, { preserveUnread: true, pageSize: 60 }).catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : "";
              return /not found|404/i.test(msg)
                ? ("not_found" as const)
                : ("transient_error" as const);
            })
          : Promise.resolve(null),
        btid
          ? api.getThread(btid, { preserveUnread: true }).catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : "";
              return /not found|404/i.test(msg) ? ("not_found" as const) : null;
            })
          : Promise.resolve(null),
      ]);
      if (resyncGenRef.current !== gen) return;

      if (ctxRes) {
        setAppSettings(ctxRes);
        setContextSettings({
          autoCompactEnabled: ctxRes.autoCompactEnabled,
          thresholdPct: ctxRes.autoCompactThresholdPct,
        });
      }
      if (archiveCountRes) setArchiveCount(archiveCountRes.totalCount);
      if (autoSnap) {
        setAutomationTasks(autoSnap.tasks);
        setAutomationRuns(autoSnap.runs);
        for (const r of autoSnap.runs) {
          prevAutomationRunStatusRef.current.set(r.id, r.status);
        }
      }
      if (voiceRes) setVoiceStatus(voiceRes);
      if (projectsRes) {
        setProjects(projectsRes);
        if (pid && activeProjectIdRef.current === pid && !projectsRes.some((p) => p.id === pid)) {
          const nextProj = projectsRes[0] ?? null;
          setActiveProjectId(nextProj?.id ?? null);
          activeProjectIdRef.current = nextProj?.id ?? null;
          setThreads([]);
          setMessages([]);
          setActiveThreadId(null);
          activeThreadIdRef.current = null;
          if (nextProj) {
            void loadProjectContext(nextProj.id);
          }
          return;
        }
      }
      if (threadsRes && activeProjectIdRef.current === pid) {
        const merged =
          activeThreadDetailRes &&
          activeThreadDetailRes !== "not_found" &&
          activeThreadDetailRes !== "transient_error" &&
          activeThreadDetailRes.thread
            ? threadsRes.map((t) =>
                t.id === activeThreadDetailRes.thread.id ? activeThreadDetailRes.thread : t
              )
            : threadsRes;
        setThreads(merged);
        setLivePhaseByThread((prev) => {
          const next = { ...prev };
          for (const t of merged) {
            if (!t.isRunning) next[t.id] = null;
          }
          return next;
        });
      }
      if (expertsRes && activeProjectIdRef.current === pid) setExperts(expertsRes);
      if (topicsRes && activeProjectIdRef.current === pid) setForumTopics(topicsRes);
      if (termRuns && pid && activeProjectIdRef.current === pid) {
        setTerminalEntriesByProject((prev) => ({
          ...prev,
          [pid]: snapshotsToTerminalEntries(termRuns),
        }));
      }
      if (qaJobsRes && pid && activeProjectIdRef.current === pid) {
        setQaUatJobsByMessageId((prev) => {
          const next: Record<string, QaUatJob> = {};
          for (const [mid, existingJob] of Object.entries(prev)) {
            if (existingJob.projectId !== pid) next[mid] = existingJob;
          }
          for (const job of qaJobsRes.jobs ?? []) {
            next[job.messageId] = job;
            prevQaJobStatusRef.current.set(job.id, job.status);
          }
          return next;
        });
      }
      if (allPermsRes) {
        pendingPermsByReqRef.current.clear();
        for (const p of allPermsRes.permissions) {
          pendingPermsByReqRef.current.set(p.requestId, p.threadId);
        }
        syncPendingPermissionThreads();
      }

      if (tid && activeThreadIdRef.current === tid && threadLoadGenRef.current === startThreadGen) {
        if (
          activeThreadDetailRes &&
          activeThreadDetailRes !== "not_found" &&
          activeThreadDetailRes !== "transient_error" &&
          !activeThreadDetailRes.thread.archivedAt
        ) {
          const detail = activeThreadDetailRes;
          clearDeltaBuffer();
          setMessages(current => refreshLatestPage(current, detail.messages));
          setChatLoad(load => load?.thread === tid ? null : load);
          setQueuedCommands(detail.queuedCommands ?? []);
          setPendingPermissions(detail.pendingPermissions);
          if (detail.qaUatJobs) {
            setQaUatJobsByMessageId((prev) => {
              const next = { ...prev };
              for (const job of detail.qaUatJobs!) {
                next[job.messageId] = job;
                prevQaJobStatusRef.current.set(job.id, job.status);
              }
              return next;
            });
          }
          setLivePhaseByThread((prev) => ({ ...prev, [tid]: detail.livePhase ?? null }));
          if (detail.livePlan) {
            setLivePlansByMessageId((prev) => ({
              ...prev,
              [detail.livePlan!.messageId]: detail.livePlan!,
            }));
          }
        } else if (
          activeThreadDetailRes === "not_found" ||
          (activeThreadDetailRes &&
            activeThreadDetailRes !== "transient_error" &&
            activeThreadDetailRes.thread.archivedAt)
        ) {
          const fallback = threadsRes?.find((t) => !t.isSubagent && t.id !== tid) ?? null;
          if (fallback) {
            void handleSelectThreadRef.current(fallback.id);
          } else {
            setActiveThreadId(null);
            activeThreadIdRef.current = null;
            setMessages([]);
            setQueuedCommands([]);
            setPendingPermissions([]);
          }
        }
      }
      if (btid && btwThreadIdRef.current === btid) {
        if (btwThreadDetailRes === "not_found" || (btwThreadDetailRes && btwThreadDetailRes.thread.archivedAt)) {
          clearBtwDeltaBuffer();
          setBtwThreadId(null);
          btwThreadIdRef.current = null;
          setBtwMessages([]);
          setBtwQueuedCommands([]);
          setBtwPendingPermissions([]);
        } else if (btwThreadDetailRes) {
          clearBtwDeltaBuffer();
          setBtwMessages(btwThreadDetailRes.messages);
          setBtwQueuedCommands(btwThreadDetailRes.queuedCommands ?? []);
          setBtwPendingPermissions(btwThreadDetailRes.pendingPermissions);
          setLivePhaseByThread((prev) => ({ ...prev, [btid]: btwThreadDetailRes.livePhase ?? null }));
        }
      }
      if (fid && activeForumTopicIdRef.current === fid) {
        const detail = await api.getForumTopic(fid).catch(() => null);
        if (resyncGenRef.current === gen && detail && activeForumTopicIdRef.current === fid) {
          setForumPosts(detail.posts);
          setLiveForumPhaseByTopic((prev) => ({
            ...prev,
            [fid]: detail.isRunning ? detail.livePhase : null,
          }));
        }
      }
    } catch {
      // Non-fatal background resync
    }
  }, [syncPendingPermissionThreads, clearDeltaBuffer, clearBtwDeltaBuffer, loadProjectContext]);

  // Initial bootstrap (restores last active project & thread cleanly)
  useEffect(() => {
    let disposed = false;
    const optional = <T,>(request: Promise<T>, apply: (result: T) => void) => {
      void request.then(value => { if (!disposed) apply(value); }).catch(() => {});
    };
    setWorkspaceError(null);
    setBootstrapped(false);
    void (async () => {
      try {
        const { projects: projectList, initial, threads } = await (
          startupAttempt === 0 && startup ? startup : startWorkspace(api, savedProject())
        );
        if (disposed) return;
        setProjects(projectList);
        if (initial) {
          setActiveProjectId(initial.id);
          activeProjectIdRef.current = initial.id;
          await loadProjectContext(initial.id, undefined, false, threads);
        }
      } catch (err) {
        if (!disposed) setWorkspaceError(err instanceof Error ? err.message : "Request failed");
      }
      if (disposed) return;
      setBootstrapped(true);
      // Keep supplementary reads out of the initial conversation's connection
      // pool and render. Settings and providers still start immediately.
      optional(api.getVoiceStatus(), setVoiceStatus);
      optional(api.listStarterExperts(), setStarters);
      optional(api.getArchiveCount(), value => setArchiveCount(value.totalCount));
      optional(api.listAutomations(undefined, 80), snap => {
        setAutomationTasks(snap.tasks);
        setAutomationRuns(snap.runs);
        for (const run of snap.runs) prevAutomationRunStatusRef.current.set(run.id, run.status);
      });
    })();
    optional(api.getAppSettings(), appSettingsRes => {
      if (appSettingsRes) {
        setAppSettings(appSettingsRes);
        setContextSettings({
          autoCompactEnabled: appSettingsRes.autoCompactEnabled,
          thresholdPct: appSettingsRes.autoCompactThresholdPct,
        });
        let forceSkipQuery = false;
        let forceShowQuery = false;
        try {
          const qs = new URLSearchParams(window.location.search);
          forceSkipQuery = qs.get("setup") === "0";
          forceShowQuery = qs.get("setup") === "1";
        } catch {
          // ignore
        }
        if (forceShowQuery) {
          setShowOnboardingSetup(true);
        } else if (
          !forceSkipQuery &&
          !appSettingsRes.onboardingCompleted &&
          window.localStorage.getItem(ONBOARDING_SEEN_STORAGE_KEY) !== "1"
        ) {
          setShowOnboardingSetup(true);
        } else if (appSettingsRes.onboardingCompleted) {
          try {
            window.localStorage.setItem(ONBOARDING_SEEN_STORAGE_KEY, "1");
          } catch {
            // ignore
          }
        }
      }
    });
    optional(api.listProviders(), providersRes => {
      setActiveProviderId(providersRes.activeProviderId);
      const map = Object.fromEntries(providersRes.providers.map(p => [p.providerId, p]));
      setProvidersById(map);
      setDraftPrefs(prev => {
        const providerId = prev.providerId ?? providersRes.activeProviderId;
        const status = map[providerId];
        return status ? {
          ...prev, providerId,
          model: prev.model ?? status.defaultModel ?? null,
          thoughtLevel: prev.thoughtLevel ?? status.defaultThoughtLevel ?? "high",
          mode: prev.mode || status.defaultMode || "default",
        } : prev;
      });
    });
    return () => { disposed = true; };
  }, [loadProjectContext, startupAttempt, startup]);

  // The API response and socket deletion can arrive in either order. Only
  // the first removal of the selected thread should start a replacement load.
  const removeThreadFromView = useCallback((id: string) => {
    setThreads(prev => prev.filter(thread => thread.id !== id));
    if (activeThreadIdRef.current !== id) return;
    const nextId = threadsRef.current.find(thread =>
      thread.projectId === activeProjectIdRef.current && thread.id !== id &&
      !thread.isSubagent && !thread.archivedAt && !deletedThreadIdsRef.current.has(thread.id)
    )?.id ?? null;
    const gen = ++threadLoadGenRef.current;
    clearDeltaBuffer();
    activeThreadIdRef.current = nextId;
    setActiveThreadId(nextId);
    setMessages([]);
    setQueuedCommands([]);
    setPendingPermissions([]);
    setInspectedQaMessageId(null);
    setInspectedSubagentId(null);
    setChatLoad(nextId ? { project: activeProjectIdRef.current, thread: nextId } : null);
    if (!nextId) return;
    const stillSelected = () => activeThreadIdRef.current === nextId && threadLoadGenRef.current === gen;
    const load = async () => {
      if (!stillSelected()) return;
      try {
        const detail = await api.getThread(nextId, { pageSize: 60 });
        if (!stillSelected()) return;
        setChatLoad(null);
        clearDeltaBuffer();
        setMessages(detail.messages);
        setQueuedCommands(detail.queuedCommands ?? []);
        setPendingPermissions(detail.pendingPermissions);
      } catch {
        if (stillSelected()) setChatLoad({
          project: activeProjectIdRef.current, thread: nextId, error: "Couldn’t open the next thread.",
        });
      }
    };
    void load();
  }, [clearDeltaBuffer, notify]);

  // WebSocket real-time streaming listener with reconnect auto-resync and multi-tab sync
  useEffect(() => {
    const handle = connectWs(
      (event: ServerWsEvent) => {
        if (event.type === "loops.snapshot") {
          setLoops(event.loops);
          return;
        }
        if (event.type === "thread.updated" || event.type === "thread.deleted" ||
            event.type === "thread.status" || event.type === "archive.updated") {
          updateSidebar(n => n + 1);
        }
        if (event.type === "settings.app_updated") {
          setAppSettings((prev) => {
            if (!prev.onboardingCompleted && event.settings.onboardingCompleted) {
              setShowOnboardingSetup(false);
            }
            return event.settings;
          });
          setContextSettings({
            autoCompactEnabled: event.settings.autoCompactEnabled,
            thresholdPct: event.settings.autoCompactThresholdPct,
          });
          if (event.settings.onboardingCompleted) {
            try {
              window.localStorage.setItem(ONBOARDING_SEEN_STORAGE_KEY, "1");
            } catch {
              // ignore
            }
          }
          return;
        }
        if (event.type === "provider.status") {
          setProvidersById((prev) => ({
            ...prev,
            [event.status.providerId]: event.status,
          }));
          return;
        }

        if (event.type === "providers.active_changed") {
          setActiveProviderId(event.activeProviderId);
          return;
        }

        if (event.type === "voice.status") {
          setVoiceStatus(event.status);
          return;
        }

        if (event.type === "project.created") {
          setProjects((prev) =>
            prev.some((p) => p.id === event.project.id) ? prev : [event.project, ...prev]
          );
          return;
        }

        if (event.type === "project.updated") {
          setProjects((prev) =>
            prev.map((p) => (p.id === event.project.id ? event.project : p))
          );
          return;
        }

        if (event.type === "handoff.updated") {
          setHandoffByProject((prev) => ({
            ...prev,
            [event.projectId]: event.handoff,
          }));
          return;
        }

        if (event.type === "project.deleted") {
          setAutomationTasks((prev) => prev.filter((t) => t.projectId !== event.projectId));
          setAutomationRuns((prev) => prev.filter((r) => r.projectId !== event.projectId));
          setTerminalEntriesByProject((prev) => {
            if (!(event.projectId in prev)) return prev;
            const copy = { ...prev };
            delete copy[event.projectId];
            return copy;
          });
          setProjects((prev) => {
            const next = prev.filter((p) => p.id !== event.projectId);
            if (activeProjectIdRef.current === event.projectId) {
              if (next[0]) {
                setActiveProjectId(next[0].id);
                activeProjectIdRef.current = next[0].id;
                void loadProjectContext(next[0].id);
              } else {
                setActiveProjectId(null);
                activeProjectIdRef.current = null;
                setThreads([]);
                setExperts([]);
                setForumTopics([]);
                setForumPosts([]);
                setActiveThreadId(null);
                activeThreadIdRef.current = null;
                setMessages([]);
                setQueuedCommands([]);
                setPendingPermissions([]);
              }
            }
            return next;
          });
          return;
        }

        if (event.type === "experts.updated") {
          if (event.projectId === activeProjectIdRef.current) {
            void api
              .listProjectExperts(event.projectId)
              .then((list) => {
                if (activeProjectIdRef.current === event.projectId) {
                  setExperts(list);
                }
              })
              .catch(() => undefined);
          }
          return;
        }

        if (event.type === "expert.build_progress") {
          setBuildProgress(event.progress);
          return;
        }

        if (event.type === "thread.plan_updated") {
          setLivePlansByMessageId((prev) => ({
            ...prev,
            [event.plan.messageId]: event.plan,
          }));
          return;
        }

        if (event.type === "thread.status") {
          setLivePhaseByThread((prev) => ({
            ...prev,
            [event.threadId]: event.isRunning ? event.phase ?? "Working" : null,
          }));
          setThreads((prev) =>
            prev.map((t) => (t.id === event.threadId ? { ...t, isRunning: event.isRunning } : t))
          );
          if (!event.isRunning) {
            for (const [reqId, tId] of Array.from(pendingPermsByReqRef.current.entries())) {
              if (tId === event.threadId) pendingPermsByReqRef.current.delete(reqId);
            }
            syncPendingPermissionThreads();
          }
          return;
        }

        if (event.type === "thread.updated") {
          if (!event.thread || !event.thread.id) return;
          if (!event.thread.archivedAt) {
            deletedThreadIdsRef.current.delete(event.thread.id);
          }
          if (deletedThreadIdsRef.current.has(event.thread.id)) return;
          const isVisibleActiveThread =
            event.thread.id === activeThreadIdRef.current && activeViewRef.current === "chat";
          const keptManuallyUnread = manuallyMarkedUnreadRef.current.has(event.thread.id);
          if (isVisibleActiveThread && event.thread.hasUnread && !keptManuallyUnread) {
            void api.updateThread(event.thread.id, { hasUnread: false }).catch(() => undefined);
          }
          const normalizedThread =
            isVisibleActiveThread && event.thread.hasUnread && !keptManuallyUnread
              ? { ...event.thread, hasUnread: false }
              : event.thread;
          setThreads((prev) => {
            const exists = prev.some((t) => t.id === normalizedThread.id);
            if (!exists) {
              if (normalizedThread.projectId === activeProjectIdRef.current) {
                return sortThreadsForSidebar([normalizedThread, ...prev]);
              }
              return prev;
            }
            if (normalizedThread.projectId !== activeProjectIdRef.current) {
              return prev.filter((t) => t.id !== normalizedThread.id);
            }
            const next = prev.map((t) => (t.id === normalizedThread.id ? normalizedThread : t));
            return sortThreadsForSidebar(next);
          });
          return;
        }

        if (event.type === "archive.updated") {
          setArchiveCount(event.totalCount);
          setAnalyticsRefreshToken((n) => n + 1);
          return;
        }

        if (event.type === "thread.deleted") {
          if (event.projectId && event.projectId !== activeProjectIdRef.current) {
            return;
          }
          deletedThreadIdsRef.current.add(event.threadId);
          if (btwThreadIdRef.current === event.threadId) {
            clearBtwDeltaBuffer();
            setBtwThreadId(null);
            btwThreadIdRef.current = null;
            setBtwMessages([]);
            setBtwQueuedCommands([]);
            setBtwPendingPermissions([]);
          }
          removeThreadFromView(event.threadId);
          return;
        }

        if (event.type === "thread.queue_updated") {
          if (event.threadId === activeThreadIdRef.current) {
            setQueuedCommands(event.queue);
          }
          if (event.threadId === btwThreadIdRef.current) {
            setBtwQueuedCommands(event.queue);
          }
          return;
        }

        if (event.type === "message.created") {
          if (!event.message) return;
          const insertChronologically = (prev: Message[], incoming: Message) => {
            if (prev.some((m) => m.id === incoming.id)) return prev;
            if (incoming.role === "user") {
              const streamIdx = prev.findIndex(
                (m) => m.role === "assistant" && m.status === "streaming"
              );
              if (streamIdx >= 0) {
                const next = [...prev];
                next.splice(streamIdx, 0, incoming);
                return next;
              }
            }
            return [...prev, incoming];
          };
          if (event.message.threadId === activeThreadIdRef.current) {
            setMessages((prev) => insertChronologically(prev, event.message));
          }
          if (event.message.threadId === btwThreadIdRef.current) {
            setBtwMessages((prev) => insertChronologically(prev, event.message));
          }
          return;
        }

        if (event.type === "message.consultations") {
          const applyConsultations = (prev: Message[]) =>
            prev.map((m) =>
              m.id === event.messageId
                ? {
                    ...m,
                    orchestration: event.orchestration,
                    consultations: event.consultations,
                  }
                : m
            );
          if (event.threadId === activeThreadIdRef.current) {
            setMessages(applyConsultations);
          }
          if (event.threadId === btwThreadIdRef.current) {
            setBtwMessages(applyConsultations);
          }
          return;
        }

        if (event.type === "message.delta") {
          if (event.threadId === activeThreadIdRef.current) {
            const prevBuf = deltaBufferRef.current.get(event.messageId) ?? { text: "", thought: "" };
            if (event.textDelta) prevBuf.text += event.textDelta;
            if (event.thoughtDelta) prevBuf.thought += event.thoughtDelta;
            deltaBufferRef.current.set(event.messageId, prevBuf);
            if (deltaRafRef.current === null) {
              deltaRafRef.current = window.requestAnimationFrame(() => {
                deltaRafRef.current = null;
                const pending = deltaBufferRef.current;
                if (pending.size === 0) return;
                deltaBufferRef.current = new Map();
                setMessages((prev) =>
                  prev.map((m) => {
                    const buf = pending.get(m.id);
                    if (!buf) return m;
                    return {
                      ...m,
                      content: buf.text ? m.content + buf.text : m.content,
                      thoughts: buf.thought ? m.thoughts + buf.thought : m.thoughts,
                    };
                  })
                );
              });
            }
          }
          if (event.threadId === btwThreadIdRef.current) {
            const prevBuf = btwDeltaBufferRef.current.get(event.messageId) ?? {
              text: "",
              thought: "",
            };
            if (event.textDelta) prevBuf.text += event.textDelta;
            if (event.thoughtDelta) prevBuf.thought += event.thoughtDelta;
            btwDeltaBufferRef.current.set(event.messageId, prevBuf);
            if (btwDeltaRafRef.current === null) {
              btwDeltaRafRef.current = window.requestAnimationFrame(() => {
                btwDeltaRafRef.current = null;
                const pending = btwDeltaBufferRef.current;
                if (pending.size === 0) return;
                btwDeltaBufferRef.current = new Map();
                setBtwMessages((prev) =>
                  prev.map((m) => {
                    const buf = pending.get(m.id);
                    if (!buf) return m;
                    return {
                      ...m,
                      content: buf.text ? m.content + buf.text : m.content,
                      thoughts: buf.thought ? m.thoughts + buf.thought : m.thoughts,
                    };
                  })
                );
              });
            }
          }
          return;
        }

        if (event.type === "message.tool_call") {
          const applyToolCall = (prev: Message[]) =>
            prev.map((m) => {
              if (m.id !== event.messageId) return m;
              const exists = m.toolCalls.some((tc) => tc.toolCallId === event.toolCall.toolCallId);
              const nextTools = exists
                ? m.toolCalls.map((tc) =>
                    tc.toolCallId === event.toolCall.toolCallId ? event.toolCall : tc
                  )
                : [...m.toolCalls, event.toolCall];
              return { ...m, toolCalls: nextTools };
            });
          if (event.threadId === activeThreadIdRef.current) {
            setMessages(applyToolCall);
          }
          if (event.threadId === btwThreadIdRef.current) {
            setBtwMessages(applyToolCall);
          }
          return;
        }

        if (event.type === "message.attachments") {
          const applyAtts = (prev: Message[]) =>
            prev.map((m) =>
              m.id === event.messageId ? { ...m, attachments: event.attachments } : m
            );
          if (event.threadId === activeThreadIdRef.current) {
            setMessages(applyAtts);
          }
          if (event.threadId === btwThreadIdRef.current) {
            setBtwMessages(applyAtts);
          }
          return;
        }

        if (event.type === "uat.job_updated") {
          const job = event.job;
          const prevStatus = prevQaJobStatusRef.current.get(job.id);
          prevQaJobStatusRef.current.set(job.id, job.status);
          setQaUatJobsByMessageId((prev) => ({
            ...prev,
            [job.messageId]: job,
          }));

          const isViewingJobThread =
            job.threadId === activeThreadIdRef.current && activeViewRef.current === "chat";
          const threadTitle =
            threadsRef.current.find((t) => t.id === job.threadId)?.title || job.title || "Thread";
          const openJobThreadAction = !isViewingJobThread
            ? {
                label: "Open thread",
                onClick: () => {
                  setActiveView("chat");
                  if (job.projectId !== activeProjectIdRef.current) {
                    setActiveProjectId(job.projectId);
                    activeProjectIdRef.current = job.projectId;
                    void loadProjectContext(job.projectId, job.threadId);
                  } else {
                    void handleSelectThread(job.threadId);
                  }
                },
              }
            : undefined;

          if (job.status === "running" && prevStatus !== "running") {
            const pendingTimer = pendingDoneToastTimersRef.current.get(job.messageId);
            if (pendingTimer !== undefined) {
              window.clearTimeout(pendingTimer);
              pendingDoneToastTimersRef.current.delete(job.messageId);
              notifiedCompletedMessagesRef.current.add(job.messageId);
              const msgText = isViewingJobThread
                ? "Task done. QA is recording a verification video in the background."
                : `Task done in "${threadTitle}". QA is recording a verification video.`;
              notify("success", msgText, openJobThreadAction);
              if (
                document.hidden &&
                "Notification" in window &&
                Notification.permission === "granted"
              ) {
                try {
                  new Notification("SpruceFable: Task done", { body: msgText });
                } catch {
                  // ignore notification failure
                }
              }
            }
          } else if (prevStatus === "running" && job.status === "done") {
            const msgText = isViewingJobThread ? job.phase : `${job.phase} · ${threadTitle}`;
            notify("success", msgText, openJobThreadAction);
            if (
              document.hidden &&
              "Notification" in window &&
              Notification.permission === "granted"
            ) {
              try {
                new Notification("SpruceFable QA", { body: msgText });
              } catch {
                // ignore notification failure
              }
            }
          } else if (prevStatus === "running" && job.status === "error") {
            notify(
              "error",
              job.errorMessage || job.phase,
              openJobThreadAction
            );
          }
          return;
        }

        if (event.type === "message.completed") {
          // Flush any pending rAF deltas for this completed message first
          if (event.message) {
            deltaBufferRef.current.delete(event.message.id);
            btwDeltaBufferRef.current.delete(event.message.id);
          }
          const isAssistantMsg = event.message?.role === "assistant";
          if (isAssistantMsg) {
            setAnalyticsRefreshToken((n) => n + 1);
            // Throttle live quota refresh to at most once every 15s (only on assistant completions, never pre-turn user checkpoints)
            const nowTs = Date.now();
            if (nowTs - lastProviderProbeRef.current > 15000) {
              lastProviderProbeRef.current = nowTs;
              void api
                .listProviders(true)
                .then((overview) => {
                  const map: Record<string, ProviderStatus> = {};
                  for (const p of overview.providers) map[p.providerId] = p;
                  setProvidersById(map);
                })
                .catch(() => undefined);
            }
          }
          // Sync live running servers immediately when the backend includes them on turn completion
          const completedProjectId =
            event.projectId ??
            threadsRef.current.find((t) => t.id === event.threadId)?.projectId ??
            null;
          if (
            Array.isArray(event.runningServers) &&
            completedProjectId &&
            completedProjectId === activeProjectIdRef.current
          ) {
            setRunningServers(event.runningServers);
          }
          // Notify user immediately when an assistant task finishes (coalescing cleanly if a background QA video starts right after)
          if (
            event.message &&
            event.message.role === "assistant" &&
            event.message.status === "done" &&
            !notifiedCompletedMessagesRef.current.has(event.message.id) &&
            !pendingDoneToastTimersRef.current.has(event.message.id)
          ) {
            const completedMsg = event.message;
            const completedThreadId = event.threadId;
            const completedServers = Array.isArray(event.runningServers)
              ? event.runningServers
              : completedProjectId && completedProjectId === activeProjectIdRef.current &&
                  completedThreadId === activeThreadIdRef.current
                ? runningServersRef.current
                : [];
            const primaryWebServer = threadServers(completedServers, completedThreadId, [completedMsg])[0] ?? null;
            const timerId = window.setTimeout(() => {
              pendingDoneToastTimersRef.current.delete(completedMsg.id);
              if (notifiedCompletedMessagesRef.current.has(completedMsg.id)) return;
              notifiedCompletedMessagesRef.current.add(completedMsg.id);
              const isViewingBtw =
                completedThreadId === btwThreadIdRef.current &&
                btwSidebarOpenRef.current &&
                activeViewRef.current === "chat";
              const isViewingThread =
                (completedThreadId === activeThreadIdRef.current &&
                  activeViewRef.current === "chat") ||
                isViewingBtw;
              const threadObj = threadsRef.current.find((t) => t.id === completedThreadId);
              const title = threadObj?.title || "Thread";
              const doneLabel = isViewingBtw ? "/btw done" : "Task done";
              const doneText = isViewingThread
                ? primaryWebServer
                  ? `${doneLabel} · ${primaryWebServer.name} live at ${primaryWebServer.url}`
                  : `${doneLabel}.`
                : primaryWebServer
                  ? `Task done: ${title} · ${primaryWebServer.url}`
                  : `Task done: ${title}`;
              notify(
                "success",
                doneText,
                !isViewingThread
                  ? {
                      label: "Open thread",
                      onClick: () => {
                        setActiveView("chat");
                        if (threadObj && threadObj.projectId !== activeProjectIdRef.current) {
                          setActiveProjectId(threadObj.projectId);
                          activeProjectIdRef.current = threadObj.projectId;
                          void loadProjectContext(threadObj.projectId, completedThreadId);
                        } else {
                          void handleSelectThread(completedThreadId);
                        }
                      },
                    }
                  : primaryWebServer
                    ? {
                        label: "Open in Chrome",
                        onClick: async () => {
                          try {
                            await handleOpenServerInChrome(
                              primaryWebServer.url,
                              completedProjectId
                            );
                          } catch (err) {
                            notify(
                              "error",
                              err instanceof Error
                                ? err.message
                                : "Could not open server in Chrome."
                            );
                          }
                        },
                      }
                    : undefined
              );
              if (
                document.hidden &&
                "Notification" in window &&
                Notification.permission === "granted"
              ) {
                try {
                  new Notification("SpruceFable: Task done", { body: doneText });
                } catch {
                  // ignore notification failure
                }
              }
            }, 140);
            pendingDoneToastTimersRef.current.set(completedMsg.id, timerId);
          }
          if (!event.message) return;
          const upsertCompleted = (prev: Message[]) => {
            const exists = prev.some((m) => m.id === event.message.id);
            if (!exists) return [...prev, event.message];
            return prev.map((m) => (m.id === event.message.id ? event.message : m));
          };
          if (event.threadId === activeThreadIdRef.current) {
            setMessages(upsertCompleted);
          }
          if (event.threadId === btwThreadIdRef.current) {
            setBtwMessages(upsertCompleted);
          }
          return;
        }

        if (event.type === "thread.messages_replaced") {
          if (event.threadId === activeThreadIdRef.current) {
            clearDeltaBuffer();
            setMessages(current => refreshLatestPage(current, event.messages));
          }
          if (event.threadId === btwThreadIdRef.current) {
            clearBtwDeltaBuffer();
            setBtwMessages(event.messages);
          }
          return;
        }

        if (event.type === "thread.compacted") {
          if (event.auto) {
            const pctNote =
              typeof event.usedPctBefore === "number"
                ? ` (context hit ${event.usedPctBefore}%)`
                : "";
            notify(
              "info",
              `Auto-compacted ${event.compactedCount} older message${
                event.compactedCount === 1 ? "" : "s"
              }${pctNote}. Original messages kept.`
            );
          }
          return;
        }

        if (event.type === "permission.request") {
          if (!event.permission) return;
          pendingPermsByReqRef.current.set(
            event.permission.requestId,
            event.permission.threadId
          );
          syncPendingPermissionThreads();
          if (event.permission.threadId === activeThreadIdRef.current) {
            setPendingPermissions((prev) => {
              if (prev.some((p) => p.requestId === event.permission.requestId)) return prev;
              return [...prev, event.permission];
            });
          }
          if (event.permission.threadId === btwThreadIdRef.current) {
            setBtwPendingPermissions((prev) => {
              if (prev.some((p) => p.requestId === event.permission.requestId)) return prev;
              return [...prev, event.permission];
            });
          }
          return;
        }

        if (event.type === "permission.resolved") {
          setPendingPermissions((prev) => prev.filter((p) => p.requestId !== event.requestId));
          setBtwPendingPermissions((prev) => prev.filter((p) => p.requestId !== event.requestId));
          pendingPermsByReqRef.current.delete(event.requestId);
          syncPendingPermissionThreads();
          return;
        }

        if (event.type === "terminal.event") {
          const pid = event.event.projectId;
          setTerminalEntriesByProject((prev) => ({
            ...prev,
            [pid]: applyTerminalEvent(prev[pid] ?? [], event.event),
          }));
          return;
        }

        if (event.type === "forum.topic_created") {
          if (event.topic.projectId !== activeProjectIdRef.current) return;
          setForumTopics((prev) =>
            prev.some((t) => t.id === event.topic.id) ? prev : [event.topic, ...prev]
          );
          return;
        }

        if (event.type === "forum.topic_updated") {
          if (event.topic.projectId !== activeProjectIdRef.current) return;
          if (deletedForumTopicIdsRef.current.has(event.topic.id)) return;
          setForumTopics((prev) => {
            const exists = prev.some((t) => t.id === event.topic.id);
            const next = exists
              ? prev.map((t) => (t.id === event.topic.id ? event.topic : t))
              : [event.topic, ...prev];
            return [...next].sort((a, b) => {
              if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
              return b.updatedAt.localeCompare(a.updatedAt);
            });
          });
          return;
        }

        if (event.type === "forum.topic_deleted") {
          deletedForumTopicIdsRef.current.add(event.topicId);
          if (event.projectId !== activeProjectIdRef.current) return;
          setForumTopics((prev) => prev.filter((t) => t.id !== event.topicId));
          if (activeForumTopicIdRef.current === event.topicId) {
            setActiveForumTopicId(null);
            activeForumTopicIdRef.current = null;
            setForumPosts([]);
          }
          return;
        }

        if (event.type === "forum.post_created") {
          if (event.topicId === activeForumTopicIdRef.current) {
            setForumPosts((prev) =>
              prev.some((p) => p.id === event.post.id) ? prev : [...prev, event.post]
            );
          }
          return;
        }

        if (event.type === "forum.status") {
          setLiveForumPhaseByTopic((prev) => ({
            ...prev,
            [event.topicId]: event.isRunning ? event.phase ?? "Experts discussing..." : null,
          }));
          setForumTopics((prev) =>
            prev.map((t) =>
              t.id === event.topicId ? { ...t, isRunning: event.isRunning } : t
            )
          );
          return;
        }

        if (event.type === "automation.task_updated") {
          setAutomationTasks((prev) => {
            const exists = prev.some((t) => t.id === event.task.id);
            const next = exists
              ? prev.map((t) => (t.id === event.task.id ? event.task : t))
              : [event.task, ...prev];
            return [...next].sort((a, b) => {
              if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
              return b.updatedAt.localeCompare(a.updatedAt);
            });
          });
          return;
        }

        if (event.type === "automation.task_deleted") {
          setAutomationTasks((prev) => prev.filter((t) => t.id !== event.taskId));
          return;
        }

        if (event.type === "automation.run_updated") {
          const run = event.run;
          const prevStatus = prevAutomationRunStatusRef.current.get(run.id);
          prevAutomationRunStatusRef.current.set(run.id, run.status);
          setAutomationRuns((prev) => {
            const exists = prev.some((r) => r.id === run.id);
            const next = exists
              ? prev.map((r) => (r.id === run.id ? run : r))
              : [run, ...prev];
            return next.slice(0, 120);
          });
          const transitionedToFinished =
            (prevStatus === "running" || prevStatus === "queued") &&
            (run.status === "done" || run.status === "error") &&
            !notifiedAutomationRunsRef.current.has(run.id);
          if (transitionedToFinished) {
            notifiedAutomationRunsRef.current.add(run.id);
            const owningTask = run.taskId
              ? automationTasksRef.current.find((t) => t.id === run.taskId) ?? null
              : null;
            const shouldNotify = owningTask ? owningTask.notifyOnComplete !== false : true;
            if (shouldNotify) {
              const titleText =
                run.status === "done"
                  ? `Background task finished: ${run.taskName}`
                  : `Background task failed: ${run.taskName}`;
              notify(
                run.status === "done" ? "success" : "error",
                titleText,
                run.threadId
                  ? {
                      label: "Open thread",
                      onClick: () => {
                        setActiveView("chat");
                        if (run.projectId !== activeProjectIdRef.current) {
                          setActiveProjectId(run.projectId);
                          activeProjectIdRef.current = run.projectId;
                          void loadProjectContext(run.projectId, run.threadId!);
                        } else {
                          void handleSelectThread(run.threadId!);
                        }
                      },
                    }
                  : {
                      label: "View output",
                      onClick: () => {
                        setAutomationsFocus({
                          tab: "history",
                          runId: run.id,
                          token: Date.now(),
                        });
                        setActiveView("automations");
                      },
                    }
              );
              if (
                document.hidden &&
                "Notification" in window &&
                Notification.permission === "granted"
              ) {
                try {
                  new Notification("SpruceFable Automation", { body: titleText });
                } catch {
                  // ignore notification failure
                }
              }
            }
          }
          return;
        }

        if (event.type === "automation.run_deleted") {
          setAutomationRuns((prev) => prev.filter((r) => r.id !== event.runId));
          return;
        }

        if (event.type === "project.running_servers") {
          if (event.projectId === activeProjectIdRef.current) {
            setRunningServers(event.servers ?? []);
          }
          return;
        }

        if (event.type === "mcp.updated") {
          setMcpRefreshToken((n) => n + 1);
          return;
        }
      },
      (state, isReconnect) => {
        setWsState(state);
        if (state === "connected") {
          setWsBannerDismissed(false);
          setWsRetrying(false);
          if (isReconnect) {
            updateSidebar(n => n + 1);
            void resyncActiveState();
          }
        }
      }
    );
    wsHandleRef.current = handle;
    return () => {
      clearDeltaBuffer();
      wsHandleRef.current = null;
      handle.close();
    };
  }, [resyncActiveState, loadProjectContext, syncPendingPermissionThreads, removeThreadFromView]);

  // Periodically refresh live provider quotas every 5 minutes so sidebar/analytics rings never go stale
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void api
        .listProviders(true)
        .then((overview) => {
          const map: Record<string, ProviderStatus> = {};
          for (const p of overview.providers) map[p.providerId] = p;
          setProvidersById(map);
        })
        .catch(() => undefined);
    }, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const availableSections = useMemo(() => {
    const set = new Set<string>();
    for (const t of threads) {
      if (!t.isSubagent && t.section?.trim()) set.add(t.section.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [threads]);

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;

  // Clear previous project's live servers and /btw sidebar state immediately on project switch
  useEffect(() => {
    setRunningServers([]);
    setBtwSidebarOpen(false);
    setBtwThreadId(null);
    btwThreadIdRef.current = null;
    clearBtwDeltaBuffer();
    setBtwMessages([]);
    setBtwQueuedCommands([]);
    setBtwPendingPermissions([]);
  }, [activeProjectId, clearBtwDeltaBuffer]);

  const btwThreads = useMemo(
    () =>
      threads
        .filter((t) => t.subagentRole === "BTW" && !t.archivedAt)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [threads]
  );
  const activeBtwThread = btwThreadId
    ? threads.find((t) => t.id === btwThreadId) ?? null
    : null;
  const anyBtwRunning = btwLaunching || btwThreads.some((t) => t.isRunning);

  const activeProjectTerminalCount = activeProjectId
    ? (terminalEntriesByProject[activeProjectId] ?? []).length
    : 0;
  const hasRunningServers = runningServers.length > 0;

  // Quietly track live running servers for the active project so both ChatCanvas and RightSidebar stay synced
  useEffect(() => {
    if (!activeProjectId || activeView !== "chat") return;
    let active = true;
    const pid = activeProjectId;
    const tid = activeThreadId ?? null;

    const poll = () => {
      if (!active || document.hidden) return;
      void api
        .listRunningServers(pid, tid)
        .then((res) => {
          if (active && activeProjectIdRef.current === pid) {
            setRunningServers(res.servers ?? []);
          }
        })
        .catch(() => undefined);
    };

    const initialTimer = window.setTimeout(poll, 160);
    const intervalMs = activeThread?.isRunning || hasRunningServers ? 4500 : 10000;
    const intervalId = window.setInterval(poll, intervalMs);
    const onVisible = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [
    activeProjectId,
    activeThreadId,
    activeThread?.isRunning,
    activeView,
    analyticsRefreshToken,
    activeProjectTerminalCount,
    hasRunningServers,
  ]);

  const activeParentThread = useMemo(() => {
    if (!activeThread?.parentThreadId) return null;
    const found = threads.find((t) => t.id === activeThread.parentThreadId);
    return found ? { id: found.id, title: found.title } : null;
  }, [activeThread, threads]);

  const projectQaJobs = useMemo(() => {
    if (!activeProjectId) return [];
    const list = Object.values(qaUatJobsByMessageId).filter(
      (j) => j.projectId === activeProjectId
    );
    return list.sort((a, b) => {
      if (a.status === "running" && b.status !== "running") return -1;
      if (b.status === "running" && a.status !== "running") return 1;
      return b.startedAt.localeCompare(a.startedAt);
    });
  }, [qaUatJobsByMessageId, activeProjectId]);

  const activeToolSubagents = useMemo<InspectedToolSubagent[]>(() => {
    if (!activeThread || messages.length === 0) return [];
    const out: InspectedToolSubagent[] = [];
    for (const msg of messages) {
      for (const tc of msg.toolCalls ?? []) {
        const name = (tc.name || "").toLowerCase();
        const title = (tc.title || "").toLowerCase();
        const raw =
          tc.rawInput && typeof tc.rawInput === "object"
            ? (tc.rawInput as Record<string, unknown>)
            : null;
        const isSubagent =
          name === "invoke_subagent" ||
          name === "dispatch_agent" ||
          name === "spawn_agent" ||
          name.includes("subagent") ||
          title.includes("invoke_subagent") ||
          (name === "task" && Boolean(raw?.subagent_type || raw?.Role || raw?.TypeName));
        if (!isSubagent) continue;
        const role =
          String(raw?.Role ?? raw?.role ?? raw?.description ?? "").trim() ||
          tc.title ||
          "Subagent";
        const typeName =
          String(raw?.TypeName ?? raw?.typeName ?? raw?.subagent_type ?? "").trim() || null;
        const prompt = String(raw?.Prompt ?? raw?.prompt ?? "").trim();
        const output =
          tc.outputText ||
          (typeof tc.rawOutput === "string"
            ? tc.rawOutput
            : tc.rawOutput
              ? JSON.stringify(tc.rawOutput, null, 2)
              : "");
        out.push({
          id: tc.toolCallId,
          threadId: activeThread.id,
          threadTitle: activeThread.title,
          messageId: msg.id,
          role,
          typeName,
          prompt,
          status: tc.status === "in_progress" ? "running" : tc.status,
          messageStatus: msg.status,
          output,
        });
      }
    }
    return out.reverse();
  }, [activeThread, messages]);

  const inspectedSubagent = useMemo(
    () =>
      inspectedSubagentId
        ? activeToolSubagents.find((s) => s.id === inspectedSubagentId) ?? null
        : null,
    [inspectedSubagentId, activeToolSubagents]
  );

  const inspectedQaJob = useMemo(() => {
    if (!inspectedQaMessageId) return null;
    return qaUatJobsByMessageId[inspectedQaMessageId] ?? null;
  }, [inspectedQaMessageId, qaUatJobsByMessageId]);
  const providersList = useMemo(() => {
    const order = ["antigravity", "codex"];
    const entries = Object.values(providersById);
    return entries.sort((a, b) => {
      const ia = order.indexOf(a.providerId);
      const ib = order.indexOf(b.providerId);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, [providersById]);
  const composerProvider = resolveComposerProvider(activeThread ?? composerPrefs, activeProviderId, providersList, activeProject?.allowedProviderIds);
  const providerStatus = composerProvider.provider;
  const openComposerProviderSettings = () => {
    setSettingsInitialTab("connection");
    setSettingsInitialProviderId(composerProvider.id);
    setShowAntigravityModal(true);
  };

  const handleProviderStatusChange = useCallback((next: ProviderStatus) => {
    setProvidersById((prev) => ({
      ...prev,
      [next.providerId]: next,
    }));
  }, []);

  const handleSetActiveProvider = useCallback(
    async (providerId: string) => {
      const res = await api.setActiveProvider(providerId);
      setActiveProviderId(res.activeProviderId);
      const map: Record<string, ProviderStatus> = {};
      for (const p of res.providers) map[p.providerId] = p;
      setProvidersById(map);
      const nextStatus = map[res.activeProviderId];
      if (nextStatus) {
        setDraftPrefs((prev) => ({
          ...prev,
          providerId: res.activeProviderId,
          model: nextStatus.defaultModel,
          thoughtLevel: nextStatus.defaultThoughtLevel,
        }));
      }
    },
    []
  );

  const handleSelectProject = async (projectId: string, preferredThreadId?: string | null) => {
    setActiveProjectId(projectId);
    activeProjectIdRef.current = projectId;
    await loadProjectContext(projectId, preferredThreadId);
  };

  const handleProjectCreated = async (project: Project, alreadyExists?: boolean) => {
    setProjects((prev) =>
      prev.some((p) => p.id === project.id)
        ? prev.map((p) => p.id === project.id ? project : p)
        : [project, ...prev]
    );
    setActiveView("chat");
    if (alreadyExists) {
      notify("info", `Switched to existing project "${project.name}".`);
    }
    await handleSelectProject(project.id);
    if (activeProjectIdRef.current === project.id && !activeThreadIdRef.current) {
      setComposerFocusToken((n) => n + 1);
    }
  };

  const executeArchiveProject = async (project: Project) => {
    const projectId = project.id;
    try {
      await api.archiveProject(projectId);
      setTerminalEntriesByProject((prev) => {
        if (!(projectId in prev)) return prev;
        const copy = { ...prev };
        delete copy[projectId];
        return copy;
      });
      setProjects((prev) => {
        const next = prev.filter((p) => p.id !== projectId);
        if (activeProjectIdRef.current === projectId) {
          if (next[0]) {
            setActiveProjectId(next[0].id);
            activeProjectIdRef.current = next[0].id;
            void loadProjectContext(next[0].id);
          } else {
            setActiveProjectId(null);
            activeProjectIdRef.current = null;
            setActiveView("chat");
            setThreads([]);
            setActiveThreadId(null);
            activeThreadIdRef.current = null;
            setMessages([]);
            setQueuedCommands([]);
            setPendingPermissions([]);
            setExperts([]);
            setExpertsModalOpen(false);
            setRightSidebarOpen(false);
            setBuildProgress(null);
            setForumTopics([]);
            setActiveForumTopicId(null);
            activeForumTopicIdRef.current = null;
            setForumPosts([]);
          }
        }
        return next;
      });
      notify("info", `Archived "${project.name}".`, {
        label: "Undo",
        onClick: async () => {
          try {
            const res = await api.restoreProject(projectId);
            handleRestoredProjectFromArchive(res.project);
          } catch (err) {
            notify("error", err instanceof Error ? err.message : "Could not undo archive.");
          }
        },
      });
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not archive project.");
    }
  };

  const handleRequestDeleteProject = (project: Project) => {
    // Archiving also clears queued prompts and stops terminals, even when no chat is running.
    setConfirmDialog({
      title: `Archive "${project.name}"?`,
      body: "This stops active runs, terminals and forum discussions, and clears queued prompts. You can restore the project from Archive, but cleared prompts won’t return.",
      confirmLabel: "Archive project",
      destructive: true,
      onConfirm: () => executeArchiveProject(project),
    });
  };

  const handleCreateThread = useCallback(async (): Promise<boolean> => {
    const pid = activeProjectIdRef.current;
    if (!pid) return false;
    setComposerOverrides(null);
    threadLoadGenRef.current += 1;
    setChatLoad(null);
    setActiveView("chat");
    clearDeltaBuffer();
    setActiveThreadId(null);
    activeThreadIdRef.current = null;
    setInspectedQaMessageId(null);
    setInspectedSubagentId(null);
    setMessages([]);
    setQueuedCommands([]);
    setPendingPermissions([]);
    setComposerFocusToken((n) => n + 1);
    return true;
  }, [clearDeltaBuffer]);

  const handleOpenHandoffModal = useCallback(() => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    setCommandPaletteOpen(false);
    setShowAddProject(false);
    setEditingFoldersProject(null);
    setShowArchiveModal(false);
    setShowAntigravityModal(false);
    setExpertsModalOpen(false);
    setForumModalOpen(false);
    setRulesModalOpen(false);
    setAutomationEditor((prev) => (prev.open ? { ...prev, open: false } : prev));
    setHandoffModalOpen(true);
    if (!handoffByProjectRef.current[pid]) {
      void api
        .getProjectHandoff(pid)
        .then((doc) => {
          if (activeProjectIdRef.current === pid) {
            handleHandoffChange(doc);
          }
        })
        .catch(() => undefined);
    }
  }, [handleHandoffChange]);

  const handleOpenRulesModal = useCallback(() => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    setCommandPaletteOpen(false);
    setShowAddProject(false);
    setEditingFoldersProject(null);
    setShowArchiveModal(false);
    setShowAntigravityModal(false);
    setExpertsModalOpen(false);
    setForumModalOpen(false);
    setHandoffModalOpen(false);
    setAutomationEditor((prev) => (prev.open ? { ...prev, open: false } : prev));
    setRulesModalOpen(true);
  }, []);

  const handleInitProjectRules = useCallback(async () => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    const runInit = async () => {
      notify("info", "Scanning workspace to generate AGENTS.md...");
      try {
        await api.initProjectRules(pid);
        notify("success", "Generated AGENTS.md for this project.");
        handleOpenRulesModal();
      } catch (err) {
        notify("error", err instanceof Error ? err.message : "Could not generate AGENTS.md.");
      }
    };
    try {
      const existing = await api.getProjectRules(pid, "AGENTS.md");
      const hasAgents = existing.availableFiles.some(
        (f) => f.fileName === "AGENTS.md" && f.exists
      );
      if (hasAgents) {
        setConfirmDialog({
          title: "Overwrite AGENTS.md?",
          body: "AGENTS.md already exists in this project. Running /init will replace it with a freshly scanned template.",
          confirmLabel: "Overwrite",
          destructive: true,
          onConfirm: () => {
            void runInit();
          },
        });
        return;
      }
    } catch {
      // proceed if probe fails
    }
    await runInit();
  }, [notify, handleOpenRulesModal]);

  const handleStartWorktreeThread = useCallback(
    async (branch?: string) => {
      const pid = activeProjectIdRef.current;
      if (!pid) return;
      setActiveView("chat");
      try {
        const created = await api.createThread(pid, {
          ...composerPrefs,
          useWorktree: true,
          ...(branch ? { worktreeBranch: branch } : {}),
        });
        clearDeltaBuffer();
        setThreads((prev) =>
          prev.some((t) => t.id === created.id)
            ? sortThreadsForSidebar(prev.map((t) => (t.id === created.id ? created : t)))
            : sortThreadsForSidebar([created, ...prev])
        );
        setActiveThreadId(created.id);
        activeThreadIdRef.current = created.id;
        setMessages([]);
        setQueuedCommands([]);
        setPendingPermissions([]);
        setComposerFocusToken((n) => n + 1);
        setAnalyticsRefreshToken((n) => n + 1);
        notify(
          "success",
          `Created isolated Git worktree thread on branch ${created.worktreeBranch ?? "worktree"}.`
        );
      } catch (err) {
        notify("error", err instanceof Error ? err.message : "Could not create worktree thread.");
      }
    },
    [composerPrefs, notify, clearDeltaBuffer]
  );

  const handleAttachThreadWorktree = useCallback(
    async (branch?: string) => {
      const tid = activeThreadIdRef.current;
      if (!tid) return;
      try {
        const res = await api.attachThreadWorktree(tid, branch);
        setThreads((prev) =>
          sortThreadsForSidebar(prev.map((t) => (t.id === res.thread.id ? res.thread : t)))
        );
        setAnalyticsRefreshToken((n) => n + 1);
        notify(
          "success",
          `Attached isolated worktree (${res.thread.worktreeBranch ?? "branch"}) to this thread.`
        );
      } catch (err) {
        notify("error", err instanceof Error ? err.message : "Could not attach Git worktree.");
      }
    },
    [notify]
  );

  const handleMergeThreadWorktree = useCallback(
    async (removeAfterMerge: boolean) => {
      const tid = activeThreadIdRef.current;
      if (!tid) return;
      try {
        const res = await api.mergeThreadWorktree(tid, removeAfterMerge);
        setThreads((prev) =>
          sortThreadsForSidebar(prev.map((t) => (t.id === res.thread.id ? res.thread : t)))
        );
        setAnalyticsRefreshToken((n) => n + 1);
        notify("success", res.summary || `Merged worktree into ${res.targetBranch}.`);
      } catch (err) {
        notify("error", err instanceof Error ? err.message : "Could not merge worktree branch.");
      }
    },
    [notify]
  );

  const handleRecoverWorktree = async (action: "locate" | "recreate" | "detach") => {
    const tid = activeThreadIdRef.current;
    if (!tid) return;
    const recover = async () => {
      try {
        const folder = action === "locate" ? (await api.pickNativeFolder(undefined, "Choose the original worktree project folder")).path : undefined;
        if (action === "locate" && !folder) return;
        const { thread } = await api.recoverWorktree(tid, action, folder ?? undefined);
        setThreads(prev => prev.map(t => t.id === thread.id ? thread : t));
        setAnalyticsRefreshToken(n => n + 1);
        notify("success", thread.worktreePath ? `Connected to ${thread.worktreePath}` : "Detached worktree. All files and branches were kept.");
      } catch (err) {
        notify("error", (err as Error).message);
      }
    };
    if (action === "locate") return recover();
    setConfirmDialog({
      title: action === "detach" ? "Detach worktree and keep files?" : "Recreate the missing worktree?",
      body: action === "detach"
        ? "Future runs will use this project’s main folder. The current worktree and branch will stay on disk."
        : "Create a new branch from the last commit on the original branch. Uncommitted edits remain in the original folder. Locate that folder to recover them.",
      confirmLabel: action === "detach" ? "Detach" : "Create new worktree",
      destructive: false,
      onConfirm: recover,
    });
  };

  const handleRemoveThreadWorktree = useCallback(
    async (deleteBranch = false) => {
      const tid = activeThreadIdRef.current;
      if (!tid) return;
      const curThread = threadsRef.current.find((t) => t.id === tid);
      const branchLabel = curThread?.worktreeBranch ?? "this branch";
      const performRemove = async () => {
        try {
          const res = await api.removeThreadWorktree(tid, deleteBranch, false, deleteBranch);
          setThreads((prev) =>
            sortThreadsForSidebar(prev.map((t) => (t.id === res.thread.id ? res.thread : t)))
          );
          setAnalyticsRefreshToken((n) => n + 1);
          if (deleteBranch && res.branchDeleted) {
            notify("success", `Removed worktree and deleted local branch "${branchLabel}".`);
          } else if (deleteBranch && res.branchDeleteError) {
            notify("info", `Removed worktree (branch kept: ${res.branchDeleteError})`);
          } else {
            notify("info", "Removed isolated worktree from this thread.");
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Could not remove Git worktree.";
          notify("error", msg);
        }
      };
      setConfirmDialog({
        title: deleteBranch ? `Remove worktree & delete "${branchLabel}"?` : "Remove isolated Git worktree?",
        body: deleteBranch
          ? `This removes the thread's worktree directory, permanently deletes local branch "${branchLabel}" (even if unmerged), and detaches the thread back to your main workspace.`
          : "This removes the thread's local worktree directory and detaches the thread back to your main workspace. Your Git branch stays intact.",
        confirmLabel: deleteBranch ? "Remove & delete branch" : "Remove worktree",
        destructive: true,
        onConfirm: performRemove,
      });
    },
    [notify]
  );

  const handleCompactThread = useCallback(
    async (focus?: string) => {
      const tid = activeThreadIdRef.current;
      if (!tid) return;
      notify("info", "Compacting older turns into a lean context brief...");
      try {
        const res = await api.compactThread(tid, focus);
        setThreads((prev) =>
          sortThreadsForSidebar(prev.map((t) => (t.id === res.thread.id ? res.thread : t)))
        );
        if (activeThreadIdRef.current === tid) {
          clearDeltaBuffer();
          setMessages(current => refreshLatestPage(current, res.messages));
        }
        notify("success", `Updated model context. Original messages kept.`);
      } catch (err) {
        notify("error", err instanceof Error ? err.message : "Could not compact thread.");
      }
    },
    [notify, clearDeltaBuffer]
  );

  const handleExportThread = useCallback(() => {
    const tid = activeThreadIdRef.current;
    if (!tid) {
      notify("info", "Open a thread first to export it as Markdown.");
      return;
    }
    const link = document.createElement("a");
    link.href = `/api/threads/${encodeURIComponent(tid)}/export`;
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
    notify("success", "Exported thread as Markdown.");
  }, [notify]);

  const handleStartHandoverThread = useCallback(
    (target?: {
      providerId?: string;
      model?: string | null;
      thoughtLevel?: string | null;
    }) => {
      void (async () => {
        const pid = activeProjectIdRef.current;
        if (!pid) return;
        const nextProviderId = target?.providerId ?? draftPrefs.providerId ?? activeProviderId;
        const nextModel = target?.model !== undefined ? target.model : draftPrefs.model;
        const nextThought =
          target?.thoughtLevel !== undefined ? target.thoughtLevel : draftPrefs.thoughtLevel;

        if (target?.providerId || target?.model !== undefined) {
          setDraftPrefs((prev) => ({
            ...prev,
            providerId: nextProviderId,
            model: nextModel,
            thoughtLevel: nextThought,
          }));
        }
        try {
          const currentThread = threadsRef.current.find((t) => t.id === activeThreadIdRef.current) ?? activeThread;
          const prevHandover =
            currentThread?.model || currentThread?.providerId
              ? {
                  model: currentThread.model ?? null,
                  providerId: currentThread.providerId,
                }
              : handoffByProject[pid]?.lastProviderId
                ? {
                    model: handoffByProject[pid].lastModel ?? null,
                    providerId: handoffByProject[pid].lastProviderId!,
                  }
                : null;
          const created = await api.createThread(pid, {
            title: "Model handover",
            providerId: nextProviderId,
            model: nextModel,
            thoughtLevel: nextThought,
            mode: draftPrefs.mode,
            consultationDepth: draftPrefs.consultationDepth,
            expertsOnly: false,
            handoverFrom: prevHandover,
          });
          clearDeltaBuffer();
          setThreads((prev) =>
            prev.some((t) => t.id === created.id)
              ? sortThreadsForSidebar(prev.map((t) => (t.id === created.id ? created : t)))
              : sortThreadsForSidebar([created, ...prev])
          );
          setActiveThreadId(created.id);
          activeThreadIdRef.current = created.id;
          setMessages([]);
          setQueuedCommands([]);
          setPendingPermissions([]);
          setHandoffModalOpen(false);
          setActiveView("chat");
          setComposerDraftInjection({
            id: Date.now(),
            text: "Read .bldy/HANDOFF.md and pick up the next steps from where the previous model left off.",
            append: false,
          });
          notify(
            "info",
            nextModel
              ? `Handover thread ready on ${nextModel}. Review the prompt and press Send.`
              : "New handover thread ready. Pick your next model and press Send."
          );
        } catch (err) {
          notify(
            "error",
            err instanceof Error ? err.message : "Could not create handover thread."
          );
        }
      })();
    },
    [draftPrefs, activeProviderId, activeThread, handoffByProject, clearDeltaBuffer, notify]
  );

  const loadEarlierMessages = useCallback(async (before: string, all: boolean) => {
    const tid = activeThreadIdRef.current;
    const gen = threadLoadGenRef.current;
    if (!tid) return;
    const page = await api.getThread(tid, { before, pageSize: all ? undefined : 60, preserveUnread: true });
    if (threadLoadGenRef.current !== gen || activeThreadIdRef.current !== tid) return;
    setMessages(current => prependHistory(current, page.messages, before));
  }, []);

  const handleSelectThreadRef = useRef<(threadId: string, openInForum?: boolean) => Promise<void>>(
    async () => {}
  );
  const handleSelectThread = async (threadId: string, openInForum = false) => {
    const gen = ++threadLoadGenRef.current;
    setChatLoad({ project: activeProjectIdRef.current, thread: threadId });
    manuallyMarkedUnreadRef.current.delete(threadId);
    setActiveView("chat");
    if (openInForum) {
      setForumModalOpen(true);
    }
    setActiveThreadId(threadId);
    activeThreadIdRef.current = threadId;
    setInspectedQaMessageId(null);
    setInspectedSubagentId(null);
    clearDeltaBuffer();
    setMessages([]);
    setThreads((prev) =>
      prev.map((t) => (t.id === threadId && t.hasUnread ? { ...t, hasUnread: false } : t))
    );
    setQueuedCommands([]);
    setPendingPermissions([]);

    const taskTopics = forumTopics.filter((ft) => ft.sourceThreadId === threadId);
    if (taskTopics.length > 0) {
      void handleSelectForumTopic(taskTopics[0].id);
    } else if (openInForum) {
      setActiveForumTopicId(null);
      activeForumTopicIdRef.current = null;
      setForumPosts([]);
    }

    try {
      const detail = await api.getThread(threadId, { pageSize: 60 });
      if (threadLoadGenRef.current !== gen || activeThreadIdRef.current !== threadId) return;
      clearDeltaBuffer();
      setChatLoad(null);
      if (!openInForum && document.activeElement === document.body) setComposerFocusToken(n => n + 1);
      setMessages(detail.messages);
      setQueuedCommands(detail.queuedCommands ?? []);
      setPendingPermissions(detail.pendingPermissions);
      if (detail.qaUatJobs) {
        setQaUatJobsByMessageId((prev) => {
          const next = { ...prev };
          for (const job of detail.qaUatJobs!) {
            next[job.messageId] = job;
            prevQaJobStatusRef.current.set(job.id, job.status);
          }
          return next;
        });
      }
      // Sync sidebar pending-permission badge ref from server truth
      for (const [reqId, tid] of Array.from(pendingPermsByReqRef.current.entries())) {
        if (tid === threadId) pendingPermsByReqRef.current.delete(reqId);
      }
      for (const p of detail.pendingPermissions) {
        pendingPermsByReqRef.current.set(p.requestId, p.threadId);
      }
      syncPendingPermissionThreads();
      setLivePhaseByThread((prev) => ({ ...prev, [threadId]: detail.livePhase ?? null }));
      if (detail.livePlan) {
        setLivePlansByMessageId((prev) => ({
          ...prev,
          [detail.livePlan!.messageId]: detail.livePlan!,
        }));
      }
    } catch (err) {
      if (threadLoadGenRef.current !== gen) return;
      setChatLoad({ project: activeProjectIdRef.current, thread: threadId, error: err instanceof Error ? err.message : "Request failed" });
    }
  };

  const handleRenameThread = async (threadId: string, title: string) => {
    try {
      const updated = await api.updateThread(threadId, { title });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not rename thread.");
    }
  };

  const executeArchiveThread = async (thread: Thread) => {
    const threadId = thread.id;
    try {
      deletedThreadIdsRef.current.add(threadId);
      await api.archiveThread(threadId);
      for (const [reqId, tid] of Array.from(pendingPermsByReqRef.current.entries())) {
        if (tid === threadId) pendingPermsByReqRef.current.delete(reqId);
      }
      syncPendingPermissionThreads();
      removeThreadFromView(threadId);
      notify("info", `Archived "${thread.title}".`, {
        label: "Undo",
        onClick: async () => {
          try {
            const res = await api.restoreThread(threadId);
            handleRestoredThreadFromArchive(res.thread, res.restoredProject);
          } catch (err) {
            notify("error", err instanceof Error ? err.message : "Could not undo archive.");
          }
        },
      });
    } catch (err) {
      deletedThreadIdsRef.current.delete(threadId);
      notify("error", err instanceof Error ? err.message : "Could not archive thread.");
    }
  };

  const handleTogglePinThread = async (target: Thread) => {
    const nextPinned = !target.pinned;
    setThreads((prev) =>
      sortThreadsForSidebar(
        prev.map((t) => (t.id === target.id ? { ...t, pinned: nextPinned } : t))
      )
    );
    try {
      const updated = await api.updateThread(target.id, { pinned: nextPinned });
      setThreads((prev) =>
        sortThreadsForSidebar(prev.map((t) => (t.id === updated.id ? updated : t)))
      );
      notify(
        "info",
        nextPinned ? `Pinned "${updated.title}".` : `Unpinned "${updated.title}".`
      );
    } catch (err) {
      setThreads((prev) =>
        sortThreadsForSidebar(
          prev.map((t) => (t.id === target.id ? { ...t, pinned: Boolean(target.pinned) } : t))
        )
      );
      notify("error", err instanceof Error ? err.message : "Could not update pin state.");
    }
  };

  const handleToggleMuteThread = async (target: Thread) => {
    const nextMuted = !target.isMuted;
    setThreads((prev) =>
      prev.map((t) => (t.id === target.id ? { ...t, isMuted: nextMuted } : t))
    );
    try {
      const updated = await api.updateThread(target.id, { isMuted: nextMuted });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      notify(
        "info",
        nextMuted
          ? `Muted media in "${updated.title}".`
          : `Unmuted media in "${updated.title}".`
      );
    } catch (err) {
      setThreads((prev) =>
        prev.map((t) => (t.id === target.id ? { ...t, isMuted: Boolean(target.isMuted) } : t))
      );
      notify("error", err instanceof Error ? err.message : "Could not update mute state.");
    }
  };

  const handleToggleUnreadThread = async (target: Thread) => {
    const nextUnread = !target.hasUnread;
    if (nextUnread) {
      manuallyMarkedUnreadRef.current.add(target.id);
    } else {
      manuallyMarkedUnreadRef.current.delete(target.id);
    }
    setThreads((prev) =>
      prev.map((t) => (t.id === target.id ? { ...t, hasUnread: nextUnread } : t))
    );
    try {
      const updated = await api.updateThread(target.id, { hasUnread: nextUnread });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      notify(
        "info",
        nextUnread ? `Marked "${updated.title}" as unread.` : `Marked "${updated.title}" as read.`
      );
    } catch (err) {
      if (nextUnread) manuallyMarkedUnreadRef.current.delete(target.id);
      setThreads((prev) =>
        prev.map((t) => (t.id === target.id ? { ...t, hasUnread: Boolean(target.hasUnread) } : t))
      );
      notify("error", err instanceof Error ? err.message : "Could not update unread state.");
    }
  };

  const handleMoveThreadToSection = async (target: Thread, section: string | null) => {
    const cleanSection = section?.trim() || null;
    setThreads((prev) =>
      prev.map((t) => (t.id === target.id ? { ...t, section: cleanSection } : t))
    );
    try {
      const updated = await api.updateThread(target.id, { section: cleanSection });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      notify(
        "info",
        cleanSection
          ? `Moved "${updated.title}" to ${cleanSection}.`
          : `Moved "${updated.title}" back to Threads.`
      );
    } catch (err) {
      setThreads((prev) =>
        prev.map((t) => (t.id === target.id ? { ...t, section: target.section ?? null } : t))
      );
      notify("error", err instanceof Error ? err.message : "Could not move thread to section.");
    }
  };

  const handleMoveThreadToProject = async (target: Thread, targetProjectId: string) => {
    if (targetProjectId === target.projectId) return;
    const destProject = projects.find((p) => p.id === targetProjectId);
    try {
      const updated = await api.updateThread(target.id, { projectId: targetProjectId });
      removeThreadFromView(target.id);
      notify(
        "success",
        `Moved "${updated.title}" to ${destProject?.name ?? "project"}.${updated.worktreePath ? " Runs still use the original worktree." : ""}`,
        destProject
          ? {
              label: "Open",
              onClick: () => {
                setActiveView("chat");
                setActiveProjectId(destProject.id);
                activeProjectIdRef.current = destProject.id;
                void loadProjectContext(destProject.id, updated.id);
              },
            }
          : undefined
      );
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not move thread to project.");
    }
  };

  const handleForkWholeThread = async (
    target: Thread,
    options?: { useWorktree?: boolean }
  ) => {
    try {
      const res = await api.forkThread(target.id, undefined, options);
      clearDeltaBuffer();
      setActiveView("chat");
      setThreads((prev) =>
        prev.some((t) => t.id === res.thread.id)
          ? sortThreadsForSidebar(prev.map((t) => (t.id === res.thread.id ? res.thread : t)))
          : sortThreadsForSidebar([res.thread, ...prev])
      );
      setActiveThreadId(res.thread.id);
      activeThreadIdRef.current = res.thread.id;
      setMessages(res.messages);
      setQueuedCommands([]);
      setPendingPermissions([]);
      setComposerFocusToken((n) => n + 1);
      notify(
        "success",
        options?.useWorktree
          ? `Forked "${target.title}" into Git worktree (${res.thread.worktreeBranch ?? "branch"}).`
          : `Forked "${target.title}" into a new thread.`
      );
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not fork thread.");
    }
  };

  const executePermanentDeleteThread = async (thread: Thread) => {
    const threadId = thread.id;
    try {
      deletedThreadIdsRef.current.add(threadId);
      await api.purgeThread(threadId);
      for (const [reqId, tid] of Array.from(pendingPermsByReqRef.current.entries())) {
        if (tid === threadId) pendingPermsByReqRef.current.delete(reqId);
      }
      syncPendingPermissionThreads();
      removeThreadFromView(threadId);
      notify("info", `Permanently deleted "${thread.title}".`);
    } catch (err) {
      deletedThreadIdsRef.current.delete(threadId);
      notify("error", err instanceof Error ? err.message : "Could not delete thread.");
    }
  };

  const handleRequestPermanentDeleteThread = (thread: Thread) => {
    setConfirmDialog({
      title: `Delete "${thread.title}" permanently?`,
      body: "This permanently erases the thread and all its messages without moving it to Archive. This cannot be undone.",
      confirmLabel: "Delete permanently",
      destructive: true,
      onConfirm: () => executePermanentDeleteThread(thread),
    });
  };

  const handleRequestDeleteThread = (thread: Thread) => {
    if (!thread.isRunning) {
      void executeArchiveThread(thread);
      return;
    }
    setConfirmDialog({
      title: `Archive "${thread.title}"?`,
      body: "This thread is currently running. Archiving it will stop the active run and move the full conversation into your searchable Archive.",
      confirmLabel: "Archive thread",
      destructive: false,
      onConfirm: () => executeArchiveThread(thread),
    });
  };

  const handleRestoredProjectFromArchive = (project: Project) => {
    setProjects((prev) => {
      if (prev.some((p) => p.id === project.id)) {
        return prev.map((p) => (p.id === project.id ? project : p));
      }
      return [project, ...prev];
    });
    setActiveProjectId(project.id);
    activeProjectIdRef.current = project.id;
    setActiveView("chat");
    void loadProjectContext(project.id);
    void refreshAutomations();
    notify("success", `Restored project "${project.name}".`);
  };

  const handleRestoredThreadFromArchive = (thread: Thread, restoredProject: Project | null) => {
    deletedThreadIdsRef.current.delete(thread.id);
    if (restoredProject) {
      setProjects((prev) => {
        if (prev.some((p) => p.id === restoredProject.id)) {
          return prev.map((p) => (p.id === restoredProject.id ? restoredProject : p));
        }
        return [restoredProject, ...prev];
      });
      void refreshAutomations();
    }
    if (activeProjectIdRef.current !== thread.projectId) {
      setActiveProjectId(thread.projectId);
      activeProjectIdRef.current = thread.projectId;
      setActiveView("chat");
      void loadProjectContext(thread.projectId, thread.id);
    } else {
      setThreads((prev) => {
        if (prev.some((t) => t.id === thread.id)) {
          return prev.map((t) => (t.id === thread.id ? thread : t));
        }
        return [thread, ...prev];
      });
      void handleSelectThread(thread.id);
    }
    notify("success", `Restored thread "${thread.title}".`);
  };

  const handleSelectForumTopic = async (topicId: string) => {
    const gen = ++forumLoadGenRef.current;
    setActiveForumTopicId(topicId);
    activeForumTopicIdRef.current = topicId;
    try {
      const detail = await api.getForumTopic(topicId);
      if (forumLoadGenRef.current !== gen || activeForumTopicIdRef.current !== topicId) return;
      setForumPosts(detail.posts);
      setLiveForumPhaseByTopic((prev) => ({
        ...prev,
        [topicId]: detail.isRunning ? detail.livePhase : null,
      }));
    } catch (err) {
      if (forumLoadGenRef.current !== gen) return;
      notify("error", err instanceof Error ? err.message : "Could not load forum topic.");
    }
  };

  const handleCreateForumTopic = async (payload: {
    title?: string;
    prompt: string;
    depth: ForumDiscussionDepth;
    participantSlugs?: string[];
    sourceThreadId?: string | null;
  }) => {
    if (!activeProjectId) return;
    let targetThreadId =
      payload.sourceThreadId !== undefined ? payload.sourceThreadId : activeThreadIdRef.current;

    // Always anchor task forum discussions to a real task thread
    if (!targetThreadId) {
      const createdThread = await api.createThread(activeProjectId, {
        title: (payload.title || payload.prompt).trim().slice(0, 72) || "New task",
        ...composerPrefs,
      });
      setThreads((prev) =>
        prev.some((t) => t.id === createdThread.id) ? prev : [createdThread, ...prev]
      );
      setActiveThreadId(createdThread.id);
      activeThreadIdRef.current = createdThread.id;
      setMessages([]);
      setQueuedCommands([]);
      setPendingPermissions([]);
      targetThreadId = createdThread.id;
    }

    const res = await api.createForumTopic(activeProjectId, {
      ...payload,
      sourceThreadId: targetThreadId,
    });
    setForumTopics((prev) =>
      prev.some((t) => t.id === res.topic.id) ? prev : [res.topic, ...prev]
    );
    setActiveForumTopicId(res.topic.id);
    activeForumTopicIdRef.current = res.topic.id;
    setForumPosts(res.posts);
    setActiveView("chat");
    setForumModalOpen(true);
  };

  const handlePostForumReply = async (topicId: string, content: string) => {
    try {
      const res = await api.postForumReply(topicId, content);
      setForumTopics((prev) => prev.map((t) => (t.id === res.topic.id ? res.topic : t)));
      if (activeForumTopicIdRef.current === topicId) {
        setForumPosts((prev) =>
          prev.some((p) => p.id === res.userPost.id) ? prev : [...prev, res.userPost]
        );
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not post reply.");
      throw err;
    }
  };

  const handleContinueForumTopic = async (topicId: string) => {
    try {
      const res = await api.continueForumTopic(topicId);
      setForumTopics((prev) => prev.map((t) => (t.id === res.topic.id ? res.topic : t)));
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not start next round.");
    }
  };

  const handleStopForumTopic = async (topicId: string) => {
    try {
      await api.stopForumTopic(topicId);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not stop discussion.");
    }
  };

  const handleTogglePinForumTopic = async (topicId: string, pinned: boolean) => {
    try {
      const updated = await api.updateForumTopic(topicId, { pinned });
      setForumTopics((prev) => {
        const next = prev.map((t) => (t.id === updated.id ? updated : t));
        return [...next].sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return b.updatedAt.localeCompare(a.updatedAt);
        });
      });
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not update pin state.");
    }
  };

  const handleRenameForumTopic = async (topicId: string, title: string) => {
    try {
      const updated = await api.updateForumTopic(topicId, { title });
      setForumTopics((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not rename topic.");
    }
  };

  const handleDeleteForumTopic = async (topicId: string) => {
    deletedForumTopicIdsRef.current.add(topicId);
    try {
      await api.deleteForumTopic(topicId);
      setForumTopics((prev) => {
        const next = prev.filter((t) => t.id !== topicId);
        if (activeForumTopicIdRef.current === topicId) {
          if (next[0]) {
            void handleSelectForumTopic(next[0].id);
          } else {
            setActiveForumTopicId(null);
            activeForumTopicIdRef.current = null;
            setForumPosts([]);
          }
        }
        return next;
      });
    } catch (err) {
      deletedForumTopicIdsRef.current.delete(topicId);
      notify("error", err instanceof Error ? err.message : "Could not delete topic.");
    }
  };

  const handleRequestDeleteForumTopic = (topic: ForumTopic) => {
    setConfirmDialog({
      title: `Delete "${topic.title}"?`,
      body: topic.isRunning
        ? "This discussion is currently live. Deleting it will stop the active experts and permanently erase all posts."
        : "This permanently removes this forum discussion and its alignment record.",
      confirmLabel: "Delete discussion",
      destructive: true,
      onConfirm: () => handleDeleteForumTopic(topic.id),
    });
  };

  const handleToggleStoreExpertsInRepo = async (nextVal: boolean) => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    try {
      const updated = await api.updateProject(pid, { storeExpertsInRepo: nextVal });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      await reloadExperts();
      notify(
        "success",
        nextVal
          ? "Experts migrated to .harness/experts inside your project folder."
          : "Experts migrated to ~/.bldy app-managed storage."
      );
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not update expert storage.");
    }
  };

  const handleOpenForumTopic = async (topicId: string) => {
    const target = forumTopics.find((t) => t.id === topicId);
    if (target?.sourceThreadId && target.sourceThreadId !== activeThreadIdRef.current) {
      await handleSelectThread(target.sourceThreadId, true);
    }
    setActiveView("chat");
    setForumModalOpen(true);
    await handleSelectForumTopic(topicId);
  };


  const handleDiscussInForum = async (objective: string, participantSlugs: string[]) => {
    try {
      await handleCreateForumTopic({
        prompt: objective,
        depth: "full",
        participantSlugs: participantSlugs.length > 0 ? participantSlugs : undefined,
        sourceThreadId: activeThreadId,
      });
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not start forum discussion.");
    }
  };

  const [pendingTurn, setPendingTurn] = useState<{
    id: string; project: string; thread: string | null; content: string;
  } | null>(null);
  const unconfirmedTurn = useRef<{ signature: string; id: string } | null>(null);

  const handleSendMessage = async (payload: {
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
  }, onThreadCreated?: (threadId: string) => void, onAccepted?: (id?: string) => void) => {
    const pid = activeProjectIdRef.current;
    if (blocked) throw new Error("Wait for the conversation to load.");
    if (!pid) throw new Error("Select a project before sending.");
    let targetThreadId = activeThreadIdRef.current;
    const signature = () => JSON.stringify([pid, targetThreadId, payload]);
    const clientTurnId = unconfirmedTurn.current?.signature === signature()
      ? unconfirmedTurn.current.id : crypto.randomUUID();
    unconfirmedTurn.current = { id: clientTurnId, signature: signature() };
    setPendingTurn({ id: clientTurnId, project: pid, thread: targetThreadId,
      content: payload.content || payload.attachments.map(file => file.name).join(", ") });
    try {
      if (!targetThreadId) {
        const selection = ++threadLoadGenRef.current;
        const created = await api.createThread(pid, {
          clientTurnId,
          title: "New thread",
          providerId: payload.providerId ?? activeProviderId,
          model: payload.model,
          thoughtLevel: payload.thoughtLevel,
          mode: payload.mode,
          consultationDepth: payload.consultationDepth,
          expertsOnly: payload.expertsOnly,
        });
        onThreadCreated?.(created.id);
        if (activeProjectIdRef.current === pid) {
          setThreads((prev) =>
            prev.some((t) => t.id === created.id)
              ? prev
              : sortThreadsForSidebar([created, ...prev])
          );
          if (threadLoadGenRef.current === selection && !activeThreadIdRef.current) {
            setActiveThreadId(created.id);
            activeThreadIdRef.current = created.id;
          }
        }
        targetThreadId = created.id;
        setPendingTurn(turn => turn?.id === clientTurnId ? { ...turn, thread: created.id } : turn);
        unconfirmedTurn.current = { id: clientTurnId, signature: signature() };
      }

      const res = await api.sendMessage(targetThreadId, { ...payload, clientTurnId });
      trackUsage(res.queued ? "message_queued" : res.steered ? "message_steered" : "message_sent");
      onAccepted?.(res.assistantMessage?.id);
      if (unconfirmedTurn.current?.id === clientTurnId) unconfirmedTurn.current = null;
      setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
      if (activeThreadIdRef.current === targetThreadId) {
        if (res.queued && res.queue) {
          setQueuedCommands(res.queue);
        } else if (res.userMessage) {
          setMessages((prev) => {
            const next = [...prev];
            if (res.userMessage && !next.some((m) => m.id === res.userMessage!.id)) {
              if (res.steered && !res.assistantMessage) {
                // Insert steered user prompt directly before the active streaming assistant message so order matches reload
                const streamIdx = next.findIndex((m) => m.role === "assistant" && m.status === "streaming");
                if (streamIdx >= 0) {
                  next.splice(streamIdx, 0, res.userMessage);
                } else {
                  next.push(res.userMessage);
                }
              } else {
                next.push(res.userMessage);
              }
            }
            if (res.assistantMessage && !next.some((m) => m.id === res.assistantMessage!.id)) {
              next.push(res.assistantMessage);
            }
            return next;
          });
          if (res.steered) {
            notify("info", "Steered active turn with your update.");
          }
        }
      }
    } finally {
      setPendingTurn(turn => turn?.id === clientTurnId ? null : turn);
    }
  };

  const handleIterateImage = async (req: ImageIterationRequest) => {
    const pid = activeProjectIdRef.current;
    if (!pid) {
      throw new Error("Select a project first to iterate on this image.");
    }

    const destination = req.target === "new"
      ? resolveComposerProvider(draftPrefs, activeProviderId, providersList, activeProject?.allowedProviderIds)
      : composerProvider;
    if (req.mode !== "attach" && destination.issue) {
      throw new Error(`${destination.name} · ${destination.issue}. Attach the image to a draft to choose another model.`);
    }
    const uploadedRes = await api.uploadAttachments([req.file]);
    const uploaded = uploadedRes.attachments[0];
    if (!uploaded) {
      throw new Error("Failed to upload annotated image.");
    }

    const trimmed = req.prompt.trim();
    const defaultPrompt = req.hasAnnotations
      ? `Please iterate on ${req.sourceName} based on the visual annotations drawn on this image.`
      : `Please iterate on ${req.sourceName}.`;
    const sendBase = trimmed || defaultPrompt;
    const sendContent =
      req.sourceLocalPath && !sendBase.includes(req.sourceLocalPath)
        ? `${sendBase}\n\nSource image: \`${req.sourceLocalPath}\``
        : sendBase;

    setActiveView("chat");

    if (req.target === "new") {
      if (req.mode === "attach") {
        threadLoadGenRef.current += 1;
        clearDeltaBuffer();
        setActiveThreadId(null);
        activeThreadIdRef.current = null;
        setInspectedQaMessageId(null);
        setMessages([]);
        setQueuedCommands([]);
        setPendingPermissions([]);
        setLightboxImage(null);
        setComposerFocusToken((n) => n + 1);
        setComposerDraftInjection({
          id: Date.now(),
          text: trimmed,
          append: false,
          attachments: [uploaded],
        });
        notify(
          "info",
          req.hasAnnotations
            ? "Annotated image attached in a new chat draft."
            : "Image attached in a new chat draft."
        );
        return;
      }

      threadLoadGenRef.current += 1;
      clearDeltaBuffer();
      setActiveThreadId(null);
      activeThreadIdRef.current = null;
      setInspectedQaMessageId(null);
      setMessages([]);
      setQueuedCommands([]);
      setPendingPermissions([]);
      await handleSendMessage({
        content: sendContent,
        attachments: [uploaded],
        providerId: destination.id,
        model: destination.model,
        thoughtLevel: destination.thoughtLevel,
        mode: draftPrefs.mode,
        consultationDepth: draftPrefs.consultationDepth,
        expertsOnly: draftPrefs.expertsOnly,
      });
      setLightboxImage(null);
      setComposerFocusToken((n) => n + 1);
      notify(
        "success",
        req.hasAnnotations
          ? "Started a new chat with your annotated image."
          : "Started a new chat with this image."
      );
      return;
    }

    // Iterate in the same chat
    if (req.mode === "attach") {
      setLightboxImage(null);
      setComposerDraftInjection({
        id: Date.now(),
        text: trimmed,
        append: true,
        attachments: [uploaded],
      });
      notify(
        "info",
        req.hasAnnotations
          ? "Annotated image added to composer."
          : "Image added to composer."
      );
      return;
    }

    await handleSendMessage({
      content: sendContent,
      attachments: [uploaded],
      providerId: destination.id,
      model: destination.model,
      thoughtLevel: destination.thoughtLevel,
      mode: activeThread?.mode ?? composerPrefs.mode,
      consultationDepth: activeThread?.consultationDepth ?? composerPrefs.consultationDepth,
      expertsOnly: activeThread?.expertsOnly ?? composerPrefs.expertsOnly,
    });
    setLightboxImage(null);
  };

  const handleSubmitQueuedNow = async (itemId: string) => {
    const tid = activeThreadIdRef.current;
    if (!tid) return;
    try {
      const res = await api.sendQueuedCommandNow(tid, itemId);
      setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
      if (activeThreadIdRef.current === tid) {
        setQueuedCommands(res.queue);
        if (res.userMessage || res.assistantMessage) {
          setMessages((prev) => {
            const next = [...prev];
            if (res.userMessage && !next.some((m) => m.id === res.userMessage!.id)) {
              next.push(res.userMessage);
            }
            if (res.assistantMessage && !next.some((m) => m.id === res.assistantMessage!.id)) {
              next.push(res.assistantMessage);
            }
            return next;
          });
        }
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not submit queued command.");
    }
  };

  const handleEditQueuedCommand = async (itemId: string, content: string) => {
    const tid = activeThreadIdRef.current;
    if (!tid) return;
    const res = await api.updateQueuedCommand(tid, itemId, { content });
    if (activeThreadIdRef.current === tid) {
      setQueuedCommands(res.queue);
    }
  };

  const handleDeleteQueuedCommand = async (itemId: string) => {
    const tid = activeThreadIdRef.current;
    if (!tid) return;
    try {
      const res = await api.deleteQueuedCommand(tid, itemId);
      if (activeThreadIdRef.current === tid) {
        setQueuedCommands(res.queue);
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not remove queued command.");
    }
  };

  const handleRetryThread = async () => {
    const tid = activeThreadIdRef.current;
    if (!tid) return;
    try {
      if (composerProvider.issue) return openComposerProviderSettings();
      const res = await api.retryThread(tid);
      setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
      if (activeThreadIdRef.current === tid) {
        clearDeltaBuffer();
        setMessages(res.messages);
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not retry turn.");
    }
  };

  const [restoreRequest, setRestoreRequest] = useState<RestoreRequest | null>(null);

  const handleRewindMessage = async (
    messageId: string,
    mode: "composer" | "edit" | "files_only",
    newContent?: string,
    restoreFiles?: boolean
  ) => {
    const tid = activeThreadIdRef.current;
    if (!tid) return null;
    const selection = restoreFiles
      ? await new Promise<RestoreSelection | undefined>(choose => {
          setRestoreRequest({ threadId: tid, messageId, rewind: mode === "composer", choose });
        })
      : undefined;
    if (restoreFiles && (!selection || activeThreadIdRef.current !== tid)) return null;
    const res = await api.rewindThread(tid, { messageId, mode, newContent, restoreFiles, selection });
    setThreads((prev) =>
      sortThreadsForSidebar(prev.map((t) => (t.id === res.thread.id ? res.thread : t)))
    );
    if (activeThreadIdRef.current === tid) {
      clearDeltaBuffer();
      setMessages(res.messages);
    }
    if (res.filesRestored) {
      setAnalyticsRefreshToken((n) => n + 1);
      const checkpointRef = res.safetyCheckpoint;
      notify("success", "Restored selected files. Backup saved in Restore history.", checkpointRef
        ? { label: "Review undo", onClick: () => setRestoreRequest({ threadId: tid, checkpointRef }) }
        : undefined);
    }
    if (activeThreadIdRef.current !== tid) return null;
    return {
      restoredContent: res.restoredContent ?? "",
      restoredAttachments: res.restoredAttachments ?? [],
      filesRestored: res.filesRestored,
    };
  };

  const handleForkFromMessage = async (messageId: string) => {
    const tid = activeThreadIdRef.current;
    if (!tid) return;
    try {
      const res = await api.forkThread(tid, messageId);
      clearDeltaBuffer();
      setThreads((prev) =>
        prev.some((t) => t.id === res.thread.id)
          ? prev
          : sortThreadsForSidebar([res.thread, ...prev])
      );
      setActiveThreadId(res.thread.id);
      activeThreadIdRef.current = res.thread.id;
      setMessages(res.messages);
      setQueuedCommands([]);
      setPendingPermissions([]);
      setComposerFocusToken((n) => n + 1);
      notify("success", "Branched into a new thread.");
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not branch thread.");
    }
  };

  const handleUpdateThreadPrefs = async (patch: Partial<Thread>) => {
    const tid = activeThreadIdRef.current;
    // A confirmation may outlive its originating draft or thread.
    if (tid !== activeThreadId || activeProjectId !== activeProjectIdRef.current) return;
    if (!tid) {
      setComposerOverrides((prev) => ({
        projectId: activeProjectId,
        prefs: {
          ...prev?.prefs,
          ...(patch.providerId !== undefined && { providerId: patch.providerId }),
          ...(patch.model !== undefined && { model: patch.model }),
          ...(patch.thoughtLevel !== undefined && { thoughtLevel: patch.thoughtLevel }),
          ...(patch.mode !== undefined && { mode: patch.mode }),
          ...(patch.consultationDepth !== undefined && { consultationDepth: patch.consultationDepth }),
          ...(patch.expertsOnly !== undefined && { expertsOnly: patch.expertsOnly }),
        },
      }));
      return;
    }

    const previousThread = threads.find((t) => t.id === tid);
    if (patch.isMuted !== undefined) {
      setThreads((prev) =>
        prev.map((t) => (t.id === tid ? { ...t, isMuted: Boolean(patch.isMuted) } : t))
      );
    }
    try {
      const updated = await api.updateThread(tid, patch);
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      if (patch.isMuted !== undefined && previousThread) {
        setThreads((prev) =>
          prev.map((t) => (t.id === tid ? { ...t, isMuted: Boolean(previousThread.isMuted) } : t))
        );
      }
      notify("error", err instanceof Error ? err.message : "Could not save thread preference.");
    }
  };

  const handleStopThread = async () => {
    const tid = activeThreadIdRef.current;
    if (!tid) return;
    try {
      await api.stopThread(tid);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not stop turn.");
    }
  };

  const handleStopThreadById = async (threadId: string) => {
    try {
      await api.stopThread(threadId);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not stop subagent.");
    }
  };

  const handleLaunchSubagent = async (payload: {
    prompt: string;
    role: string;
    expertSlug?: string;
    roles?: Array<{ role: string; expertSlug?: string }>;
    providerId?: string;
    model?: string | null;
    thoughtLevel?: string | null;
    mode?: string;
    useWorktree: boolean;
    openImmediately: boolean;
    parentThreadId?: string | null;
  }) => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    const currentThread = threadsRef.current.find((t) => t.id === activeThreadIdRef.current) ?? null;
    const providerId = payload.providerId ?? composerProvider.id;
    const sameProvider = providerId === composerProvider.id;
    const destination = resolveComposerProvider({
      providerId,
      model: payload.model !== undefined ? payload.model : sameProvider ? composerProvider.model : null,
      thoughtLevel: payload.thoughtLevel !== undefined ? payload.thoughtLevel : sameProvider ? composerProvider.thoughtLevel : null,
    }, activeProviderId, providersList, activeProject?.allowedProviderIds);
    if (destination.issue) throw new Error(`${destination.name} · ${destination.issue}. Choose a connected model.`);
    const resolvedMode =
      payload.mode ??
      (currentThread?.isRunning && !payload.useWorktree
        ? "plan"
        : currentThread?.mode ?? composerPrefs.mode);

    const targets =
      payload.roles && payload.roles.length > 0
        ? payload.roles
        : [{ role: payload.role, expertSlug: payload.expertSlug }];

    const results = await Promise.allSettled(
      targets.map((target) =>
        api.spawnSubagent(pid, {
          prompt: payload.prompt,
          role: target.role,
          expertSlug: target.expertSlug,
          parentThreadId:
            payload.parentThreadId !== undefined ? payload.parentThreadId : activeThreadIdRef.current,
          providerId: destination.id,
          model: destination.model,
          thoughtLevel: destination.thoughtLevel,
          mode: resolvedMode,
          useWorktree: payload.useWorktree,
        })
      )
    );
    const launched = results
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof api.spawnSubagent>>> => r.status === "fulfilled")
      .map((r) => r.value);
    if (launched.length === 0) {
      const firstErr = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      throw firstErr?.reason instanceof Error
        ? firstErr.reason
        : new Error("Could not launch subagent.");
    }
    if (activeProjectIdRef.current !== pid) return;
    setThreads((prev) => {
      let next = [...prev];
      for (const res of launched) {
        next = next.some((t) => t.id === res.thread.id)
          ? next.map((t) => (t.id === res.thread.id ? res.thread : t))
          : [res.thread, ...next];
      }
      return sortThreadsForSidebar(next);
    });
    if (payload.openImmediately && launched.length === 1) {
      const res = launched[0];
      clearDeltaBuffer();
      setActiveView("chat");
      setActiveThreadId(res.thread.id);
      activeThreadIdRef.current = res.thread.id;
      setInspectedQaMessageId(null);
      setInspectedSubagentId(null);
      setMessages([res.userMessage, res.assistantMessage]);
      setQueuedCommands([]);
      setPendingPermissions([]);
    } else {
      setRightSidebarTab("subagents");
      setRightSidebarOpen(true);
      if (launched.length === 1) {
        const res = launched[0];
        notify("info", `Subagent "${res.thread.title}" started in background.`, {
          label: "Open",
          onClick: () => {
            setActiveView("chat");
            void handleSelectThreadRef.current(res.thread.id);
          },
        });
      } else {
        const failedCount = results.length - launched.length;
        notify(
          failedCount > 0 ? "info" : "success",
          failedCount > 0
            ? `Launched ${launched.length} of ${results.length} parallel subagents (${failedCount} failed to start).`
            : `Launched ${launched.length} parallel subagents in background.`
        );
      }
    }
  };

  const handleQuickSpawnSubagent = async (prompt: string) => {
    try {
      await handleLaunchSubagent({
        prompt,
        role: "Subagent",
        useWorktree: false,
        openImmediately: false,
        parentThreadId: activeThreadIdRef.current,
      });
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not launch subagent.");
    }
  };

  const handleSelectBtwThread = useCallback(
    async (tid: string) => {
      clearBtwDeltaBuffer();
      setBtwThreadId(tid);
      btwThreadIdRef.current = tid;
      setBtwMessages([]);
      setBtwQueuedCommands([]);
      setBtwPendingPermissions([]);
      setBtwSidebarOpen(true);
      try {
        const detail = await api.getThread(tid);
        if (btwThreadIdRef.current !== tid) return;
        clearBtwDeltaBuffer();
        setBtwMessages(detail.messages);
        setBtwQueuedCommands(detail.queuedCommands ?? []);
        setBtwPendingPermissions(detail.pendingPermissions);
        setLivePhaseByThread((prev) => ({ ...prev, [tid]: detail.livePhase ?? null }));
        setThreads((prev) =>
          prev.map((t) => (t.id === detail.thread.id ? detail.thread : t))
        );
      } catch (err) {
        notify("error", err instanceof Error ? err.message : "Could not load /btw session.");
      }
    },
    [clearBtwDeltaBuffer, notify]
  );

  const handleStartNewBtwDraft = useCallback(() => {
    clearBtwDeltaBuffer();
    setBtwThreadId(null);
    btwThreadIdRef.current = null;
    setBtwMessages([]);
    setBtwQueuedCommands([]);
    setBtwPendingPermissions([]);
    setBtwSidebarOpen(true);
    setBtwFocusToken((n) => n + 1);
  }, [clearBtwDeltaBuffer]);

  const handleRunBtwCommand = async (
    prompt: string,
    stagedAttachments?: MessageAttachment[],
    explicitMode?: string
  ) => {
    const pid = activeProjectIdRef.current;
    if (!pid) {
      notify("error", "Select a project first to run /btw.");
      return;
    }
    const cleanPrompt = prompt.trim();
    const atts = stagedAttachments ?? [];
    setActiveView("chat");
    setBtwSidebarOpen(true);

    if (!cleanPrompt && atts.length === 0) {
      if (!btwThreadIdRef.current && btwThreads.length > 0) {
        const runningBtw = btwThreads.find((t) => t.isRunning);
        if (runningBtw) {
          void handleSelectBtwThread(runningBtw.id);
          return;
        }
      }
      setBtwFocusToken((n) => n + 1);
      return;
    }

    const currentThread = threadsRef.current.find((t) => t.id === activeThreadIdRef.current) ?? null;
    if (composerProvider.issue) throw new Error(`${composerProvider.name} · ${composerProvider.issue}. Choose a connected model.`);
    // Default /btw to read-only plan mode when the main thread is actively streaming to avoid parallel write races
    const safeBtwMode =
      explicitMode ??
      (currentThread?.isRunning
        ? "plan"
        : currentThread?.mode ?? composerPrefs.mode);
    clearBtwDeltaBuffer();
    setBtwThreadId(null);
    btwThreadIdRef.current = null;
    setBtwMessages([]);
    setBtwQueuedCommands([]);
    setBtwPendingPermissions([]);
    setBtwLaunching(true);
    try {
      const res = await api.spawnSubagent(pid, {
        prompt: cleanPrompt,
        role: "BTW",
        parentThreadId: activeThreadIdRef.current,
        providerId: composerProvider.id,
        model: composerProvider.model,
        thoughtLevel: composerProvider.thoughtLevel,
        mode: safeBtwMode,
        useWorktree: false,
        attachments: atts,
      });
      if (activeProjectIdRef.current !== pid) return;
      setThreads((prev) =>
        prev.some((t) => t.id === res.thread.id)
          ? sortThreadsForSidebar(prev.map((t) => (t.id === res.thread.id ? res.thread : t)))
          : sortThreadsForSidebar([res.thread, ...prev])
      );
      setBtwThreadId(res.thread.id);
      btwThreadIdRef.current = res.thread.id;
      setBtwMessages([res.userMessage, res.assistantMessage]);
      setBtwQueuedCommands([]);
      setBtwPendingPermissions([]);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not run /btw command.");
      throw err;
    } finally {
      setBtwLaunching(false);
    }
  };

  const handleSendBtwPrompt = async (content: string, mode?: string) => {
    const tid = btwThreadIdRef.current;
    if (!tid) {
      await handleRunBtwCommand(content, undefined, mode);
      return;
    }
    const btwThreadObj = threadsRef.current.find((t) => t.id === tid) ?? null;
    if (!btwThreadObj) throw new Error("Select the side chat again before sending.");
    const destination = resolveComposerProvider(btwThreadObj, activeProviderId, providersList, activeProject?.allowedProviderIds);
    if (destination.issue) throw new Error(`${destination.name} · ${destination.issue}. Choose a connected model.`);
    const res = await api.sendMessage(tid, {
      content,
      attachments: [],
      providerId: destination.id,
      model: destination.model,
      thoughtLevel: destination.thoughtLevel,
      mode: btwThreadObj.mode,
      consultationDepth: btwThreadObj?.consultationDepth ?? "off",
      expertsOnly: false,
    });
    setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
    if (btwThreadIdRef.current === tid) {
      if (res.queued && res.queue) {
        setBtwQueuedCommands(res.queue);
      } else if (res.userMessage || res.assistantMessage) {
        setBtwMessages((prev) => {
          const next = [...prev];
          if (res.userMessage && !next.some((m) => m.id === res.userMessage!.id)) {
            next.push(res.userMessage);
          }
          if (res.assistantMessage && !next.some((m) => m.id === res.assistantMessage!.id)) {
            next.push(res.assistantMessage);
          }
          return next;
        });
      }
    }
  };

  const handleDeleteBtwQueuedCommand = async (itemId: string) => {
    const tid = btwThreadIdRef.current;
    if (!tid) return;
    try {
      const res = await api.deleteQueuedCommand(tid, itemId);
      if (btwThreadIdRef.current === tid) {
        setBtwQueuedCommands(res.queue);
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not remove queued follow-up.");
    }
  };

  const handleUpdateBtwMode = async (mode: string) => {
    const tid = btwThreadIdRef.current;
    if (!tid) return;
    try {
      const updated = await api.updateThread(tid, { mode });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      notify(
        "info",
        `/btw mode set to ${mode === "plan" ? "Read-only" : mode === "bypass" ? "Full access" : "Accept edits"}.`
      );
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not update /btw mode.");
    }
  };

  const handleDeleteBtwThread = async (tid: string) => {
    try {
      await api.archiveThread(tid);
      setThreads((prev) => prev.filter((t) => t.id !== tid));
      if (btwThreadIdRef.current === tid) {
        clearBtwDeltaBuffer();
        setBtwThreadId(null);
        btwThreadIdRef.current = null;
        setBtwMessages([]);
        setBtwQueuedCommands([]);
        setBtwPendingPermissions([]);
      }
      notify("info", "Archived /btw session.");
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not archive /btw session.");
    }
  };

  const handleRetryBtwThread = async () => {
    const tid = btwThreadIdRef.current;
    if (!tid) return;
    try {
      const res = await api.retryThread(tid);
      setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
      if (btwThreadIdRef.current === tid) {
        clearBtwDeltaBuffer();
        setBtwMessages(res.messages);
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not retry /btw command.");
    }
  };

  const handleRespondBtwPermission = async (requestId: string, optionId: string | null) => {
    const tid = btwThreadIdRef.current;
    if (!tid) return;
    try {
      await api.respondPermission(tid, requestId, optionId);
      setBtwPendingPermissions((prev) => prev.filter((p) => p.requestId !== requestId));
      pendingPermsByReqRef.current.delete(requestId);
      syncPendingPermissionThreads();
    } catch (err) {
      setBtwPendingPermissions((prev) => prev.filter((p) => p.requestId !== requestId));
      pendingPermsByReqRef.current.delete(requestId);
      syncPendingPermissionThreads();
      notify(
        "error",
        err instanceof Error ? err.message : "Permission request is no longer active."
      );
    }
  };

  const handleToggleBtwSidebar = useCallback(() => {
    if (btwSidebarOpen) {
      setBtwSidebarOpen(false);
      return;
    }
    setBtwSidebarOpen(true);
    if (!btwThreadIdRef.current && btwThreads.length > 0) {
      const target = btwThreads.find((t) => t.isRunning) ?? btwThreads[0];
      if (target) {
        void handleSelectBtwThread(target.id);
      }
    } else if (!btwThreadIdRef.current) {
      setBtwFocusToken((n) => n + 1);
    }
  }, [btwSidebarOpen, btwThreads, handleSelectBtwThread]);

  handleSelectThreadRef.current = handleSelectThread;

  const handleSynthesizeSubagent = useCallback(
    async (subagentThread: Thread) => {
      const originPid = activeProjectIdRef.current;
      try {
        const detail = await api.getThread(subagentThread.id, { preserveUnread: true });
        if (activeProjectIdRef.current !== originPid) return;
        const latestReply = [...detail.messages]
          .reverse()
          .find((m) => m.role === "assistant" && (m.content.trim() || m.errorMessage));
        const body = (latestReply?.content?.trim() || latestReply?.errorMessage || "").slice(0, 6000);
        if (!body) {
          notify("info", "This subagent has no assistant output to synthesize yet.");
          return;
        }
        const roleLabel = subagentThread.subagentRole || "Subagent";
        const parentId =
          subagentThread.parentThreadId &&
          subagentThread.parentThreadId !== subagentThread.id &&
          threadsRef.current.some((t) => t.id === subagentThread.parentThreadId)
            ? subagentThread.parentThreadId
            : threadsRef.current.find((t) => !t.isSubagent && t.id !== subagentThread.id)?.id ?? null;
        if (parentId && parentId !== activeThreadIdRef.current) {
          await handleSelectThreadRef.current(parentId);
          if (activeProjectIdRef.current !== originPid) return;
        }
        const synthesisPrompt = `Synthesize findings from subagent (${roleLabel}: "${subagentThread.title}") into our current task:\n\n<subagent_report role="${roleLabel}" title="${subagentThread.title}">\n${body}\n</subagent_report>\n`;
        setActiveView("chat");
        setBtwSidebarOpen(false);
        setComposerDraftInjection({
          id: Date.now(),
          text: synthesisPrompt,
          append: true,
        });
        setComposerFocusToken((n) => n + 1);
        notify("success", `Loaded findings from "${subagentThread.title}" into composer.`);
      } catch (err) {
        notify(
          "error",
          err instanceof Error ? err.message : "Could not load subagent findings."
        );
      }
    },
    [notify]
  );

  const handleSynthesizeAllSubagents = useCallback(
    async (subagents: Thread[]) => {
      const originPid = activeProjectIdRef.current;
      if (subagents.length === 0) return;
      try {
        const settled = await Promise.allSettled(
          subagents.slice(0, 8).map((sub) =>
            api.getThread(sub.id, { preserveUnread: true }).then((detail) => ({ sub, detail }))
          )
        );
        if (activeProjectIdRef.current !== originPid) return;
        const blocks: string[] = [];
        for (const r of settled) {
          if (r.status !== "fulfilled") continue;
          const { sub, detail } = r.value;
          const latestReply = [...detail.messages]
            .reverse()
            .find((m) => m.role === "assistant" && (m.content.trim() || m.errorMessage));
          const body = (latestReply?.content?.trim() || latestReply?.errorMessage || "").slice(0, 2800);
          if (!body) continue;
          const roleLabel = sub.subagentRole || "Subagent";
          blocks.push(
            `<subagent_report role="${roleLabel}" title="${sub.title}">\n${body}\n</subagent_report>`
          );
        }
        if (blocks.length === 0) {
          notify("info", "None of the finished subagents have assistant output to synthesize yet.");
          return;
        }
        const parentId =
          subagents.find(
            (s) =>
              s.parentThreadId &&
              s.parentThreadId !== s.id &&
              threadsRef.current.some((t) => t.id === s.parentThreadId)
          )?.parentThreadId ??
          threadsRef.current.find((t) => !t.isSubagent)?.id ??
          null;
        if (parentId && parentId !== activeThreadIdRef.current) {
          await handleSelectThreadRef.current(parentId);
          if (activeProjectIdRef.current !== originPid) return;
        }
        const combined = `Synthesize findings from ${blocks.length} parallel subagents into our current task:\n\n${blocks.join("\n\n")}\n`;
        setActiveView("chat");
        setBtwSidebarOpen(false);
        setComposerDraftInjection({
          id: Date.now(),
          text: combined,
          append: true,
        });
        setComposerFocusToken((n) => n + 1);
        notify("success", `Synthesized ${blocks.length} subagent reports into composer.`);
      } catch (err) {
        notify(
          "error",
          err instanceof Error ? err.message : "Could not synthesize subagent findings."
        );
      }
    },
    [notify]
  );

  const handleSynthesizeToolSubagent = useCallback(
    (subagent: InspectedToolSubagent) => {
      if (!subagent.output.trim()) {
        notify("info", "This subagent returned no text output to synthesize.");
        return;
      }
      const synthesisPrompt = `Synthesize findings from subagent (${subagent.role}) into our current task:\n\n<subagent_report role="${subagent.role}">\n${subagent.output.trim().slice(0, 6000)}\n</subagent_report>\n`;
      setActiveView("chat");
      setBtwSidebarOpen(false);
      setComposerDraftInjection({
        id: Date.now(),
        text: synthesisPrompt,
        append: true,
      });
      setComposerFocusToken((n) => n + 1);
      notify("success", `Loaded "${subagent.role}" findings into composer.`);
    },
    [notify]
  );

  const handleArchiveFinishedSubagents = useCallback(
    async (scope: "all" | "workers" | "btw" = "all") => {
      const pid = activeProjectIdRef.current;
      if (!pid) return;
      const isBtwRole = (t: Thread) => t.subagentRole === "Side Command (/btw)" || t.subagentRole === "BTW";
      const finishedSubs = threadsRef.current.filter((t) => {
        if (!t.isSubagent || t.isRunning || t.archivedAt) return false;
        if (scope === "workers") return !isBtwRole(t);
        if (scope === "btw") return isBtwRole(t);
        return true;
      });
      const finishedQas =
        scope === "btw" ? [] : projectQaJobs.filter((j) => j.status !== "running");
      if (finishedSubs.length === 0 && finishedQas.length === 0) return;

      const subResults = await Promise.allSettled(
        finishedSubs.map((t) => api.archiveThread(t.id).then(() => t.id))
      );
      const qaResults = await Promise.allSettled(
        finishedQas.map((j) => api.dismissQaUatJob(j.messageId).then(() => j.messageId))
      );

      if (activeProjectIdRef.current !== pid) return;

      const archivedIds = new Set<string>();
      let failedCount = 0;
      for (const r of subResults) {
        if (r.status === "fulfilled") archivedIds.add(r.value);
        else failedCount += 1;
      }
      const dismissedMsgIds = new Set<string>();
      for (const r of qaResults) {
        if (r.status === "fulfilled") dismissedMsgIds.add(r.value);
        else failedCount += 1;
      }

      if (archivedIds.size > 0) {
        setThreads((prev) => prev.filter((t) => !archivedIds.has(t.id)));
        if (activeThreadIdRef.current && archivedIds.has(activeThreadIdRef.current)) {
          const nextMain =
            threadsRef.current.find((t) => !t.isSubagent && !archivedIds.has(t.id)) ?? null;
          if (nextMain) {
            void handleSelectThreadRef.current(nextMain.id);
          } else {
            setActiveThreadId(null);
            activeThreadIdRef.current = null;
            setMessages([]);
          }
        }
        if (btwThreadIdRef.current && archivedIds.has(btwThreadIdRef.current)) {
          clearBtwDeltaBuffer();
          setBtwThreadId(null);
          btwThreadIdRef.current = null;
          setBtwMessages([]);
          setBtwQueuedCommands([]);
          setBtwPendingPermissions([]);
        }
      }
      if (dismissedMsgIds.size > 0) {
        setQaUatJobsByMessageId((prev) => {
          const next = { ...prev };
          for (const mid of dismissedMsgIds) delete next[mid];
          return next;
        });
        setInspectedQaMessageId((cur) => (cur && dismissedMsgIds.has(cur) ? null : cur));
      }
      const totalArchived = archivedIds.size + dismissedMsgIds.size;
      if (totalArchived > 0) {
        notify(
          failedCount > 0 ? "info" : "success",
          failedCount > 0
            ? `Cleaned up ${totalArchived} finished ${totalArchived === 1 ? "subagent" : "subagents"} (${failedCount} could not be archived).`
            : `Cleaned up ${totalArchived} finished ${totalArchived === 1 ? "subagent" : "subagents"}.`
        );
      } else if (failedCount > 0) {
        notify("error", "Could not archive finished subagents.");
      }
    },
    [projectQaJobs, clearBtwDeltaBuffer, notify]
  );

  const handleJumpToQaVideo = useCallback((job: QaUatJob) => {
    setActiveView("chat");
    setBtwSidebarOpen(false);
    if (window.innerWidth < 1024) {
      setRightSidebarOpen(false);
    }
    if (job.threadId !== activeThreadIdRef.current) {
      void handleSelectThreadRef.current(job.threadId).then(() => {
        setJumpToMessageRequest({ id: Date.now(), messageId: job.messageId });
      });
    } else {
      setJumpToMessageRequest({ id: Date.now(), messageId: job.messageId });
    }
  }, []);

  const handleRespondPermission = async (requestId: string, optionId: string | null) => {
    const tid = activeThreadIdRef.current;
    if (!tid) return;
    try {
      await api.respondPermission(tid, requestId, optionId);
      setPendingPermissions((prev) => prev.filter((p) => p.requestId !== requestId));
      pendingPermsByReqRef.current.delete(requestId);
      syncPendingPermissionThreads();
    } catch (err) {
      // Auto-dismiss expired/stale permission prompts so they never stick permanently
      setPendingPermissions((prev) => prev.filter((p) => p.requestId !== requestId));
      pendingPermsByReqRef.current.delete(requestId);
      syncPendingPermissionThreads();
      notify(
        "error",
        err instanceof Error ? err.message : "Permission request is no longer active."
      );
    }
  };

  const reloadExperts = async () => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    try {
      const list = await api.listProjectExperts(pid);
      if (activeProjectIdRef.current === pid) {
        setExperts(list);
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Could not refresh experts.");
    }
  };

  // Keep browser tab & macOS window title + Dock badge synced with active thread and attention count
  useEffect(() => {
    const unreadOrPerm =
      pendingPermissionThreadIds.size +
      threads.filter(
        (t) =>
          t.hasUnread &&
          !t.isSubagent &&
          t.id !== activeThreadId &&
          !pendingPermissionThreadIds.has(t.id)
      ).length;
    const prefix = unreadOrPerm > 0 ? `(${unreadOrPerm}) ` : "";
    const activeT = threads.find((t) => t.id === activeThreadId);
    const activeP = projects.find((p) => p.id === activeProjectId);
    if (activeT && activeP) {
      document.title = `${prefix}${activeT.title} · ${activeP.name} · SpruceFable`;
    } else if (activeP) {
      document.title = `${prefix}${activeP.name} · SpruceFable`;
    } else {
      document.title = `${prefix}SpruceFable`;
    }
    const bridge = (
      window as unknown as {
        webkit?: { messageHandlers?: { bldyWindow?: { postMessage: (msg: unknown) => void } } };
      }
    ).webkit?.messageHandlers?.bldyWindow;
    if (bridge) {
      try {
        bridge.postMessage({
          action: "badge",
          label: unreadOrPerm > 0 ? String(unreadOrPerm) : "",
          count: unreadOrPerm,
          attention: pendingPermissionThreadIds.size > 0,
        });
      } catch {
        // ignore if older Bldy.app binary
      }
    }
  }, [threads, projects, activeProjectId, activeThreadId, pendingPermissionThreadIds]);

  // Global desktop keyboard shortcuts (layout-independent e.code fallback for non-Latin keyboards)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      const modalOrSplashOpen = Boolean(
        confirmDialog ||
          lightboxImage ||
          commandPaletteOpen ||
          showAddProject ||
          editingFoldersProject ||
          showArchiveModal ||
          showAntigravityModal ||
          expertsModalOpen ||
          forumModalOpen ||
          handoffModalOpen ||
          rulesModalOpen ||
          automationEditor.open ||
          spawnSubagentModal.open ||
          showIntroSplash ||
          showOnboardingSetup
      );
      if (e.key === "Escape" && !e.defaultPrevented) {
        if (confirmDialog) {
          if (!confirmBusy) {
            confirmDialog.onCancel?.();
            setConfirmDialog(null);
          }
        } else if (commandPaletteOpen) setCommandPaletteOpen(false);
        else if (spawnSubagentModal.open)
          setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
        else if (automationEditor.open)
          setAutomationEditor((prev) => ({ ...prev, open: false }));
        else if (showAddProject || editingFoldersProject) {
          setShowAddProject(false);
          setEditingFoldersProject(null);
        } else if (showArchiveModal) setShowArchiveModal(false);
        else if (showAntigravityModal) {
          setShowAntigravityModal(false);
          setSettingsInitialTab(undefined);
          setSettingsInitialProviderId(undefined);
        } else if (expertsModalOpen) setExpertsModalOpen(false);
        else if (forumModalOpen) setForumModalOpen(false);
        else if (handoffModalOpen) setHandoffModalOpen(false);
        else if (rulesModalOpen) setRulesModalOpen(false);
        else if (btwSidebarOpen) setBtwSidebarOpen(false);
        else if (rightSidebarOpen && window.innerWidth < 1024) setRightSidebarOpen(false);
        return;
      }
      if (mod && !e.altKey && (e.key === "?" || (e.shiftKey && e.code === "Slash"))) {
        e.preventDefault();
        if (!confirmDialog && !showIntroSplash && !showOnboardingSetup && !lightboxImage && !handoffModalOpen) {
          setCommandPaletteOpen(false);
          setShowAddProject(false);
          setEditingFoldersProject(null);
          setShowArchiveModal(false);
          setExpertsModalOpen(false);
          setForumModalOpen(false);
          setRulesModalOpen(false);
          setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
          setAutomationEditor((prev) => ({ ...prev, open: false }));
          setSettingsInitialTab("shortcuts");
          setSettingsInitialProviderId(undefined);
          setShowAntigravityModal(true);
        }
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && (e.key === "," || e.code === "Comma")) {
        e.preventDefault();
        if (!confirmDialog && !showIntroSplash && !showOnboardingSetup && !lightboxImage && !handoffModalOpen) {
          if (showAntigravityModal) {
            setShowAntigravityModal(false);
            setSettingsInitialTab(undefined);
            setSettingsInitialProviderId(undefined);
          } else {
            setCommandPaletteOpen(false);
            setShowAddProject(false);
            setEditingFoldersProject(null);
            setShowArchiveModal(false);
            setExpertsModalOpen(false);
            setForumModalOpen(false);
            setRulesModalOpen(false);
            setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
            setAutomationEditor((prev) => ({ ...prev, open: false }));
            setShowAntigravityModal(true);
          }
        }
        return;
      }
      // Allow Cmd+Shift+E to toggle ExpertsDrawer BOTH open and closed without stacking
      if (mod && e.shiftKey && !e.altKey && (k === "e" || e.code === "KeyE")) {
        if (
          !confirmDialog &&
          !showIntroSplash &&
          !showOnboardingSetup &&
          !lightboxImage &&
          !handoffModalOpen &&
          activeProjectIdRef.current
        ) {
          e.preventDefault();
          if (expertsModalOpen) {
            // Let ExpertsDrawer's own unsaved-changes guard handle closing if it wants via Escape/close event
            window.dispatchEvent(new CustomEvent("bldy:request-close-experts"));
          } else {
            setCommandPaletteOpen(false);
            setShowAddProject(false);
            setEditingFoldersProject(null);
            setShowAntigravityModal(false);
            setShowArchiveModal(false);
            setForumModalOpen(false);
            setRulesModalOpen(false);
            setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
            setAutomationEditor((prev) => ({ ...prev, open: false }));
            setExpertsModalOpen(true);
          }
          return;
        }
      }
      // Allow Cmd+K to toggle Command Palette open or closed cleanly
      if (mod && !e.shiftKey && !e.altKey && (k === "k" || e.code === "KeyK")) {
        if (!confirmDialog && !showIntroSplash && !showOnboardingSetup && !lightboxImage && !handoffModalOpen) {
          e.preventDefault();
          if (commandPaletteOpen) {
            setCommandPaletteOpen(false);
          } else {
            setShowAddProject(false);
            setEditingFoldersProject(null);
            setShowAntigravityModal(false);
            setShowArchiveModal(false);
            setExpertsModalOpen(false);
            setForumModalOpen(false);
            setRulesModalOpen(false);
            setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
            setAutomationEditor((prev) => ({ ...prev, open: false }));
            setCommandPaletteOpen(true);
          }
          return;
        }
      }
      if (modalOrSplashOpen) return;
      if (mod && !e.shiftKey && !e.altKey && (k === "b" || e.code === "KeyB")) {
        e.preventDefault();
        setSidebarOpen((o) => !o);
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && (e.key === "/" || e.code === "Slash")) {
        if (activeProjectIdRef.current) {
          e.preventDefault();
          setActiveView("chat");
          handleToggleBtwSidebar();
        }
        return;
      }
      if (mod && e.shiftKey && !e.altKey && (k === "f" || e.code === "KeyF")) {
        e.preventDefault();
        setSidebarOpen(true);
        setSidebarFilterRequested((n) => n + 1);
        return;
      }
      if (mod && e.shiftKey && !e.altKey && (e.key === "]" || e.code === "BracketRight")) {
        e.preventDefault();
        if (btwSidebarOpen) {
          setBtwSidebarOpen(false);
          setRightSidebarOpen(true);
        } else {
          setRightSidebarOpen((o) => !o);
        }
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && (k === "n" || e.code === "KeyN")) {
        e.preventDefault();
        void handleCreateThread();
        return;
      }
      if (mod && e.shiftKey && !e.altKey && (k === "u" || e.code === "KeyU")) {
        e.preventDefault();
        setActiveView((v) => (v === "analytics" ? "chat" : "analytics"));
        return;
      }
      if (mod && e.shiftKey && !e.altKey && (k === "a" || e.code === "KeyA")) {
        e.preventDefault();
        setActiveView((v) => (v === "automations" ? "chat" : "automations"));
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        const visiblePopovers = document.querySelectorAll(
          '[role="listbox"], [role="menu"], [data-popover-open="true"]'
        );
        if (Array.from(visiblePopovers).some((el) => el.getClientRects().length > 0)) {
          return;
        }
        const activeEl = document.activeElement as HTMLElement | null;
        const inPopulatedInput =
          activeEl &&
          ((activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA")
            ? Boolean((activeEl as HTMLInputElement).value?.trim())
            : activeEl.isContentEditable);
        if (!inPopulatedInput && activeProjectIdRef.current) {
          const base = threadsRef.current.filter((t) => !t.isSubagent && !t.archivedAt);
          const pinnedList = base.filter((t) => t.pinned);
          const unpinned = base.filter((t) => !t.pinned);
          const sectionNames = Array.from(
            new Set(unpinned.map((t) => t.section?.trim()).filter((s): s is string => Boolean(s)))
          ).sort((a, b) => a.localeCompare(b));
          const sectioned = sectionNames.flatMap((sec) =>
            unpinned.filter((t) => t.section?.trim() === sec)
          );
          const unsectioned = unpinned.filter((t) => !t.section?.trim());
          const cycleable = [...pinnedList, ...sectioned, ...unsectioned];
          if (cycleable.length > 1) {
            e.preventDefault();
            const curIdx = cycleable.findIndex((t) => t.id === activeThreadIdRef.current);
            const delta = e.key === "ArrowDown" ? 1 : -1;
            const nextIdx =
              curIdx === -1
                ? delta > 0
                  ? 0
                  : cycleable.length - 1
                : (curIdx + delta + cycleable.length) % cycleable.length;
            void handleSelectThreadRef.current(cycleable[nextIdx].id);
            return;
          }
        }
      }
      if (e.ctrlKey && !e.metaKey && e.code === "Backquote") {
        e.preventDefault();
        openRightSidebarTab("terminal", true);
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    const onOpenShortcuts = () => {
      if (!confirmDialog && !showIntroSplash && !lightboxImage && !handoffModalOpen) {
        setCommandPaletteOpen(false);
        setShowAddProject(false);
        setEditingFoldersProject(null);
        setShowArchiveModal(false);
        setExpertsModalOpen(false);
        setForumModalOpen(false);
        setRulesModalOpen(false);
        setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
        setAutomationEditor((prev) => ({ ...prev, open: false }));
        setSettingsInitialTab("shortcuts");
        setSettingsInitialProviderId(undefined);
        setShowAntigravityModal(true);
      }
    };
    const onNativeOpenSettings = () => {
      if (!confirmDialog && !showIntroSplash && !lightboxImage && !handoffModalOpen) {
        setShowAntigravityModal((o) => {
          if (!o) {
            setCommandPaletteOpen(false);
            setShowAddProject(false);
            setEditingFoldersProject(null);
            setShowArchiveModal(false);
            setExpertsModalOpen(false);
            setForumModalOpen(false);
            setRulesModalOpen(false);
            setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
            setAutomationEditor((prev) => ({ ...prev, open: false }));
          }
          return !o;
        });
      }
    };
    const onNativeNewThread = () => {
      if (
        !confirmDialog &&
        !showIntroSplash &&
        !showOnboardingSetup &&
        !lightboxImage &&
        !handoffModalOpen &&
        !showAddProject &&
        !editingFoldersProject &&
        !showArchiveModal &&
        !showAntigravityModal &&
        !expertsModalOpen &&
        !forumModalOpen &&
        !rulesModalOpen &&
        !automationEditor.open &&
        !spawnSubagentModal.open &&
        !commandPaletteOpen
      ) {
        void handleCreateThread();
      }
    };
    const onNativeCommandPalette = () => {
      if (!confirmDialog && !showIntroSplash && !lightboxImage && !handoffModalOpen) {
        setCommandPaletteOpen((o) => {
          if (!o) {
            setShowAddProject(false);
            setEditingFoldersProject(null);
            setShowAntigravityModal(false);
            setShowArchiveModal(false);
            setExpertsModalOpen(false);
            setForumModalOpen(false);
            setRulesModalOpen(false);
            setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
            setAutomationEditor((prev) => ({ ...prev, open: false }));
          }
          return !o;
        });
      }
    };
    const onNativeOpenThread = (evt: Event) => {
      const detail = (evt as CustomEvent<{ projectId?: string; threadId?: string }>).detail;
      const tid = detail?.threadId?.trim();
      const projId = detail?.projectId?.trim();
      if (!tid) return;
      setCommandPaletteOpen(false);
      setShowAddProject(false);
      setEditingFoldersProject(null);
      setShowArchiveModal(false);
      setShowAntigravityModal(false);
      setExpertsModalOpen(false);
      setForumModalOpen(false);
      setRulesModalOpen(false);
      setSpawnSubagentModal((prev) => ({ ...prev, open: false }));
      setAutomationEditor((prev) => ({ ...prev, open: false }));
      setActiveView("chat");
      if (projId && projId !== activeProjectIdRef.current) {
        setActiveProjectId(projId);
        activeProjectIdRef.current = projId;
        void loadProjectContext(projId, tid);
      } else {
        void handleSelectThreadRef.current(tid);
      }
    };
    const onNativeOpenAnalytics = () => {
      setCommandPaletteOpen(false);
      setShowAntigravityModal(false);
      setActiveView("analytics");
    };
    const onNativeOpenAutomations = () => {
      setCommandPaletteOpen(false);
      setShowAntigravityModal(false);
      setActiveView("automations");
    };
    window.addEventListener("bldy:open-settings", onNativeOpenSettings);
    window.addEventListener("bldy:open-shortcuts", onOpenShortcuts);
    window.addEventListener("bldy:new-thread", onNativeNewThread);
    window.addEventListener("bldy:command-palette", onNativeCommandPalette);
    window.addEventListener("bldy:open-thread", onNativeOpenThread);
    window.addEventListener("bldy:open-analytics", onNativeOpenAnalytics);
    window.addEventListener("bldy:open-automations", onNativeOpenAutomations);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("bldy:open-settings", onNativeOpenSettings);
      window.removeEventListener("bldy:open-shortcuts", onOpenShortcuts);
      window.removeEventListener("bldy:new-thread", onNativeNewThread);
      window.removeEventListener("bldy:command-palette", onNativeCommandPalette);
      window.removeEventListener("bldy:open-thread", onNativeOpenThread);
      window.removeEventListener("bldy:open-analytics", onNativeOpenAnalytics);
      window.removeEventListener("bldy:open-automations", onNativeOpenAutomations);
    };
  }, [confirmDialog, confirmBusy, lightboxImage, commandPaletteOpen, showAddProject, editingFoldersProject, showArchiveModal, showAntigravityModal, expertsModalOpen, forumModalOpen, handoffModalOpen, rulesModalOpen, automationEditor.open, spawnSubagentModal.open, btwSidebarOpen, showIntroSplash, showOnboardingSetup, rightSidebarOpen, openRightSidebarTab, handleCreateThread, handleToggleBtwSidebar]);

  const runningAutomationsCount = useMemo(
    () =>
      automationRuns.filter((r) => r.status === "running" || r.status === "queued").length,
    [automationRuns]
  );

  const openAutomationEditor = useCallback(
    (opts: {
      launchMode: "schedule" | "background";
      editingTask?: AutomationTask | null;
      prefill?: AutomationDraftPrefill | null;
      projectId?: string | null;
    }) => {
      setCommandPaletteOpen(false);
      setShowAddProject(false);
      setEditingFoldersProject(null);
      setShowArchiveModal(false);
      setShowAntigravityModal(false);
      setExpertsModalOpen(false);
      setForumModalOpen(false);
      setHandoffModalOpen(false);
      setAutomationEditor({
        open: true,
        launchMode: opts.launchMode,
        editingTask: opts.editingTask ?? null,
        prefill: opts.prefill ?? null,
        projectId: opts.projectId ?? activeProjectIdRef.current,
      });
    },
    []
  );

  const handleLaunchBackgroundPrompt = useCallback(
    async (promptText: string) => {
      const pid = activeProjectIdRef.current;
      if (!pid) {
        notify("error", "Add a project first before running a background task.");
        return;
      }
      try {
        const run = await api.launchBackgroundTask({
          projectId: pid,
          kind: "agent",
          prompt: promptText,
          providerId: composerProvider.id,
          model: composerProvider.model,
          thoughtLevel: composerProvider.thoughtLevel,
          mode: activeThread?.mode ?? composerPrefs.mode,
          consultationDepth: activeThread?.consultationDepth ?? composerPrefs.consultationDepth,
        });
        notify("info", `Started background task: ${run.taskName}`, {
          label: "View",
          onClick: () => setActiveView("automations"),
        });
      } catch (err) {
        notify(
          "error",
          err instanceof Error ? err.message : "Could not launch background task."
        );
      }
    },
    [activeThread, composerPrefs, composerProvider, notify]
  );

  const forumByThread = useMemo(() => {
    const map: Record<string, { count: number; running: boolean; aligned: boolean }> = {};
    for (const topic of forumTopics) {
      if (!topic.sourceThreadId) continue;
      const cur = map[topic.sourceThreadId] ?? { count: 0, running: false, aligned: false };
      cur.count += 1;
      if (topic.isRunning) cur.running = true;
      if (topic.status === "aligned") cur.aligned = true;
      map[topic.sourceThreadId] = cur;
    }
    return map;
  }, [forumTopics]);

  const focusComposer = () => {
    setActiveView("chat");
    setComposerFocusToken((n) => n + 1);
  };

  const activeTaskForumMeta = activeThreadId ? forumByThread[activeThreadId] : undefined;

  const loadingChat = chatLoad?.project === activeProjectId && chatLoad.thread === activeThreadId ? chatLoad : null;
  const blocked = Boolean(workspaceError || loadingChat || (!bootstrapped && !projects.length));

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink)]">
      {restoreRequest && (
        <RestoreDialog
          request={restoreRequest}
          onClose={selection => {
            setRestoreRequest(null);
            restoreRequest.choose?.(selection);
          }}
          onUndo={() => {
            setRestoreRequest(null);
            setAnalyticsRefreshToken(n => n + 1);
            notify("success", "Recovered the selected files. Backup saved in Restore history.");
          }}
        />
      )}
      {activeProject && activeView === "chat" && !blocked && (
        <button type="button" tabIndex={0} onClick={focusComposer} data-no-window-drag
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-1/2 focus:-translate-x-1/2 focus:z-50 focus:rounded-lg focus:bg-[var(--bg-elevated)] focus:px-4 focus:py-2 focus:text-sm">
          Skip to composer
        </button>
      )}
      <SidebarSize open={sidebarOpen} panel={activeView !== "chat" ? null : btwSidebarOpen ? "btw" : rightSidebarOpen ? "inspector" : null}>
      <div className="flex-1 min-h-0 w-full flex overflow-hidden">
        <Sidebar
          grouped={groupedSidebar}
          open={sidebarOpen}
          projectLoadError={Boolean(workspaceError)}
          bootstrapped={bootstrapped}
          projects={projects}
          activeProjectId={activeProjectId}
          activeView={activeView}
          onOpenSpruce={() => setActiveView("spruce")}
          onBackToProjects={() => setActiveView("chat")}
          spruceNav={setSpruceNav}
          sidebarRevision={sidebarRevision}
          onSelectGrouped={(pid, tid) => {
            setActiveView("chat");
            if (pid !== activeProjectIdRef.current) {
              threadLoadGenRef.current += 1;
              void loadProjectContext(pid, tid, true);
            } else if (tid === null) {
              void handleCreateThread();
            } else if (tid) {
              void handleSelectThread(tid);
            }
          }}
          forumSidebarActive={forumModalOpen}
          threads={threads}
          activeThreadId={activeThreadId}
          pendingPermissionThreadIds={pendingPermissionThreadIds}
          qaRecordingThreadIds={
            new Set(
              Object.values(qaUatJobsByMessageId)
                .filter((j) => j.status === "running")
                .map((j) => j.threadId)
            )
          }
          forumByThread={forumByThread}
          expertCount={experts.length}
          archiveCount={archiveCount}
          runningAutomationsCount={runningAutomationsCount}
          providerStatus={providerStatus}
          providersList={providersList}
          searchInputRef={sidebarSearchRef}
          filterRevealToken={sidebarFilterRequested}
          onCollapse={() => setSidebarOpen(false)}
          onSelectProject={(id) => { setActiveView("chat"); void handleSelectProject(id); }}
          onOpenAddProject={() => {
            setEditingFoldersProject(null);
            setShowAddProject(true);
          }}
          onManageProjectFolders={(p) => {
            setShowAddProject(false);
            setEditingFoldersProject(p);
          }}
          onDeleteProject={handleRequestDeleteProject}
          onSelectThread={(id) => void handleSelectThread(id)}
          onOpenThreadForum={(id) => void handleSelectThread(id, true)}
          onCreateThread={() => void handleCreateThread()}
          onCreateWorktreeThread={() => void handleStartWorktreeThread()}
          onRenameThread={handleRenameThread}
          onTogglePinThread={handleTogglePinThread}
          onToggleUnreadThread={handleToggleUnreadThread}
          onMoveThreadToProject={handleMoveThreadToProject}
          onMoveThreadToSection={handleMoveThreadToSection}
          onForkThread={handleForkWholeThread}
          onStartHandoverThread={handleStartHandoverThread}
          onOpenSpawnSubagent={(parent) =>
            setSpawnSubagentModal({
              open: true,
              parentThreadId: parent?.id ?? activeThreadIdRef.current,
              parentThreadTitle: parent?.title ?? activeThread?.title ?? null,
              initialPrompt: "",
            })
          }
          onToggleMuteThread={handleToggleMuteThread}
          onDeleteThread={handleRequestDeleteThread}
          onPermanentDeleteThread={handleRequestPermanentDeleteThread}
          onNotify={notify}
          onSearchWorkspace={(query) => {
            setPaletteSearch(query);
            setCommandPaletteOpen(true);
          }}
          onOpenArchiveModal={() => setShowArchiveModal(true)}
          onOpenAutomations={() =>
            setActiveView((v) => (v === "automations" ? "chat" : "automations"))
          }
          onOpenAnalytics={() =>
            setActiveView((v) => (v === "analytics" ? "chat" : "analytics"))
          }
          onOpenAntigravityModal={() => {
            setSettingsInitialTab(undefined);
            setSettingsInitialProviderId(undefined);
            setShowAntigravityModal(true);
          }}
          onOpenProviderModal={(providerId) => {
            setSettingsInitialTab("connection");
            setSettingsInitialProviderId(providerId);
            setShowAntigravityModal(true);
          }}
          onReplayIntro={() => {
            setIntroFreezeMs(null);
            setShowIntroSplash(true);
          }}
          onOpenExpertsDrawer={() => setExpertsModalOpen(true)}
        />

        {activeView === "spruce" && (
          <Spruce
            providers={Object.values(providersById)}
            nav={sidebarOpen ? spruceNav : null}
            expand={() => setSidebarOpen(true)}
          />
        )}
        {activeView === "analytics" && (
          <AnalyticsCanvas
            sidebarOpen={sidebarOpen}
            onExpandSidebar={() => setSidebarOpen(true)}
            onBackToChat={() => setActiveView("chat")}
            providersList={providersList}
            experts={experts}
            refreshToken={analyticsRefreshToken}
            onRefreshProviders={async () => {
              try {
                const overview = await api.listProviders(true);
                const next: Record<string, ProviderStatus> = {};
                for (const p of overview.providers) next[p.providerId] = p;
                setProvidersById(next);
                setActiveProviderId(overview.activeProviderId);
              } catch {
                // ignore provider refresh error
              }
            }}
            onOpenThread={(projId, tid) => {
              setActiveView("chat");
              if (projId !== activeProjectIdRef.current) {
                setActiveProjectId(projId);
                activeProjectIdRef.current = projId;
                void loadProjectContext(projId, tid);
              } else {
                void handleSelectThread(tid);
              }
            }}
            onOpenArchivedThread={(tid) => {
              setArchivePreviewThreadId(tid);
              setShowArchiveModal(true);
            }}
            onOpenProviderSettings={(providerId) => {
              setSettingsInitialTab("connection");
              setSettingsInitialProviderId(providerId);
              setShowAntigravityModal(true);
            }}
            onNotify={notify}
          />
        )}

        {activeView === "automations" && (
          <AutomationsCanvas
            sidebarOpen={sidebarOpen}
            onExpandSidebar={() => setSidebarOpen(true)}
            onBackToChat={() => setActiveView("chat")}
            projects={projects}
            activeProjectId={activeProjectId}
            providersList={providersList}
            tasks={automationTasks}
            runs={automationRuns}
            terminalEntriesByProject={terminalEntriesByProject}
            loading={automationsLoading}
            focusTab={automationsFocus.tab}
            focusRunId={automationsFocus.runId}
            focusToken={automationsFocus.token}
            onRefresh={refreshAutomations}
            onOpenEditor={openAutomationEditor}
            onOpenThread={(projId, tid) => {
              setActiveView("chat");
              if (projId !== activeProjectIdRef.current) {
                setActiveProjectId(projId);
                activeProjectIdRef.current = projId;
                void loadProjectContext(projId, tid);
              } else {
                void handleSelectThread(tid);
              }
            }}
            onRequestConfirm={(req) => setConfirmDialog(req)}
            onNotify={notify}
          />
        )}

        {/* Keep ChatCanvas mounted while viewing Analytics or Automations so drafts, staged uploads, and active voice clips are never lost */}
        <div
          ref={chatHostRef}
          className={activeView === "chat" ? "flex-1 min-w-0 h-full flex" : "hidden"}
        >
          {blocked && (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] text-[var(--ink-secondary)] text-[13px]">
              {workspaceError || loadingChat?.error ? (
                <div role="alert" className="text-center max-w-md p-5">
                  <strong>{workspaceError ? "Couldn’t load projects" : loadingChat?.thread ? "Couldn’t open this conversation" : "Couldn’t load this project"}</strong>
                  <p className="my-3 break-words">{workspaceError || loadingChat?.error}</p>
                  <button className="modal-button primary" onClick={() => {
                    if (workspaceError) retryStartup(n => n + 1);
                    else if (loadingChat?.thread) void handleSelectThread(loadingChat.thread);
                    else if (activeProjectId) void loadProjectContext(activeProjectId);
                  }}>Retry</button>
                </div>
              ) : <span role="status">{loadingChat?.thread ? "Loading conversation…" : "Loading workspace…"}</span>}
            </div>
          )}
          <div className={blocked ? "hidden" : "contents"} inert={blocked}>
          <ChatCanvas
            showReplyUsage={showReplyUsage}
            sidebarOpen={sidebarOpen}
            onExpandSidebar={() => setSidebarOpen(true)}
            project={activeProject}
            projects={projects}
            onSelectDraftProject={(id) => void handleSelectProject(id, null)}
            thread={activeThread}
            availableSections={availableSections}
            onTogglePinThread={handleTogglePinThread}
            onRenameThread={handleRenameThread}
            onToggleUnreadThread={handleToggleUnreadThread}
            onToggleMuteThread={handleToggleMuteThread}
            onSynthesizeSubagent={handleSynthesizeSubagent}
            pendingTurn={pendingTurn && pendingTurn.project === activeProjectId &&
              pendingTurn.thread === activeThreadId && !queuedCommands.some(q => q.id === pendingTurn.id)
              ? pendingTurn : null}
            onLoadHistory={loadEarlierMessages}
            jumpToMessageRequest={jumpToMessageRequest}
            onMoveThreadToProject={handleMoveThreadToProject}
            onMoveThreadToSection={handleMoveThreadToSection}
            onForkThread={handleForkWholeThread}
            onStartHandoverThread={handleStartHandoverThread}
            onOpenSpawnSubagent={(prefillPrompt) =>
              setSpawnSubagentModal({
                open: true,
                parentThreadId: activeThreadIdRef.current,
                parentThreadTitle: activeThread?.title ?? null,
                initialPrompt: prefillPrompt ?? "",
              })
            }
            onQuickSpawnSubagent={handleQuickSpawnSubagent}
            onRunBtw={handleRunBtwCommand}
            btwOpen={btwSidebarOpen}
            btwRunning={anyBtwRunning}
            btwCount={btwThreads.length}
            onToggleBtwSidebar={handleToggleBtwSidebar}
            parentThread={activeParentThread}
            onSelectThread={(tid) => void handleSelectThread(tid)}
            onArchiveThread={handleRequestDeleteThread}
            onPermanentDeleteThread={handleRequestPermanentDeleteThread}
            draftPrefs={composerPrefs}
            enterToSend={enterToSend}
            messages={messages}
            queuedCommands={queuedCommands}
            experts={experts}
            pendingPermissions={pendingPermissions}
            providerStatus={providerStatus}
            providersList={providersList}
            activeProviderId={activeProviderId}
            voiceStatus={voiceStatus}
            livePhase={activeThreadId ? livePhaseByThread[activeThreadId] ?? null : null}
            loop={loops.find(loop => loop.threadId === activeThreadId)}
            onStopLoop={async loop => {
              await api.stopLoop(loop.threadId, loop.id);
              setLoops(current => current.filter(item => item.id !== loop.id));
            }}
            livePlansByMessageId={livePlansByMessageId}
            onThreadPlanAction={
              activeThreadId
                ? (payload) => handleThreadPlanAction(activeThreadId, payload)
                : undefined
            }
            qaUatJobsByMessageId={qaUatJobsByMessageId}
            runningServers={runningServers}
            onOpenServerInChrome={handleOpenServerInChrome}
            onStopRunningServer={handleStopRunningServer}
            onStartBackgroundQaUat={handleStartBackgroundQaUat}
            onInspectQaUatJob={handleInspectQaUatJob}
            onCancelQaUatJob={handleCancelQaUatJob}
            onDismissQaUatJob={handleDismissQaUatJob}
            rightSidebarOpen={rightSidebarOpen && !btwSidebarOpen}
            rightSidebarRunning={Boolean(
              (activeProjectId &&
                (terminalEntriesByProject[activeProjectId] ?? []).some((e) => e.running)) ||
                threads.some((t) => t.isSubagent && t.isRunning) ||
                projectQaJobs.some((j) => j.status === "running")
            )}
            onToggleRightSidebar={() => {
              if (btwSidebarOpen) {
                setBtwSidebarOpen(false);
                setRightSidebarOpen(true);
              } else {
                setRightSidebarOpen((o) => !o);
              }
            }}
            onOpenInspectorTab={(tab) => openRightSidebarTab(tab, tab === "terminal")}
            onNewThread={() => void handleCreateThread()}
            composerFocusToken={composerFocusToken}
            injectedDraft={composerDraftInjection}
            onOpenAddProject={() => {
              setEditingFoldersProject(null);
              setShowAddProject(true);
            }}
            onOpenAntigravityModal={openComposerProviderSettings}
            onSendMessage={handleSendMessage}
            terminalEntries={
              activeProjectId ? terminalEntriesByProject[activeProjectId] ?? [] : []
            }
            onStartTerminalRun={(runId, command) => {
              if (!activeProjectId) return;
              setTerminalEntriesByProject((prev) => ({
                ...prev,
                [activeProjectId]: upsertTerminalRun(prev[activeProjectId] ?? [], runId, command),
              }));
            }}
            onSubmitQueuedNow={handleSubmitQueuedNow}
            onEditQueuedCommand={handleEditQueuedCommand}
            onDeleteQueuedCommand={handleDeleteQueuedCommand}
            onRetryThread={() => void handleRetryThread()}
            onRewindMessage={handleRewindMessage}
            onRecoverWorktree={handleRecoverWorktree}
            onForkFromMessage={(msgId) => void handleForkFromMessage(msgId)}
            onStopThread={() => void handleStopThread()}
            onRespondPermission={handleRespondPermission}
            onUpdateThreadPrefs={(patch) => handleUpdateThreadPrefs(patch)}
            onNotify={notify}
            onOpenHandoffModal={handleOpenHandoffModal}
            onOpenRulesModal={handleOpenRulesModal}
            onInitProjectRules={handleInitProjectRules}
            onCompactThread={handleCompactThread}
            contextSettings={contextSettings}
            onUpdateContextSettings={handleUpdateContextSettings}
            onOpenGeneralSettings={() => {
              setSettingsInitialTab("general");
              setSettingsInitialProviderId(undefined);
              setShowAntigravityModal(true);
            }}
            onExportThread={handleExportThread}
            onStartWorktreeThread={handleStartWorktreeThread}
            onAttachThreadWorktree={handleAttachThreadWorktree}
            onMergeThreadWorktree={handleMergeThreadWorktree}
            onRemoveThreadWorktree={handleRemoveThreadWorktree}
            onOpenAutomations={() => setActiveView("automations")}
            onOpenAutomationEditor={(launchMode, promptPrefill) =>
              openAutomationEditor({
                launchMode,
                prefill: promptPrefill ? { prompt: promptPrefill } : null,
              })
            }
            onLaunchBackgroundPrompt={handleLaunchBackgroundPrompt}
            onOpenMcpSettings={() => {
              setSettingsInitialTab("mcp");
              setSettingsInitialProviderId(undefined);
              setShowAntigravityModal(true);
            }}
            taskForumCount={activeTaskForumMeta?.count ?? 0}
            taskForumRunning={Boolean(activeTaskForumMeta?.running)}
            onOpenForumTopic={(topicId) => void handleOpenForumTopic(topicId)}
            onDiscussInForum={(objective, slugs) => void handleDiscussInForum(objective, slugs)}
            onOpenImageLightbox={setLightboxImage}
            onRequestConfirm={(req) => setConfirmDialog(req)}
          />
          </div>
        </div>

        {activeView === "chat" && btwSidebarOpen && (() => {
          const btwProvider = activeBtwThread
            ? resolveComposerProvider(activeBtwThread, activeProviderId, providersList, activeProject?.allowedProviderIds)
            : composerProvider;
          return (
          <BtwSidebar
            open={btwSidebarOpen}
            enterToSend={enterToSend}
            project={activeProject}
            parentThread={activeThread}
            thread={activeBtwThread}
            btwThreads={btwThreads}
            messages={btwMessages}
            queuedCommands={btwQueuedCommands}
            pendingPermissions={btwPendingPermissions}
            pendingPermissionThreadIds={pendingPermissionThreadIds}
            experts={experts}
            livePhase={btwThreadId ? livePhaseByThread[btwThreadId] ?? null : null}
            launching={btwLaunching}
            focusToken={btwFocusToken}
            providerLabel={btwProvider.name}
            modelLabel={btwProvider.modelName}
            onClose={() => {
              setBtwSidebarOpen(false);
              setComposerFocusToken((n) => n + 1);
            }}
            onSelectBtwThread={(tid) => void handleSelectBtwThread(tid)}
            onStartNewBtwDraft={handleStartNewBtwDraft}
            onSendBtwPrompt={handleSendBtwPrompt}
            onDeleteBtwQueuedCommand={handleDeleteBtwQueuedCommand}
            onUpdateBtwMode={handleUpdateBtwMode}
            onDeleteBtwThread={handleDeleteBtwThread}
            onStopBtwThread={() => {
              if (btwThreadIdRef.current) {
                return handleStopThreadById(btwThreadIdRef.current);
              }
            }}
            onRetryBtwThread={handleRetryBtwThread}
            onRespondPermission={handleRespondBtwPermission}
            onOpenAsMainThread={(tid) => {
              setBtwSidebarOpen(false);
              clearBtwDeltaBuffer();
              setBtwThreadId(null);
              btwThreadIdRef.current = null;
              setBtwMessages([]);
              setBtwQueuedCommands([]);
              setBtwPendingPermissions([]);
              setActiveView("chat");
              void handleSelectThread(tid);
            }}
            onSendToMainChat={(text) => {
              setActiveView("chat");
              setComposerDraftInjection({ id: Date.now(), text, append: true });
            }}
            onOpenImageLightbox={(target) => setLightboxImage(target)}
            onNotify={notify}
          />
          );
        })()}

        {activeView === "chat" && (
          <div className={btwSidebarOpen ? "hidden" : "contents"}>
          <RightSidebar
            onOpenMessage={messageId => {
              if (window.innerWidth < 1024) setRightSidebarOpen(false);
              setJumpToMessageRequest({ id: Date.now(), messageId });
            }}
            open={rightSidebarOpen}
            activeTab={rightSidebarTab}
            showTerminalTab={showTerminalTab}
            onRevealTerminalTab={() => setShowTerminalTab(true)}
            onSelectTab={setRightSidebarTab}
            onClose={() => setRightSidebarOpen(false)}
            project={activeProject}
            thread={activeThread}
            experts={experts}
            messages={messages}
            livePhase={activeThreadId ? livePhaseByThread[activeThreadId] ?? null : null}
            inspectedQaJob={inspectedQaJob}
            onCloseInspectedQaJob={() => setInspectedQaMessageId(null)}
            inspectedSubagent={inspectedSubagent}
            onCloseInspectedSubagent={() => setInspectedSubagentId(null)}
            subagentThreads={threads.filter((t) => Boolean(t.isSubagent))}
            projectQaJobs={projectQaJobs}
            toolSubagents={activeToolSubagents}
            pendingPermissionThreadIds={pendingPermissionThreadIds}
            onOpenSpawnSubagent={() =>
              setSpawnSubagentModal({
                open: true,
                parentThreadId: activeThreadIdRef.current,
                parentThreadTitle: activeThread?.title ?? null,
                initialPrompt: "",
              })
            }
            onStopThreadById={handleStopThreadById}
            onArchiveThread={handleRequestDeleteThread}
            onArchiveFinishedSubagents={handleArchiveFinishedSubagents}
            onSynthesizeSubagent={handleSynthesizeSubagent}
            onSynthesizeAllSubagents={handleSynthesizeAllSubagents}
            onSynthesizeToolSubagent={handleSynthesizeToolSubagent}
            onJumpToQaVideo={handleJumpToQaVideo}
            onInspectQaJob={(job) => {
              setBtwSidebarOpen(false);
              setInspectedSubagentId(null);
              setInspectedQaMessageId(job.messageId);
              setRightSidebarTab("subagents");
              setRightSidebarOpen(true);
              if (job.threadId !== activeThreadIdRef.current) {
                setActiveView("chat");
                void handleSelectThread(job.threadId).then(() => {
                  setInspectedQaMessageId(job.messageId);
                });
              }
            }}
            onInspectToolSubagent={handleInspectToolSubagent}
            onCancelQaUatJob={handleCancelQaUatJob}
            onDismissQaUatJob={handleDismissQaUatJob}
            onRetryQaUatJob={(messageId) =>
              handleStartBackgroundQaUat(messageId, inspectedQaJob?.threadId ?? null)
            }
            pendingPermissionsCount={pendingPermissions.length}
            providerLabel={composerProvider.name}
            providerIssue={composerProvider.issue}
            modelLabel={composerProvider.modelName}
            activeProviderId={composerProvider.id}
            activeModelValue={composerProvider.model}
            handoff={activeProjectId ? handoffByProject[activeProjectId] ?? null : null}
            onHandoffChange={handleHandoffChange}
            onOpenHandoffModal={handleOpenHandoffModal}
            onOpenRulesModal={handleOpenRulesModal}
            onStartHandoverThread={handleStartHandoverThread}
            filesRefreshSignal={analyticsRefreshToken}
            runningServers={runningServers}
            refreshingServers={refreshingServers}
            onRefreshRunningServers={handleRefreshRunningServers}
            onStopRunningServer={handleStopRunningServer}
            onOpenServerInChrome={handleOpenServerInChrome}
            terminalEntries={
              activeProjectId ? terminalEntriesByProject[activeProjectId] ?? [] : []
            }
            onOpenSourceThread={(threadId) => {
              const targetThread = threadsRef.current.find((t) => t.id === threadId);
              setActiveView("chat");
              if (targetThread?.subagentRole === "BTW") {
                void handleSelectBtwThread(threadId);
                return;
              }
              void handleSelectThread(threadId);
            }}
            onOpenExpertsModal={() => setExpertsModalOpen(true)}
            onStartTerminalRun={(runId, command) => {
              if (!activeProjectId) return;
              setTerminalEntriesByProject((prev) => ({
                ...prev,
                [activeProjectId]: upsertTerminalRun(prev[activeProjectId] ?? [], runId, command),
              }));
            }}
            onClearTerminal={() => {
              if (!activeProjectId) return;
              setTerminalEntriesByProject((prev) => ({
                ...prev,
                [activeProjectId]: (prev[activeProjectId] ?? []).filter((e) => e.running),
              }));
            }}
            onDraftPromptToChat={(text) => {
              setActiveView("chat");
              setComposerDraftInjection({ id: Date.now(), text, append: false });
            }}
            onSendOutputToChat={(text) => {
              setActiveView("chat");
              setComposerDraftInjection({ id: Date.now(), text, append: true });
            }}
            onOpenImageLightbox={(target) => setLightboxImage(target)}
          />
          </div>
        )}
      </div>
      </SidebarSize>

      <ForumModal
        open={forumModalOpen}
        project={activeProject}
        thread={activeThread}
        experts={experts}
        topics={forumTopics}
        activeTopicId={activeForumTopicId}
        posts={forumPosts}
        livePhase={activeForumTopicId ? liveForumPhaseByTopic[activeForumTopicId] ?? null : null}
        onClose={() => setForumModalOpen(false)}
        onSelectTopic={(id) => void handleSelectForumTopic(id)}
        onCreateTopic={handleCreateForumTopic}
        onPostReply={handlePostForumReply}
        onContinueTopic={handleContinueForumTopic}
        onStopTopic={handleStopForumTopic}
        onTogglePinTopic={handleTogglePinForumTopic}
        onRenameTopic={handleRenameForumTopic}
        onRequestDeleteTopic={handleRequestDeleteForumTopic}
        onOpenSourceThread={(threadId) => {
          setActiveView("chat");
          void handleSelectThread(threadId);
        }}
        onOpenExpertsDrawer={() => setExpertsModalOpen(true)}
        onSendForumToChat={(promptText) => {
          const activeTopicObj = forumTopics.find((t) => t.id === activeForumTopicId) ?? null;
          const targetTid = activeTopicObj?.sourceThreadId;
          void (async () => {
            if (targetTid && targetTid !== activeThreadIdRef.current) {
              await handleSelectThread(targetTid);
            } else {
              setActiveView("chat");
            }
            const targetThread =
              threads.find((t) => t.id === (targetTid ?? activeThreadIdRef.current)) ?? activeThread;
            const destination = resolveComposerProvider(targetThread ?? composerPrefs, activeProviderId, providersList, activeProject?.allowedProviderIds);
            if (destination.issue) throw new Error(`${destination.name} · ${destination.issue}. Choose a connected model.`);
            await handleSendMessage({
              content: promptText,
              attachments: [],
              providerId: destination.id,
              model: destination.model,
              thoughtLevel: destination.thoughtLevel,
              mode: targetThread?.mode ?? composerPrefs.mode,
              consultationDepth: targetThread?.consultationDepth ?? composerPrefs.consultationDepth,
              expertsOnly: targetThread?.expertsOnly ?? composerPrefs.expertsOnly,
            });
          })().catch((err) =>
            notify("error", err instanceof Error ? err.message : "Could not send to chat.")
          );
        }}
      />

      <DeferredExpertsDrawer
        open={expertsModalOpen}
        project={activeProject}
        experts={experts}
        starters={starters}
        buildProgress={buildProgress}
        models={providerStatus?.models}
        thoughtLevels={providerStatus?.thoughtLevels}
        onClose={() => setExpertsModalOpen(false)}
        onExpertsChanged={() => void reloadExperts()}
        onToggleStoreInRepo={handleToggleStoreExpertsInRepo}
        onRequestConfirm={(req) => setConfirmDialog(req)}
      />

      <DeferredArchiveModal
        open={showArchiveModal}
        initialPreviewThreadId={archivePreviewThreadId}
        onClose={() => {
          setShowArchiveModal(false);
          setArchivePreviewThreadId(null);
        }}
        onRestoredProject={handleRestoredProjectFromArchive}
        onRestoredThread={handleRestoredThreadFromArchive}
        onRequestConfirm={(req) => setConfirmDialog(req)}
        onNotify={notify}
      />

      <DeferredSpawnSubagentModal
        open={spawnSubagentModal.open}
        project={activeProject}
        experts={experts}
        providersList={providersList}
        activeProviderId={composerProvider.id}
        activeModel={composerProvider.model}
        parentThreadRunning={Boolean(activeThread?.isRunning)}
        parentThreadTitle={spawnSubagentModal.parentThreadTitle}
        initialPrompt={spawnSubagentModal.initialPrompt}
        onClose={() =>
          setSpawnSubagentModal((prev) => ({ ...prev, open: false, initialPrompt: "" }))
        }
        onLaunch={(p) =>
          handleLaunchSubagent({
            ...p,
            parentThreadId: spawnSubagentModal.parentThreadId,
          })
        }
      />

      <DeferredAddProjectModal
        open={showAddProject || Boolean(editingFoldersProject)}
        editingProject={editingFoldersProject}
        onClose={() => {
          setShowAddProject(false);
          setEditingFoldersProject(null);
        }}
        onCreated={handleProjectCreated}
        onUpdated={(updated) => {
          setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          notify("success", `Updated ${updated.name}.`);
        }}
      />

      <DeferredAntigravityModal
        onProviderPolicyChanged={project => {
          setProjects(prev => prev.map(p => p.id === project.id ? project : p));
        }}
        groupedSidebar={groupedSidebar}
        onChangeGroupedSidebar={(grouped) => {
          setGroupedSidebar(grouped);
          localStorage.setItem("bldy_sidebar_layout", grouped ? "grouped" : "switcher");
        }}
        open={showAntigravityModal}
        initialTab={settingsInitialTab}
        initialProviderId={settingsInitialProviderId}
        status={providerStatus}
        providers={providersList}
        activeProviderId={activeProviderId}
        voiceStatus={voiceStatus}
        darkMode={darkMode}
        themeConfig={themeConfig}
        draftPrefs={draftPrefs}
        enterToSend={enterToSend}
        showTerminalTab={showTerminalTab}
        showReplyUsage={showReplyUsage}
        onSetShowReplyUsage={(enabled) => {
          window.localStorage.setItem("bldy_show_reply_usage", String(enabled));
          setShowReplyUsage(enabled);
        }}
        contextSettings={contextSettings}
        appSettings={appSettings}
        wsState={wsState}
        activeProject={activeProject}
        mcpRefreshToken={mcpRefreshToken}
        onClose={() => {
          setShowAntigravityModal(false);
          setSettingsInitialTab(undefined);
          setSettingsInitialProviderId(undefined);
        }}
        onStatusChange={handleProviderStatusChange}
        onSetActiveProvider={handleSetActiveProvider}
        onVoiceStatusChange={setVoiceStatus}
        onSetDarkMode={handleSetDarkMode}
        onChangeTheme={setThemeConfig}
        onUpdateDefaultPrefs={(patch) =>
          setDraftPrefs((prev) => ({
            ...prev,
            ...patch,
          }))
        }
        onSetEnterToSend={setEnterToSend}
        onSetShowTerminalTab={setShowTerminalTab}
        onUpdateContextSettings={handleUpdateContextSettings}
        onUpdateAppSettings={handleUpdateAppSettings}
        onOpenOnboarding={() => {
          setShowAntigravityModal(false);
          setShowOnboardingSetup(true);
        }}
        onReplayIntro={() => {
          setShowAntigravityModal(false);
          setIntroFreezeMs(null);
          setShowIntroSplash(true);
        }}
        onReindexProject={
          activeProject
            ? async () => {
                await api.reindexProjectExperts(activeProject.id);
                await reloadExperts();
              }
            : undefined
        }
        onOpenAnalytics={() => {
          setShowAntigravityModal(false);
          setActiveView("analytics");
        }}
        onRequestConfirm={(req) => setConfirmDialog(req)}
        onResetUiPrefs={() => {
          window.localStorage.removeItem("bldy_default_prefs_v1");
          window.localStorage.removeItem("bldy_voice_prefs_v1");
          window.localStorage.removeItem("bldy_enter_to_send");
          window.localStorage.removeItem("bldy_show_terminal_tab");
          window.localStorage.removeItem("bldy_terminal_height");
          window.localStorage.removeItem(THEME_STORAGE_KEY);
          window.localStorage.removeItem(LEGACY_THEME_KEY);
          window.localStorage.removeItem(INTRO_SEEN_STORAGE_KEY);
          window.localStorage.removeItem(ONBOARDING_SEEN_STORAGE_KEY);
          void handleUpdateAppSettings({
            onboardingCompleted: false,
            autoUatVideoEnabled: false,
            autoCompactEnabled: true,
            autoCompactThresholdPct: 80,
          });
          setThemeConfig({ ...DEFAULT_THEME_CONFIG, customOverrides: {} });
          setEnterToSend(true);
          window.localStorage.removeItem("bldy_show_reply_usage");
          setUsageSharing(false);
          setShowReplyUsage(false);
          setShowTerminalTab(false);
          setComposerOverrides(null);
          setDraftPrefs({
            model: null,
            thoughtLevel: providersById[activeProviderId]?.defaultThoughtLevel ?? "high",
            mode: "default",
            consultationDepth: "auto_fast",
            expertsOnly: false,
          });
        }}
      />

      {/* First-open animated SpruceFable logo line reveal */}
      <BldyIntroSplash
        open={showIntroSplash}
        freezeAtMs={introFreezeMs}
        onComplete={() => {
          setShowIntroSplash(false);
          setIntroFreezeMs(null);
        }}
      />

      {/* First-time guided configuration flow (opens smoothly after intro splash on first launch) */}
      <OnboardingSetupModal
        open={showOnboardingSetup && !showIntroSplash}
        appSettings={appSettings}
        providers={providersList}
        activeProviderId={activeProviderId}
        draftPrefs={draftPrefs}
        enterToSend={enterToSend}
        showTerminalTab={showTerminalTab}
        themeConfig={themeConfig}
        onUpdateAppSettings={handleUpdateAppSettings}
        onSetActiveProvider={handleSetActiveProvider}
        onUpdateDefaultPrefs={(patch) =>
          setDraftPrefs((prev) => ({
            ...prev,
            ...patch,
          }))
        }
        onSetEnterToSend={setEnterToSend}
        onSetShowTerminalTab={setShowTerminalTab}
        onChangeTheme={setThemeConfig}
        onComplete={handleCompleteOnboarding}
      />

      {/* Styled in-app desktop confirmation modal (always above Forum/Handoff/Settings modals and toasts) */}
      {confirmDialog && (
        <div
          className="fixed inset-0 z-[120] modal-overlay flex items-center justify-center p-4"
          onMouseDown={(e) => {
            confirmBackdropDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (confirmBackdropDownRef.current && e.target === e.currentTarget && !confirmBusy) {
              confirmDialog.onCancel?.();
              setConfirmDialog(null);
            }
            confirmBackdropDownRef.current = false;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={confirmDialog.title}
            className="studio-modal modal-scroll modal-padded w-full max-w-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-2">
              <h3 className="modal-title">
                {confirmDialog.title}
              </h3>
              <p className="text-[12px] text-[var(--ink-secondary)] leading-relaxed">
                {confirmDialog.body}
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                autoFocus={confirmDialog.focusCancel}
                disabled={confirmBusy}
                onClick={() => {
                  confirmDialog.onCancel?.();
                  setConfirmDialog(null);
                }}
                className="modal-button"
              >
                Cancel
              </button>
              <button
                ref={confirmPrimaryBtnRef}
                type="button"
                autoFocus={!confirmDialog.focusCancel}
                disabled={confirmBusy}
                onClick={() => {
                  setConfirmBusy(true);
                  void Promise.resolve(confirmDialog.onConfirm())
                    .catch((err) => {
                      notify("error", err instanceof Error ? err.message : "Action failed.");
                    })
                    .finally(() => {
                      setConfirmBusy(false);
                      setConfirmDialog(null);
                    });
                }}
                className={confirmDialog.destructive ? "modal-button primary danger" : "modal-button primary"}
              >
                {confirmBusy ? "Working..." : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanently mounted bottom-right aria-live status & toast stack (ensures screen readers announce first toast) */}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-[110] flex flex-col items-end gap-2 max-w-sm pointer-events-none"
      >
        {wsState === "reconnecting" && !wsBannerDismissed && (
            <div
              role="status"
              className="pointer-events-auto studio-popover px-3 py-2 rounded-xl border border-[var(--warning)]/35 text-[12px] text-[var(--ink)] flex items-center gap-2.5"
            >
              <span className="w-6 h-6 rounded-lg bg-[var(--warning-soft)] text-[var(--warning)] flex items-center justify-center shrink-0">
                <WifiOff className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 leading-tight">
                <div className="font-medium text-[var(--warning)]">Connection lost</div>
                <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                  Reconnecting to local server...
                </div>
              </div>
              <button
                type="button"
                disabled={wsRetrying}
                onClick={() => {
                  setWsRetrying(true);
                  wsHandleRef.current?.reconnectNow();
                  void resyncActiveState().finally(() => {
                    window.setTimeout(() => setWsRetrying(false), 600);
                  });
                }}
                className="ml-1 inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-strong)] text-[var(--ink)] text-[11.5px] font-medium cursor-pointer disabled:opacity-60 transition-colors shrink-0"
              >
                <RefreshCw className={`w-3 h-3 ${wsRetrying ? "animate-spin" : ""}`} />
                <span>{wsRetrying ? "Retrying" : "Retry"}</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss connection status"
                onClick={() => setWsBannerDismissed(true)}
                className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`pointer-events-auto w-full px-3 py-2 rounded-lg border shadow-lg text-[12px] flex items-center gap-2 ${
                toast.kind === "error"
                  ? "bg-[var(--bg-elevated)] border-[var(--danger)]/40 text-[var(--danger)]"
                  : toast.kind === "success"
                    ? "bg-[var(--bg-elevated)] border-[var(--success)]/40 text-[var(--success)]"
                    : "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink)]"
              }`}
            >
              {toast.kind === "error" ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : toast.kind === "success" ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Info className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
              )}
              <span className="flex-1 leading-snug">{toast.text}</span>
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    const act = toast.action;
                    setToasts((prev) => prev.filter((t) => t.id !== toast.id));
                    void act?.onClick();
                  }}
                  className="px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border-strong)] text-[11px] font-medium text-[var(--ink)] cursor-pointer shrink-0 transition-colors"
                >
                  {toast.action.label}
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
      </div>
      <CommandPalette
        initialQuery={paletteSearch}
        open={commandPaletteOpen}
        onFocusComposer={focusComposer}
        onClose={() => setCommandPaletteOpen(false)}
        projects={projects}
        activeProjectId={activeProjectId}
        threads={threads}
        activeThreadId={activeThreadId}
        automations={automationTasks}
        onRunAutomationTask={(taskId) => {
          void api
            .runAutomationNow(taskId)
            .then((run) => {
              setAutomationRuns((prev) =>
                prev.some((r) => r.id === run.id) ? prev : [run, ...prev]
              );
              notify("info", `Triggered automation "${run.taskName}".`);
            })
            .catch((err) => {
              notify(
                "error",
                err instanceof Error ? err.message : "Could not run automation."
              );
            });
        }}
        onSelectProject={(id) => {
          setActiveView("chat");
          void handleSelectProject(id);
        }}
        onSelectThread={(id) => {
          setActiveView("chat");
          void handleSelectThread(id);
        }}
        onSelectGlobalThread={(projId, tid, messageId) => {
          setActiveView("chat");
          const jumpIfMsg = () => {
            if (messageId && activeProjectIdRef.current === projId && activeThreadIdRef.current === tid) {
              setJumpToMessageRequest({ id: Date.now(), messageId });
            }
          };
          if (projId !== activeProjectIdRef.current) {
            threadLoadGenRef.current += 1;
            void loadProjectContext(projId, tid, true).then(jumpIfMsg);
          } else {
            void handleSelectThread(tid).then(jumpIfMsg);
          }
        }}
          onCreateThread={() => {
            setActiveView("chat");
            void handleCreateThread();
          }}
          onToggleBtwSidebar={() => {
            setActiveView("chat");
            handleToggleBtwSidebar();
          }}
        onCreateWorktreeThread={
          activeProjectId
            ? () => {
                setActiveView("chat");
                void handleStartWorktreeThread();
              }
            : undefined
        }
        onOpenNewProject={() => {
          setEditingFoldersProject(null);
          setShowAddProject(true);
        }}
        onOpenExperts={() => {
          if (activeProjectId) setExpertsModalOpen(true);
        }}
        onOpenForum={() => {
          if (activeProjectId) setForumModalOpen(true);
        }}
        onOpenHandoff={() => {
          handleOpenHandoffModal();
        }}
        onOpenRules={activeProjectId ? handleOpenRulesModal : undefined}
        onCompactThread={activeThreadId ? () => void handleCompactThread() : undefined}
        onExportThread={activeThreadId ? handleExportThread : undefined}
        onOpenAutomations={() => setActiveView((v) => (v === "automations" ? "chat" : "automations"))}
        onRunBackgroundTask={() => openAutomationEditor({ launchMode: "background" })}
        onCreateAutomation={() => openAutomationEditor({ launchMode: "schedule" })}
        onOpenMcpSettings={() => {
          setSettingsInitialTab("mcp");
          setSettingsInitialProviderId(undefined);
          setShowAntigravityModal(true);
        }}
        onOpenSettings={() => setShowAntigravityModal(true)}
        onOpenShortcuts={() => {
          setSettingsInitialTab("shortcuts");
          setSettingsInitialProviderId(undefined);
          setShowAntigravityModal(true);
        }}
        onOpenModelPicker={() => {
          setActiveView("chat");
          setTimeout(() => window.dispatchEvent(new CustomEvent("bldy:open-model-picker")), 30);
        }}
        onOpenRewind={() => {
          setActiveView("chat");
          setTimeout(() => window.dispatchEvent(new CustomEvent("bldy:open-rewind")), 30);
        }}
        onShowThreadCost={() => {
          setActiveView("chat");
          setTimeout(() => window.dispatchEvent(new CustomEvent("bldy:show-cost")), 30);
        }}
        onFindInThread={() => {
          setActiveView("chat");
          setTimeout(() => window.dispatchEvent(new CustomEvent("bldy:find-in-thread")), 30);
        }}
        onOpenAnalytics={() => setActiveView((v) => (v === "analytics" ? "chat" : "analytics"))}
        onOpenArchive={() => setShowArchiveModal(true)}
        onToggleRightSidebar={() => {
          setActiveView("chat");
          if (btwSidebarOpen) {
            setBtwSidebarOpen(false);
            setRightSidebarOpen(true);
          } else {
            setRightSidebarOpen((o) => !o);
          }
        }}
        onToggleTerminal={() => {
          setActiveView("chat");
          openRightSidebarTab("terminal", true);
        }}
        onToggleThemeMode={() => handleSetDarkMode(!darkMode)}
      />

      <ImageAnnotationLightbox
        image={lightboxImage}
        hasActiveThread={Boolean(activeThreadId)}
        activeThreadTitle={activeThread?.title ?? null}
        canIterate={Boolean(activeProjectId)}
        onClose={() => setLightboxImage(null)}
        onIterate={handleIterateImage}
      />

      {activeProject && (
        <HandoffModal
          open={handoffModalOpen}
          project={activeProject}
          handoff={handoffByProject[activeProject.id] ?? null}
          activeProviderId={activeThread?.providerId ?? draftPrefs.providerId ?? activeProviderId}
          activeModel={
            activeThread?.model ?? draftPrefs.model ?? providerStatus?.defaultModel ?? null
          }
          providersList={providersList}
          onClose={() => setHandoffModalOpen(false)}
          onUpdated={handleHandoffChange}
          onStartHandoverThread={handleStartHandoverThread}
        />
      )}
      {activeProject && (
        <ProjectRulesModal
          open={rulesModalOpen}
          project={activeProject}
          onClose={() => setRulesModalOpen(false)}
          onNotify={notify}
        />
      )}
      <DeferredAutomationEditorModal
        open={automationEditor.open}
        launchMode={automationEditor.launchMode}
        editingTask={automationEditor.editingTask}
        prefill={automationEditor.prefill}
        projects={projects}
        defaultProjectId={automationEditor.projectId ?? activeProjectId}
        providersList={providersList}
        activeProviderId={activeProviderId}
        onClose={() => setAutomationEditor((prev) => ({ ...prev, open: false }))}
        onSavedTask={(task, isNew) => {
          setAutomationTasks((prev) => {
            const exists = prev.some((t) => t.id === task.id);
            return exists ? prev.map((t) => (t.id === task.id ? task : t)) : [task, ...prev];
          });
          notify(
            "success",
            isNew ? `Created automation "${task.name}".` : `Updated "${task.name}".`
          );
        }}
        onLaunchedBackground={(run) => {
          setAutomationRuns((prev) =>
            prev.some((r) => r.id === run.id) ? prev : [run, ...prev]
          );
          notify("info", `Started background task "${run.taskName}".`);
        }}
      />
    </div>
  );
};
