import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  ArrowRightLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderInput,
  FolderOpen,
  GitBranch,
  GitFork,
  Hash,
  List,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Message, OpenInAppTarget, Project, Thread } from "@shared/types";
import { api } from "../lib/api";
import { safeCopyText } from "../lib/markdown";

type SubmenuId = "copy" | "project" | "section" | "fork" | "open-in";

export interface ThreadActionsMenuProps {
  open: boolean;
  anchorRect: { top: number; left: number; bottom: number; right: number } | null;
  thread: Thread;
  project: Project;
  projects: Project[];
  availableSections: string[];
  messages?: Message[];
  onClose: () => void;
  onTogglePin: (thread: Thread) => void | Promise<void>;
  onStartRename: (thread: Thread) => void;
  onToggleUnread: (thread: Thread) => void | Promise<void>;
  onToggleMute?: (thread: Thread) => void | Promise<void>;
  onMoveToProject: (thread: Thread, targetProjectId: string) => void | Promise<void>;
  onMoveToSection: (thread: Thread, section: string | null) => void | Promise<void>;
  onForkThread: (thread: Thread, options?: { useWorktree?: boolean }) => void | Promise<void>;
  onStartHandoverThread?: () => void;
  onSpawnSubagent?: (thread: Thread) => void;
  onArchive: (thread: Thread) => void;
  onPermanentDelete: (thread: Thread) => void;
  onNotify?: (kind: "info" | "success" | "error", message: string) => void;
}

let cachedOpenInTargets: OpenInAppTarget[] | null = null;

function buildThreadMarkdown(thread: Thread, project: Project, messages: Message[]): string {
  const lines: string[] = [
    `# ${thread.title}`,
    "",
    `- **Project:** ${project.name}`,
    `- **Model:** ${thread.model || thread.providerId}`,
    ...(thread.worktreeBranch ? [`- **Worktree:** \`${thread.worktreeBranch}\``] : []),
    "",
    "---",
    "",
  ];
  for (const m of messages) {
    const who = m.role === "user" ? "User" : m.role === "system" ? "System" : "Assistant";
    lines.push(`## ${who}`, "");
    if (m.content.trim()) {
      lines.push(m.content.trim(), "");
    }
    lines.push("---", "");
  }
  return lines.join("\n");
}

export const ThreadActionsMenu: React.FC<ThreadActionsMenuProps> = ({
  open,
  anchorRect,
  thread,
  project,
  projects,
  availableSections,
  messages,
  onClose,
  onTogglePin,
  onStartRename,
  onToggleUnread,
  onToggleMute,
  onMoveToProject,
  onMoveToSection,
  onForkThread,
  onStartHandoverThread,
  onSpawnSubagent,
  onArchive,
  onPermanentDelete,
  onNotify,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const newSectionInputRef = useRef<HTMLInputElement | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);

  const [activeSubmenu, setActiveSubmenu] = useState<SubmenuId | null>(null);
  const [submenuAnchorTop, setSubmenuAnchorTop] = useState<number>(0);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [submenuPos, setSubmenuPos] = useState<{ top: number; left: number } | null>(null);
  const [creatingSection, setCreatingSection] = useState(false);
  const [newSectionDraft, setNewSectionDraft] = useState("");
  const [openInTargets, setOpenInTargets] = useState<OpenInAppTarget[]>(cachedOpenInTargets ?? []);

  const clearHoverTimer = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      setActiveSubmenu(null);
      setCreatingSection(false);
      setNewSectionDraft("");
      clearHoverTimer();
      return;
    }
    if (!cachedOpenInTargets || cachedOpenInTargets.length === 0) {
      void api
        .listOpenInTargets()
        .then((res) => {
          if (res.targets.length > 0) {
            cachedOpenInTargets = res.targets;
          }
          setOpenInTargets(res.targets);
        })
        .catch(() => undefined);
    }
  }, [open]);

  // Compute main menu position clamped cleanly inside viewport
  useLayoutEffect(() => {
    if (!open || !anchorRect) {
      setMenuPos(null);
      return;
    }
    const menuW = 232;
    const menuH = menuRef.current?.offsetHeight || 420;
    const margin = 10;
    let left = anchorRect.left;
    if (left + menuW > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - menuW - margin);
    }
    left = Math.max(margin, left);

    let top = anchorRect.bottom + 6;
    if (top + menuH > window.innerHeight - margin) {
      const aboveTop = anchorRect.top - menuH - 6;
      top = aboveTop >= margin ? aboveTop : Math.max(margin, window.innerHeight - menuH - margin);
    }
    setMenuPos({ top, left });
  }, [open, anchorRect]);

  // Compute flyout submenu position (right of main menu, flipping left if near viewport edge)
  useLayoutEffect(() => {
    if (!open || !activeSubmenu || !menuRef.current) {
      setSubmenuPos(null);
      return;
    }
    const mainRect = menuRef.current.getBoundingClientRect();
    const subW = submenuRef.current?.offsetWidth || 224;
    const subH = submenuRef.current?.offsetHeight || 220;
    const margin = 10;
    const gap = 6;

    let left = mainRect.right + gap;
    if (left + subW > window.innerWidth - margin) {
      left = Math.max(margin, mainRect.left - subW - gap);
    }
    let top = submenuAnchorTop - 6;
    if (top + subH > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - subH - margin);
    }
    top = Math.max(margin, top);
    setSubmenuPos({ top, left });
  }, [open, activeSubmenu, submenuAnchorTop, openInTargets.length, availableSections.length, creatingSection]);

  // Outside click, scroll close, and keyboard navigation (Arrows, Enter, P, R, U, M, A, Escape)
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || submenuRef.current?.contains(target)) {
        return;
      }
      onClose();
    };
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && (menuRef.current?.contains(target) || submenuRef.current?.contains(target))) {
        return;
      }
      if (!creatingSection) {
        onClose();
      }
    };
    const focusMenuItem = (container: HTMLElement | null, delta: number | "first" | "last") => {
      if (!container) return;
      const items = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      );
      if (items.length === 0) return;
      if (delta === "first") {
        items[0].focus();
        return;
      }
      if (delta === "last") {
        items[items.length - 1].focus();
        return;
      }
      const curIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      const nextIdx =
        curIdx === -1
          ? delta > 0
            ? 0
            : items.length - 1
          : (curIdx + delta + items.length) % items.length;
      items[nextIdx]?.focus();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const inInput =
        activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (creatingSection) {
          setCreatingSection(false);
          setNewSectionDraft("");
        } else if (activeSubmenu) {
          setActiveSubmenu(null);
        } else {
          onClose();
        }
        return;
      }
      if (inInput || e.metaKey || e.ctrlKey || e.altKey) return;

      const inSubmenu = Boolean(activeEl && submenuRef.current?.contains(activeEl));
      const activeContainer = inSubmenu ? submenuRef.current : menuRef.current;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        focusMenuItem(activeContainer, 1);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        focusMenuItem(activeContainer, -1);
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        focusMenuItem(activeContainer, "first");
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        focusMenuItem(activeContainer, "last");
        return;
      }
      if (e.key === "ArrowRight" && !inSubmenu && activeEl?.dataset.submenu) {
        e.preventDefault();
        e.stopPropagation();
        openSubmenu(activeEl.dataset.submenu as SubmenuId, activeEl);
        requestAnimationFrame(() => focusMenuItem(submenuRef.current, "first"));
        return;
      }
      if (e.key === "ArrowLeft" && activeSubmenu) {
        e.preventDefault();
        e.stopPropagation();
        const prevSub = activeSubmenu;
        setActiveSubmenu(null);
        requestAnimationFrame(() => {
          const trigger = menuRef.current?.querySelector<HTMLButtonElement>(
            `[data-submenu="${prevSub}"]`
          );
          trigger?.focus();
        });
        return;
      }

      const key = e.key.toLowerCase();
      if (key === "p") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        void onTogglePin(thread);
      } else if (key === "r") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        onStartRename(thread);
      } else if (key === "u") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        void onToggleUnread(thread);
      } else if (key === "m" && onToggleMute) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        void onToggleMute(thread);
      } else if (key === "a") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        onArchive(thread);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [
    open,
    activeSubmenu,
    creatingSection,
    thread,
    onClose,
    onTogglePin,
    onStartRename,
    onToggleUnread,
    onToggleMute,
    onArchive,
  ]);

  const sortedSections = useMemo(() => {
    const set = new Set<string>(availableSections.filter(Boolean));
    if (thread.section) set.add(thread.section);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [availableSections, thread.section]);

  const activeWorkDir = thread.worktreePath || project.path;

  const openSubmenu = (id: SubmenuId, rowEl: HTMLElement) => {
    clearHoverTimer();
    const r = rowEl.getBoundingClientRect();
    setSubmenuAnchorTop(r.top);
    setActiveSubmenu(id);
    if (id !== "section") {
      setCreatingSection(false);
    }
  };

  const scheduleCloseSubmenu = () => {
    clearHoverTimer();
    if (
      creatingSection ||
      (document.activeElement && submenuRef.current?.contains(document.activeElement))
    ) {
      return;
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      if (
        document.activeElement &&
        submenuRef.current?.contains(document.activeElement)
      ) {
        return;
      }
      setActiveSubmenu(null);
      setCreatingSection(false);
    }, 150);
  };

  const handleShareExport = () => {
    onClose();
    const link = document.createElement("a");
    link.href = `/api/threads/${encodeURIComponent(thread.id)}/export`;
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
    onNotify?.("success", `Exported "${thread.title}" as Markdown.`);
  };

  const handleCopyText = async (text: string, label: string) => {
    onClose();
    const ok = await safeCopyText(text);
    onNotify?.(ok ? "success" : "error", ok ? `Copied ${label}.` : `Could not copy ${label}.`);
  };

  const handleCopyTranscript = async () => {
    onClose();
    try {
      let msgs = messages;
      if (!msgs) {
        const detail = await api.getThread(thread.id, { preserveUnread: true });
        msgs = detail.messages;
      }
      const md = buildThreadMarkdown(thread, project, msgs);
      const ok = await safeCopyText(md);
      onNotify?.(
        ok ? "success" : "error",
        ok ? "Copied Markdown transcript." : "Could not copy transcript."
      );
    } catch {
      onNotify?.("error", "Could not fetch thread transcript.");
    }
  };

  const handleCopyLatestReply = async () => {
    onClose();
    try {
      let msgs = messages;
      if (!msgs) {
        const detail = await api.getThread(thread.id, { preserveUnread: true });
        msgs = detail.messages;
      }
      const latest = [...msgs].reverse().find((m) => m.role === "assistant" && m.content.trim());
      if (!latest) {
        onNotify?.("info", "No assistant reply to copy yet.");
        return;
      }
      const ok = await safeCopyText(latest.content.trim());
      onNotify?.(
        ok ? "success" : "error",
        ok ? "Copied latest reply." : "Could not copy latest reply."
      );
    } catch {
      onNotify?.("error", "Could not copy latest reply.");
    }
  };

  const handleOpenInApp = async (target: OpenInAppTarget) => {
    onClose();
    try {
      await api.openProjectInApp(project.id, target.id, undefined, thread.id);
      onNotify?.("success", `Opened in ${target.name}.`);
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : `Could not open in ${target.name}.`);
    }
  };

  const handleCreateSectionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSectionDraft.trim().slice(0, 60);
    if (!trimmed) return;
    onClose();
    void onMoveToSection(thread, trimmed);
  };

  if (!open || !anchorRect) return null;

  const rowCls =
    "w-full h-8 px-2.5 rounded-lg text-[13px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center gap-2.5 cursor-pointer transition-colors";
  const subRowCls =
    "w-full h-8 px-2.5 rounded-lg text-[12.5px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center gap-2 cursor-pointer transition-colors text-left";

  return createPortal(
    <>
      <div
        ref={menuRef}
        role="menu"
        aria-label={`Thread actions for ${thread.title}`}
        style={
          menuPos
            ? { position: "fixed", top: menuPos.top, left: menuPos.left, zIndex: 90 }
            : { position: "fixed", top: -9999, left: -9999, zIndex: 90 }
        }
        onMouseEnter={clearHoverTimer}
        className="studio-popover w-[232px] rounded-xl p-1.5 select-none"
      >
        {/* Group 1: Pin, Rename, Share, Copy */}
        <button
          type="button"
          role="menuitem"
          onMouseEnter={scheduleCloseSubmenu}
          onClick={() => {
            onClose();
            void onTogglePin(thread);
          }}
          className={rowCls}
        >
          {thread.pinned ? (
            <PinOff className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          ) : (
            <Pin className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          )}
          <span className="flex-1 text-left truncate">{thread.pinned ? "Unpin" : "Pin"}</span>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">P</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onMouseEnter={scheduleCloseSubmenu}
          onClick={() => {
            onClose();
            onStartRename(thread);
          }}
          className={rowCls}
        >
          <Pencil className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          <span className="flex-1 text-left truncate">Rename</span>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">R</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onMouseEnter={scheduleCloseSubmenu}
          onClick={handleShareExport}
          className={rowCls}
        >
          <Download className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          <span className="flex-1 text-left truncate">Export Markdown</span>
        </button>

        <button
          type="button"
          role="menuitem"
          data-submenu="copy"
          aria-haspopup="menu"
          aria-expanded={activeSubmenu === "copy"}
          onMouseEnter={(e) => openSubmenu("copy", e.currentTarget)}
          onClick={(e) => openSubmenu("copy", e.currentTarget)}
          className={`${rowCls} ${activeSubmenu === "copy" ? "bg-[var(--bg-subtle-hover)]" : ""}`}
        >
          <Copy className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          <span className="flex-1 text-left truncate">Copy</span>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
        </button>

        <div className="my-1.5 mx-1.5 border-t border-[var(--border)]" />

        {/* Group 2: Mark as unread, Mute media, Move to project, Move to section */}
        <button
          type="button"
          role="menuitem"
          onMouseEnter={scheduleCloseSubmenu}
          onClick={() => {
            onClose();
            void onToggleUnread(thread);
          }}
          className={rowCls}
        >
          {thread.hasUnread ? (
            <EyeOff className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          ) : (
            <Eye className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          )}
          <span className="flex-1 text-left truncate">
            {thread.hasUnread ? "Mark as read" : "Mark as unread"}
          </span>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">U</span>
        </button>

        {onToggleMute && (
          <button
            type="button"
            role="menuitem"
            onMouseEnter={scheduleCloseSubmenu}
            onClick={() => {
              onClose();
              void onToggleMute(thread);
            }}
            className={rowCls}
          >
            {thread.isMuted ? (
              <Volume2 className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
            )}
            <span className="flex-1 text-left truncate">
              {thread.isMuted ? "Unmute media" : "Mute media"}
            </span>
            <span className="text-[11px] font-medium text-[var(--ink-muted)]">M</span>
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          data-submenu="project"
          aria-haspopup="menu"
          aria-expanded={activeSubmenu === "project"}
          onMouseEnter={(e) => openSubmenu("project", e.currentTarget)}
          onClick={(e) => openSubmenu("project", e.currentTarget)}
          className={`${rowCls} ${activeSubmenu === "project" ? "bg-[var(--bg-subtle-hover)]" : ""}`}
        >
          <FolderInput className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          <span className="flex-1 text-left truncate">Move to project</span>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
        </button>

        <button
          type="button"
          role="menuitem"
          data-submenu="section"
          aria-haspopup="menu"
          aria-expanded={activeSubmenu === "section"}
          onMouseEnter={(e) => openSubmenu("section", e.currentTarget)}
          onClick={(e) => openSubmenu("section", e.currentTarget)}
          className={`${rowCls} ${activeSubmenu === "section" ? "bg-[var(--bg-subtle-hover)]" : ""}`}
        >
          <List className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          <span className="flex-1 text-left truncate">Move to section</span>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
        </button>

        <div className="my-1.5 mx-1.5 border-t border-[var(--border)]" />

        {/* Group 3: Fork */}
        <button
          type="button"
          role="menuitem"
          data-submenu="fork"
          aria-haspopup="menu"
          aria-expanded={activeSubmenu === "fork"}
          onMouseEnter={(e) => openSubmenu("fork", e.currentTarget)}
          onClick={(e) => openSubmenu("fork", e.currentTarget)}
          className={`${rowCls} ${activeSubmenu === "fork" ? "bg-[var(--bg-subtle-hover)]" : ""}`}
        >
          <GitFork className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          <span className="flex-1 text-left truncate">Fork</span>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
        </button>

        <div className="my-1.5 mx-1.5 border-t border-[var(--border)]" />

        {/* Group 4: Open in */}
        <button
          type="button"
          role="menuitem"
          data-submenu="open-in"
          aria-haspopup="menu"
          aria-expanded={activeSubmenu === "open-in"}
          onMouseEnter={(e) => openSubmenu("open-in", e.currentTarget)}
          onClick={(e) => openSubmenu("open-in", e.currentTarget)}
          className={`${rowCls} ${activeSubmenu === "open-in" ? "bg-[var(--bg-subtle-hover)]" : ""}`}
        >
          <ArrowUpRight className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          <span className="flex-1 text-left truncate">Open in</span>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
        </button>

        <div className="my-1.5 mx-1.5 border-t border-[var(--border)]" />

        {/* Group 5: Archive, Delete */}
        <button
          type="button"
          role="menuitem"
          onMouseEnter={scheduleCloseSubmenu}
          onClick={() => {
            onClose();
            onArchive(thread);
          }}
          className={rowCls}
        >
          <Archive className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
          <span className="flex-1 text-left truncate">Archive</span>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">A</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onMouseEnter={scheduleCloseSubmenu}
          onClick={() => {
            onClose();
            onPermanentDelete(thread);
          }}
          className="w-full h-8 px-2.5 rounded-lg text-[13px] text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center gap-2.5 cursor-pointer transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" />
          <span className="flex-1 text-left truncate">Delete</span>
        </button>
      </div>

      {/* Flyout Submenu */}
      {activeSubmenu && (
        <div
          ref={submenuRef}
          role="menu"
          aria-label={`Thread ${activeSubmenu} options`}
          style={
            submenuPos
              ? { position: "fixed", top: submenuPos.top, left: submenuPos.left, zIndex: 91 }
              : { position: "fixed", top: -9999, left: -9999, zIndex: 91 }
          }
          onMouseEnter={clearHoverTimer}
          className="studio-popover min-w-[216px] max-w-[264px] max-h-[320px] overflow-y-auto rounded-xl p-1.5 select-none"
        >
          {activeSubmenu === "copy" && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCopyText(thread.title, "thread title")}
                className={subRowCls}
              >
                <FileText className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                <span className="truncate">Thread title</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCopyText(thread.id, "thread ID")}
                className={subRowCls}
              >
                <Hash className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                <span className="truncate">Thread ID</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCopyTranscript()}
                className={subRowCls}
              >
                <Copy className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                <span className="truncate">Transcript (Markdown)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCopyLatestReply()}
                className={subRowCls}
              >
                <MessageSquare className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                <span className="truncate">Latest reply</span>
              </button>
              <div className="my-1 mx-1.5 border-t border-[var(--border)]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCopyText(activeWorkDir, "working directory")}
                className={subRowCls}
              >
                <FolderOpen className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                <span className="truncate">Working directory path</span>
              </button>
            </>
          )}

          {activeSubmenu === "project" && (
            <>
              {projects.length <= 1 ? (
                <div className="px-2.5 py-2 text-[12px] text-[var(--ink-muted)]">
                  Add another project to move threads between projects.
                </div>
              ) : (
                projects.map((p) => {
                  const isCurrent = p.id === thread.projectId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitem"
                      disabled={isCurrent}
                      onClick={() => {
                        onClose();
                        void onMoveToProject(thread, p.id);
                      }}
                      className={`${subRowCls} ${isCurrent ? "opacity-65 cursor-default" : ""}`}
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                      <span className="flex-1 truncate">{p.name}</span>
                      {isCurrent && <Check className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />}
                    </button>
                  );
                })
              )}
            </>
          )}

          {activeSubmenu === "section" && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  void onMoveToSection(thread, null);
                }}
                className={subRowCls}
              >
                <List className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                <span className="flex-1 truncate">Threads (default)</span>
                {!thread.section && (
                  <Check className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                )}
              </button>

              {sortedSections.map((sec) => {
                const isCurrent = thread.section === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onClose();
                      void onMoveToSection(thread, sec);
                    }}
                    className={subRowCls}
                  >
                    <List className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                    <span className="flex-1 truncate">{sec}</span>
                    {isCurrent && (
                      <Check className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                    )}
                  </button>
                );
              })}

              <div className="my-1 mx-1.5 border-t border-[var(--border)]" />

              {creatingSection ? (
                <form onSubmit={handleCreateSectionSubmit} className="p-1 space-y-1.5">
                  <input
                    ref={newSectionInputRef}
                    type="text"
                    autoFocus
                    maxLength={60}
                    value={newSectionDraft}
                    onChange={(e) => setNewSectionDraft(e.target.value)}
                    placeholder="Section name..."
                    aria-label="New section name"
                    className="w-full h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingSection(false);
                        setNewSectionDraft("");
                      }}
                      className="h-6 px-2 rounded text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!newSectionDraft.trim()}
                      className="h-6 px-2.5 rounded text-[11px] font-medium bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 disabled:opacity-35 cursor-pointer"
                    >
                      Move
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCreatingSection(true);
                    requestAnimationFrame(() => newSectionInputRef.current?.focus());
                  }}
                  className={subRowCls}
                >
                  <Plus className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                  <span className="truncate">New section...</span>
                </button>
              )}
            </>
          )}

          {activeSubmenu === "fork" && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  void onForkThread(thread);
                }}
                className={subRowCls}
              >
                <GitFork className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                <span className="truncate">Fork thread</span>
              </button>
              {project.isGitRepo && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    void onForkThread(thread, { useWorktree: true });
                  }}
                  className={subRowCls}
                >
                  <GitBranch className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                  <span className="truncate">Fork in Git worktree</span>
                </button>
              )}
              {onSpawnSubagent && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    onSpawnSubagent(thread);
                  }}
                  className={subRowCls}
                >
                  <Cpu className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                  <span className="truncate">Run subagent...</span>
                </button>
              )}
              {onStartHandoverThread && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    onStartHandoverThread();
                  }}
                  className={subRowCls}
                >
                  <ArrowRightLeft className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                  <span className="truncate">Hand over via HANDOFF.md</span>
                </button>
              )}
            </>
          )}

          {activeSubmenu === "open-in" && (
            <>
              {openInTargets.length === 0 ? (
                <div className="px-2.5 py-2 text-[12px] text-[var(--ink-muted)]">
                  Loading apps...
                </div>
              ) : (
                openInTargets.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    role="menuitem"
                    onClick={() => void handleOpenInApp(target)}
                    className={subRowCls}
                  >
                    {target.kind === "terminal" ? (
                      <Terminal className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                    ) : target.kind === "finder" ? (
                      <FolderOpen className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                    ) : (
                      <ArrowUpRight className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                    )}
                    <span className="flex-1 truncate">{target.name}</span>
                  </button>
                ))
              )}
            </>
          )}
        </div>
      )}
    </>,
    document.body
  );
};
