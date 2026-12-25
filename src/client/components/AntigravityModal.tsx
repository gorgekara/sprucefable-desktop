import { sharesUsage, setUsageSharing } from "../lib/productUsage";
import { ModalClose } from "./ModalHeader";
import { DeveloperMode } from "./DeveloperMode";
import { UsageGuardrailSetting } from "./UsageGuardrail";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  KeyRound,
  Keyboard,
  Languages,
  Loader2,
  Lock,
  Mic,
  Moon,
  Palette,
  Play,
  Plug,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Terminal,
  Video,
  Volume2,
  Zap,
} from "lucide-react";
import type {
  AppPreferences,
  ConsultationDepth,
  ContextCompactionSettings,
  Project,
  ProviderStatus,
  UatCapabilities,
  VoiceStatus,
} from "@shared/types";
import { api } from "../lib/api";
import {
  listAudioInputDevices,
  loadVoiceInputPrefs,
  resolvePreferredMicDeviceId,
  saveVoiceInputPrefs,
  type AudioInputDeviceOption,
  type VoiceInputPrefs,
} from "../lib/voicePrefs";
import { LocalVoiceRecorder } from "../lib/voiceRecorder";
import type { DraftThreadPrefs } from "./ChatCanvas";
import { CustomSelect, type CustomSelectOption } from "./CustomSelect";
import { McpSettingsTab } from "./McpSettingsTab";
import { ThemeSettingsTab } from "./ThemeSettingsTab";
import { ToggleSwitch } from "./ToggleSwitch";
import { getPresetById, type BldyThemeConfig } from "../lib/themes";

export type SettingsTab =
  | "general"
  | "appearance"
  | "connection"
  | "mcp"
  | "quota"
  | "voice"
  | "shortcuts"
  | "advanced";

interface AntigravityModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  initialProviderId?: string;
  status: ProviderStatus | null;
  providers?: ProviderStatus[];
  activeProviderId?: string;
  voiceStatus: VoiceStatus | null;
  darkMode: boolean;
  groupedSidebar: boolean;
  onChangeGroupedSidebar: (grouped: boolean) => void;
  themeConfig: BldyThemeConfig;
  draftPrefs: DraftThreadPrefs;
  enterToSend: boolean;
  showReplyUsage: boolean;
  onSetShowReplyUsage: (enabled: boolean) => void;
  showTerminalTab: boolean;
  contextSettings?: ContextCompactionSettings;
  appSettings?: AppPreferences;
  wsState: "connected" | "reconnecting";
  activeProject: Project | null;
  onProviderPolicyChanged?: (project: Project) => void;
  mcpRefreshToken?: number;
  onClose: () => void;
  onStatusChange: (next: ProviderStatus) => void;
  onSetActiveProvider?: (providerId: string) => Promise<void>;
  onVoiceStatusChange: (next: VoiceStatus) => void;
  onSetDarkMode: (dark: boolean) => void;
  onChangeTheme: (next: BldyThemeConfig) => void;
  onUpdateDefaultPrefs: (patch: Partial<DraftThreadPrefs>) => void;
  onSetEnterToSend: (val: boolean) => void;
  onSetShowTerminalTab: (val: boolean) => void;
  onUpdateContextSettings?: (patch: Partial<ContextCompactionSettings>) => Promise<void> | void;
  onUpdateAppSettings?: (patch: Partial<AppPreferences>) => Promise<void> | void;
  onOpenOnboarding?: () => void;
  onReplayIntro?: () => void;
  onReindexProject?: () => Promise<void>;
  onResetUiPrefs?: () => void;
  onOpenAnalytics?: () => void;
  onRequestConfirm?: (req: {
    title: string;
    body: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  }) => void;
}

const LANGUAGE_OPTIONS: CustomSelectOption[] = [
  { value: "auto", label: "Auto-detect (99 languages)", description: "Detect spoken language automatically in one pass" },
  { value: "en", label: "English" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "it", label: "Italian" },
  { value: "pt", label: "Portuguese" },
  { value: "nl", label: "Dutch" },
  { value: "pl", label: "Polish" },
  { value: "uk", label: "Ukrainian" },
  { value: "ru", label: "Russian" },
  { value: "tr", label: "Turkish" },
  { value: "ar", label: "Arabic" },
  { value: "he", label: "Hebrew" },
  { value: "fa", label: "Persian (Farsi)" },
  { value: "hi", label: "Hindi" },
  { value: "bn", label: "Bengali" },
  { value: "ur", label: "Urdu" },
  { value: "ta", label: "Tamil" },
  { value: "zh", label: "Chinese (Mandarin)" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "vi", label: "Vietnamese" },
  { value: "th", label: "Thai" },
  { value: "id", label: "Indonesian" },
  { value: "ms", label: "Malay" },
  { value: "tl", label: "Tagalog (Filipino)" },
  { value: "sv", label: "Swedish" },
  { value: "no", label: "Norwegian" },
  { value: "da", label: "Danish" },
  { value: "fi", label: "Finnish" },
  { value: "cs", label: "Czech" },
  { value: "sk", label: "Slovak" },
  { value: "hu", label: "Hungarian" },
  { value: "ro", label: "Romanian" },
  { value: "bg", label: "Bulgarian" },
  { value: "el", label: "Greek" },
  { value: "hr", label: "Croatian" },
  { value: "sr", label: "Serbian" },
  { value: "mk", label: "Macedonian" },
  { value: "sl", label: "Slovenian" },
  { value: "sq", label: "Albanian" },
  { value: "bs", label: "Bosnian" },
  { value: "ca", label: "Catalan" },
  { value: "et", label: "Estonian" },
  { value: "lt", label: "Lithuanian" },
  { value: "lv", label: "Latvian" },
  { value: "sw", label: "Swahili" },
];

const CONSULTATION_OPTIONS: CustomSelectOption[] = [
  { value: "auto_fast", label: "Auto (Fast)", description: "Instant local FTS5 expert grounding" },
  { value: "deep_panel", label: "Deep Panel", description: "PM delegates to parallel specialists" },
  { value: "off", label: "Off", description: "Direct provider chat without experts" },
];

function formatResetTime(iso: string | null): string | null {
  if (!iso) return null;
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return null;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return "Resets soon";
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return `Resets in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `Resets in ${hrs}h ${remMins}m` : `Resets in ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `Resets in ${days}d`;
}

export const AntigravityModal: React.FC<AntigravityModalProps> = ({
  open,
  initialTab,
  initialProviderId,
  status,
  providers = [],
  activeProviderId = "antigravity",
  voiceStatus,
  darkMode,
  groupedSidebar,
  onChangeGroupedSidebar,
  themeConfig,
  draftPrefs,
  enterToSend,
  showReplyUsage,
  onSetShowReplyUsage,
  showTerminalTab,
  contextSettings = { autoCompactEnabled: true, thresholdPct: 80 },
  appSettings = {
    onboardingCompleted: true,
    autoUatVideoEnabled: false,
    autoCompactEnabled: true,
    autoCompactThresholdPct: 80,
  },
  wsState,
  activeProject,
  onProviderPolicyChanged,
  mcpRefreshToken = 0,
  onClose,
  onStatusChange,
  onSetActiveProvider,
  onVoiceStatusChange,
  onSetDarkMode,
  onChangeTheme,
  onUpdateDefaultPrefs,
  onSetEnterToSend,
  onSetShowTerminalTab,
  onUpdateContextSettings,
  onUpdateAppSettings,
  onOpenOnboarding,
  onReplayIntro,
  onReindexProject,
  onResetUiPrefs,
  onOpenAnalytics,
  onRequestConfirm,
}) => {
  const [section, setSection] = useState<SettingsTab>("general");
  const [selectedProviderId, setSelectedProviderId] = useState<string>(activeProviderId);
  const selectedProviderRef = useRef(selectedProviderId);
  selectedProviderRef.current = selectedProviderId;
  const [checking, setChecking] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [switchingVoice, setSwitchingVoice] = useState(false);
  const [savingAccess, setSavingAccess] = useState<{ projectId: string; ids: string[] } | null>(null);
  const [savingLang, setSavingLang] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [customPath, setCustomPath] = useState(status?.binaryPath ?? "");
  const [codexCustomPath, setCodexCustomPath] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState("");
  const [submittingCode, setSubmittingCode] = useState(false);

  // Microphone device configuration & live level test state
  const [voicePrefs, setVoicePrefs] = useState<VoiceInputPrefs>(() => loadVoiceInputPrefs());
  const [micDevices, setMicDevices] = useState<AudioInputDeviceOption[]>([]);
  const [hasMicLabels, setHasMicLabels] = useState(false);
  const [loadingMics, setLoadingMics] = useState(false);
  const [testingMic, setTestingMic] = useState(false);
  const [testBars, setTestBars] = useState<number[]>(() => Array(16).fill(0.12));
  const testRecorderRef = useRef<LocalVoiceRecorder | null>(null);
  const startingMicTestRef = useRef(false);

  // UAT Kokoro neural narration voice state
  const [uatCaps, setUatCaps] = useState<UatCapabilities | null>(null);
  const [savingUatVoice, setSavingUatVoice] = useState(false);
  const [previewingUatVoice, setPreviewingUatVoice] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const backdropMouseDownRef = useRef(false);

  const isMac =
    typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
  const modKey = isMac ? "⌘" : "Ctrl";

  const stopVoicePreview = useCallback(() => {
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewingUatVoice(false);
  }, []);

  const stopMicTest = useCallback(() => {
    startingMicTestRef.current = false;
    if (testRecorderRef.current) {
      testRecorderRef.current.cancel();
      testRecorderRef.current = null;
    }
    setTestingMic(false);
    setTestBars(Array(16).fill(0.12));
  }, []);

  const refreshAudioDevices = useCallback(async () => {
    setLoadingMics(true);
    try {
      const { devices, hasLabels } = await listAudioInputDevices();
      setMicDevices(devices);
      setHasMicLabels(hasLabels);
    } catch {
      setMicDevices([]);
      setHasMicLabels(false);
    } finally {
      setLoadingMics(false);
    }
  }, []);

  const allProviders =
    providers.length > 0 ? providers : status ? [status] : [];
  const agyStatus =
    allProviders.find((p) => p.providerId === "antigravity") ??
    (status?.providerId === "antigravity" ? status : null);
  const codexStatus =
    allProviders.find((p) => p.providerId === "codex") ??
    (status?.providerId === "codex" ? status : null);
  const inspectedStatus = allProviders.find((p) => p.providerId === selectedProviderId) ?? null;

  useEffect(() => {
    if (!open) {
      stopMicTest();
      stopVoicePreview();
      return;
    }
    setSelectedProviderId(initialProviderId ?? activeProviderId);
    setCustomPath(agyStatus?.binaryPath ?? status?.binaryPath ?? "");
    setCodexCustomPath(codexStatus?.binaryPath ?? "");
    setVoicePrefs(loadVoiceInputPrefs());
    setNotice(null);
    setError(null);
    setManualUrl(null);
    setManualCode("");
    const anyAuth = allProviders.some((p) => p.authenticated) || Boolean(status?.authenticated);
    setSection(initialTab ?? (!anyAuth && allProviders.length > 0 ? "connection" : "general"));
    // Only reset modal state when opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab, initialProviderId]);

  // Enumerate microphones, load UAT Kokoro status, and watch hotplug events whenever Voice tab is active
  useEffect(() => {
    if (!open || section !== "voice") {
      stopMicTest();
      stopVoicePreview();
      return;
    }
    void refreshAudioDevices();
    void api
      .getUatStatus()
      .then((caps) => setUatCaps(caps))
      .catch(() => undefined);
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    const onDeviceChange = () => {
      void refreshAudioDevices();
    };
    md.addEventListener("devicechange", onDeviceChange);
    return () => {
      md.removeEventListener("devicechange", onDeviceChange);
    };
  }, [open, section, refreshAudioDevices, stopMicTest, stopVoicePreview]);

  // Stop mic test and audio preview cleanly on unmount
  useEffect(() => {
    return () => {
      stopMicTest();
      stopVoicePreview();
    };
  }, [stopMicTest, stopVoicePreview]);

  if (!open) return null;

  const isLoadingStatus = inspectedStatus === null;
  const isConnected = Boolean(inspectedStatus?.authenticated && inspectedStatus.acpConnected);
  const isAcpDisconnected = Boolean(
    inspectedStatus?.installed && inspectedStatus.authenticated && !inspectedStatus.acpConnected
  );
  const anyProviderConnected = allProviders.some((p) => p.authenticated && p.acpConnected);
  const inspectedIsCodex = selectedProviderId === "codex";
  const inspectedLabel = inspectedStatus?.providerName ?? (inspectedIsCodex ? "Codex / ChatGPT" : "Antigravity");

  const updateVoicePrefs = (patch: Partial<VoiceInputPrefs>) => {
    setVoicePrefs((prev) => {
      const next = { ...prev, ...patch };
      saveVoiceInputPrefs(next);
      return next;
    });
  };

  const handleGrantMicPermission = async () => {
    setError(null);
    setNotice(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Microphone enumeration is not supported in this browser context.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
      await refreshAudioDevices();
      setNotice("Microphone access granted. Device names are now visible.");
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError") {
        setError(
          "Microphone permission denied. Enable Microphone access for your browser in System Settings > Privacy & Security > Microphone."
        );
      } else {
        setError(err instanceof Error ? err.message : "Could not access microphone.");
      }
    }
  };

  const handleToggleMicTest = async (overridePrefs?: VoiceInputPrefs) => {
    if (!overridePrefs && (testingMic || startingMicTestRef.current)) {
      stopMicTest();
      return;
    }
    if (overridePrefs) {
      stopMicTest();
    }
    startingMicTestRef.current = true;
    const activePrefs = overridePrefs ?? voicePrefs;
    setError(null);
    setNotice(null);
    const rec = new LocalVoiceRecorder();
    testRecorderRef.current = rec;
    try {
      const resolvedId = await resolvePreferredMicDeviceId(activePrefs);
      if (testRecorderRef.current !== rec) {
        rec.cancel();
        return;
      }
      await rec.start(
        (bars) => {
          const stretched = [...bars, bars[bars.length - 1] ?? 0.14, bars[bars.length - 2] ?? 0.14].slice(0, 16);
          setTestBars(stretched);
        },
        {
          deviceId: resolvedId,
          meterOnly: true,
          echoCancellation: activePrefs.echoCancellation,
          noiseSuppression: activePrefs.noiseSuppression,
          autoGainControl: activePrefs.autoGainControl,
          onDeviceEnded: () => {
            stopMicTest();
            setError("Selected microphone disconnected during test.");
          },
        }
      );
      if (testRecorderRef.current !== rec || !rec.isRecording()) {
        rec.cancel();
        return;
      }
      setTestingMic(true);
      // Permission is now granted, refresh full device labels automatically
      if (!hasMicLabels) {
        void refreshAudioDevices();
      }
    } catch (err) {
      if (testRecorderRef.current === rec) {
        stopMicTest();
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError") {
          setError(
            "Microphone permission denied. Enable Microphone access in System Settings > Privacy & Security > Microphone."
          );
        } else if (name === "NotFoundError") {
          setError("No microphone was found. Connect an input device and refresh the list.");
        } else {
          setError(err instanceof Error ? err.message : "Could not start microphone test.");
        }
      } else {
        rec.cancel();
      }
    } finally {
      if (testRecorderRef.current === rec) {
        startingMicTestRef.current = false;
      }
    }
  };

  const handleRecheck = async () => {
    setChecking(true);
    setError(null);
    setNotice(null);
    try {
      const overview = await api.listProviders(true);
      for (const p of overview.providers) {
        onStatusChange(p);
        if (p.providerId === "antigravity") setCustomPath(p.binaryPath ?? "");
        if (p.providerId === "codex") setCodexCustomPath(p.binaryPath ?? "");
      }
      setNotice("Synced local providers and live quota.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleReconnect = async (pid = selectedProviderId) => {
    setChecking(true);
    setError(null);
    setNotice(null);
    try {
      const next = await api.reconnectProvider(pid);
      onStatusChange(next);
      if (next.authenticated && next.acpConnected) {
        setNotice(`Reconnected to ${next.providerName} runtime.`);
      } else if (next.lastError) {
        setError(next.lastError);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleLogout = async (pid = selectedProviderId) => {
    setChecking(true);
    setError(null);
    setNotice(null);
    try {
      const next = await api.logoutProvider(pid);
      onStatusChange(next);
      setNotice(`Signed out of ${next.providerName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleSaveBinaryPath = async (
    providerId: "antigravity" | "codex",
    overridePath?: string | null
  ) => {
    setChecking(true);
    setError(null);
    setNotice(null);
    try {
      const rawDraft = providerId === "codex" ? codexCustomPath : customPath;
      const target = overridePath !== undefined ? overridePath : rawDraft.trim() || null;
      const next = await api.setBinaryPath(target, providerId);
      onStatusChange(next);
      if (providerId === "codex") setCodexCustomPath(next.binaryPath ?? "");
      else setCustomPath(next.binaryPath ?? "");
      setNotice(
        target
          ? `Saved ${next.providerName} binary path: ${next.binaryPath ?? target}`
          : `Reset ${next.providerName} binary to automatic detection.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleBrowserLogin = async (pid = selectedProviderId) => {
    if (loggingIn) return;
    setLoggingIn(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.startBrowserLogin(pid);
      if (selectedProviderRef.current === pid) {
        setNotice(res.message);
      }
    } catch (err) {
      if (selectedProviderRef.current === pid) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLoggingIn(false);
    }
  };

  const handleManualLoginStart = async (pid = selectedProviderId) => {
    if (loggingIn) return;
    setLoggingIn(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.startManualLogin(pid);
      if (selectedProviderRef.current === pid) {
        setManualUrl(res.authUrl);
        setNotice(res.message);
      }
    } catch (err) {
      if (selectedProviderRef.current === pid) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSubmitManualCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingCode) return;
    if (!inspectedIsCodex && !manualCode.trim()) return;
    setSubmittingCode(true);
    setError(null);
    try {
      const res = await api.submitManualLoginCode(manualCode, selectedProviderId);
      onStatusChange(res.status);
      setManualUrl(null);
      setManualCode("");
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingCode(false);
    }
  };

  const handleMakeDefaultProvider = async (pid: string) => {
    if (!onSetActiveProvider || checking) return;
    setChecking(true);
    setError(null);
    try {
      await onSetActiveProvider(pid);
      const label = allProviders.find((p) => p.providerId === pid)?.providerName ?? pid;
      setNotice(`Default provider switched to ${label}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const navItems: Array<{
    id: SettingsTab;
    label: string;
    icon: React.ReactNode;
    dot?: string;
  }> = [
    {
      id: "general",
      label: "General",
      icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
    },
    {
      id: "appearance",
      label: "Appearance",
      icon: <Palette className="w-3.5 h-3.5" />,
    },
    {
      id: "connection",
      label: "Providers",
      icon: <Zap className="w-3.5 h-3.5" />,
      dot: anyProviderConnected
        ? "bg-[var(--success)]"
        : allProviders.some((p) => p.installed)
          ? "bg-[var(--warning)]"
          : allProviders.length > 0
            ? "bg-[var(--danger)]"
            : undefined,
    },
    {
      id: "mcp",
      label: "MCP Servers",
      icon: <Plug className="w-3.5 h-3.5" />,
    },
    {
      id: "quota",
      label: "Quota & usage",
      icon: <Activity className="w-3.5 h-3.5" />,
    },
    {
      id: "voice",
      label: "Voice & Audio",
      icon: <Mic className="w-3.5 h-3.5" />,
    },
    {
      id: "shortcuts",
      label: "Shortcuts",
      icon: <Keyboard className="w-3.5 h-3.5" />,
    },
    {
      id: "advanced",
      label: "Runtime & Data",
      icon: <Terminal className="w-3.5 h-3.5" />,
    },
  ];

  const accountEmail =
    inspectedStatus?.accountSummary?.replace(/^Signed in as\s+/i, "").replace(/\s*\(.*\)\.?$/, "") ?? null;

  const micSelectOptions: CustomSelectOption[] = [
    {
      value: "",
      label: "System default microphone",
      description: "Follow your OS primary input device automatically",
      icon: <Mic className="w-3.5 h-3.5" />,
    },
    ...micDevices
      .filter((d) => d.deviceId !== "default")
      .map((d) => ({
        value: d.deviceId,
        label: d.label,
        badge: d.isDefault ? "OS Default" : undefined,
        icon: <Volume2 className="w-3.5 h-3.5" />,
      })),
  ];

  // If saved device is currently unplugged, still show it cleanly so user sees what was saved
  const savedMicDisconnected =
    Boolean(voicePrefs.primaryMicDeviceId) &&
    !micSelectOptions.some((o) => o.value === voicePrefs.primaryMicDeviceId);
  if (savedMicDisconnected) {
    micSelectOptions.push({
      value: voicePrefs.primaryMicDeviceId,
      label: voicePrefs.primaryMicLabel || "Saved external microphone",
      description: "Currently disconnected (will fall back to system default until reconnected)",
      badge: "Offline",
      icon: <Mic className="w-3.5 h-3.5" />,
    });
  }

  const modeSelectOptions: CustomSelectOption[] = [
    {
      value: "default",
      label: "Ask permissions",
      description: "Ask before file edits and shell commands",
    },
    {
      value: "accept-edits",
      label: "Accept edits",
      description: "Auto-approve file edits; ask before running shell commands",
    },
    {
      value: "bypass",
      label: "Full access",
      description: "Run edits and commands without asking",
    },
    {
      value: "plan",
      label: "Read-only",
      description: "Plan and advise with no file edits or commands",
    },
  ];

  const normalizedDefaultPermission =
    draftPrefs.expertsOnly || draftPrefs.mode === "plan"
      ? "plan"
      : draftPrefs.mode === "bypass"
        ? "bypass"
        : draftPrefs.mode === "accept-edits"
          ? "accept-edits"
          : "default";

  const defaultProviderStatus =
    allProviders.find((p) => p.providerId === activeProviderId) ?? status;

  const modelSelectOptions: CustomSelectOption[] = [
    {
      value: "",
      label: "Provider default",
      description: `Use ${defaultProviderStatus?.providerName ?? "the active provider"}'s recommended model`,
    },
    ...(defaultProviderStatus?.models ?? []).map((m) => ({
      value: m.value,
      label: m.name,
      description: m.description,
    })),
  ];

  const thoughtSelectOptions: CustomSelectOption[] = (
    defaultProviderStatus?.thoughtLevels?.length
      ? defaultProviderStatus.thoughtLevels
      : [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
          { value: "xhigh", name: "Extra" },
        ]
  ).map((t) => ({ value: t.value, label: t.name }));

  const sectionTitles: Record<SettingsTab, string> = {
    general: "General & Defaults",
    appearance: "Appearance & Themes",
    connection: "Local AI Providers",
    mcp: "MCP Servers",
    quota: "Quota & Usage",
    voice: "Voice & Primary Microphone",
    shortcuts: "Keyboard Shortcuts",
    advanced: "Runtime & Local Data",
  };

  return (
    <div
      className="fixed inset-0 z-50 modal-overlay flex items-center justify-center p-4"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="SpruceFable Settings"
        className="studio-modal w-full max-w-[840px] h-[580px] max-h-[88vh] overflow-hidden flex flex-col sm:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left navigation rail */}
        <nav
          aria-label="Settings tabs"
          className="sm:w-[196px] shrink-0 bg-[var(--bg-sidebar)] border-b sm:border-b-0 sm:border-r border-[var(--border)] p-3 flex sm:flex-col justify-between gap-2"
        >
          <div className="space-y-3 flex-1 min-w-0">
            <div className="hidden sm:flex items-center justify-between px-2 pt-1">
              <span className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                Settings
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[10.5px] font-mono text-[var(--ink-muted)]">
                {modKey},
              </span>
            </div>

            <div role="tablist" aria-orientation="vertical" className="flex sm:flex-col gap-0.5 overflow-x-auto">
              {navItems.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setSection(item.id);
                      setNotice(null);
                      setError(null);
                    }}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      active
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={active ? "text-[var(--accent-ink)]" : "text-[var(--ink-muted)]"}>
                        {item.icon}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.dot && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${item.dot}`} />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[var(--bg-subtle)] text-[11px] text-[var(--ink-muted)]">
            <Lock className="w-3 h-3 shrink-0" />
            <span title="Chat history stays on this device. Your selected provider receives prompts and context for replies and background tasks.">Local storage · provider processing</span>
          </div>
        </nav>

        {/* Right detail pane */}
        <div className="flex-1 min-w-0 flex flex-col bg-[var(--bg-surface)]">
          {/* Top header */}
          <div className="modal-header">
            <h2 className="modal-title truncate">
              {sectionTitles[section]}
            </h2>

            <div className="flex items-center gap-1.5 shrink-0">
              {(section === "connection" || section === "quota") && (
                <button
                  type="button"
                  onClick={handleRecheck}
                  disabled={checking}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              )}
              {section === "voice" && (
                <button
                  type="button"
                  onClick={() => void refreshAudioDevices()}
                  disabled={loadingMics}
                  title="Rescan connected microphones"
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingMics ? "animate-spin" : ""}`} />
                  <span>Rescan mics</span>
                </button>
              )}
              <ModalClose onClose={onClose} closeLabel="Close Settings" />
            </div>
          </div>

          {/* Scrollable content body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            {notice && (
              <div
                role="status"
                className="px-3.5 py-2 rounded-xl bg-[var(--accent-soft)] text-xs text-[var(--accent-ink)]"
              >
                {notice}
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="px-3.5 py-2 rounded-xl bg-[var(--danger-soft)] text-xs text-[var(--danger)]"
              >
                {error}
              </div>
            )}

            {/* TAB 1: GENERAL & DEFAULTS */}
            {section === "general" && (
              <div className="space-y-4">
                {/* Appearance quick summary */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--ink)]">Appearance</div>
                      <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                        Active theme:{" "}
                        <span className="text-[var(--ink-secondary)] font-medium">
                          {getPresetById(themeConfig.presetId).name}
                        </span>
                        {themeConfig.accentOverride ? ` (${themeConfig.accentOverride})` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSection("appearance")}
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors"
                      >
                        <Palette className="w-3 h-3 text-[var(--accent-ink)]" />
                        <span>Themes</span>
                      </button>
                      <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
                        <button
                          type="button"
                          onClick={() => onSetDarkMode(true)}
                          className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                            darkMode
                              ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                              : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <Moon className="w-3 h-3" />
                          <span>Dark</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSetDarkMode(false)}
                          className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                            !darkMode
                              ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                              : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <Sun className="w-3 h-3" />
                          <span>Light</span>
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border)]">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--ink)]">Sidebar layout</div>
                      <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                        {groupedSidebar ? "Show threads from all projects." : "Use the project switcher."}
                      </div>
                    </div>
                    <div className="sidebar-layout" role="group" aria-label="Sidebar layout">
                      {[false, true].map((all) => (
                        <button
                          key={String(all)}
                          type="button"
                          aria-pressed={groupedSidebar === all}
                          onClick={() => onChangeGroupedSidebar(all)}
                        >
                          {all ? "All projects" : "One project"}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* New thread defaults */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3.5">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--ink)]">
                      New thread defaults
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      Applied automatically whenever you open a new thread.
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {allProviders.length > 1 && onSetActiveProvider && (
                      <div className="space-y-1.5 sm:col-span-2">
                        <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                          Default local provider
                        </label>
                        <CustomSelect
                          ariaLabel="Default local AI provider"
                          variant="field"
                          placement="down"
                          disabled={checking}
                          value={activeProviderId}
                          options={allProviders.map((p) => ({
                            value: p.providerId,
                            label: p.providerName,
                            description: p.authenticated
                              ? p.accountSummary ?? "Signed in and ready"
                              : p.installed
                                ? "Installed (sign in under Providers)"
                                : "CLI not detected",
                            badge: p.authenticated && p.acpConnected ? "Live" : undefined,
                          }))}
                          onChange={(pid) => void handleMakeDefaultProvider(pid)}
                        />
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                        Expert team mode
                      </label>
                      <CustomSelect
                        ariaLabel="Default expert consultation mode"
                        variant="field"
                        placement="down"
                        value={draftPrefs.consultationDepth}
                        options={CONSULTATION_OPTIONS}
                        onChange={(v) =>
                          onUpdateDefaultPrefs({ consultationDepth: v as ConsultationDepth })
                        }
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                        Local permissions
                      </label>
                      <CustomSelect
                        ariaLabel="Default local permissions"
                        variant="field"
                        placement="down"
                        value={normalizedDefaultPermission}
                        options={modeSelectOptions}
                        onChange={(v) => {
                          onUpdateDefaultPrefs({ expertsOnly: false, mode: v });
                        }}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                        Default model
                      </label>
                      <CustomSelect
                        ariaLabel="Default model"
                        variant="field"
                        placement="down"
                        searchable
                        searchPlaceholder="Search models..."
                        emptySearchLabel="No matching models"
                        value={draftPrefs.model ?? ""}
                        options={modelSelectOptions}
                        onChange={(v) => onUpdateDefaultPrefs({ model: v || null })}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                        Thinking level
                      </label>
                      <CustomSelect
                        ariaLabel="Default thinking level"
                        variant="field"
                        placement="down"
                        value={draftPrefs.thoughtLevel ?? "high"}
                        options={thoughtSelectOptions}
                        onChange={(v) => onUpdateDefaultPrefs({ thoughtLevel: v })}
                      />
                    </div>
                  </div>
                </div>

                {/* Composer input behavior */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--ink)]">
                      Press Enter to send
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      {enterToSend
                        ? "Enter sends your message; Shift+Enter adds a newline."
                        : `Enter adds a newline; press ${modKey}+Enter to send.`}
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={enterToSend}
                    onChange={onSetEnterToSend}
                    ariaLabel="Press Enter to send message"
                  />
                </div>

                {/* Auto-compact context */}
                <div
                  data-settings-auto-compact="true"
                  className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--ink)]">
                        Auto-compact context
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                        Automatically summarize older turns when a thread approaches its context window limit so long sessions stay fast and accurate.
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={contextSettings.autoCompactEnabled}
                      onChange={(next) => void onUpdateContextSettings?.({ autoCompactEnabled: next })}
                      ariaLabel="Auto-compact context"
                    />
                  </div>
                  {contextSettings.autoCompactEnabled && (
                    <div className="pt-2.5 border-t border-[var(--border)] flex items-center justify-between gap-3">
                      <span className="text-[11.5px] text-[var(--ink-secondary)]">
                        Compact automatically when usage reaches
                      </span>
                      <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
                        {[70, 80, 90].map((pctOption) => {
                          const active = contextSettings.thresholdPct === pctOption;
                          return (
                            <button
                              key={pctOption}
                              type="button"
                              aria-pressed={active}
                              onClick={() => void onUpdateContextSettings?.({ thresholdPct: pctOption })}
                              className={`h-6 px-2.5 rounded-md text-[11px] font-mono font-medium cursor-pointer transition-colors ${
                                active
                                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                              }`}
                            >
                              {pctOption}%
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <UsageAndFeedback />

                <DeveloperMode />

                {/* Auto-record QA UAT verification videos */}
                <div
                  data-settings-auto-uat="true"
                  className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold text-[var(--ink)]">
                        Auto-record QA UAT videos
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium ${
                          appSettings.autoUatVideoEnabled
                            ? "bg-[var(--success-soft)] text-[var(--success)]"
                            : "bg-[var(--warning-soft)] text-[var(--warning)]"
                        }`}
                      >
                        {appSettings.autoUatVideoEnabled ? "On" : "Off · Saving tokens"}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      Automatically dispatch the QA expert after substantial UI or multi-file changes to run Playwright checks and record a narrated UAT video. Manual recording remains available when this is off.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={appSettings.autoUatVideoEnabled}
                    onChange={(next) => void onUpdateAppSettings?.({ autoUatVideoEnabled: next })}
                    ariaLabel="Auto-record QA UAT verification videos"
                  />
                </div>

                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--ink)]">
                      Show usage under replies
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      Show token count, cache hit rate, and estimated cost when available.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={showReplyUsage}
                    onChange={onSetShowReplyUsage}
                    ariaLabel="Show usage under replies"
                  />
                </div>

                {/* Right sidebar Terminal tab visibility (hidden by default) */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--ink)]">
                      Show Terminal tab
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      Show the embedded workspace Terminal tab in the right sidebar. You can also press Ctrl+` anytime to open it.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={showTerminalTab}
                    onChange={onSetShowTerminalTab}
                    ariaLabel="Show Terminal tab in right sidebar"
                  />
                </div>

                {/* Re-run first-time setup wizard */}
                {onOpenOnboarding && (
                  <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--ink)]">
                        First-time setup guide
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                        Revisit the guided SpruceFable setup for token savings, QA videos, harness defaults, and themes.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenOnboarding();
                      }}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] text-[var(--ink)] cursor-pointer shrink-0 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Run setup</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: APPEARANCE & THEMES */}
            {section === "appearance" && (
              <ThemeSettingsTab
                themeConfig={themeConfig}
                onChangeTheme={onChangeTheme}
                onReplayIntro={onReplayIntro}
                onRequestConfirm={onRequestConfirm}
                onNotice={(msg) => {
                  setError(null);
                  setNotice(msg);
                }}
                onError={(msg) => {
                  setNotice(null);
                  setError(msg);
                }}
              />
            )}

            {/* TAB 3: LOCAL AI PROVIDERS (ANTIGRAVITY + CODEX / CHATGPT) */}
            {section === "connection" && (
              <div className="space-y-4">
                {activeProject && (
                  <fieldset className="rounded-xl border border-[var(--border)] px-4 py-3 text-xs" disabled={!!savingAccess}>
                    <legend className="font-semibold px-1">Provider access · {activeProject.name}</legend>
                    <p className="text-[var(--ink-secondary)] leading-relaxed">
                      Selected providers can receive prompts, file context and attachments for this project,
                      including titles, plans, experts and QA. Turn both off for offline use.
                      Changes apply to future requests.
                    </p>
                    <div className="flex flex-wrap gap-x-5 gap-y-2 mt-3">
                      {allProviders.map(p => {
                        const allowed = savingAccess?.projectId === activeProject.id
                          ? savingAccess.ids : activeProject.allowedProviderIds ?? allProviders.map(entry => entry.providerId);
                        const enabled = allowed.includes(p.providerId);
                        return (
                          <label key={p.providerId} className="flex gap-2 items-center cursor-pointer">
                            <input type="checkbox" checked={enabled}
                              onChange={async () => {
                                const ids = enabled ? allowed.filter(id => id !== p.providerId) : [...allowed, p.providerId];
                                setSavingAccess({ projectId: activeProject.id, ids });
                                setError(null);
                                try {
                                  const updated = await api.updateProject(activeProject.id, { allowedProviderIds: ids });
                                  onProviderPolicyChanged?.(updated);
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : "Couldn’t save project provider access.");
                                } finally {
                                  setSavingAccess(null);
                                }
                              }} />
                            {p.providerName}
                          </label>
                        );
                      })}
                    </div>
                    {savingAccess && <p role="status" className="mt-2 text-[var(--ink-secondary)]">Saving access…</p>}
                  </fieldset>
                )}
                {/* Interactive Harnesses selector */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--ink-muted)]">
                    Local harnesses (select to configure)
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: "antigravity", fallbackName: "Antigravity", st: agyStatus },
                      { id: "codex", fallbackName: "Codex / ChatGPT", st: codexStatus },
                    ].map(({ id, fallbackName, st }) => {
                      const selectedCard = selectedProviderId === id;
                      const cardConnected = Boolean(st?.authenticated && st.acpConnected);
                      const isDefault = activeProviderId === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            setSelectedProviderId(id);
                            setManualUrl(null);
                            setManualCode("");
                            setError(null);
                            setNotice(null);
                          }}
                          className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                            selectedCard
                              ? "bg-[var(--accent-soft)]/55 border-[var(--accent-ring)]"
                              : "bg-[var(--bg-canvas)] border-[var(--border)] hover:border-[var(--border-strong)]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                st === null
                                  ? "bg-[var(--ink-muted)] animate-pulse"
                                  : cardConnected
                                    ? "bg-[var(--success)]"
                                    : st.installed
                                      ? "bg-[var(--warning)]"
                                      : "bg-[var(--danger)]"
                              }`}
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[var(--ink)] truncate">
                                {st?.providerName ?? fallbackName}
                              </div>
                              <div className="text-[10.5px] text-[var(--ink-muted)] truncate">
                                {cardConnected
                                  ? st?.tierName ?? "Connected"
                                  : st?.installed
                                    ? "Sign in required"
                                    : "CLI not found"}
                              </div>
                            </div>
                          </div>
                          {isDefault ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--accent-soft)] text-[var(--accent-ink)] shrink-0">
                              Default
                            </span>
                          ) : cardConnected ? (
                            <span className="text-[10.5px] font-medium text-[var(--success)] shrink-0">
                              Ready
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                    {["Claude Code", "OpenCode"].map((name) => (
                      <div
                        key={name}
                        className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)]/55 border border-[var(--border)] flex items-center justify-between gap-2 opacity-60"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Cpu className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
                          <span className="text-xs text-[var(--ink-secondary)] truncate">
                            {name}
                          </span>
                        </div>
                        <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0">Soon</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Selected provider connection card */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isConnected
                            ? "bg-[var(--success-soft)] text-[var(--success)]"
                            : "bg-[var(--warning-soft)] text-[var(--warning)]"
                        }`}
                      >
                        {isConnected ? (
                          <CheckCircle2 className="w-4.5 h-4.5" />
                        ) : (
                          <AlertCircle className="w-4.5 h-4.5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold text-[var(--ink)] truncate">
                          {isLoadingStatus
                            ? `Checking ${inspectedLabel}...`
                            : isConnected
                              ? accountEmail ?? `${inspectedLabel} connected`
                              : isAcpDisconnected
                                ? accountEmail ?? `${inspectedLabel} runtime disconnected`
                                : inspectedStatus?.installed
                                  ? `Sign in to ${inspectedLabel}`
                                  : `${inspectedLabel} CLI not found`}
                        </div>
                        <div className="text-xs text-[var(--ink-muted)] mt-0.5">
                          {isLoadingStatus
                            ? "Detecting local runtime and account status"
                            : isConnected
                              ? inspectedIsCodex
                                ? "Connected locally via Codex app-server stdio runtime"
                                : "Connected locally via official ACP stdio runtime"
                              : isAcpDisconnected
                                ? inspectedStatus?.lastError ?? "Signed in, but the local runtime connection stopped."
                                : inspectedStatus?.installed
                                  ? inspectedIsCodex
                                    ? "Local Codex CLI detected and ready for ChatGPT or API key sign-in"
                                    : "Local agy binary detected and ready for sign-in"
                                  : inspectedStatus?.lastError ?? "Install the local CLI to connect"}
                        </div>
                      </div>
                    </div>

                    {inspectedStatus?.tierName && (
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent-ink)] shrink-0">
                        {inspectedStatus.tierName}
                      </span>
                    )}
                  </div>

                  {isConnected && (
                    <div className="space-y-3 pt-3 border-t border-[var(--border)]">
                      <div className="grid grid-cols-3 gap-2">
                        <div className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
                          <div className="text-[10.5px] text-[var(--ink-muted)]">CLI version</div>
                          <div className="text-xs font-mono font-medium text-[var(--ink)] mt-0.5 truncate">
                            {inspectedStatus?.version ? `v${inspectedStatus.version}` : "Ready"}
                          </div>
                        </div>
                        <div className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
                          <div className="text-[10.5px] text-[var(--ink-muted)]">Models</div>
                          <div className="text-xs font-mono font-medium text-[var(--ink)] mt-0.5">
                            {inspectedStatus?.models.length ?? 0} available
                          </div>
                        </div>
                        <div className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
                          <div className="text-[10.5px] text-[var(--ink-muted)]">Protocol</div>
                          <div className="text-xs font-mono font-medium text-[var(--ink)] mt-0.5">
                            {inspectedIsCodex ? "app-server" : "ACP stdio"}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        {activeProviderId !== selectedProviderId && onSetActiveProvider ? (
                          <button
                            type="button"
                            disabled={checking}
                            onClick={() => void handleMakeDefaultProvider(selectedProviderId)}
                            className="h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--accent-soft)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] text-[var(--accent-ink)] cursor-pointer disabled:opacity-45 transition-colors"
                          >
                            Set as default provider
                          </button>
                        ) : (
                          <span className="text-[11px] text-[var(--ink-muted)]">
                            Default provider for new threads
                          </span>
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={checking}
                            onClick={() => void handleReconnect(selectedProviderId)}
                            className="h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-45"
                          >
                            Reconnect runtime
                          </button>
                          <button
                            type="button"
                            disabled={checking}
                            onClick={() => void handleLogout(selectedProviderId)}
                            className="h-7 px-2.5 rounded-md text-[11.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer disabled:opacity-45"
                          >
                            Sign out
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {isAcpDisconnected && (
                    <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={checking}
                        onClick={() => void handleReconnect(selectedProviderId)}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)] cursor-pointer disabled:opacity-45"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
                        <span>Reconnect runtime</span>
                      </button>
                      <button
                        type="button"
                        disabled={loggingIn}
                        onClick={() => void handleBrowserLogin(selectedProviderId)}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] text-[var(--ink)] cursor-pointer disabled:opacity-45"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Re-authenticate</span>
                      </button>
                      <button
                        type="button"
                        disabled={checking}
                        onClick={() => void handleLogout(selectedProviderId)}
                        className="h-8 px-2.5 rounded-lg text-xs text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer disabled:opacity-45"
                      >
                        Sign out
                      </button>
                    </div>
                  )}

                  {!isLoadingStatus && !inspectedStatus?.installed && (
                    <div className="pt-2 border-t border-[var(--border)] space-y-2 text-xs text-[var(--ink-secondary)]">
                      <div className="font-medium text-[var(--ink)] flex items-center gap-1.5">
                        <Terminal className="w-3.5 h-3.5" />
                        <span>
                          {inspectedIsCodex
                            ? "Install OpenAI Codex CLI or ChatGPT app"
                            : "Install official Antigravity CLI"}
                        </span>
                      </div>
                      {inspectedIsCodex ? (
                        <p className="leading-relaxed">
                          Install the macOS{" "}
                          <strong className="text-[var(--ink)]">ChatGPT</strong> desktop app or run{" "}
                          <code className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle-hover)]">
                            npm install -g @openai/codex
                          </code>
                          , then click Refresh.
                        </p>
                      ) : (
                        <p className="leading-relaxed">
                          Follow{" "}
                          <a
                            href="https://antigravity.google/docs/getting-started"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[var(--accent-ink)] underline"
                          >
                            antigravity.google/docs/getting-started
                          </a>{" "}
                          to install{" "}
                          <code className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle-hover)]">
                            agy
                          </code>
                          , then click Refresh.
                        </p>
                      )}
                    </div>
                  )}

                  {inspectedStatus?.installed && !inspectedStatus.authenticated && (
                    <div className="pt-2 border-t border-[var(--border)] space-y-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={loggingIn}
                          onClick={() => void handleBrowserLogin(selectedProviderId)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer disabled:opacity-45 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>
                            {loggingIn
                              ? "Opening..."
                              : inspectedIsCodex
                                ? "Sign in with ChatGPT"
                                : "Connect in browser"}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={loggingIn}
                          onClick={() => void handleManualLoginStart(selectedProviderId)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>
                            {inspectedIsCodex ? "Device code or API key" : "Sign in with code"}
                          </span>
                        </button>
                      </div>

                      {manualUrl && (
                        <form
                          onSubmit={handleSubmitManualCode}
                          className="p-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] space-y-2.5"
                        >
                          <div className="text-xs text-[var(--ink-secondary)]">
                            Open{" "}
                            <a
                              href={manualUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[var(--accent-ink)] underline"
                            >
                              {inspectedIsCodex ? "ChatGPT sign-in" : "Google sign-in"}
                            </a>{" "}
                            {inspectedIsCodex
                              ? "to complete device sign-in, or paste an OpenAI API key below."
                              : "and paste the code below."}
                          </div>
                          <div className="flex gap-2">
                            <input
                              type={inspectedIsCodex ? "password" : "text"}
                              aria-label={
                                inspectedIsCodex
                                  ? "OpenAI API key (optional after device sign-in)"
                                  : "Authorization code"
                              }
                              value={manualCode}
                              onChange={(e) => setManualCode(e.target.value)}
                              placeholder={
                                inspectedIsCodex
                                  ? "Optional: sk-... API key, or leave blank after device sign-in"
                                  : "Authorization code"
                              }
                              className="flex-1 px-3 py-1.5 rounded-lg text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)]"
                            />
                            <button
                              type="submit"
                              disabled={submittingCode}
                              className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-[var(--on-accent)] cursor-pointer disabled:opacity-50"
                            >
                              {submittingCode ? "Verifying..." : "Verify"}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: MCP SERVERS */}
            {section === "mcp" && (
              <McpSettingsTab
                activeProject={activeProject}
                refreshSignal={mcpRefreshToken}
                onRequestConfirm={onRequestConfirm}
              />
            )}

            {/* TAB 3: QUOTA & USAGE */}
            {section === "quota" && (
              <div className="space-y-4">
                <UsageGuardrailSetting />
                {onOpenAnalytics && (
                  <div className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-[var(--ink)]">
                        Detailed Usage & Cost Analytics
                      </div>
                      <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                        Inspect token breakdowns, cache savings, tool telemetry, and heaviest threads ({modKey}+Shift+U).
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAnalytics();
                      }}
                      className="inline-flex items-center gap-1.5 h-7 px-3 rounded-lg text-[11.5px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer shrink-0 transition-colors"
                    >
                      <Activity className="w-3.5 h-3.5" />
                      <span>Open Usage & Stats</span>
                    </button>
                  </div>
                )}
                {(() => {
                  const authedWithQuota = allProviders.filter(
                    (p) => p.authenticated && p.quotaGroups.length > 0
                  );
                  const anyAuthed = allProviders.some((p) => p.authenticated);
                  if (!anyAuthed) {
                    return (
                      <div className="p-6 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] text-center space-y-2">
                        <div className="text-xs font-medium text-[var(--ink)]">
                          Connect a provider to view live quota
                        </div>
                        <p className="text-xs text-[var(--ink-muted)]">
                          Usage windows for Antigravity and ChatGPT / Codex sync automatically once signed in.
                        </p>
                      </div>
                    );
                  }
                  if (authedWithQuota.length === 0) {
                    return (
                      <div className="p-6 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] text-xs text-[var(--ink-muted)]">
                        No quota buckets returned yet. Click Refresh to check live usage.
                      </div>
                    );
                  }
                  return authedWithQuota.flatMap((provider) =>
                    provider.quotaGroups.map((group) => (
                      <div
                        key={`${provider.providerId}:${group.name}`}
                        className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-semibold text-[var(--ink)]">
                              {group.name}
                            </div>
                            {group.description && (
                              <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5 line-clamp-2">
                                {group.description}
                              </div>
                            )}
                          </div>
                          <span className="px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-secondary)] shrink-0">
                            {provider.providerName}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {group.buckets.map((bucket) => {
                            const pct = Math.max(0, Math.min(100, Math.round(bucket.remainingFraction * 100)));
                            const resetLabel = formatResetTime(bucket.resetTime);
                            return (
                              <div
                                key={bucket.id}
                                className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] space-y-2"
                              >
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="text-xs text-[var(--ink-secondary)]">
                                    {bucket.window === "5h"
                                      ? "5-hour window"
                                      : bucket.window === "7d" || bucket.window === "1w" || bucket.window === "weekly"
                                        ? "Weekly limit"
                                        : `${bucket.window} window`}
                                  </span>
                                  <span className="text-[16px] font-semibold font-mono tracking-tight text-[var(--ink)]">
                                    {pct}%
                                  </span>
                                </div>
                                <div
                                  role="progressbar"
                                  aria-valuenow={pct}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  className="h-1.5 rounded-full bg-[var(--bg-subtle-hover)] overflow-hidden"
                                >
                                  <div
                                    className={`h-full rounded-full ${
                                      pct <= 10
                                        ? "bg-[var(--danger)]"
                                        : pct <= 25
                                          ? "bg-[var(--warning)]"
                                          : "bg-gradient-to-r from-[var(--accent)] to-[var(--success)]"
                                    }`}
                                    style={{ width: `${pct === 0 ? 0 : Math.max(3, pct)}%` }}
                                  />
                                </div>
                                <div className="text-[11px] text-[var(--ink-muted)]">
                                  {resetLabel ??
                                    (pct >= 99
                                      ? "Full quota remaining"
                                      : pct === 0
                                        ? "Quota exhausted"
                                        : "Active window")}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  );
                })()}
              </div>
            )}

            {/* TAB 4: VOICE & PRIMARY MICROPHONE */}
            {section === "voice" && (
              <div className="space-y-4">
                {/* Primary Microphone & Live Test Meter */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[var(--ink)]">
                        Primary microphone
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                        Select which input device SpruceFable captures from during voice dictation.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleMicTest()}
                      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer shrink-0 transition-colors ${
                        testingMic
                          ? "bg-[var(--danger-solid)] text-white hover:opacity-90"
                          : "bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-strong)] text-[var(--ink)]"
                      }`}
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{testingMic ? "Stop test" : "Test mic"}</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    <CustomSelect
                      ariaLabel="Primary microphone"
                      variant="field"
                      placement="down"
                      value={voicePrefs.primaryMicDeviceId}
                      options={micSelectOptions}
                      onChange={(deviceId) => {
                        if (testingMic || startingMicTestRef.current) stopMicTest();
                        const match = micSelectOptions.find((o) => o.value === deviceId);
                        updateVoicePrefs({
                          primaryMicDeviceId: deviceId,
                          primaryMicLabel: deviceId ? match?.label ?? "" : "",
                        });
                        setNotice(
                          deviceId
                            ? `Primary microphone set to ${match?.label ?? "selected device"}.`
                            : "Primary microphone set to System default."
                        );
                      }}
                    />

                    {!hasMicLabels && (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px]">
                        <span className="text-[var(--ink-secondary)]">
                          Grant microphone permission to view exact device names (MacBook Mic, AirPods, USB).
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleGrantMicPermission()}
                          className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 cursor-pointer shrink-0"
                        >
                          Unlock names
                        </button>
                      </div>
                    )}

                    {/* Live input level meter during mic test */}
                    {testingMic && (
                      <div
                        role="status"
                        className="px-3 py-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--accent-ring)] flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2 text-[11.5px] text-[var(--ink)]">
                          <span className="w-2 h-2 rounded-full bg-[var(--success)] animate-pulse" />
                          <span>Listening on active mic... speak to verify level</span>
                        </div>
                        <div className="flex items-center gap-[3px] h-5 shrink-0">
                          {testBars.map((level, idx) => (
                            <span
                              key={idx}
                              className="w-[3px] rounded-full bg-[var(--accent-ink)] transition-all duration-75"
                              style={{ height: `${Math.round(3 + level * 17)}px` }}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Audio signal processing toggles */}
                  <div className="pt-2.5 border-t border-[var(--border)] grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {(
                      [
                        ["echoCancellation", "Echo cancellation"],
                        ["noiseSuppression", "Noise suppression"],
                        ["autoGainControl", "Auto gain"],
                      ] as const
                    ).map(([key, label]) => (
                      <div
                        key={key}
                        className="px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-between gap-2"
                      >
                        <span className="text-[11.5px] text-[var(--ink-secondary)]">{label}</span>
                        <ToggleSwitch
                          checked={voicePrefs[key]}
                          onChange={(val) => {
                            const nextPrefs = { ...voicePrefs, [key]: val };
                            updateVoicePrefs({ [key]: val });
                            if (testingMic) {
                              void handleToggleMicTest(nextPrefs);
                            }
                          }}
                          ariaLabel={label}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* On-device Whisper Model & Language */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] text-[var(--accent-ink)] flex items-center justify-center shrink-0">
                        <Mic className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[13px] font-semibold text-[var(--ink)]">
                          On-device Whisper engine
                        </div>
                        <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5 leading-relaxed">
                          Transcribed locally in Node at 16kHz. Audio never leaves your machine.
                        </div>
                      </div>
                    </div>
                    {voiceStatus?.ready && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[var(--success-soft)] text-[var(--success)] shrink-0">
                        Ready locally
                      </span>
                    )}
                  </div>

                  {voiceStatus?.lastError && (
                    <div className="px-3 py-2 rounded-lg bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
                      {voiceStatus.lastError}
                    </div>
                  )}

                  {!voiceStatus ? (
                    <div className="pt-2 border-t border-[var(--border)] text-xs text-[var(--ink-muted)] flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Loading local voice engine status...</span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border)]">
                      <div className="space-y-1.5">
                        <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                          Whisper model
                        </label>
                        <CustomSelect
                          ariaLabel="Local voice model"
                          variant="field"
                          placement="up"
                          disabled={switchingVoice}
                          value={voiceStatus.activeModelId}
                          options={voiceStatus.models.map((m) => ({
                            value: m.id,
                            label: m.name,
                            description: m.description,
                            badge: m.sizeLabel,
                            icon: <Mic className="w-3.5 h-3.5" />,
                          }))}
                          onChange={async (modelId) => {
                            setSwitchingVoice(true);
                            setError(null);
                            setNotice(null);
                            try {
                              const next = await api.setVoiceModel(modelId, true);
                              onVoiceStatusChange(next);
                              const friendlyName =
                                voiceStatus.models.find((m) => m.id === modelId)?.name ?? modelId;
                              setNotice(`Switching local voice model to ${friendlyName}...`);
                            } catch (err) {
                              setError(err instanceof Error ? err.message : String(err));
                            } finally {
                              setSwitchingVoice(false);
                            }
                          }}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                          Transcription language
                        </label>
                        <CustomSelect
                          ariaLabel="Transcription language"
                          variant="field"
                          placement="up"
                          searchable
                          searchPlaceholder="Search languages..."
                          emptySearchLabel="No matching language"
                          disabled={savingLang}
                          value={voiceStatus.language || "auto"}
                          options={LANGUAGE_OPTIONS.map((o) => ({
                            ...o,
                            icon: <Languages className="w-3.5 h-3.5" />,
                          }))}
                          onChange={async (lang) => {
                            setSavingLang(true);
                            setError(null);
                            try {
                              const next = await api.setVoiceLanguage(lang);
                              onVoiceStatusChange(next);
                              if (voiceStatus.activeModelId.endsWith(".en") && lang !== "auto" && lang !== "en") {
                                setNotice(
                                  "Language saved. Switch to Whisper Large v3 Turbo (Best Accuracy) for non-English dictation."
                                );
                              } else {
                                setNotice("Transcription language updated.");
                              }
                            } catch (err) {
                              setError(err instanceof Error ? err.message : String(err));
                            } finally {
                              setSavingLang(false);
                            }
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {voiceStatus &&
                    voiceStatus.activeModelId.endsWith(".en") &&
                    voiceStatus.language &&
                    voiceStatus.language !== "auto" &&
                    voiceStatus.language !== "en" && (
                      <div
                        role="status"
                        className="px-3 py-2.5 rounded-lg bg-[var(--warning-soft)] border border-[var(--warning)]/30 text-[11.5px] text-[var(--warning)] flex items-center justify-between gap-2.5 flex-wrap"
                      >
                        <span>
                          Active model{" "}
                          <strong>
                            {voiceStatus.models.find((m) => m.id === voiceStatus.activeModelId)?.name ??
                              voiceStatus.activeModelId}
                          </strong>{" "}
                          is English-only, so{" "}
                          <strong>
                            {LANGUAGE_OPTIONS.find((l) => l.value === voiceStatus.language)?.label ??
                              voiceStatus.language}
                          </strong>{" "}
                          transcription may be inaccurate.
                        </span>
                        <button
                          type="button"
                          disabled={switchingVoice}
                          onClick={async () => {
                            const multilingualModel = voiceStatus.models.find(
                              (m) => !m.id.endsWith(".en")
                            );
                            const multilingual =
                              multilingualModel?.id ?? "onnx-community/whisper-large-v3-turbo";
                            setSwitchingVoice(true);
                            setError(null);
                            try {
                              const next = await api.setVoiceModel(multilingual, true);
                              onVoiceStatusChange(next);
                              setNotice(
                                `Switching local voice model to ${multilingualModel?.name ?? multilingual}...`
                              );
                            } catch (err) {
                              setError(err instanceof Error ? err.message : String(err));
                            } finally {
                              setSwitchingVoice(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[var(--bg-surface)] text-[var(--ink)] border border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] cursor-pointer disabled:opacity-45 shrink-0"
                        >
                          Switch to multilingual
                        </button>
                      </div>
                    )}

                  {voiceStatus && (switchingVoice || voiceStatus.loading) && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
                        <span>
                          {voiceStatus.progressLabel ?? "Downloading local Whisper weights..."}
                        </span>
                      </div>
                      {typeof voiceStatus.progress === "number" && (
                        <div className="h-1.5 rounded-full bg-[var(--bg-subtle-hover)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                            style={{ width: `${Math.max(4, voiceStatus.progress)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* UAT Video Narration (Local Kokoro-82M Neural TTS) */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-[var(--warning-soft)] text-[var(--warning)] flex items-center justify-center shrink-0">
                        <Video className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[13px] font-semibold text-[var(--ink)]">
                          UAT video narration (Kokoro-82M)
                        </div>
                        <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5 leading-relaxed">
                          Natural local neural voice used by QA when recording narrated UAT walkthrough videos.
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                        uatCaps?.kokoroReady
                          ? "bg-[var(--success-soft)] text-[var(--success)]"
                          : "bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                      }`}
                    >
                      {uatCaps?.kokoroReady ? "Ready locally" : "Kokoro Neural"}
                    </span>
                  </div>

                  <div className="pt-2 border-t border-[var(--border)] flex flex-col sm:flex-row sm:items-end gap-2.5">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                        Narration voice
                      </label>
                      <CustomSelect
                        ariaLabel="UAT narration voice"
                        variant="field"
                        placement="up"
                        disabled={savingUatVoice || !uatCaps?.voices?.length}
                        value={uatCaps?.defaultVoice ?? "af_heart"}
                        options={(uatCaps?.voices ?? []).map((v) => ({
                          value: v.id,
                          label: `${v.name} (${v.accent}, ${v.gender})`,
                          description: v.description,
                          badge: v.grade,
                          icon: <Volume2 className="w-3.5 h-3.5" />,
                        }))}
                        onChange={async (voiceId) => {
                          stopVoicePreview();
                          setSavingUatVoice(true);
                          setError(null);
                          try {
                            const next = await api.setUatVoice(voiceId, false);
                            setUatCaps(next);
                            const picked = next.voices?.find((v) => v.id === voiceId);
                            setNotice(
                              `UAT narration voice set to Kokoro ${picked?.name ?? voiceId}.`
                            );
                          } catch (err) {
                            setError(err instanceof Error ? err.message : String(err));
                          } finally {
                            setSavingUatVoice(false);
                          }
                        }}
                      />
                    </div>

                    <button
                      type="button"
                      disabled={savingUatVoice}
                      onClick={async () => {
                        if (previewingUatVoice) {
                          stopVoicePreview();
                          return;
                        }
                        setPreviewingUatVoice(true);
                        setError(null);
                        const ac = new AbortController();
                        previewAbortRef.current = ac;
                        try {
                          const voiceId = uatCaps?.defaultVoice ?? "af_heart";
                          const blob = await api.previewUatVoice(voiceId, ac.signal);
                          if (ac.signal.aborted) return;
                          const url = URL.createObjectURL(blob);
                          previewUrlRef.current = url;
                          const audio = new Audio(url);
                          previewAudioRef.current = audio;
                          audio.onended = () => stopVoicePreview();
                          audio.onerror = () => stopVoicePreview();
                          await audio.play();
                          setUatCaps((prev) => (prev ? { ...prev, kokoroReady: true } : prev));
                        } catch (err) {
                          const aborted =
                            ac.signal.aborted ||
                            (err instanceof DOMException && err.name === "AbortError");
                          stopVoicePreview();
                          if (!aborted) {
                            setError(err instanceof Error ? err.message : String(err));
                          }
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 h-[38px] px-3.5 rounded-lg text-[12px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-strong)] text-[var(--ink)] cursor-pointer disabled:opacity-45 shrink-0 transition-colors"
                    >
                      {previewingUatVoice ? (
                        <>
                          <Square className="w-3 h-3 fill-current text-[var(--danger)]" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                          <span>Preview voice</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-[var(--ink-secondary)]">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                    <span>Toggle voice dictation inside composer</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <kbd className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--ink)]">
                      {modKey}+Shift+M
                    </kbd>
                    <span className="text-[var(--ink-muted)]">or</span>
                    <kbd className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--ink)]">
                      Alt+Space
                    </kbd>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: KEYBOARD SHORTCUTS */}
            {section === "shortcuts" && (
              <div className="space-y-4">
                {(
                  [
                    {
                      group: "Navigation",
                      items: [
                        ["Command palette", `${modKey}+K`],
                        ["New thread", `${modKey}+N`],
                        ["Cycle project threads (previous / next)", "Alt+↑ / Alt+↓"],
                        ["Toggle /btw side command sidebar", `${modKey}+/`],
                        ["Find in thread / next match", `${modKey}+F / ${modKey}+G`],
                        ["Filter sidebar threads", `${modKey}+Shift+F`],
                        ["Toggle left sidebar", `${modKey}+B`],
                        ["Toggle right inspector", `${modKey}+Shift+]`],
                        ["Manage project experts", `${modKey}+Shift+E`],
                        ["Automations & background tasks", `${modKey}+Shift+A`],
                        ["Usage & Stats analytics", `${modKey}+Shift+U`],
                        ["Open Settings", `${modKey}+,`],
                        ["Keyboard shortcuts cheat sheet", `${modKey}+?`],
                        ["Toggle project terminal", "Ctrl+`"],
                        ["Stop active turn / close modal", "Esc"],
                      ],
                    },
                    {
                      group: "Composer, Modes & Permissions",
                      items: [
                        [
                          "Send message",
                          enterToSend ? "Enter" : `${modKey}+Enter`,
                        ],
                        [
                          "Insert newline",
                          enterToSend ? "Shift+Enter" : "Enter",
                        ],
                        ["Steer active running turn immediately", `Alt+Enter / ${modKey}+Shift+Enter`],
                        ["Quick rewind & Git checkpoint picker", "Esc Esc"],
                        ["Reverse search prompt history", "Ctrl+R"],
                        ["Stash or restore composer draft", "Ctrl+S"],
                        ["Run local shell command inline", "!command"],
                        ["Recall previous prompt in composer", "↑ / ↓"],
                        ["Allow once / deny in the focused permission card", "Y / N"],
                        ["Tag expert or workspace file", "@"],
                        ["Slash commands (/model, /cost, /rewind, /diff, /plan, /effort, /shortcuts)", "/"],
                        ["Insert emoji shortcode", ":lol:"],
                        ["Toggle voice dictation", `${modKey}+Shift+M / Alt+Space`],
                        ["Paste clipboard image or file", `${modKey}+V`],
                      ],
                    },
                    {
                      group: "Terminal & Experts",
                      items: [
                        ["Stop running terminal command", "Ctrl+C"],
                        ["Browse command history", "↑ / ↓"],
                        ["Save expert playbook / memory", `${modKey}+S`],
                      ],
                    },
                  ] as const
                ).map((block) => (
                  <div
                    key={block.group}
                    className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] overflow-hidden"
                  >
                    <div className="px-3.5 py-2 border-b border-[var(--border)] text-[11px] font-semibold text-[var(--ink-muted)]">
                      {block.group}
                    </div>
                    <div className="divide-y divide-[var(--border)]">
                      {block.items.map(([label, keys]) => (
                        <div
                          key={label}
                          className="px-3.5 py-2 flex items-center justify-between gap-3 text-[12px]"
                        >
                          <span className="text-[var(--ink-secondary)]">{label}</span>
                          <kbd className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--ink)] shrink-0">
                            {keys}
                          </kbd>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* TAB 6: RUNTIME & LOCAL DATA */}
            {section === "advanced" && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--ink)]">
                      Antigravity CLI binary path
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      Leave blank to auto-detect on PATH and ~/.local/bin/agy.
                    </div>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveBinaryPath("antigravity");
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      aria-label="Antigravity CLI binary path"
                      value={customPath}
                      onChange={(e) => setCustomPath(e.target.value)}
                      placeholder="~/.local/bin/agy"
                      className="flex-1 px-3 py-2 rounded-lg text-xs font-mono bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                    />
                    <button
                      type="submit"
                      disabled={checking}
                      className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)] cursor-pointer disabled:opacity-50"
                    >
                      Save
                    </button>
                  </form>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-mono text-[var(--ink-muted)] truncate">
                      Detected: {agyStatus?.binaryPath ?? "None"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSaveBinaryPath("antigravity", null)}
                      disabled={checking}
                      className="text-xs text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      Reset to auto
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--ink)]">
                      Codex / ChatGPT CLI binary path
                    </div>
                    <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      Auto-detects ChatGPT.app bundled Codex CLI, Homebrew, and PATH.
                    </div>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveBinaryPath("codex");
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      aria-label="Codex CLI binary path"
                      value={codexCustomPath}
                      onChange={(e) => setCodexCustomPath(e.target.value)}
                      placeholder="/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"
                      className="flex-1 px-3 py-2 rounded-lg text-xs font-mono bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                    />
                    <button
                      type="submit"
                      disabled={checking}
                      className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)] cursor-pointer disabled:opacity-50"
                    >
                      Save
                    </button>
                  </form>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-mono text-[var(--ink-muted)] truncate">
                      Detected: {codexStatus?.binaryPath ?? "None"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSaveBinaryPath("codex", null)}
                      disabled={checking}
                      className="text-xs text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      Reset to auto
                    </button>
                  </div>
                </div>

                {/* Local runtime & storage diagnostics */}
                <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
                  <div className="text-[13px] font-semibold text-[var(--ink)]">
                    Local server & workspace diagnostics
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11.5px]">
                    <div className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
                      <div className="text-[10.5px] text-[var(--ink-muted)]">Server endpoint</div>
                      <div className="font-mono text-[var(--ink)] mt-0.5 truncate">
                        {window.location.origin}
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
                      <div className="text-[10.5px] text-[var(--ink-muted)]">Realtime WebSocket</div>
                      <div className="flex items-center gap-1.5 mt-0.5 font-medium text-[var(--ink)]">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            wsState === "connected" ? "bg-[var(--success)]" : "bg-[var(--warning)] animate-pulse"
                          }`}
                        />
                        <span>{wsState === "connected" ? "Connected" : "Reconnecting"}</span>
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] col-span-2">
                      <div className="text-[10.5px] text-[var(--ink-muted)]">
                        Active project & expert storage
                      </div>
                      <div className="font-mono text-[var(--ink)] mt-0.5 truncate">
                        {activeProject
                          ? `${activeProject.path} (${
                              activeProject.storeExpertsInRepo
                                ? ".harness/experts"
                                : "~/.bldy app-managed"
                            })`
                          : "No project selected"}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
                    {activeProject && onReindexProject ? (
                      <button
                        type="button"
                        disabled={reindexing}
                        onClick={async () => {
                          setReindexing(true);
                          setError(null);
                          try {
                            await onReindexProject();
                            setNotice(`Re-indexed SQLite FTS5 search for ${activeProject.name}.`);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : String(err));
                          } finally {
                            setReindexing(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-45"
                      >
                        {reindexing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Database className="w-3.5 h-3.5" />
                        )}
                        <span>Re-index active project</span>
                      </button>
                    ) : (
                      <span />
                    )}

                    {onResetUiPrefs && (
                      <button
                        type="button"
                        onClick={() => {
                          const performReset = () => {
                            onResetUiPrefs();
                            setVoicePrefs(loadVoiceInputPrefs());
                            setNotice("Reset UI defaults, microphone preference, and panel sizes.");
                          };
                          if (onRequestConfirm) {
                            onRequestConfirm({
                              title: "Reset UI preferences?",
                              body: "This resets your theme, default thread preferences, microphone selection, and panel sizes back to defaults. Your projects, threads, and experts are not affected.",
                              confirmLabel: "Reset preferences",
                              destructive: true,
                              onConfirm: performReset,
                            });
                            return;
                          }
                          performReset();
                        }}
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset UI preferences</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

function UsageAndFeedback() {
  const [enabled, setEnabled] = useState(sharesUsage);
  const [error, setError] = useState(false);
  return (
    <section aria-label="Usage and feedback" className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-semibold text-[var(--ink)]">Share usage data</h3>
          <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
            Help improve SpruceFable by sharing which views you open and when you send, queue or steer messages.
            No chat text, file paths or user IDs are included.
          </p>
        </div>
        <ToggleSwitch checked={enabled} ariaLabel="Share usage data" onChange={(next) => {
          try {
            setUsageSharing(next);
            setEnabled(next);
            setError(false);
          } catch { setError(true); }
        }} />
      </div>
      {error && <p role="alert">Couldn’t save this preference. Check local storage access.</p>}
      <div className="border-t border-[var(--border)] pt-3">
        <a href="https://stareglare.com/r/sprucefable" target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--accent-ink)] hover:underline">
          Report a bug or share feedback <ExternalLink aria-hidden="true" className="size-3" />
        </a>
        <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
          Opens StareGlare in your browser. You can send feedback even when usage sharing is off.
        </p>
      </div>
    </section>
  );
}
