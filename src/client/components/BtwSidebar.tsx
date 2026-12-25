import { useSidebarSize } from "./SidebarSize";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  CornerUpLeft,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import type {
  ExpertSummary,
  Message,
  PendingPermission,
  Project,
  QueuedCommand,
  Thread,
  ToolCallRecord,
} from "@shared/types";
import {
  handleMacTitlebarDoubleClick,
  handleMacTitlebarMouseDown,
} from "../lib/macWindow";
import {
  extractPreviewableMediaFromMarkdown,
  MarkdownContent,
  safeCopyText,
} from "../lib/markdown";
import { extractVisualBriefs } from "../lib/visualBriefs";
import type { LightboxImageTarget } from "./ImageAnnotationLightbox";
import { VisualBriefCard } from "./VisualBriefCard";

const BTW_SIDEBAR_WIDTH_KEY = "bldy_btw_sidebar_width_v1";

function getMaxBtwWidth(leftWidth: number): number {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const leftReserve = vw >= 1024 ? leftWidth : 0;
  const minMainChat = vw >= 1280 ? 440 : 380;
  const budgetMax = Math.max(420, vw - leftReserve - minMainChat);
  return Math.min(960, budgetMax);
}

function getDefaultBtwWidth(leftWidth: number): number {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  return Math.min(getMaxBtwWidth(leftWidth), Math.min(640, Math.max(460, Math.round(vw * 0.44))));
}

function getWideBtwWidth(leftWidth: number): number {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  return Math.min(getMaxBtwWidth(leftWidth), Math.max(580, Math.round(vw * 0.56)));
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function formatTokensCompact(n: number): string {
  if (!n || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

interface BtwSidebarProps {
  open: boolean;
  enterToSend?: boolean;
  project: Project | null;
  parentThread: Thread | null;
  thread: Thread | null;
  btwThreads: Thread[];
  messages: Message[];
  queuedCommands?: QueuedCommand[];
  pendingPermissions: PendingPermission[];
  pendingPermissionThreadIds?: Set<string>;
  experts: ExpertSummary[];
  livePhase: string | null;
  launching?: boolean;
  focusToken?: number;
  providerLabel?: string;
  modelLabel?: string | null;
  onClose: () => void;
  onSelectBtwThread: (threadId: string) => void;
  onStartNewBtwDraft: () => void;
  onSendBtwPrompt: (content: string, mode?: string) => Promise<void>;
  onDeleteBtwQueuedCommand?: (itemId: string) => Promise<void> | void;
  onUpdateBtwMode?: (mode: string) => Promise<void> | void;
  onDeleteBtwThread?: (threadId: string) => Promise<void> | void;
  onStopBtwThread: () => Promise<void> | void;
  onRetryBtwThread: () => Promise<void> | void;
  onRespondPermission: (requestId: string, optionId: string | null) => Promise<void>;
  onOpenAsMainThread: (threadId: string) => void;
  onSendToMainChat: (text: string) => void;
  onOpenImageLightbox: (target: LightboxImageTarget) => void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}

const BtwToolCallsBlock: React.FC<{
  toolCalls: ToolCallRecord[];
  isStreaming: boolean;
}> = ({ toolCalls, isStreaming }) => {
  const [expanded, setExpanded] = useState(false);
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);

  if (toolCalls.length === 0) return null;

  const runningCount = toolCalls.filter(
    (tc) => tc.status === "in_progress" || tc.status === "pending"
  ).length;
  const failedCount = toolCalls.filter((tc) => tc.status === "failed").length;
  const activeTool =
    [...toolCalls]
      .reverse()
      .find((tc) => tc.status === "in_progress" || tc.status === "pending") ?? null;

  const isOpen = expanded || (isStreaming && runningCount > 0);

  return (
    <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-subtle-hover)]/60 cursor-pointer transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {runningCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-[var(--accent-ink)] animate-spin shrink-0" />
          ) : failedCount > 0 ? (
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
          ) : (
            <Wrench className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          )}
          <span className="text-[12px] font-medium text-[var(--ink-secondary)] truncate">
            {activeTool
              ? activeTool.title
              : `${toolCalls.length} ${toolCalls.length === 1 ? "step" : "steps"} run`}
          </span>
          {failedCount > 0 && (
            <span className="text-[10.5px] font-mono text-[var(--danger)] shrink-0">
              {failedCount} failed
            </span>
          )}
        </div>
        {isOpen ? (
          <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
        )}
      </button>

      {isOpen && (
        <div className="border-t border-[var(--border)] divide-y divide-[var(--border)] max-h-[260px] overflow-y-auto">
          {toolCalls.map((tc) => {
            const isRunning = tc.status === "in_progress" || tc.status === "pending";
            const isFailed = tc.status === "failed";
            const hasDetail = Boolean(tc.outputText?.trim() || tc.diffText?.trim());
            const detailOpen = expandedToolId === tc.toolCallId;
            return (
              <div key={tc.toolCallId} className="px-3 py-1.5 text-[11.5px]">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={!hasDetail}
                    onClick={() =>
                      setExpandedToolId((cur) => (cur === tc.toolCallId ? null : tc.toolCallId))
                    }
                    className={`flex items-center gap-2 min-w-0 text-left ${
                      hasDetail ? "cursor-pointer hover:text-[var(--ink)]" : "cursor-default"
                    }`}
                  >
                    {isRunning ? (
                      <Loader2 className="w-3 h-3 text-[var(--accent-ink)] animate-spin shrink-0" />
                    ) : isFailed ? (
                      <XCircle className="w-3 h-3 text-[var(--danger)] shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3 h-3 text-[var(--success)] shrink-0" />
                    )}
                    <span className="text-[var(--ink-secondary)] truncate">{tc.title}</span>
                  </button>
                  {typeof tc.exitCode === "number" && (
                    <span
                      className={`text-[10px] font-mono shrink-0 ${
                        tc.exitCode === 0 ? "text-[var(--ink-muted)]" : "text-[var(--danger)]"
                      }`}
                    >
                      exit {tc.exitCode}
                    </span>
                  )}
                </div>
                {detailOpen && hasDetail && (
                  <pre className="mt-1.5 p-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] font-mono leading-relaxed text-[var(--ink-secondary)] overflow-x-auto max-h-[160px] overflow-y-auto whitespace-pre-wrap break-words">
                    {(tc.diffText || tc.outputText || "").slice(0, 3500)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const BtwSidebar: React.FC<BtwSidebarProps> = ({
  open,
  enterToSend = true,
  project,
  parentThread,
  thread,
  btwThreads,
  messages,
  queuedCommands = [],
  pendingPermissions,
  pendingPermissionThreadIds,
  experts,
  livePhase,
  launching = false,
  focusToken = 0,
  providerLabel = "Antigravity",
  modelLabel = null,
  onClose,
  onSelectBtwThread,
  onStartNewBtwDraft,
  onSendBtwPrompt,
  onDeleteBtwQueuedCommand,
  onUpdateBtwMode,
  onDeleteBtwThread,
  onStopBtwThread,
  onRetryBtwThread,
  onRespondPermission,
  onOpenAsMainThread,
  onSendToMainChat,
  onOpenImageLightbox,
  onNotify,
}) => {
  const { width: leftWidth } = useSidebarSize();
  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(BTW_SIDEBAR_WIDTH_KEY));
      if (Number.isFinite(saved) && saved >= 420) {
        return Math.min(getMaxBtwWidth(leftWidth), saved);
      }
    } catch {
      // ignore storage error
    }
    return getDefaultBtwWidth(leftWidth);
  });
  const [input, setInput] = useState("");
  const [draftMode, setDraftMode] = useState<string>(() =>
    parentThread?.isRunning ? "plan" : parentThread?.mode ?? "accept-edits"
  );
  const draftModeUserEditedRef = useRef(false);
  const [sending, setSending] = useState(false);

  // Re-sync draftMode only when switching to a fresh draft or parent thread, without clobbering manual user choice
  useEffect(() => {
    if (thread) {
      draftModeUserEditedRef.current = false;
      return;
    }
    draftModeUserEditedRef.current = false;
    setDraftMode(parentThread?.isRunning ? "plan" : parentThread?.mode ?? "accept-edits");
  }, [thread, parentThread?.id]);
  useEffect(() => {
    if (thread || draftModeUserEditedRef.current) return;
    setDraftMode(parentThread?.isRunning ? "plan" : parentThread?.mode ?? "accept-edits");
  }, [thread, parentThread?.isRunning, parentThread?.mode]);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [openThoughtsIds, setOpenThoughtsIds] = useState<Set<string>>(() => new Set());
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [resolvingPermId, setResolvingPermId] = useState<string | null>(null);

  const widthRef = useRef(width);
  widthRef.current = width;
  const leftWidthRef = useRef(leftWidth);
  leftWidthRef.current = leftWidth;
  const asideRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  const isWide = width >= getWideBtwWidth(leftWidth) - 24;

  // Re-clamp width whenever left sidebar opens/closes so main ChatCanvas is never crushed
  useEffect(() => {
    const maxAllowed = getMaxBtwWidth(leftWidth);
    if (widthRef.current > maxAllowed) {
      const clamped = Math.max(420, maxAllowed);
      widthRef.current = clamped;
      setWidth(clamped);
    }
  }, [leftWidth]);

  // Resize drag handler
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const delta = dragRef.current.startX - e.clientX;
      const next = Math.max(
        420,
        Math.min(getMaxBtwWidth(leftWidthRef.current), dragRef.current.startW + delta)
      );
      widthRef.current = next;
      setWidth(next);
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      try {
        window.localStorage.setItem(BTW_SIDEBAR_WIDTH_KEY, String(widthRef.current));
      } catch {
        // ignore storage error
      }
    };
    const onResize = () => {
      const maxAllowed = getMaxBtwWidth(leftWidthRef.current);
      if (widthRef.current > maxAllowed) {
        const clamped = Math.max(420, maxAllowed);
        widthRef.current = clamped;
        setWidth(clamped);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // Escape hierarchy: when /btw is open and no higher modal/listbox/popover/voice/find bar is active,
  // stop /btw (if focused inside /btw & running) or close /btw without ever aborting the main thread
  useEffect(() => {
    if (!open) return;
    const onEscapeCapture = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== "Escape") return;
      const blockingPopovers = document.querySelectorAll(
        '[role="dialog"][aria-modal="true"], [role="listbox"], [role="menu"]:not([data-btw-switcher="true"]), [data-popover-open="true"], [aria-label="Cancel dictation"], [aria-label="Search messages in thread"]'
      );
      if (Array.from(blockingPopovers).some((el) => el.getClientRects().length > 0)) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const focusInsideBtw = Boolean(activeEl && asideRef.current?.contains(activeEl));
      // Yield Escape to inline editors inside the main chat pane (rename/edit message/edit queued prompt)
      if (
        !focusInsideBtw &&
        activeEl &&
        (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA") &&
        activeEl.getAttribute("aria-label") !== "Message composer"
      ) {
        return;
      }
      if (switcherOpen) {
        e.preventDefault();
        e.stopPropagation();
        setSwitcherOpen(false);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (focusInsideBtw && thread?.isRunning) {
        void onStopBtwThread();
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onEscapeCapture, true);
    return () => window.removeEventListener("keydown", onEscapeCapture, true);
  }, [open, switcherOpen, thread?.isRunning, onStopBtwThread, onClose]);

  // Close session switcher on outside click
  useEffect(() => {
    if (!switcherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("mousedown", onDown);
    };
  }, [switcherOpen]);

  // Focus composer when requested (e.g. bare /btw or + New /btw)
  useEffect(() => {
    if (!open || focusToken <= 0) return;
    const timer = window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open, focusToken]);

  // Auto-grow composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(160, Math.max(40, el.scrollHeight))}px`;
  }, [input]);

  // Keep scrolled to bottom while streaming if user hasn't scrolled up
  const lastMessageSig = useMemo(() => {
    const last = messages[messages.length - 1];
    if (!last) return "empty";
    return `${last.id}:${last.content.length}:${last.thoughts.length}:${last.toolCalls.length}:${last.status}`;
  }, [messages]);

  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (!el) return;
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, lastMessageSig, thread?.id, pendingPermissions.length]);

  useEffect(() => {
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
  }, [thread?.id]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = dist < 80;
    isNearBottomRef.current = near;
    setShowScrollBottom(!near && dist > 160);
  }, []);

  const toggleWide = useCallback(() => {
    const target = isWide ? getDefaultBtwWidth(leftWidth) : getWideBtwWidth(leftWidth);
    widthRef.current = target;
    setWidth(target);
    try {
      window.localStorage.setItem(BTW_SIDEBAR_WIDTH_KEY, String(target));
    } catch {
      // ignore storage error
    }
  }, [isWide, leftWidth]);

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if (!trimmed || sending || launching || !project) return;
    const cleaned = trimmed.replace(/^\/btw(?:\s+|$)/i, "").trim();
    if (!cleaned) {
      setInput("");
      return;
    }
    setSending(true);
    setInput("");
    isNearBottomRef.current = true;
    try {
      await onSendBtwPrompt(cleaned, thread ? undefined : draftMode);
    } catch (err) {
      setInput(trimmed);
      onNotify?.("error", err instanceof Error ? err.message : "Could not run /btw command.");
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;

  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id ?? null;
  const isRunning = Boolean(thread?.isRunning) || launching;

  return (
    <>
      {/* Dimmed overlay on smaller viewports */}
      <div
        className="fixed inset-0 z-30 bg-black/45 backdrop-blur-[2px] lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        style={{ width: `${width}px` }}
        className="fixed inset-y-0 right-0 z-40 lg:relative lg:z-auto max-w-[94vw] shrink-0 h-full bg-[var(--bg-canvas)] border-l border-[var(--border)] shadow-2xl lg:shadow-none flex flex-col"
      >
        {/* Left drag-resize handle (supports keyboard arrows and double-click reset) */}
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize /btw sidebar"
          aria-valuemin={420}
          aria-valuemax={getMaxBtwWidth(leftWidth)}
          aria-valuenow={width}
          onMouseDown={(e) => {
            e.preventDefault();
            dragRef.current = { startX: e.clientX, startW: width };
          }}
          onDoubleClick={() => {
            const def = getDefaultBtwWidth(leftWidth);
            widthRef.current = def;
            setWidth(def);
            try {
              window.localStorage.setItem(BTW_SIDEBAR_WIDTH_KEY, String(def));
            } catch {
              // ignore storage error
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              const step = e.shiftKey ? 48 : 20;
              const delta = e.key === "ArrowLeft" ? step : -step;
              const next = Math.max(420, Math.min(getMaxBtwWidth(leftWidth), width + delta));
              widthRef.current = next;
              setWidth(next);
              try {
                window.localStorage.setItem(BTW_SIDEBAR_WIDTH_KEY, String(next));
              } catch {
                // ignore storage error
              }
            }
          }}
          className="hidden lg:block absolute inset-y-0 -left-1 w-2 cursor-ew-resize hover:bg-[var(--accent)]/35 transition-colors z-10"
        />

        <aside
          ref={asideRef}
          role="complementary"
          aria-label="/btw side command sidebar"
          className="flex-1 min-h-0 bg-[var(--bg-canvas)] overflow-hidden flex flex-col"
        >
          {/* Header bar aligned with main ChatCanvas h-12 topbar */}
          <div
            onMouseDown={handleMacTitlebarMouseDown}
            onDoubleClick={handleMacTitlebarDoubleClick}
            className="h-12 px-4 border-b border-[var(--border)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2.5 shrink-0"
          >
            <div ref={switcherRef} className="relative flex items-center gap-2 min-w-0 flex-1">
              <span className="inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px] font-mono font-semibold text-[var(--ink)] shrink-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isRunning ? "bg-[var(--success)] animate-pulse" : "bg-[var(--accent)]"
                  }`}
                />
                <span>/btw</span>
              </span>

              <button
                type="button"
                onClick={() => {
                  if (btwThreads.length > 0) setSwitcherOpen((o) => !o);
                }}
                title={thread?.title || "New /btw side command"}
                className={`flex items-center gap-1 min-w-0 text-left rounded-md px-1.5 py-1 transition-colors ${
                  btwThreads.length > 0
                    ? "hover:bg-[var(--bg-subtle)] cursor-pointer"
                    : "cursor-default"
                }`}
              >
                <span className="text-[13px] font-medium text-[var(--ink)] truncate">
                  {launching
                    ? "Starting side command..."
                    : thread?.title || "Side command"}
                </span>
                {btwThreads.length > 0 && (
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                )}
              </button>

              {switcherOpen && btwThreads.length > 0 && (
                <div
                  role="menu"
                  data-btw-switcher="true"
                  aria-label="Recent /btw sessions"
                  className="studio-popover absolute left-0 top-full mt-1.5 z-50 w-[300px] max-w-[80vw] rounded-xl p-1.5 space-y-0.5"
                >
                  <div className="px-2 py-1 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                    <span>Recent /btw runs ({btwThreads.length})</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSwitcherOpen(false);
                        onStartNewBtwDraft();
                      }}
                      className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline cursor-pointer normal-case font-medium"
                    >
                      <Plus className="w-3 h-3" />
                      <span>New</span>
                    </button>
                  </div>
                  <div className="max-h-[260px] overflow-y-auto space-y-0.5">
                    {btwThreads.map((bt) => {
                      const selected = bt.id === thread?.id;
                      const needsPerm = pendingPermissionThreadIds?.has(bt.id);
                      return (
                        <div
                          key={bt.id}
                          className={`group flex items-center gap-1 rounded-lg transition-colors ${
                            selected
                              ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                              : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSwitcherOpen(false);
                              onSelectBtwThread(bt.id);
                            }}
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-left flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {needsPerm ? (
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-[var(--warning)] animate-pulse shrink-0"
                                  title="Waiting for permission"
                                />
                              ) : bt.isRunning ? (
                                <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] animate-pulse shrink-0" />
                              ) : (
                                <span className="w-1.5 h-1.5 rounded-full bg-[var(--ink-faint)] shrink-0" />
                              )}
                              <span className="text-[12px] truncate">{bt.title}</span>
                            </div>
                            <span className="text-[10.5px] font-mono text-[var(--ink-muted)] shrink-0">
                              {formatShortTime(bt.updatedAt)}
                            </span>
                          </button>
                          {onDeleteBtwThread && (
                            <button
                              type="button"
                              title="Archive /btw session"
                              aria-label={`Archive ${bt.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                void onDeleteBtwThread(bt.id);
                              }}
                              className="w-6 h-6 mr-1 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)]/70 opacity-0 group-hover:opacity-100 cursor-pointer transition-all shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onStartNewBtwDraft}
                title="Start a new /btw side command"
                aria-label="New /btw side command"
                className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>

              {thread && (
                <button
                  type="button"
                  onClick={() => onOpenAsMainThread(thread.id)}
                  title="Open this /btw session as the main thread"
                  aria-label="Open as main thread"
                  className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] inline-flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={toggleWide}
                title={isWide ? "Use standard /btw width" : "Expand /btw sidebar wider"}
                aria-label={isWide ? "Use standard width" : "Expand sidebar wider"}
                className="hidden lg:inline-flex w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] items-center justify-center cursor-pointer transition-colors"
              >
                {isWide ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={onClose}
                title={
                  isRunning
                    ? "Hide /btw sidebar (command keeps running in background)"
                    : "Close /btw sidebar"
                }
                aria-label="Close /btw sidebar"
                className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Live conversation stream */}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5 relative"
          >
            {launching && messages.length === 0 ? (
              <div className="py-10 flex flex-col items-center justify-center text-center gap-2.5 text-[var(--ink-muted)]">
                <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-ink)]" />
                <div className="text-[13px] font-medium text-[var(--ink)]">
                  Launching /btw command...
                </div>
                <div className="text-[12px] text-[var(--ink-muted)]">
                  Running in parallel without interrupting your main chat.
                </div>
              </div>
            ) : !thread && messages.length === 0 ? (
              <div className="py-10 max-w-[440px] mx-auto space-y-4">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[var(--accent-ink)]">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Parallel side command</span>
                  </div>
                  <h2 className="text-[16px] font-semibold text-[var(--ink)]">
                    Run a side task with /btw
                  </h2>
                  <p className="text-[13px] leading-relaxed text-[var(--ink-secondary)] m-0">
                    Ask a quick question, inspect code, run checks, or spin off a parallel task while
                    your main chat keeps going untouched.
                  </p>
                </div>

                {parentThread && (
                  <div className="px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-[12px] text-[var(--ink-secondary)]">
                    <span className="text-[var(--ink-muted)]">Context shared from: </span>
                    <span className="font-medium text-[var(--ink)]">{parentThread.title}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-muted)]">
                    Examples
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      "Summarize what changed in git status",
                      "Check for TypeScript or lint errors",
                      "Explain how routing works in this project",
                    ].map((example) => (
                      <button
                        key={example}
                        type="button"
                        onClick={() => {
                          setInput(example);
                          textareaRef.current?.focus();
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors text-left"
                      >
                        {example}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.role === "user") {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[88%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 bg-[var(--bg-surface)] border border-[var(--border)] text-[13.5px] leading-relaxed text-[var(--ink)] space-y-2">
                        {msg.content && (
                          <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                        )}
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-0.5">
                            {msg.attachments.map((att) =>
                              att.kind === "image" ? (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() =>
                                    onOpenImageLightbox({
                                      src: att.url,
                                      name: att.name,
                                      kind: "image",
                                      localPath: att.localPath,
                                    })
                                  }
                                  className="rounded-lg overflow-hidden border border-[var(--border)] hover:opacity-90 cursor-pointer"
                                >
                                  <img
                                    src={att.url}
                                    alt={att.name}
                                    className="max-h-28 max-w-[180px] object-cover block"
                                  />
                                </button>
                              ) : (
                                <span
                                  key={att.id}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[11px] font-mono text-[var(--ink-secondary)]"
                                >
                                  {att.name}
                                </span>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                const isStreaming = msg.status === "streaming";
                const isLatestAssistant = msg.id === lastAssistantId;
                const thoughtsOpen = openThoughtsIds.has(msg.id);
                const extractedVisual = msg.content ? extractVisualBriefs(msg.content) : null;
                const previewMedia = msg.content
                  ? extractPreviewableMediaFromMarkdown(msg.content, project?.id)
                  : [];
                const imageItems = [
                  ...(msg.attachments ?? [])
                    .filter((a) => a.kind === "image")
                    .map((a) => ({
                      src: a.url,
                      name: a.name,
                      kind: "image" as const,
                      localPath: a.localPath,
                    })),
                  ...previewMedia
                    .filter((m) => m.kind === "image")
                    .map((m) => ({
                      src: m.src,
                      name: m.name,
                      kind: "image" as const,
                      downloadUrl: m.downloadUrl,
                      localPath: m.localPath,
                    })),
                ];

                return (
                  <div key={msg.id} className="space-y-2.5 min-w-0">
                    {/* Live phase indicator */}
                    {isStreaming && (
                      <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px] text-[var(--ink-secondary)]">
                        <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-ink)] shrink-0" />
                        <span>{livePhase || `${providerLabel} working...`}</span>
                      </div>
                    )}

                    {/* Collapsible reasoning / thoughts */}
                    {msg.thoughts?.trim() && (
                      <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenThoughtsIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(msg.id)) next.delete(msg.id);
                              else next.add(msg.id);
                              return next;
                            })
                          }
                          className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] cursor-pointer transition-colors"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Brain className="w-3 h-3" />
                            <span>{isStreaming ? "Thinking..." : "Reasoning"}</span>
                          </span>
                          {thoughtsOpen ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                        </button>
                        {thoughtsOpen && (
                          <div className="px-3 py-2 border-t border-[var(--border)] text-[12px] leading-relaxed text-[var(--ink-muted)] whitespace-pre-wrap break-words max-h-[220px] overflow-y-auto">
                            {msg.thoughts}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Live / completed tool calls */}
                    {msg.toolCalls && msg.toolCalls.length > 0 && (
                      <BtwToolCallsBlock toolCalls={msg.toolCalls} isStreaming={isStreaming} />
                    )}

                    {/* Ordered markdown & visual brief segments */}
                    {extractedVisual && extractedVisual.segments.length > 0 && (
                      <div className="space-y-3 min-w-0">
                        {extractedVisual.segments.map((seg, idx) =>
                          seg.type === "visual" ? (
                            <VisualBriefCard
                              key={`${msg.id}-seg-${idx}`}
                              brief={seg.brief}
                              experts={experts}
                              onCopy={safeCopyText}
                              renderMarkdown={(content, compact) => (
                                <MarkdownContent
                                  content={content}
                                  compact={compact}
                                  projectId={project?.id}
                                  onOpenLightbox={(src, name) =>
                                    onOpenImageLightbox({ src, name, kind: "image" })
                                  }
                                />
                              )}
                              onTriggerAction={(promptText) => {
                                setInput(promptText);
                                textareaRef.current?.focus();
                              }}
                            />
                          ) : seg.content.trim() ? (
                            <div
                              key={`${msg.id}-seg-${idx}`}
                              className="text-[13.5px] leading-relaxed text-[var(--ink)] min-w-0"
                            >
                              <MarkdownContent
                                content={seg.content}
                                projectId={project?.id}
                                onOpenLightbox={(src, name) =>
                                  onOpenImageLightbox({ src, name, kind: "image" })
                                }
                              />
                            </div>
                          ) : null
                        )}
                      </div>
                    )}

                    {/* Inline image previews */}
                    {imageItems.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {imageItems.map((img, idx) => (
                          <button
                            key={`${img.src}-${idx}`}
                            type="button"
                            onClick={() =>
                              onOpenImageLightbox({
                                ...img,
                                gallery: imageItems,
                              })
                            }
                            className="rounded-lg overflow-hidden border border-[var(--border)] bg-[var(--bg-surface)] hover:opacity-90 cursor-pointer text-left"
                          >
                            <img
                              src={img.src}
                              alt={img.name}
                              className="w-full h-28 object-cover block"
                            />
                            <div className="px-2 py-1 text-[10.5px] text-[var(--ink-muted)] truncate">
                              {img.name}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Cancelled / Error states */}
                    {msg.status === "cancelled" && (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--bg-subtle)] text-[11.5px] text-[var(--ink-muted)]">
                        <span>{msg.errorMessage || "Stopped before completion."}</span>
                      </div>
                    )}

                    {msg.status === "error" && (
                      <div className="p-3 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger)]/25 text-[12px] text-[var(--danger)] flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2 min-w-0">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span className="break-words">
                            {msg.errorMessage || "The /btw command failed unexpectedly."}
                          </span>
                        </div>
                        {isLatestAssistant && (
                          <button
                            type="button"
                            onClick={() => void onRetryBtwThread()}
                            className="px-2 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--ink)] text-[11px] font-medium hover:bg-[var(--bg-surface-hover)] cursor-pointer shrink-0"
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    )}

                    {/* Completed action footer */}
                    {!isStreaming && (
                      <div className="pt-0.5 flex flex-wrap items-center gap-3 text-[11.5px] text-[var(--ink-muted)]">
                        {msg.content && (
                          <button
                            type="button"
                            onClick={async () => {
                              await safeCopyText(msg.content);
                              setCopiedMessageId(msg.id);
                              window.setTimeout(
                                () => setCopiedMessageId((cur) => (cur === msg.id ? null : cur)),
                                1400
                              );
                            }}
                            className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors"
                          >
                            {copiedMessageId === msg.id ? (
                              <Check className="w-3 h-3 text-[var(--success)]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedMessageId === msg.id ? "Copied" : "Copy"}</span>
                          </button>
                        )}

                        {msg.content && (
                          <button
                            type="button"
                            onClick={() => {
                              onSendToMainChat(msg.content);
                              onNotify?.("info", "Inserted /btw result into main chat draft.");
                            }}
                            title="Insert this /btw answer into the main chat input"
                            className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors"
                          >
                            <CornerUpLeft className="w-3 h-3" />
                            <span>Send to main chat</span>
                          </button>
                        )}

                        {isLatestAssistant && !isRunning && (
                          <button
                            type="button"
                            onClick={() => void onRetryBtwThread()}
                            className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Retry</span>
                          </button>
                        )}

                        {msg.usage && msg.usage.totalTokens > 0 && (
                          <span className="font-mono text-[10.5px]">
                            {formatTokensCompact(msg.usage.totalTokens)} tokens
                          </span>
                        )}

                        <span className="font-mono text-[10.5px]">
                          {formatShortTime(msg.createdAt)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Inline permission prompts for the running /btw thread */}
            {pendingPermissions.length > 0 && (
              <div className="space-y-2 pt-1">
                {pendingPermissions.map((perm) => {
                  const busy = resolvingPermId === perm.requestId;
                  const rawDetail =
                    perm.rawInput && typeof perm.rawInput === "object"
                      ? (() => {
                          const obj = perm.rawInput as Record<string, unknown>;
                          const cmd = obj.command ?? obj.cmd ?? obj.path ?? obj.file_path ?? obj.url;
                          if (typeof cmd === "string" && cmd.trim()) return cmd.trim();
                          try {
                            const serialized = JSON.stringify(obj, null, 2);
                            return serialized !== "{}" ? serialized.slice(0, 600) : "";
                          } catch {
                            return "";
                          }
                        })()
                      : typeof perm.rawInput === "string"
                        ? perm.rawInput.trim().slice(0, 600)
                        : "";
                  return (
                    <div
                      key={perm.requestId}
                      className="rounded-xl bg-[var(--bg-surface)] border border-[var(--warning)]/40 p-3 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <ShieldAlert className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium text-[var(--ink)]">
                              Permission needed for /btw
                            </div>
                            <div className="text-[11.5px] text-[var(--ink-secondary)] break-words mt-0.5">
                              {perm.title}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          title="Dismiss / deny permission"
                          onClick={async () => {
                            setResolvingPermId(perm.requestId);
                            try {
                              await onRespondPermission(perm.requestId, null);
                            } finally {
                              setResolvingPermId((cur) => (cur === perm.requestId ? null : cur));
                            }
                          }}
                          className="w-6 h-6 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {rawDetail && (
                        <pre className="m-0 p-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[11px] font-mono text-[var(--ink-secondary)] whitespace-pre-wrap break-all max-h-[120px] overflow-y-auto">
                          {rawDetail}
                        </pre>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {perm.options.map((opt) => {
                          const isAllow = opt.kind.startsWith("allow");
                          return (
                            <button
                              key={opt.optionId}
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setResolvingPermId(perm.requestId);
                                try {
                                  await onRespondPermission(perm.requestId, opt.optionId);
                                } finally {
                                  setResolvingPermId((cur) =>
                                    cur === perm.requestId ? null : cur
                                  );
                                }
                              }}
                              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-medium cursor-pointer disabled:opacity-50 transition-colors ${
                                isAllow
                                  ? "bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90"
                                  : "bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                              }`}
                            >
                              {opt.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Visible queued follow-up tray inside /btw */}
          {queuedCommands.length > 0 && (
            <div className="px-4 pt-2 pb-1 border-t border-[var(--border)] bg-[var(--bg-canvas)] space-y-1">
              <div className="flex items-center justify-between text-[10.5px] font-medium text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[var(--accent-ink)]" />
                  <span>Queued in /btw ({queuedCommands.length})</span>
                </span>
                <span>Runs next</span>
              </div>
              <div className="space-y-1 max-h-[110px] overflow-y-auto">
                {queuedCommands.map((qc, idx) => (
                  <div
                    key={qc.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px]"
                  >
                    <span className="text-[var(--ink-secondary)] truncate">
                      {idx === 0 ? "Next: " : ""}
                      {qc.content}
                    </span>
                    {onDeleteBtwQueuedCommand && (
                      <button
                        type="button"
                        onClick={() => void onDeleteBtwQueuedCommand(qc.id)}
                        title="Remove queued follow-up"
                        aria-label="Remove queued follow-up"
                        className="w-5 h-5 rounded inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--danger)] cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Composer dock */}
          <div className="px-4 pb-3 pt-2 border-t border-[var(--border)] bg-[var(--bg-canvas)] shrink-0 relative">
            {showScrollBottom && (
              <div className="absolute -top-9 left-1/2 -translate-x-1/2 z-20">
                <button
                  type="button"
                  onClick={() => {
                    isNearBottomRef.current = true;
                    setShowScrollBottom(false);
                    const el = scrollRef.current;
                    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-md text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--bg-surface-hover)] cursor-pointer transition-colors"
                >
                  <ArrowDown className="w-3 h-3" />
                  <span>Jump to latest</span>
                </button>
              </div>
            )}

            <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] overflow-hidden">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  const shouldSend = enterToSend
                    ? e.key === "Enter" && !e.shiftKey
                    : e.key === "Enter" && (e.metaKey || e.ctrlKey);
                  if (shouldSend) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                placeholder={
                  !project
                    ? "Select a project first..."
                    : thread
                      ? "Follow up in /btw..."
                      : "What should /btw do?"
                }
                disabled={!project}
                className="w-full min-h-[40px] max-h-[160px] px-3 pt-2.5 pb-1 bg-transparent text-[13.5px] leading-snug text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-none focus:outline-none disabled:opacity-50"
              />

              <div className="px-2.5 pb-2 pt-0.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 text-[11px] text-[var(--ink-muted)]">
                  <Terminal className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {modelLabel || providerLabel}
                    {parentThread && !thread ? ` · context from ${parentThread.title}` : ""}
                  </span>
                  {(() => {
                    const effectiveMode = thread?.mode ?? draftMode;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          const order = ["plan", "accept-edits", "bypass"];
                          const normalized = effectiveMode === "auto" ? "bypass" : effectiveMode;
                          const cur = order.indexOf(normalized);
                          const nextMode = order[(cur + 1) % order.length];
                          if (thread && onUpdateBtwMode) {
                            void onUpdateBtwMode(nextMode);
                          } else {
                            draftModeUserEditedRef.current = true;
                            setDraftMode(nextMode);
                          }
                        }}
                        title="Click to cycle /btw permission mode (Read-only / Accept edits / Full access)"
                        className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors shrink-0"
                      >
                        {effectiveMode === "plan"
                          ? "Read-only"
                          : effectiveMode === "bypass" || effectiveMode === "auto"
                            ? "Full access"
                            : "Accept edits"}
                      </button>
                    );
                  })()}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isRunning && (
                    <button
                      type="button"
                      disabled={!thread}
                      onClick={() => void onStopBtwThread()}
                      title={thread ? "Stop /btw command" : "Starting /btw session..."}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-medium bg-[var(--danger-solid)] text-white hover:opacity-90 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-opacity"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span>Stop</span>
                    </button>
                  )}

                  {(!isRunning || input.trim().length > 0) && (
                    <button
                      type="button"
                      onClick={() => void handleSubmit()}
                      disabled={!input.trim() || sending || launching || !project}
                      aria-label={isRunning ? "Queue follow-up in /btw" : "Send to /btw"}
                      title={isRunning ? "Queue follow-up in /btw" : "Send to /btw"}
                      className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed transition-opacity"
                    >
                      {sending ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <ArrowUp className="w-3 h-3 stroke-[2.25]" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
};
