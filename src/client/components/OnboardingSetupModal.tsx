import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Layers,
  Loader2,
  Palette,
  ShieldCheck,
  Sparkles,
  Terminal,
  Video,
  Volume2,
  Zap,
} from "lucide-react";
import type {
  AppPreferences,
  ConsultationDepth,
  ProviderStatus,
  UatCapabilities,
} from "../../shared/types";
import type { DraftThreadPrefs } from "./ChatCanvas";
import { SpruceFableLogo } from "./BldyLogo";
import { api } from "../lib/api";
import { THEME_PRESETS, type BldyThemeConfig } from "../lib/themes";

export const ONBOARDING_SEEN_STORAGE_KEY = "sprucefable_onboarding_v1";

interface OnboardingSetupModalProps {
  open: boolean;
  appSettings: AppPreferences;
  providers: ProviderStatus[];
  activeProviderId: string;
  draftPrefs: DraftThreadPrefs;
  enterToSend: boolean;
  showTerminalTab: boolean;
  themeConfig: BldyThemeConfig;
  onUpdateAppSettings: (patch: Partial<AppPreferences>) => Promise<void> | void;
  onSetActiveProvider: (providerId: string) => Promise<void> | void;
  onUpdateDefaultPrefs: (patch: Partial<DraftThreadPrefs>) => void;
  onSetEnterToSend: (val: boolean) => void;
  onSetShowTerminalTab: (val: boolean) => void;
  onChangeTheme: (next: BldyThemeConfig) => void;
  onComplete: (skipped?: boolean) => Promise<void> | void;
}

type SetupStep = 0 | 1 | 2;

const FEATURED_THEME_IDS = ["codex", "emerald-night", "obsidian", "codex-light"] as const;

const PERMISSION_CARDS: Array<{
  value: string;
  label: string;
  hint: string;
}> = [
  {
    value: "default",
    label: "Ask permissions",
    hint: "Confirm file edits and shell commands",
  },
  {
    value: "accept-edits",
    label: "Accept edits",
    hint: "Auto-approve edits, ask for shell",
  },
  {
    value: "bypass",
    label: "Full access",
    hint: "Run edits and commands without asking",
  },
  {
    value: "plan",
    label: "Read-only",
    hint: "Plan and advise without writing files",
  },
];

const TEAM_DEPTH_CARDS: Array<{
  value: ConsultationDepth;
  label: string;
  tag: string;
  hint: string;
}> = [
  {
    value: "auto_fast",
    label: "Auto-fast",
    tag: "Recommended",
    hint: "Fast single-pass routing with matching specialist playbooks",
  },
  {
    value: "deep_panel",
    label: "Deep panel",
    tag: "More tokens",
    hint: "Multi-expert debate and critique on architecture and product work",
  },
  {
    value: "off",
    label: "Direct",
    tag: "Lowest tokens",
    hint: "Single agent without automatic specialist consultation",
  },
];

const SetupToggle: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
      checked ? "bg-[var(--accent)]" : "bg-[var(--bg-subtle-hover)] border border-[var(--border-strong)]"
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
        checked ? "translate-x-[18px]" : "translate-x-[3px]"
      }`}
    />
  </button>
);

export const OnboardingSetupModal: React.FC<OnboardingSetupModalProps> = ({
  open,
  appSettings,
  providers,
  activeProviderId,
  draftPrefs,
  enterToSend,
  showTerminalTab,
  themeConfig,
  onUpdateAppSettings,
  onSetActiveProvider,
  onUpdateDefaultPrefs,
  onSetEnterToSend,
  onSetShowTerminalTab,
  onChangeTheme,
  onComplete,
}) => {
  const [step, setStep] = useState<SetupStep>(0);
  const [saving, setSaving] = useState(false);
  const [signingInId, setSigningInId] = useState<string | null>(null);
  const [signInNote, setSignInNote] = useState<string | null>(null);
  const [uatCaps, setUatCaps] = useState<UatCapabilities | null>(null);
  const [savingVoice, setSavingVoice] = useState(false);
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | "unsupported">(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    return Notification.permission;
  });

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);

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
    setPreviewingVoiceId(null);
  }, []);

  useEffect(() => {
    if (!open) {
      stopVoicePreview();
      return;
    }
    setStep(0);
    setSignInNote(null);
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotifPerm(Notification.permission);
    }
    let cancelled = false;
    void api
      .getUatStatus(false)
      .then((caps) => {
        if (!cancelled) setUatCaps(caps);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stopVoicePreview();
    };
  }, [open, stopVoicePreview]);

  const handleFinish = useCallback(
    async (skipped = false) => {
      if (saving) return;
      stopVoicePreview();
      setSaving(true);
      try {
        await onComplete(skipped);
      } finally {
        setSaving(false);
      }
    },
    [saving, stopVoicePreview, onComplete]
  );

  const dialogRef = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const prior = document.activeElement;
    // Native modality also covers siblings added later (portals and live panels).
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[aria-current=step]")?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (prior instanceof HTMLElement && prior.isConnected) prior.focus({ preventScroll: true });
    };
  }, [open]);

  const ordered = useMemo(() => {
    const rank = (p: ProviderStatus) => (p.authenticated ? 4 : p.installed ? 2 : 0) +
      Number(p.providerId === activeProviderId);
    return [...providers].sort((a, b) => rank(b) - rank(a));
  }, [providers, activeProviderId]);
  const activeProvider = ordered[0];
  const offline = !activeProvider?.authenticated;

  const thoughtOptions = useMemo(() => {
    if (activeProvider?.thoughtLevels?.length) {
      return activeProvider.thoughtLevels;
    }
    return [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
      { value: "xhigh", name: "Extra" },
    ];
  }, [activeProvider]);

  const featuredThemes = useMemo(
    () =>
      FEATURED_THEME_IDS.map((id) => THEME_PRESETS.find((t) => t.id === id)).filter(
        (t): t is (typeof THEME_PRESETS)[number] => Boolean(t)
      ),
    []
  );

  const activeThemeName = useMemo(
    () => THEME_PRESETS.find((t) => t.id === themeConfig.presetId)?.name ?? "Custom",
    [themeConfig.presetId]
  );

  const normalizedPermission =
    draftPrefs.expertsOnly || draftPrefs.mode === "plan"
      ? "plan"
      : draftPrefs.mode === "bypass"
        ? "bypass"
        : draftPrefs.mode === "accept-edits"
          ? "accept-edits"
          : "default";

  const quickVoices = useMemo(() => {
    const all = uatCaps?.voices ?? [];
    if (all.length === 0) return [];
    const preferredIds = ["af_heart", "af_bella", "am_adam", "bm_george", "af_nova", "bf_emma"];
    const picked = preferredIds
      .map((id) => all.find((v) => v.id === id))
      .filter((v): v is NonNullable<typeof v> => Boolean(v));
    if (picked.length >= 4) return picked.slice(0, 4);
    return all.slice(0, 4);
  }, [uatCaps]);

  const handleSelectTheme = (preset: (typeof THEME_PRESETS)[number]) => {
    onChangeTheme({
      ...themeConfig,
      presetId: preset.id,
      lastDarkPresetId: preset.mode === "dark" ? preset.id : themeConfig.lastDarkPresetId,
      lastLightPresetId: preset.mode === "light" ? preset.id : themeConfig.lastLightPresetId,
      accentOverride: null,
      customOverrides: {},
    });
  };

  const handleSignInProvider = async (providerId: string) => {
    setSigningInId(providerId);
    setSignInNote(null);
    try {
      if (providerId !== activeProviderId) await onSetActiveProvider(providerId);
      const res = await api.startBrowserLogin(providerId);
      setSignInNote(res.message || "Opened sign-in in your browser.");
    } catch (err) {
      setSignInNote(err instanceof Error ? err.message : "Could not launch browser sign-in.");
    } finally {
      setSigningInId(null);
    }
  };

  const handleSelectVoice = async (voiceId: string) => {
    setSavingVoice(true);
    try {
      const updated = await api.setUatVoice(voiceId, false);
      setUatCaps(updated);
    } catch {
      // keep existing selection
    } finally {
      setSavingVoice(false);
    }
  };

  const handlePreviewVoice = async (voiceId: string) => {
    if (previewingVoiceId === voiceId) {
      stopVoicePreview();
      return;
    }
    stopVoicePreview();
    setPreviewingVoiceId(voiceId);
    const controller = new AbortController();
    previewAbortRef.current = controller;
    try {
      const blob = await api.previewUatVoice(voiceId, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => stopVoicePreview();
      audio.onerror = () => stopVoicePreview();
      await audio.play();
    } catch {
      stopVoicePreview();
    }
  };

  const handleEnableNotifications = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
    } catch {
      // ignore
    }
  };

  if (!open) return null;

  const stepTabs: Array<{ idx: SetupStep; label: string; icon: React.ReactNode }> = [
    { idx: 0, label: "Get started", icon: <Cpu className="w-3.5 h-3.5" /> },
    { idx: 1, label: "Review & usage", icon: <Sparkles className="w-3.5 h-3.5" /> },
    { idx: 2, label: "Look & Voice", icon: <Palette className="w-3.5 h-3.5" /> },
  ];

  const teamDepthLabel =
    draftPrefs.consultationDepth === "deep_panel"
      ? "Deep panel"
      : draftPrefs.consultationDepth === "off"
        ? "Direct"
        : "Auto-fast";

  return (
    <dialog
      ref={dialogRef}
      onCancel={event => { event.preventDefault(); void handleFinish(true); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key !== "Tab") return;
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          'button:enabled, input:enabled, select:enabled, a[href], [tabindex="0"]'
        )).filter(el => el.getClientRects().length);
        // WebKit may skip every button when Full Keyboard Access is off.
        event.preventDefault();
        const index = controls.findIndex(control => control === document.activeElement);
        const next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0)
          : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
        controls[next]?.focus();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to SpruceFable setup"
      className="fixed inset-0 m-0 w-screen h-screen max-w-none max-h-none border-0 text-[var(--ink)] z-[96] modal-overlay flex items-center justify-center p-3 backdrop:bg-transparent"
    >
      <div className="studio-modal w-full max-w-[660px] max-h-[calc(100vh-24px)] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="modal-header">
          <div className="flex items-center gap-3 min-w-0">
            <SpruceFableLogo size={34} className="setup-mark rounded-[9px]" />
            <div className="min-w-0">
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[var(--ink)] leading-snug">
                Welcome to SpruceFable
              </h2>
              <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
                Quick first-time setup. Everything can be changed later in Settings.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleFinish(true)}
            className="text-[12px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] px-2.5 py-1 rounded-lg hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors shrink-0"
          >
            Skip
          </button>
        </div>

        {/* Step Navigation Pills */}
        <div className="px-6 py-2.5 bg-[var(--bg-canvas)]/70 border-b border-[var(--border)] flex items-center gap-1.5 shrink-0">
          {stepTabs.map((t) => {
            const active = step === t.idx;
            const completed = step > t.idx;
            return (
              <button
                key={t.idx}
                type="button"
                aria-current={active ? "step" : undefined}
                onClick={() => setStep(t.idx)}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--ink)] border border-[var(--border-strong)]"
                    : completed
                      ? "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                {completed ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
                ) : (
                  <span className={active ? "text-[var(--accent-ink)]" : ""}>{t.icon}</span>
                )}
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div key={step} className={step === 0 ? "flex-1 overflow-y-auto px-5 py-3 space-y-3" : "flex-1 overflow-y-auto px-6 py-5 space-y-4"}>
          {step === 1 && (
            <>
              <div>
                <div className="text-[13.5px] font-semibold text-[var(--ink)]">
                  Tune background verification & token budget
                </div>
                <p className="text-[12px] text-[var(--ink-muted)] mt-0.5 leading-relaxed">
                  Decide how much automatic QA and specialist review runs on your tasks.
                </p>
              </div>

              {/* Featured Card: Auto QA UAT Walkthrough Videos */}
              <div
                data-onboarding-uat-card="true"
                className={`p-4 rounded-xl border space-y-3 transition-colors ${
                  appSettings.autoUatVideoEnabled
                    ? "bg-[var(--bg-canvas)] border-[var(--border-strong)]"
                    : "bg-[var(--bg-canvas)] border-[var(--border)]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        appSettings.autoUatVideoEnabled
                          ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                          : "bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                      }`}
                    >
                      <Video className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13.5px] font-semibold text-[var(--ink)]">
                          Auto-record QA UAT videos
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                            appSettings.autoUatVideoEnabled
                              ? "bg-[var(--success-soft)] text-[var(--success)]"
                              : "bg-[var(--warning-soft)] text-[var(--warning)]"
                          }`}
                        >
                          {appSettings.autoUatVideoEnabled
                            ? "Enabled by default"
                            : "Off · Saving tokens"}
                        </span>
                      </div>
                      <p className="text-[12px] text-[var(--ink-secondary)] mt-1 leading-relaxed">
                        After substantial UI or multi-file builds, the QA expert runs Playwright in the
                        background and records a Kokoro-narrated walkthrough video on your reply.
                      </p>
                    </div>
                  </div>
                  <SetupToggle
                    checked={appSettings.autoUatVideoEnabled}
                    onChange={(next) => void onUpdateAppSettings({ autoUatVideoEnabled: next })}
                    ariaLabel="Auto-record QA UAT verification videos"
                  />
                </div>

                <div className="pt-2.5 border-t border-[var(--border)] flex items-center justify-between gap-3 text-[11.5px] text-[var(--ink-muted)]">
                  <span>
                    {appSettings.autoUatVideoEnabled
                      ? "Want to save tokens? Turn this off to skip automatic background QA runs. Manual Record UAT stays available anytime."
                      : "Automatic background QA is off to save tokens. You can still click Record UAT or ask for a UAT video on any reply."}
                  </span>
                </div>
              </div>

              {/* Card 2: Auto-compact context */}
              <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-secondary)] flex items-center justify-center shrink-0 mt-0.5">
                      <Layers className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[var(--ink)]">
                        Auto-compact long threads
                      </div>
                      <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5 leading-relaxed">
                        Automatically summarizes older turns as context fills up so threads stay sharp and
                        use fewer repeat input tokens.
                      </p>
                    </div>
                  </div>
                  <SetupToggle
                    checked={appSettings.autoCompactEnabled}
                    onChange={(next) => void onUpdateAppSettings({ autoCompactEnabled: next })}
                    ariaLabel="Auto-compact long threads"
                  />
                </div>

                {appSettings.autoCompactEnabled && (
                  <div className="pt-2.5 border-t border-[var(--border)] flex items-center justify-between gap-3">
                    <span className="text-[11.5px] text-[var(--ink-secondary)]">
                      Compact when context usage reaches
                    </span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
                      {[70, 80, 90].map((pct) => {
                        const active = appSettings.autoCompactThresholdPct === pct;
                        return (
                          <button
                            key={pct}
                            type="button"
                            aria-pressed={active}
                            onClick={() => void onUpdateAppSettings({ autoCompactThresholdPct: pct })}
                            className={`h-6 px-2.5 rounded-md text-[11px] font-mono font-medium cursor-pointer transition-colors ${
                              active
                                ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                                : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            {pct}%
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Card 3: Expert team depth */}
              <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-2.5">
                <div>
                  <div className="text-[13px] font-semibold text-[var(--ink)]">
                    Expert team consultation mode
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                    Default specialist routing depth for new threads.
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {TEAM_DEPTH_CARDS.map((opt) => {
                    const selected = draftPrefs.consultationDepth === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onUpdateDefaultPrefs({ consultationDepth: opt.value })}
                        className={`p-3 rounded-xl border text-left cursor-pointer transition-colors space-y-1 ${
                          selected
                            ? "bg-[var(--accent-soft)]/50 border-[var(--accent-ring)]"
                            : "bg-[var(--bg-surface)] border-[var(--border)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[12.5px] font-semibold text-[var(--ink)]">
                            {opt.label}
                          </span>
                          <span className="text-[10px] font-medium text-[var(--ink-muted)]">
                            {opt.tag}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--ink-secondary)] leading-snug">
                          {opt.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
              {/* Thinking level + Composer toggles */}
              <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-semibold text-[var(--ink)]">
                      Default thinking effort
                    </div>
                    <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                      Higher effort thinks deeper; lower effort replies faster and saves tokens.
                    </div>
                  </div>
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] shrink-0">
                    {thoughtOptions.map((opt) => {
                      const active = (draftPrefs.thoughtLevel ?? "high") === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onUpdateDefaultPrefs({ thoughtLevel: opt.value })}
                          className={`h-6 px-2.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                            active
                              ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                              : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {opt.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-semibold text-[var(--ink)]">
                      Press Enter to send
                    </div>
                    <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                      {enterToSend
                        ? "Enter sends; Shift+Enter inserts a new line."
                        : `Enter adds a new line; ${modKey}+Enter sends.`}
                    </div>
                  </div>
                  <SetupToggle
                    checked={enterToSend}
                    onChange={onSetEnterToSend}
                    ariaLabel="Press Enter to send"
                  />
                </div>

                <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Terminal className="w-4 h-4 text-[var(--ink-muted)] mt-0.5 shrink-0" />
                    <div>
                      <div className="text-[12.5px] font-semibold text-[var(--ink)]">
                        Show Terminal tab in sidebar
                      </div>
                      <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                        Hidden by default to keep the workspace clean (Ctrl+` still opens it anytime).
                      </div>
                    </div>
                  </div>
                  <SetupToggle
                    checked={showTerminalTab}
                    onChange={onSetShowTerminalTab}
                    ariaLabel="Show Terminal tab in right sidebar"
                  />
                </div>
              </div>
            </>
          )}

          {step === 0 && (
            <>
              <section className="space-y-2" aria-label="AI provider">
                <h3 className="text-[13px] font-semibold">Connect your AI provider</h3>
                <div className="grid grid-cols-2 gap-2">
                  {ordered.map(p => {
                    const connected = Boolean(p.authenticated);
                    const selected = connected && p.providerId === activeProviderId;
                    return (
                      <button type="button" key={p.providerId}
                        disabled={(!connected && !p.installed) || signingInId !== null}
                        aria-pressed={connected ? selected : undefined}
                        onClick={() => connected
                          ? void Promise.resolve(onSetActiveProvider(p.providerId)).catch(e => setSignInNote(String(e)))
                          : void handleSignInProvider(p.providerId)}
                        className={`p-2.5 text-left rounded-xl border transition-colors enabled:cursor-pointer enabled:hover:border-[var(--accent-ink)] ${selected
                          ? "border-[var(--accent-ring)] bg-[var(--accent-soft)]"
                          : "border-[var(--border)] bg-[var(--bg-canvas)]"}`}>
                        <span className="flex items-center justify-between text-[12.5px] font-semibold">
                          {p.providerName}
                          {selected && <span className="text-[var(--accent-ink)]">Default</span>}
                          {p.installed && !connected && <ExternalLink size={13} />}
                        </span>
                        <span className="block truncate text-[12px] text-[var(--ink-secondary)]">
                          {connected ? (p.accountSummary || "Signed in") : p.installed ? "Detected · Sign in" : "CLI not found"}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {!activeProvider?.installed && offline && (
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {ordered.length ? "No CLI detected. Connect in Settings → Providers before sending." : "Checking providers…"}
                  </p>
                )}
                {signInNote && <p role="status" className="text-xs text-[var(--accent-ink)]">{signInNote}</p>}
              </section>

              {/* Permissions */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--ink-secondary)]" />
                  <span className="text-[12.5px] font-semibold text-[var(--ink)]">
                    Permissions for future chats · existing chats keep their settings
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {PERMISSION_CARDS.map((opt) => {
                    const selected = normalizedPermission === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onUpdateDefaultPrefs({ expertsOnly: false, mode: opt.value })}
                        className={`p-2 rounded-xl border text-left cursor-pointer transition-colors ${
                          selected
                            ? "bg-[var(--accent-soft)]/50 border-[var(--accent-ring)]"
                            : "bg-[var(--bg-surface)] border-[var(--border)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <div className="text-[12px] font-semibold text-[var(--ink)]">{opt.label}</div>
                        <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5">{opt.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                Providers receive prompts and relevant project context. You can change permissions in each chat.
              </p>
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <div className="text-[13.5px] font-semibold text-[var(--ink)]">
                  Pick your studio theme & voice
                </div>
                <p className="text-[12px] text-[var(--ink-muted)] mt-0.5 leading-relaxed">
                  Click any theme to preview it live across your workspace.
                </p>
              </div>

              {/* Theme Swatch Cards */}
              <div className="grid grid-cols-2 gap-2.5">
                {featuredThemes.map((preset) => {
                  const selected = themeConfig.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectTheme(preset)}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-colors space-y-2 ${
                        selected
                          ? "bg-[var(--accent-soft)]/50 border-[var(--accent-ring)]"
                          : "bg-[var(--bg-canvas)] border-[var(--border)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      {/* Mini UI Preview Bar */}
                      <div
                        className="h-12 rounded-lg border border-black/15 overflow-hidden flex"
                        style={{ backgroundColor: preset.palette.bgCanvas }}
                      >
                        <div
                          className="w-1/4 h-full p-1.5 flex flex-col gap-1"
                          style={{ backgroundColor: preset.palette.bgSidebar }}
                        >
                          <div
                            className="h-1.5 w-3/4 rounded-full opacity-75"
                            style={{ backgroundColor: preset.palette.ink }}
                          />
                          <div
                            className="h-1 w-1/2 rounded-full opacity-35"
                            style={{ backgroundColor: preset.palette.inkMuted }}
                          />
                        </div>
                        <div className="flex-1 p-2 flex flex-col justify-between">
                          <div
                            className="h-1.5 w-2/3 rounded-full opacity-70"
                            style={{ backgroundColor: preset.palette.ink }}
                          />
                          <div className="flex items-center justify-between">
                            <div
                              className="h-2.5 w-12 rounded-md"
                              style={{ backgroundColor: preset.palette.bgSurface }}
                            />
                            <div
                              className="h-2.5 w-5 rounded-full"
                              style={{ backgroundColor: preset.palette.accent }}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold text-[var(--ink)] truncate">
                            {preset.name}
                          </div>
                          <div className="text-[11px] text-[var(--ink-muted)] truncate">
                            {preset.tagline}
                          </div>
                        </div>
                        {selected && <Check className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Kokoro UAT Narration Voice */}
              <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Volume2 className="w-3.5 h-3.5 text-[var(--ink-secondary)]" />
                    <span className="text-[12.5px] font-semibold text-[var(--ink)]">
                      UAT narration voice (Kokoro-82M)
                    </span>
                  </div>
                  {!appSettings.autoUatVideoEnabled && (
                    <span className="text-[10.5px] text-[var(--ink-muted)]">Used for manual UAT</span>
                  )}
                </div>
                {quickVoices.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {quickVoices.map((v) => {
                      const active = (uatCaps?.defaultVoice ?? "af_heart") === v.id;
                      const previewing = previewingVoiceId === v.id;
                      return (
                        <div
                          key={v.id}
                          className={`rounded-xl border p-2 flex flex-col gap-1.5 transition-colors ${
                            active
                              ? "bg-[var(--accent-soft)]/50 border-[var(--accent-ring)]"
                              : "bg-[var(--bg-surface)] border-[var(--border)]"
                          }`}
                        >
                          <button
                            type="button"
                            disabled={savingVoice}
                            onClick={() => void handleSelectVoice(v.id)}
                            className="text-left cursor-pointer"
                          >
                            <div className="text-[12px] font-semibold text-[var(--ink)] truncate">
                              {v.name}
                            </div>
                            <div className="text-[10.5px] text-[var(--ink-muted)] truncate">
                              {v.accent}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePreviewVoice(v.id)}
                            className="inline-flex items-center justify-center gap-1 h-6 rounded-md text-[10.5px] font-medium bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                          >
                            {previewing ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Playing</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3 h-3" />
                                <span>Preview</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11.5px] text-[var(--ink-muted)]">
                    Natural local Kokoro voices can be previewed and changed anytime under Settings &gt; Voice.
                  </p>
                )}
              </div>

              {/* Desktop Completion Notifications */}
              {notifPerm !== "unsupported" && (
                <div className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Bell className="w-4 h-4 text-[var(--ink-secondary)] mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-[var(--ink)]">
                        Desktop completion alerts
                      </div>
                      <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                        Get notified when a long build, automation, or QA video finishes while SpruceFable is in the background.
                      </div>
                    </div>
                  </div>
                  {notifPerm === "granted" ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--success-soft)] text-[var(--success)] shrink-0">
                      <Check className="w-3 h-3" />
                      Enabled
                    </span>
                  ) : notifPerm === "denied" ? (
                    <span className="text-[11px] text-[var(--ink-muted)] shrink-0">
                      Blocked in browser
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleEnableNotifications()}
                      className="h-7 px-3 rounded-lg text-[11.5px] font-medium bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] text-[var(--ink)] cursor-pointer shrink-0 transition-colors"
                    >
                      Enable
                    </button>
                  )}
                </div>
              )}

              {/* Ready Summary Strip */}
              <div className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--ink-secondary)]">
                <Zap className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                <span className="font-medium text-[var(--ink)]">Your setup:</span>
                <span>
                  Auto UAT:{" "}
                  <strong className="font-medium text-[var(--ink)]">
                    {appSettings.autoUatVideoEnabled ? "On" : "Off (saving tokens)"}
                  </strong>
                </span>
                <span className="text-[var(--ink-muted)]">·</span>
                <span>
                  Auto-compact:{" "}
                  <strong className="font-medium text-[var(--ink)]">
                    {appSettings.autoCompactEnabled
                      ? `${appSettings.autoCompactThresholdPct}%`
                      : "Off"}
                  </strong>
                </span>
                <span className="text-[var(--ink-muted)]">·</span>
                <span>
                  Team: <strong className="font-medium text-[var(--ink)]">{teamDepthLabel}</strong>
                </span>
                <span className="text-[var(--ink-muted)]">·</span>
                <span>
                  Theme: <strong className="font-medium text-[var(--ink)]">{activeThemeName}</strong>
                </span>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer between">
          <div>
            {step > 0 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 2 ? 1 : 0))}
                className="modal-button"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => setStep(1)}
                className="modal-button"
              >
                <span>Customize</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step === 1 ? (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="modal-button primary"
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : step === 0 && offline && activeProvider?.installed ? (
              <>
                <button type="button" className="modal-button" disabled={saving} onClick={() => void handleFinish(false)}>
                  Continue offline
                </button>
                <button type="button" className="modal-button primary" disabled={!!signingInId}
                  onClick={() => void handleSignInProvider(activeProvider.providerId)}>
                  {signingInId ? "Opening sign-in…" : `Sign in to ${activeProvider.providerName}`}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (!offline && activeProvider.providerId !== activeProviderId) {
                    try {
                      await onSetActiveProvider(activeProvider.providerId);
                    } catch (error) {
                      setSignInNote(error instanceof Error ? error.message : "Couldn’t select provider.");
                      setStep(0);
                      return;
                    }
                  }
                  await handleFinish(false);
                }}
                className="modal-button primary"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>{offline ? "Continue offline" : activeProvider.providerId !== activeProviderId
                  ? `Start with ${activeProvider.providerName}` : "Start using SpruceFable"}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
};
