import { useSidebarSize, SidebarGrip } from "./SidebarSize";
import { SidebarSort, readSidebarOrder } from "./SidebarSort";
import { ProjectThreads, type DraggingThreadInfo } from "./ProjectThreads";
import { ProjectIcon } from "./ProjectIcon";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  TreePine,
  Archive,
  BarChart3,
  CalendarClock,
  Check,
  ChevronsUpDown,
  Folder,
  FolderPlus,
  GitBranch,
  MessagesSquare,
  Gauge,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  Plus,
  Search,
  SlidersHorizontal,
  SquarePen,
  Users,
  VolumeX,
  X,
} from "lucide-react";
import type { Project, ProviderStatus, Thread } from "@shared/types";
import {
  handleMacSidebarMouseDown,
  handleMacTitlebarDoubleClick,
} from "../lib/macWindow";
import { BldyLogo } from "./BldyLogo";
import { ThreadActionsMenu } from "./ThreadActionsMenu";

interface SidebarProps {
  open: boolean;
  projectLoadError?: boolean;
  bootstrapped?: boolean;
  projects: Project[];
  grouped: boolean;
  activeProjectId: string | null;
  spruceNav: React.Ref<HTMLDivElement>;
  onOpenSpruce: () => void;
  onBackToProjects: () => void;
  activeView: "spruce" | "chat" | "analytics" | "automations";
  forumSidebarActive?: boolean;
  sidebarRevision: number;
  onSelectGrouped: (projectId: string, threadId?: string | null) => void;
  threads: Thread[];
  activeThreadId: string | null;
  pendingPermissionThreadIds: Set<string>;
  qaRecordingThreadIds?: Set<string>;
  forumByThread: Record<string, { count: number; running: boolean; aligned: boolean }>;
  expertCount: number;
  archiveCount?: number;
  runningAutomationsCount?: number;
  providerStatus: ProviderStatus | null;
  providersList?: ProviderStatus[];
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  filterRevealToken?: number;
  onCollapse: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenAddProject: () => void;
  onManageProjectFolders: (project: Project) => void;
  onDeleteProject: (project: Project) => void;
  onSelectThread: (threadId: string) => void;
  onOpenThreadForum: (threadId: string) => void;
  onCreateThread: () => void;
  onCreateWorktreeThread?: () => void;
  onRenameThread: (threadId: string, title: string) => Promise<void> | void;
  onTogglePinThread?: (thread: Thread) => Promise<void> | void;
  onToggleUnreadThread?: (thread: Thread) => Promise<void> | void;
  onMoveThreadToProject?: (thread: Thread, targetProjectId: string) => Promise<void> | void;
  onMoveThreadToSection?: (thread: Thread, section: string | null) => Promise<void> | void;
  onForkThread?: (thread: Thread, options?: { useWorktree?: boolean }) => Promise<void> | void;
  onStartHandoverThread?: () => void;
  onOpenSpawnSubagent?: (parentThread?: Thread) => void;
  onToggleMuteThread?: (thread: Thread) => Promise<void> | void;
  onDeleteThread: (thread: Thread) => void;
  onPermanentDeleteThread?: (thread: Thread) => void;
  onNotify?: (kind: "info" | "success" | "error", message: string) => void;
  onSearchWorkspace?: (query: string) => void;
  onOpenArchiveModal?: () => void;
  onOpenAutomations?: () => void;
  onOpenAnalytics?: () => void;
  onOpenAntigravityModal: () => void;
  onOpenProviderModal?: (providerId: string) => void;
  onReplayIntro?: () => void;
  onOpenExpertsDrawer: () => void;
}



export const Sidebar: React.FC<SidebarProps> = ({
  open,
  projectLoadError = false,
  bootstrapped = true,
  projects,
  grouped,
  activeProjectId,
  activeView, spruceNav, onOpenSpruce, onBackToProjects,
  forumSidebarActive = false,
  threads,
  sidebarRevision,
  onSelectGrouped,
  activeThreadId,
  pendingPermissionThreadIds,
  qaRecordingThreadIds,
  forumByThread,
  expertCount,
  archiveCount = 0,
  runningAutomationsCount = 0,
  providerStatus,
  providersList = [],
  searchInputRef,
  filterRevealToken = 0,
  onCollapse,
  onSelectProject,
  onOpenAddProject,
  onManageProjectFolders,
  onDeleteProject,
  onSelectThread,
  onOpenThreadForum,
  onCreateThread,
  onCreateWorktreeThread,
  onRenameThread,
  onTogglePinThread,
  onToggleUnreadThread,
  onMoveThreadToProject,
  onMoveThreadToSection,
  onForkThread,
  onStartHandoverThread,
  onOpenSpawnSubagent,
  onToggleMuteThread,
  onDeleteThread,
  onPermanentDeleteThread,
  onNotify,
  onSearchWorkspace,
  onOpenArchiveModal,
  onOpenAutomations,
  onOpenAnalytics,
  onOpenAntigravityModal,
  onOpenProviderModal,
  onReplayIntro,
  onOpenExpertsDrawer,
}) => {
  const [order, setOrder] = useState(readSidebarOrder);
  const [filterText, setFilterText] = useState("");
  const [filterForcedOpen, setFilterForcedOpen] = useState(false);
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameCancelledRef = useRef(false);
  const [rowMenuState, setRowMenuState] = useState<{
    threadId: string;
    anchorRect: { top: number; left: number; bottom: number; right: number };
  } | null>(null);

  const [usageOpen, setUsageOpen] = useState(false);
  const usageTrigger = useRef<HTMLButtonElement>(null);
  const usagePanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!usageOpen) return;
    if (!open) {
      setUsageOpen(false);
      return;
    }
    function dismiss(event: Event) {
      const target = event.target as Node;
      if (!usagePanel.current?.contains(target) && !usageTrigger.current?.contains(target))
        setUsageOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setUsageOpen(false);
      usageTrigger.current?.focus();
    }
    usagePanel.current?.querySelector("button")?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [usageOpen, open]);

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [draggingThread, setDraggingThread] = useState<DraggingThreadInfo | null>(null);
  const [singleDropZone, setSingleDropZone] = useState<"pinned" | "unpinned" | null>(null);
  const [projectQuery, setProjectQuery] = useState("");
  const [projectHighlightIdx, setProjectHighlightIdx] = useState(0);
  const [projectMenuStyle, setProjectMenuStyle] = useState<React.CSSProperties | null>(null);
  const projectBtnRef = useRef<HTMLButtonElement | null>(null);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const projectSearchRef = useRef<HTMLInputElement | null>(null);
  const projectOptionRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    setProjectMenuOpen(false);
    setRowMenuState(null);
    setRenamingThreadId(null);
    if (!grouped) {
      setFilterText("");
      setFilterForcedOpen(false);
    }
  }, [activeProjectId, grouped]);

  useEffect(() => {
    if (filterRevealToken > 0) {
      setFilterForcedOpen(true);
      requestAnimationFrame(() => searchInputRef?.current?.focus());
    }
  }, [filterRevealToken, searchInputRef]);

  const inSpruce = activeView === "spruce";
  const activeProject = inSpruce ? null : projects.find((p) => p.id === activeProjectId) ?? null;
  const isMac =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const modKey = isMac ? "Cmd" : "Ctrl";

  const getProviderQuotaPct = (p: ProviderStatus | null | undefined): number | null => {
    const allBuckets = (p?.quotaGroups ?? []).flatMap((g) => g.buckets ?? []);
    if (allBuckets.length === 0) return null;
    // Show the tightest remaining quota across all groups/buckets so a low Claude/GPT limit is never hidden
    let minFrac = 1;
    for (const b of allBuckets) {
      if (typeof b.remainingFraction === "number" && b.remainingFraction < minFrac) {
        minFrac = b.remainingFraction;
      }
    }
    return Math.max(0, Math.min(100, Math.round(minFrac * 100)));
  };

  const dockProviders =
    providersList.length > 0 ? providersList : providerStatus ? [providerStatus] : [];

  const q = filterText.trim().toLowerCase();
  const visibleThreads = useMemo(
    () =>
      q
        ? threads.filter(
            (t) =>
              t.title.toLowerCase().includes(q) ||
              (t.worktreeBranch ?? "").toLowerCase().includes(q) ||
              (t.section ?? "").toLowerCase().includes(q)
          )
        : threads,
    [threads, q]
  );
  const availableSections = useMemo(() => {
    const set = new Set<string>();
    for (const t of threads) {
      if (!t.isSubagent && t.section?.trim()) set.add(t.section.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [threads]);
  const { pinnedThreads, sectionGroups, unsectionedThreads } = useMemo(() => {
    const pinned: Thread[] = [];
    const bySection = new Map<string, Thread[]>();
    const regular: Thread[] = [];
    for (const t of visibleThreads) {
      if (t.isSubagent) {
        continue;
      }
      if (t.pinned) {
        pinned.push(t);
      } else if (t.section?.trim()) {
        const key = t.section.trim();
        const list = bySection.get(key) ?? [];
        list.push(t);
        bySection.set(key, list);
      } else {
        regular.push(t);
      }
    }
    const groups = Array.from(bySection.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, list]) => ({ name, threads: list }));
    return {
      pinnedThreads: pinned,
      sectionGroups: groups,
      unsectionedThreads: regular,
    };
  }, [visibleThreads]);

  const regularVisibleCount =
    pinnedThreads.length +
    sectionGroups.reduce((sum, g) => sum + g.threads.length, 0) +
    unsectionedThreads.length;

  const menuTargetThread = rowMenuState
    ? threads.find((t) => t.id === rowMenuState.threadId) ?? null
    : null;

  const filteredDropdownProjects = useMemo(() => {
    const pq = projectQuery.trim().toLowerCase();
    // Spruce has no folder-project ID and cannot enter the edit or archive flows.
    const entries = [{ id: null, name: "Spruce", path: "", folders: [] }, ...projects];
    if (!pq) return entries;
    return entries.filter(
      (p) =>
        p.name.toLowerCase().includes(pq) ||
        p.path.toLowerCase().includes(pq) ||
        (p.folders ?? []).some((f) => f.toLowerCase().includes(pq))
    );
  }, [projects, projectQuery]);

  const chooseProject = useCallback((id: string | null) => {
    if (id === null) onOpenSpruce();
    else onSelectProject(id);
    setProjectMenuOpen(false);
    projectBtnRef.current?.focus();
  }, [onOpenSpruce, onSelectProject]);

  const updateProjectMenuPos = useCallback(() => {
    const btn = projectBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const edgeMargin = 10;
    const gap = 6;
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const width = Math.min(Math.max(rect.width, 240), viewportW - edgeMargin * 2);
    const left = Math.max(edgeMargin, Math.min(rect.left, viewportW - width - edgeMargin));
    const maxHeight = Math.max(160, Math.min(360, Math.floor(viewportH - rect.bottom - edgeMargin - gap)));
    setProjectMenuStyle({
      position: "fixed",
      zIndex: 80,
      top: rect.bottom + gap,
      left,
      width,
      maxHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!projectMenuOpen) {
      setProjectMenuStyle(null);
      return;
    }
    updateProjectMenuPos();
  }, [projectMenuOpen, updateProjectMenuPos, filteredDropdownProjects.length]);

  useEffect(() => {
    if (!projectMenuOpen) {
      setProjectQuery("");
      return;
    }
    const activeIdx = Math.max(
      0,
      filteredDropdownProjects.findIndex((p) => p.id === (inSpruce ? null : activeProjectId))
    );
    setProjectHighlightIdx(activeIdx);
    if (projects.length + 1 >= 4) {
      requestAnimationFrame(() => projectSearchRef.current?.focus());
    } else {
      requestAnimationFrame(() => projectMenuRef.current?.focus());
    }
    // Reset only on open/close
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectMenuOpen]);

  useEffect(() => {
    if (!projectMenuOpen) return;
    projectOptionRefs.current[projectHighlightIdx]?.scrollIntoView({ block: "nearest" });
  }, [projectHighlightIdx, projectMenuOpen]);

  useEffect(() => {
    if (!projectMenuOpen || !projectQuery) return;
    setProjectHighlightIdx(0);
  }, [projectQuery, projectMenuOpen]);

  useEffect(() => {
    if (!open && projectMenuOpen) {
      setProjectMenuOpen(false);
    }
  }, [open, projectMenuOpen]);

  useEffect(() => {
    if (!projectMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        projectBtnRef.current &&
        !projectBtnRef.current.contains(target) &&
        (!projectMenuRef.current || !projectMenuRef.current.contains(target))
      ) {
        setProjectMenuOpen(false);
      }
    };
    const onReposition = (e: Event) => {
      if (
        e.type === "scroll" &&
        projectMenuRef.current &&
        e.target instanceof Node &&
        projectMenuRef.current.contains(e.target)
      ) {
        return;
      }
      updateProjectMenuPos();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const inSearch =
        document.activeElement !== null && document.activeElement === projectSearchRef.current;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (inSearch && projectQuery.trim()) {
          setProjectQuery("");
        } else {
          setProjectMenuOpen(false);
          projectBtnRef.current?.focus();
        }
      } else if (e.key === "Tab") {
        setProjectMenuOpen(false);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setProjectHighlightIdx((i) => (i + 1) % Math.max(1, filteredDropdownProjects.length));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setProjectHighlightIdx(
          (i) =>
            (i - 1 + Math.max(1, filteredDropdownProjects.length)) %
            Math.max(1, filteredDropdownProjects.length)
        );
      } else if (e.key === "Enter" && filteredDropdownProjects.length > 0) {
        const activeEl = document.activeElement;
        const focusedOtherButton =
          activeEl instanceof HTMLButtonElement &&
          projectMenuRef.current?.contains(activeEl) &&
          activeEl !== projectBtnRef.current;
        if (focusedOtherButton) {
          return;
        }
        e.preventDefault();
        const picked =
          filteredDropdownProjects[
            Math.min(projectHighlightIdx, filteredDropdownProjects.length - 1)
          ];
        if (picked) chooseProject(picked.id);
      }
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
  }, [
    projectMenuOpen,
    projectQuery,
    projectHighlightIdx,
    filteredDropdownProjects,
    chooseProject,
    updateProjectMenuPos,
  ]);

  useEffect(() => {
    if (!renamingThreadId) {
      renameCancelledRef.current = false;
    }
  }, [renamingThreadId]);

  const commitRename = async (threadId: string) => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }
    const clean = renameDraft.trim();
    setRenamingThreadId(null);
    if (!clean) return;
    await onRenameThread(threadId, clean);
  };

  const { width } = useSidebarSize();
  return (
    <aside
      id="workspace-navigation"
      style={{ width }}
      aria-label="Workspace navigation"
      aria-hidden={!open}
      inert={!open}
      onMouseDown={handleMacSidebarMouseDown}
      className={`shrink-0 h-full bg-[var(--bg-sidebar)] flex flex-col select-none overflow-hidden relative transition-opacity duration-150 ease-out ${
        open
          ? "opacity-100 shadow-[inset_-1px_0_var(--border)]"
          : "w-0 opacity-0 border-r-0 pointer-events-none"
      }`}
    >
      <div className="w-full h-full flex flex-col">
        {/* Compact desktop titlebar (integrates macOS traffic lights inside SpruceFable.app) */}
        <div
          onDoubleClick={handleMacTitlebarDoubleClick}
          className="mac-sidebar-header h-12 px-3 flex items-center justify-between gap-2 shrink-0"
        >
          <button
            type="button"
            onClick={() => onReplayIntro?.()}
            title="Replay SpruceFable intro animation"
            className="mac-sidebar-brand flex items-center gap-2 min-w-0 rounded-md px-1 py-0.5 -ml-1 hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
          >
            <BldyLogo size={22} className="rounded-[6px]" />
            <span className="font-semibold text-[14.5px] tracking-[-0.02em] text-[var(--ink)] truncate">
              SpruceFable
            </span>
          </button>
          <div className="flex items-center gap-0.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={onOpenAddProject}
              title="Add project folder"
              className="inline-flex items-center gap-1 h-8 px-2 rounded-md text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Collapse sidebar"
              title={`Collapse sidebar (${modKey}+B)`}
              className="w-8 h-8 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-center cursor-pointer transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Compact Project Dropdown Switcher + New thread */}
        <div className="px-2 pb-1.5 space-y-1 shrink-0">
          {!bootstrapped && projects.length === 0 ? (
            <div className="w-full h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)]/50 border border-[var(--border)] flex items-center gap-2 text-[12px] text-[var(--ink-muted)] animate-pulse">
              <span className="w-3.5 h-3.5 rounded bg-[var(--bg-subtle-hover)] shrink-0" />
              <span>Loading workspace...</span>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              {grouped ? (
                <button
                  type="button"
                  onClick={inSpruce ? onBackToProjects : onOpenSpruce}
                  className="project-tree-button flex-1 gap-2 px-2"
                >
                  {inSpruce ? (
                    <ArrowLeft size={15} aria-hidden="true" />
                  ) : (
                    <TreePine size={15} className="text-[var(--success)]" aria-hidden="true" />
                  )}
                  {inSpruce ? "Back to projects" : "Spruce"}
                </button>
              ) : (
              <button
                ref={projectBtnRef}
                type="button"
                aria-label="Select project"
                aria-haspopup="listbox"
                aria-expanded={projectMenuOpen}
                onClick={() => setProjectMenuOpen((o) => !o)}
                title={
                  activeProject?.folders && activeProject.folders.length > 0
                    ? activeProject.folders.join("\n")
                    : "Switch project"
                }
                className={`flex-1 min-w-0 h-8 px-2.5 rounded-lg border flex items-center gap-2 text-left cursor-pointer transition-colors ${
                  projectMenuOpen
                    ? "bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--ink)]"
                    : "bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] border-[var(--border)] hover:border-[var(--border-strong)] text-[var(--ink)]"
                }`}
              >
                <span className="text-[var(--ink-secondary)] shrink-0">
                  {inSpruce ? (
                    <TreePine size={15} className="text-emerald-600 dark:text-emerald-400" />
                  ) : activeProject ? (
                    <ProjectIcon icon={activeProject.icon} kind={activeProject.kind} className="w-3.5 h-3.5" />
                  ) : (
                    <Folder className="w-3.5 h-3.5" />
                  )}
                </span>
                <span className="text-[12.5px] font-medium truncate flex-1">
                  {inSpruce ? "Spruce" : activeProject?.name ?? "Select project"}
                </span>
                {activeProject?.folders && activeProject.folders.length > 1 && (
                  <span className="text-[10px] font-mono px-1 py-0.25 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)] shrink-0">
                    {activeProject.folders.length}
                  </span>
                )}
                <ChevronsUpDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
              </button>
              )}

              {activeProject && (
                <button
                  type="button"
                  onClick={onOpenExpertsDrawer}
                  title="Manage project team"
                  aria-label={`Manage project team (${expertCount} experts)`}
                  className="h-8 px-2 inline-flex items-center gap-1 shrink-0 cursor-pointer text-[11.5px] font-medium tabular-nums text-[var(--ink-secondary)] hover:text-[var(--accent-ink)] focus-visible:text-[var(--accent-ink)] hover:underline focus-visible:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-[var(--accent)] transition-colors"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>{expertCount}</span>
                </button>
              )}
            </div>
          )}

          {activeView !== "spruce" && (activeProject || onOpenAnalytics || onOpenAutomations) && (
            <div className="space-y-0.5 pt-0.5">
              {activeProject && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onCreateThread}
                    aria-current={activeView === "chat" && activeThreadId === null ? "page" : undefined}
                    title={`New thread (${modKey}+N)`}
                    className={`flex-1 min-w-0 h-7 flex items-center gap-2 px-2 rounded-md text-[12.5px] font-medium cursor-pointer transition-colors ${
                      activeView === "chat" && activeThreadId === null
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                        : "text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                    }`}
                  >
                    <SquarePen className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                    <span className="flex-1 text-left truncate">{grouped ? "New in " + activeProject.name : "New thread"}</span>
                    <span className="text-[11.5px] font-mono text-[var(--ink-muted)]">
                      {isMac ? "⌘N" : "Ctrl+N"}
                    </span>
                  </button>
                  {activeProject.isGitRepo && onCreateWorktreeThread && (
                    <button
                      type="button"
                      onClick={onCreateWorktreeThread}
                      title="New isolated Git worktree thread (/worktree)"
                      aria-label="New isolated Git worktree thread"
                      className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors shrink-0"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {onOpenAutomations && (
                <button
                  type="button"
                  onClick={onOpenAutomations}
                  aria-current={activeView === "automations" ? "page" : undefined}
                  title={`Automations & background tasks (${modKey}+Shift+A)`}
                  className={`w-full h-7 flex items-center gap-2 px-2 rounded-md text-[12.5px] font-medium cursor-pointer transition-colors ${
                    activeView === "automations"
                      ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                  }`}
                >
                  <CalendarClock
                    className={`w-3.5 h-3.5 shrink-0 ${
                      activeView === "automations" || runningAutomationsCount > 0
                        ? "text-[var(--accent-ink)]"
                        : "text-[var(--ink-muted)]"
                    }`}
                  />
                  <span className="flex-1 text-left">Automations</span>
                  {runningAutomationsCount > 0 ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.25 rounded-full bg-[var(--accent-soft)] text-[var(--accent-ink)] text-[10px] font-mono">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
                      {runningAutomationsCount}
                    </span>
                  ) : (
                    <span className="text-[11.5px] font-mono text-[var(--ink-muted)]">
                      {isMac ? "⌘⇧A" : "Ctrl+⇧+A"}
                    </span>
                  )}
                </button>
              )}

              {onOpenAnalytics && (
                <button
                  type="button"
                  onClick={onOpenAnalytics}
                  aria-current={activeView === "analytics" ? "page" : undefined}
                  title={`Usage & stats (${modKey}+Shift+U)`}
                  className={`w-full h-7 flex items-center gap-2 px-2 rounded-md text-[12.5px] font-medium cursor-pointer transition-colors ${
                    activeView === "analytics"
                      ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                  }`}
                >
                  <BarChart3
                    className={`w-3.5 h-3.5 shrink-0 ${
                      activeView === "analytics"
                        ? "text-[var(--accent-ink)]"
                        : "text-[var(--ink-muted)]"
                    }`}
                  />
                  <span className="flex-1 text-left">Usage & stats</span>
                  <span className="text-[11.5px] font-mono text-[var(--ink-muted)]">
                    {isMac ? "⌘⇧U" : "Ctrl+⇧+U"}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Custom portaled Project Switcher popover */}
        {!grouped && projectMenuOpen &&
          projectMenuStyle &&
          createPortal(
            <div
              ref={projectMenuRef}
              tabIndex={-1}
              role="listbox"
              aria-label="Projects"
              style={projectMenuStyle}
              className="studio-popover rounded-xl flex flex-col overflow-hidden focus:outline-none"
            >
              {projects.length + 1 >= 4 && (
                <div className="p-1.5 border-b border-[var(--border)] shrink-0">
                  <div className="flex items-center gap-1.5 h-8 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] focus-within:border-[var(--border-strong)]">
                    <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                    <input
                      ref={projectSearchRef}
                      type="text"
                      value={projectQuery}
                      onChange={(e) => setProjectQuery(e.target.value)}
                      placeholder="Search projects..."
                      aria-label="Search projects"
                      className="flex-1 min-w-0 bg-transparent text-[12px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                    />
                    {projectQuery && (
                      <button
                        type="button"
                        aria-label="Clear project search"
                        onClick={() => {
                          setProjectQuery("");
                          projectSearchRef.current?.focus();
                        }}
                        className="text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer p-0.5"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="p-1 overflow-y-auto flex-1 min-h-0 space-y-0.5">
                {filteredDropdownProjects.length === 0 ? (
                  <div className="px-2.5 py-3 text-center text-[11.5px] text-[var(--ink-muted)]">
                    No matching projects
                  </div>
                ) : (
                  filteredDropdownProjects.map((p, idx) => {
                    const isSpruce = p.id === null;
                    const isSelected = isSpruce ? inSpruce : !inSpruce && p.id === activeProjectId;
                    const isHighlighted = idx === projectHighlightIdx;
                    const folderCount = p.folders?.length ?? 0;
                    const subtitle = isSpruce ? "Built-in · Expert chat" :
                      folderCount > 1
                        ? `${folderCount} folders`
                        : folderCount === 1
                          ? p.folders[0].split("/").filter(Boolean).slice(-2).join("/")
                          : "No folders yet";
                    return (
                      <div
                        key={p.id ?? "builtin:spruce"}
                        ref={(el) => {
                          projectOptionRefs.current[idx] = el;
                        }}
                        role="option"
                        aria-selected={isSelected}
                        data-highlighted={isHighlighted ? "true" : undefined}
                        onMouseEnter={() => setProjectHighlightIdx(idx)}
                        className={`popover-action-row group relative overflow-hidden flex items-center rounded-lg transition-colors ${
                          isHighlighted
                            ? "text-[var(--ink)]"
                            : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                        }`}
                      >
                        <button
                          type="button"
                          onContextMenu={event => {
                            if (isSpruce) return;
                            event.preventDefault();
                            setProjectMenuOpen(false);
                            onManageProjectFolders(p);
                          }}
                          onClick={() => chooseProject(p.id)}
                          className="flex-1 min-w-0 px-2 py-1.5 flex items-center gap-2 text-left cursor-pointer"
                        >
                          <span
                            className={
                              isSelected ? "text-[var(--accent-ink)]" : "text-[var(--ink-muted)]"
                            }
                          >
                            {isSpruce ? (
                              <TreePine size={15} className="text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <ProjectIcon icon={p.icon} kind={p.kind} className="w-3.5 h-3.5 shrink-0" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-[12.5px] truncate leading-snug ${
                                isSelected ? "font-semibold text-[var(--ink)]" : "font-medium text-[var(--ink)]"
                              }`}
                            >
                              {p.name}
                            </div>
                            <div className={`text-[10.5px] ${isSpruce ? "" : "font-mono"} text-[var(--ink-muted)] truncate leading-snug`}>
                              {subtitle}
                            </div>
                          </div>
                          {isSelected && (
                            <Check className={`w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0 ${isSpruce ? "" : "group-hover:opacity-0"} transition-opacity`} />
                          )}
                        </button>

                        {!isSpruce && (
                          <div className="sidebar-row-actions absolute inset-y-0 right-0 flex items-center gap-0.5 pl-6 pr-1 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity">
                            <button
                              type="button"
                              aria-label={`Edit project settings for ${p.name}`}
                              title="Edit project name, icon and folders"
                              onClick={(e) => {
                                e.stopPropagation();
                                setProjectMenuOpen(false);
                                onManageProjectFolders(p);
                              }}
                              className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-surface)] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Archive ${p.name}`}
                              title="Archive project"
                              onClick={(e) => {
                                e.stopPropagation();
                                setProjectMenuOpen(false);
                                onDeleteProject(p);
                              }}
                              className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-surface)] cursor-pointer"
                            >
                              <Archive className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="p-1 border-t border-[var(--border)] shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setProjectMenuOpen(false);
                    onOpenAddProject();
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                  <span>New project</span>
                </button>
              </div>
            </div>,
            document.body
          )}

        <div className="mx-2.5 border-t border-[var(--border)]" />

        {activeView === "spruce" ? <div ref={spruceNav} className="flex-1 min-h-0 overflow-y-auto" /> : (
        <div className="flex-1 min-h-0 flex flex-col px-2 pt-1.5">
          <div className="px-2 pb-1 flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--ink-muted)] truncate mr-auto">
              {grouped && !order.flat ? "Projects" : "Threads"}
            </span>
            {open && grouped && activeProject && <SidebarSort order={order} change={setOrder} />}
            {activeProject && (grouped || threads.length > 0) && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setFilterForcedOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      requestAnimationFrame(() => searchInputRef?.current?.focus());
                    } else {
                      setFilterText("");
                    }
                    return next;
                  });
                }}
                aria-label={
                  filterForcedOpen || filterText ? "Hide thread filter" : "Filter threads"
                }
                title={`Filter threads (${modKey}+Shift+F)`}
                className={`p-1 -mr-1 rounded cursor-pointer transition-colors ${
                  filterForcedOpen || filterText
                    ? "text-[var(--ink)] bg-[var(--bg-subtle-hover)]"
                    : "text-[var(--ink-muted)] opacity-65 hover:opacity-100 hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                }`}
              >
                <Search className="w-3 h-3" />
              </button>
            )}
          </div>

          {activeProject && (filterForcedOpen || Boolean(filterText)) && (
            <div className="pb-1.5">
              <div className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] focus-within:border-[var(--border-strong)]">
                <Search className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setFilterText("");
                      setFilterForcedOpen(false);
                    }
                  }}
                  onBlur={() => {
                    if (!filterText.trim()) {
                      setFilterForcedOpen(false);
                    }
                  }}
                  placeholder={grouped ? "Filter projects and threads…" : "Filter threads..."}
                  aria-label="Filter threads"
                  className="flex-1 min-w-0 bg-transparent text-[12px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
                <button
                  type="button"
                  aria-label="Close thread filter"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setFilterText("");
                    setFilterForcedOpen(false);
                  }}
                  className="text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {q && onSearchWorkspace && (
            <button type="button" onClick={() => onSearchWorkspace(filterText.trim())}
              className="mx-2 mb-2 text-left text-xs text-[var(--accent-ink)] hover:underline cursor-pointer">
              Search messages across projects
            </button>
          )}
          <div className="flex-1 overflow-y-auto pb-2">
            {!bootstrapped && !activeProject ? (
              <div className="px-2 py-2 space-y-2 animate-pulse" aria-busy="true">
                <div className="h-6 rounded-md bg-[var(--bg-subtle-hover)]/70 w-4/5" />
                <div className="h-6 rounded-md bg-[var(--bg-subtle-hover)]/50 w-3/5" />
                <div className="h-6 rounded-md bg-[var(--bg-subtle-hover)]/35 w-2/3" />
              </div>
            ) : !activeProject ? (
              <p className="px-2 py-1.5 text-[11.5px] text-[var(--ink-muted)]">
                {projectLoadError ? "Projects unavailable." : "Add a folder to start."}
              </p>
            ) : !grouped && regularVisibleCount === 0 ? (
              <p className="px-2 py-1.5 text-[11.5px] text-[var(--ink-muted)]">
                {q ? "No matching threads." : "No threads yet."}
              </p>
            ) : (() => {
              const renderThreadRow = (t: Thread) => {
                const selected = activeView === "chat" && t.id === activeThreadId;
                const needsPermission = pendingPermissionThreadIds.has(t.id);
                const isRenaming = renamingThreadId === t.id;
                const forumMeta = forumByThread[t.id];

                const isDragging = draggingThread?.id === t.id;
                const canDrag = !isRenaming && Boolean(onTogglePinThread);

                return (
                  <div
                    key={t.id}
                    role="listitem"
                    data-selected={selected ? "true" : undefined}
                    draggable={canDrag}
                    onDragStart={
                      canDrag
                        ? (e) => {
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", t.id);
                            setDraggingThread({
                              id: t.id,
                              pinned: Boolean(t.pinned),
                              projectId: t.projectId,
                            });
                          }
                        : undefined
                    }
                    onDragEnd={
                      canDrag
                        ? () => {
                            setDraggingThread(null);
                            setSingleDropZone(null);
                          }
                        : undefined
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setRowMenuState({
                        threadId: t.id,
                        anchorRect: {
                          top: e.clientY,
                          left: e.clientX,
                          bottom: e.clientY,
                          right: e.clientX,
                        },
                      });
                    }}
                    className={`sidebar-thread-row group relative overflow-hidden flex items-center rounded-md text-[13.5px] transition-colors ${
                      selected
                        ? "text-[var(--ink)] font-medium"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                    } ${isDragging ? "opacity-45" : ""}`}
                  >
                    {isRenaming ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void commitRename(t.id);
                        }}
                        className="flex-1 min-w-0 flex items-center gap-1 px-2 py-1"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={renameDraft}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => void commitRename(t.id)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            if (e.key === "Escape") {
                              e.preventDefault();
                              e.stopPropagation();
                              renameCancelledRef.current = true;
                              setRenamingThreadId(null);
                            }
                          }}
                          aria-label="Rename thread"
                          className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12px] text-[var(--ink)]"
                        />
                        <button
                          type="submit"
                          aria-label="Save thread name"
                          className="p-0.5 text-[var(--success)] cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          title={grouped && order.flat ? `${activeProject.name} · ${t.title || "Untitled thread"}` : t.title}
                          onClick={() => onSelectThread(t.id)}
                          onDoubleClick={() => {
                            renameCancelledRef.current = false;
                            setRenamingThreadId(t.id);
                            setRenameDraft(t.title);
                          }}
                          className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 text-left cursor-pointer"
                        >
                          {needsPermission ? (
                            <span
                              title="Waiting for tool permission approval"
                              className="w-2 h-2 rounded-full bg-[var(--warning)] animate-pulse shrink-0"
                            />
                          ) : t.isRunning ? (
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse shrink-0" />
                          ) : qaRecordingThreadIds?.has(t.id) ? (
                            <span
                              title="QA expert is recording a verification video in the background"
                              className="w-2 h-2 rounded-full bg-[var(--warning)] animate-pulse shrink-0"
                            />
                          ) : t.hasUnread ? (
                            <span
                              title="Unread"
                              className="w-2 h-2 rounded-full bg-[var(--accent)] shrink-0"
                            />
                          ) : null}
                          <span dir="auto" className="truncate flex-1">{t.title || "Untitled thread"}</span>
                          {grouped && t.pinned && <Pin size={12} aria-label="Pinned" />}
                          {t.worktreeBranch && (
                            <span
                              title={`Isolated Git worktree: ${t.worktreeBranch}`}
                              aria-label={`Worktree ${t.worktreeBranch}`}
                              className="text-[var(--accent-ink)] shrink-0 group-hover:opacity-0 group-has-[.sidebar-row-actions:focus-within]:opacity-0 transition-opacity"
                            >
                              <GitBranch className="w-2.5 h-2.5" />
                            </span>
                          )}
                          {t.isMuted && (
                            <span
                              title="Thread audio muted"
                              aria-label="Muted"
                              className="text-[var(--ink-muted)] shrink-0 group-hover:opacity-0 group-has-[.sidebar-row-actions:focus-within]:opacity-0 transition-opacity"
                            >
                              <VolumeX className="w-3 h-3" />
                            </span>
                          )}
                        </button>
                        {forumMeta && forumMeta.count > 0 && (
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-hidden="true"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenThreadForum(t.id);
                            }}
                            title={
                              forumMeta.running
                                ? "Task Forum discussing live"
                                : `${forumMeta.count} task forum ${forumMeta.count === 1 ? "discussion" : "discussions"}`
                            }
                            className={`mr-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0 cursor-pointer transition-all group-hover:opacity-0 group-hover:pointer-events-none group-has-[.sidebar-row-actions:focus-within]:opacity-0 group-has-[.sidebar-row-actions:focus-within]:pointer-events-none ${
                              forumSidebarActive && selected
                                ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                                : forumMeta.running
                                  ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                                  : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                            }`}
                          >
                            {forumMeta.running ? (
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
                            ) : (
                              <MessagesSquare className="w-2.5 h-2.5" />
                            )}
                            <span>{forumMeta.count}</span>
                          </button>
                        )}
                        <div className="sidebar-row-actions absolute inset-y-0 right-0 flex items-center gap-0.5 pl-6 pr-1 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity">
                          {forumMeta && forumMeta.count > 0 && (
                            <button
                              type="button"
                              aria-label={`Open task forum for ${t.title}`}
                              title={`Open Task Forum (${forumMeta.count})`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenThreadForum(t.id);
                              }}
                              className="w-6 h-6 rounded flex items-center justify-center text-[var(--accent-ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                            >
                              <MessagesSquare className="w-3 h-3" />
                            </button>
                          )}
                          {onTogglePinThread && (
                            <button
                              type="button"
                              aria-label={
                                t.pinned
                                  ? `Unpin thread ${t.title}`
                                  : `Pin thread ${t.title}`
                              }
                              title={t.pinned ? "Unpin thread" : "Pin thread"}
                              onClick={(e) => {
                                e.stopPropagation();
                                void onTogglePinThread(t);
                              }}
                              className={`w-6 h-6 rounded flex items-center justify-center cursor-pointer ${
                                t.pinned
                                  ? "text-[var(--accent-ink)] hover:bg-[var(--accent-soft)]"
                                  : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                              }`}
                            >
                              <Pin className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`More actions for ${t.title}`}
                            title="More actions (Rename, Mute, Fork, Export, Archive...)"
                            onClick={(e) => {
                              e.stopPropagation();
                              const r = e.currentTarget.getBoundingClientRect();
                              setRowMenuState({
                                threadId: t.id,
                                anchorRect: {
                                  top: r.top,
                                  left: r.left,
                                  bottom: r.bottom,
                                  right: r.right,
                                },
                              });
                            }}
                            className="w-6 h-6 rounded flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              };

              if (grouped) {
                return <ProjectThreads
                  order={order}
                  projects={projects}
                  active={activeProject.id}
                  threads={threads}
                  query={q}
                  revision={sidebarRevision}
                  renderActive={renderThreadRow}
                  editProject={onManageProjectFolders}
                  select={onSelectGrouped}
                  draggingThread={draggingThread}
                  onDragStartThread={setDraggingThread}
                  onDragEndThread={() => setDraggingThread(null)}
                  onTogglePinActiveThread={onTogglePinThread}
                  onNotify={onNotify}
                />;
              }

              const handleSingleDragOver = (zone: "pinned" | "unpinned", e: React.DragEvent) => {
                if (!draggingThread) return;
                const valid = zone === "pinned" ? !draggingThread.pinned : draggingThread.pinned;
                if (!valid) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (singleDropZone !== zone) setSingleDropZone(zone);
              };

              const handleSingleDragLeave = (zone: "pinned" | "unpinned", e: React.DragEvent) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                if (singleDropZone === zone) setSingleDropZone(null);
              };

              const handleSingleDrop = (zone: "pinned" | "unpinned", e: React.DragEvent) => {
                if (!draggingThread || !onTogglePinThread) return;
                const targetPinned = zone === "pinned";
                if (draggingThread.pinned === targetPinned) return;
                e.preventDefault();
                const target = threads.find((th) => th.id === draggingThread.id);
                setDraggingThread(null);
                setSingleDropZone(null);
                if (target) void onTogglePinThread(target);
              };

              const showPinnedDropPlaceholder =
                pinnedThreads.length === 0 && Boolean(draggingThread && !draggingThread.pinned);

              const unpinnedSections: Array<{ key: string; label?: string; listLabel: string; items: Thread[] }> = [];
              for (const g of sectionGroups) {
                unpinnedSections.push({
                  key: `sec:${g.name}`,
                  label: g.name,
                  listLabel: `${g.name} threads`,
                  items: g.threads,
                });
              }
              if (unsectionedThreads.length > 0) {
                unpinnedSections.push({
                  key: "__threads__",
                  label: "Threads",
                  listLabel: "Threads",
                  items: unsectionedThreads,
                });
              }
              const totalSections = (pinnedThreads.length > 0 ? 1 : 0) + unpinnedSections.length;

              return (
                <>
                  {(pinnedThreads.length > 0 || showPinnedDropPlaceholder) && (
                    <div
                      data-drop-zone="pinned"
                      onDragOver={(e) => handleSingleDragOver("pinned", e)}
                      onDragLeave={(e) => handleSingleDragLeave("pinned", e)}
                      onDrop={(e) => handleSingleDrop("pinned", e)}
                      className="relative"
                    >
                      {pinnedThreads.length > 0 ? (
                        <div
                          role="list"
                          aria-label="Pinned threads"
                          className="space-y-0.5"
                        >
                          {pinnedThreads.map(renderThreadRow)}
                        </div>
                      ) : (
                        <div
                          className={`px-2.5 py-1.5 flex items-center gap-1.5 text-[12px] transition-colors ${
                            singleDropZone === "pinned"
                              ? "text-[var(--ink)]"
                              : "text-[var(--ink-muted)]"
                          }`}
                        >
                          <Pin size={12} className="shrink-0" />
                          <span>Pin thread</span>
                        </div>
                      )}
                      {singleDropZone === "pinned" && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-2 -bottom-0.5 h-[2px] rounded-full bg-[var(--accent)]"
                        />
                      )}
                    </div>
                  )}
                  <div
                    data-drop-zone="unpinned"
                    onDragOver={(e) => handleSingleDragOver("unpinned", e)}
                    onDragLeave={(e) => handleSingleDragLeave("unpinned", e)}
                    onDrop={(e) => handleSingleDrop("unpinned", e)}
                    className="relative"
                  >
                    {singleDropZone === "unpinned" && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-2 top-0 h-[2px] rounded-full bg-[var(--accent)]"
                      />
                    )}
                    {unpinnedSections.map((sec, idx) => {
                      const effectiveIdx = idx + (pinnedThreads.length > 0 ? 1 : 0);
                      const showSectionHeading =
                        sec.label && (totalSections > 1 || sec.key !== "__threads__");
                      return (
                        <React.Fragment key={sec.key}>
                          {showSectionHeading && (
                            <div className={effectiveIdx === 0 ? "pt-0.5 pb-1" : "pt-2.5 pb-1"}>
                              {effectiveIdx > 0 && (
                                <div className="mx-1.5 mb-2 border-t border-[var(--border)]" />
                              )}
                              <div className="px-2">
                                <span className="text-[11px] font-medium text-[var(--ink-muted)] truncate block">
                                  {sec.label}
                                </span>
                              </div>
                            </div>
                          )}
                          <div
                            role="list"
                            aria-label={sec.listLabel}
                            className="space-y-0.5"
                          >
                            {sec.items.map(renderThreadRow)}
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </div>
                </>
              );
            })()}
          </div>

          {activeProject && menuTargetThread && rowMenuState && (
            <ThreadActionsMenu
              open={true}
              anchorRect={rowMenuState.anchorRect}
              thread={menuTargetThread}
              project={activeProject}
              projects={projects.length > 0 ? projects : [activeProject]}
              availableSections={availableSections}
              onClose={() => setRowMenuState(null)}
              onTogglePin={(t) => onTogglePinThread?.(t)}
              onStartRename={(t) => {
                renameCancelledRef.current = false;
                setRenamingThreadId(t.id);
                setRenameDraft(t.title);
              }}
              onToggleUnread={(t) => onToggleUnreadThread?.(t)}
              onToggleMute={onToggleMuteThread ? (t) => onToggleMuteThread(t) : undefined}
              onMoveToProject={(t, targetProjectId) =>
                onMoveThreadToProject?.(t, targetProjectId)
              }
              onMoveToSection={(t, section) => onMoveThreadToSection?.(t, section)}
              onForkThread={(t, opts) => onForkThread?.(t, opts)}
              onStartHandoverThread={onStartHandoverThread}
              onSpawnSubagent={(t) => onOpenSpawnSubagent?.(t)}
              onArchive={(t) => onDeleteThread(t)}
              onPermanentDelete={(t) =>
                onPermanentDeleteThread ? onPermanentDeleteThread(t) : onDeleteThread(t)
              }
              onNotify={onNotify}
            />
          )}
        </div>

        )}
        <div className="relative px-2 py-2 border-t border-[var(--border)] shrink-0">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={onOpenAntigravityModal}
              title={`Settings (${modKey}+,)`}
              className="group flex-1 min-w-0 h-7 px-2 rounded-md hover:bg-[var(--bg-subtle-hover)] text-[var(--ink-secondary)] hover:text-[var(--ink)] flex items-center gap-1.5 text-[12px] font-medium cursor-pointer transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" />
              <span className="truncate">Settings</span>
              <span className="ml-auto text-[10px] font-mono text-[var(--ink-muted)] opacity-0 group-hover:opacity-100 transition-opacity">
                {modKey},
              </span>
            </button>

            <div className="flex items-center gap-0.5 shrink-0">
              {onOpenArchiveModal && (
                <button
                  type="button"
                  onClick={onOpenArchiveModal}
                  aria-label="Open searchable archive"
                  title={archiveCount > 0 ? `Archive (${archiveCount} saved)` : "Searchable archive"}
                  className="relative h-7 px-1.5 min-w-7 shrink-0 rounded-md hover:bg-[var(--bg-subtle-hover)] text-[var(--ink-muted)] hover:text-[var(--ink)] inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  <Archive className="w-3.5 h-3.5" />
                  {archiveCount > 0 && (
                    <span className="text-[10px] font-mono text-[var(--ink-secondary)]">
                      {archiveCount}
                    </span>
                  )}
                </button>
              )}
              <button
                ref={usageTrigger}
                type="button"
                onClick={() => setUsageOpen(value => !value)}
                aria-label="Provider usage"
                aria-expanded={usageOpen}
                aria-haspopup="dialog"
                title="Provider usage"
                className="h-7 w-7 shrink-0 rounded-md hover:bg-[var(--bg-subtle-hover)] aria-expanded:bg-[var(--bg-subtle-hover)] aria-expanded:text-[var(--ink)] text-[var(--ink-muted)] hover:text-[var(--ink)] flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              >
                <Gauge size={16} aria-hidden="true" />
              </button>
              {usageOpen && (
                <div
                  ref={usagePanel}
                  role="dialog"
                  aria-label="Provider usage"
                  className="studio-popover absolute bottom-full inset-x-2 z-50 mb-1 max-h-[calc(100dvh-60px)] overflow-y-auto rounded-xl border border-[var(--border)] p-2"
                  onClick={(event) => {
                    if ((event.target as Element).closest("button")) setUsageOpen(false);
                  }}
                >
                  <h3 className="px-1 pb-2 text-xs font-medium text-[var(--ink)]">Quota remaining</h3>
                  {dockProviders.length === 0 ? (
                    <button
                      type="button"
                      onClick={onOpenAntigravityModal}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center gap-2 text-left cursor-pointer hover:border-[var(--border-strong)] transition-colors"
                    >
                      <span className="inline-flex h-1.5 w-1.5 rounded-full bg-[var(--ink-muted)] animate-pulse shrink-0" />
                      <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                        Checking providers…
                      </span>
                    </button>
                  ) : (
                    <div
                      className={`grid gap-1.5 ${
                        dockProviders.length > 1 ? "grid-cols-2" : "grid-cols-1"
                      }`}
                    >
                      {dockProviders.map((p) => {
                        const connected = Boolean(p.authenticated && p.acpConnected);
                        const pct = connected ? getProviderQuotaPct(p) : null;
                        const label =
                          dockProviders.length > 1
                            ? p.providerId === "codex"
                              ? "Codex"
                              : "AGY"
                            : p.providerId === "codex"
                              ? "Codex / ChatGPT"
                              : "Antigravity";
                        const statusLabel = connected
                          ? pct !== null
                            ? `${pct}%`
                            : "Ready"
                          : p.authenticated
                            ? "Retry"
                            : p.installed
                              ? "Sign in"
                              : "Off";
                        const tooltipParts = [
                          p.providerName,
                          p.tierName ?? null,
                          connected
                            ? pct !== null
                              ? `${pct}% remaining`
                              : "Connected"
                            : p.authenticated
                              ? "Runtime disconnected (click to reconnect)"
                              : p.installed
                                ? "Not signed in"
                                : "Not detected",
                        ].filter(Boolean);

                        return (
                          <button
                            key={p.providerId}
                            type="button"
                            title={tooltipParts.join(" | ")}
                            onClick={() =>
                              onOpenProviderModal
                                ? onOpenProviderModal(p.providerId)
                                : onOpenAntigravityModal()
                            }
                            className="group px-2 py-1.5 rounded-lg bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] hover:border-[var(--border-strong)] text-left cursor-pointer transition-colors min-w-0"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`inline-flex h-1.5 w-1.5 rounded-full shrink-0 ${
                                    connected
                                      ? "bg-[var(--success)]"
                                      : p.installed
                                        ? "bg-[var(--warning)]"
                                        : "bg-[var(--danger)]"
                                  }`}
                                />
                                <span className="text-[12px] font-medium text-[var(--ink)] truncate">
                                  {label}
                                </span>
                              </span>
                              <span
                                className={`text-[11px] tabular-nums shrink-0 ${
                                  pct !== null && pct <= 10
                                    ? "text-[var(--danger)]"
                                    : pct !== null && pct <= 25
                                      ? "text-[var(--warning)]"
                                      : connected
                                        ? "text-[var(--ink-secondary)]"
                                        : "text-[var(--ink-muted)]"
                                }`}
                              >
                                {statusLabel}
                              </span>
                            </div>
                            <div className="mt-1.5 h-[2px] rounded-full bg-[var(--bg-subtle-hover)] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  !connected
                                    ? "bg-[var(--border-strong)]"
                                    : pct !== null && pct <= 10
                                      ? "bg-[var(--danger)]"
                                      : pct !== null && pct <= 25
                                        ? "bg-[var(--warning)]"
                                        : "bg-[var(--accent)]"
                                }`}
                                style={{
                                  width: !connected
                                    ? "0%"
                                    : pct === null
                                      ? "100%"
                                      : `${pct === 0 ? 0 : Math.max(4, pct)}%`,
                                }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      {open && <SidebarGrip />}
    </aside>
  );
};
