import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  BarChart3,
  BookOpen,
  CalendarClock,
  Coins,
  Cpu,
  Download,
  FileText,
  FolderKanban,
  GitBranch,
  Keyboard,
  MessageSquare,
  MessagesSquare,
  Minimize2,
  PanelRight,
  Play,
  Plug,
  Plus,
  Search,
  Settings,
  Sparkles,
  SunMoon,
  Terminal,
  Undo2,
  Users,
  X,
} from "lucide-react";
import type {
  AutomationTask,
  GlobalSearchResponse,
  Project,
  Thread,
} from "../../shared/types";
import { aliasMatch, commandIntent, commandPhrase, correctCommand } from "../lib/commandSearch";
import { api } from "../lib/api";

export interface CommandPaletteAction {
  id: string;
  section: "Actions" | "Automations" | "Threads" | "Messages" | "Projects";
  label: string;
  subtitle?: string;
  keywords?: string;
  shortcut?: string;
  suggested?: boolean;
  icon: React.ReactNode;
  onSelect: () => void;
}

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

function fmtShortcut(macStr: string): string {
  if (IS_MAC) {
    return macStr
      .replace(/Cmd\+/g, "⌘")
      .replace(/Shift\+/g, "⇧")
      .replace(/Ctrl\+/g, "⌃");
  }
  return macStr.replace(/Cmd\+/g, "Ctrl+");
}

interface CommandPaletteProps {
  initialQuery?: string;
  open: boolean;
  onClose: () => void;
  projects: Project[];
  activeProjectId: string | null;
  threads: Thread[];
  activeThreadId: string | null;
  automations?: AutomationTask[];
  onRunAutomationTask?: (taskId: string) => void;
  onSelectProject: (projectId: string) => void;
  onSelectThread: (threadId: string) => void;
  onSelectGlobalThread?: (projectId: string, threadId: string, messageId?: string) => void;
  onCreateThread: () => void;
  onFocusComposer?: () => void;
  onCreateWorktreeThread?: () => void;
  onToggleBtwSidebar?: () => void;
  onOpenNewProject: () => void;
  onOpenExperts: () => void;
  onOpenForum: () => void;
  onOpenHandoff: () => void;
  onOpenRules?: () => void;
  onCompactThread?: () => void;
  onExportThread?: () => void;
  onOpenAutomations: () => void;
  onRunBackgroundTask: () => void;
  onCreateAutomation: () => void;
  onOpenMcpSettings: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts?: () => void;
  onOpenModelPicker?: () => void;
  onOpenRewind?: () => void;
  onShowThreadCost?: () => void;
  onFindInThread?: () => void;
  onOpenAnalytics: () => void;
  onOpenArchive: () => void;
  onToggleRightSidebar: () => void;
  onToggleTerminal: () => void;
  onToggleThemeMode: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  initialQuery = "",
  onClose,
  projects,
  activeProjectId,
  threads,
  activeThreadId,
  automations = [],
  onRunAutomationTask,
  onSelectProject,
  onSelectThread,
  onSelectGlobalThread,
  onCreateThread,
  onFocusComposer,
  onCreateWorktreeThread,
  onToggleBtwSidebar,
  onOpenNewProject,
  onOpenExperts,
  onOpenForum,
  onOpenHandoff,
  onOpenRules,
  onCompactThread,
  onExportThread,
  onOpenAutomations,
  onRunBackgroundTask,
  onCreateAutomation,
  onOpenMcpSettings,
  onOpenSettings,
  onOpenShortcuts,
  onOpenModelPicker,
  onOpenRewind,
  onShowThreadCost,
  onFindInThread,
  onOpenAnalytics,
  onOpenArchive,
  onToggleRightSidebar,
  onToggleTerminal,
  onToggleThemeMode,
}) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [globalResults, setGlobalResults] = useState<GlobalSearchResponse | null>(null);
  const [searchingGlobal, setSearchingGlobal] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const skipRestoreFocusRef = useRef(false);
  const backdropMouseDownRef = useRef(false);

  // Live debounced cross-project FTS5 thread + message search when user types >= 2 chars
  useEffect(() => {
    const clean = query.trim();
    setSearchFailed(false);
    setGlobalResults(null);
    if (!open || clean.length < 2) {
      setSearchingGlobal(false);
      return;
    }
    const controller = new AbortController();
    setSearchingGlobal(true);
    const timer = window.setTimeout(async () => {
      try {
        const results = await api.searchGlobal(clean, 14, controller.signal);
        if (!controller.signal.aborted) setGlobalResults(results);
      } catch {
        if (!controller.signal.aborted) setSearchFailed(true);
      } finally {
        if (!controller.signal.aborted) setSearchingGlobal(false);
      }
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, retry]);

  useEffect(() => {
    if (open) {
      skipRestoreFocusRef.current = false;
      prevFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery(initialQuery);
      setActiveIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (prevFocusRef.current) {
      const prev = prevFocusRef.current;
      const skip = skipRestoreFocusRef.current;
      prevFocusRef.current = null;
      skipRestoreFocusRef.current = false;
      if (!skip) {
        prev.focus?.();
      } else {
        // For non-modal actions (e.g. toggling theme/inspector), restore focus if nothing else claimed it
        requestAnimationFrame(() => {
          if (
            document.activeElement === document.body ||
            document.activeElement === null
          ) {
            prev.focus?.();
          }
        });
      }
    }
  }, [open, initialQuery]);

  const executeItem = (item: CommandPaletteAction) => {
    if (item.suggested) {
      setQuery(item.label);
      setActiveIdx(0);
      inputRef.current?.focus();
      return;
    }
    skipRestoreFocusRef.current = true;
    onClose();
    item.onSelect();
  };

  const allItems = useMemo<CommandPaletteAction[]>(() => {
    const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
    const hasProject = Boolean(activeProject);
    const isGitProject = Boolean(activeProject?.isGitRepo);
    const actions: CommandPaletteAction[] = [
      ...(hasProject
        ? [
            {
              id: "action-new-thread",
              section: "Actions" as const,
              label: "New thread",
              subtitle: "Start a fresh conversation in the active project",
              keywords: "chat compose create prompt",
              shortcut: fmtShortcut("Cmd+N"),
              icon: <Plus className="w-3.5 h-3.5" />,
              onSelect: onCreateThread,
            },
          ]
        : []),
      ...(hasProject && onFocusComposer
        ? [{
            id: "action-focus-composer",
            section: "Actions" as const,
            label: "Focus composer",
            subtitle: "Return to the message input in this chat",
            keywords: "jump skip write type prompt draft",
            icon: <MessageSquare className="w-3.5 h-3.5" />,
            onSelect: onFocusComposer,
          }]
        : []),
      ...(hasProject && onToggleBtwSidebar
        ? [
            {
              id: "action-btw-sidebar",
              section: "Actions" as const,
              label: "Toggle /btw Side Command",
              subtitle: "Run a quick parallel side question or command without derailing main chat",
              keywords: "btw side parallel quick ask sidebar",
              shortcut: fmtShortcut("Cmd+/"),
              icon: <Sparkles className="w-3.5 h-3.5" />,
              onSelect: onToggleBtwSidebar,
            },
          ]
        : []),
      ...(isGitProject && onCreateWorktreeThread
        ? [
            {
              id: "action-new-worktree-thread",
              section: "Actions" as const,
              label: "New Isolated Worktree Thread",
              subtitle: "Run a parallel task on its own Git worktree branch (/worktree)",
              keywords: "wt branch isolate git parallel",
              icon: <GitBranch className="w-3.5 h-3.5" />,
              onSelect: onCreateWorktreeThread,
            },
          ]
        : []),
      ...(hasProject && onOpenRules
        ? [
            {
              id: "action-project-rules",
              section: "Actions" as const,
              label: "Project Rules & Memory (AGENTS.md)",
              subtitle: "Edit AGENTS.md, CLAUDE.md, or global ~/.bldy/AGENTS.md (/memory)",
              keywords: "rules memory claude agents instructions init",
              icon: <BookOpen className="w-3.5 h-3.5" />,
              onSelect: onOpenRules,
            },
          ]
        : []),
      ...(hasProject && onOpenModelPicker
        ? [
            {
              id: "action-switch-model",
              section: "Actions" as const,
              label: "Switch Model & Reasoning Effort",
              subtitle: "Open the searchable model & thinking effort picker (/model)",
              keywords: "model provider claude gemini codex gpt opus sonnet effort reasoning",
              icon: <Cpu className="w-3.5 h-3.5" />,
              onSelect: onOpenModelPicker,
            },
          ]
        : []),
      ...(hasProject && activeThreadId && onOpenRewind
        ? [
            {
              id: "action-quick-rewind",
              section: "Actions" as const,
              label: "Quick Rewind & Git Checkpoints",
              subtitle: "Rewind conversation or restore pre-turn file snapshots (/rewind)",
              keywords: "rewind undo checkpoint revert files restore",
              shortcut: "Esc Esc",
              icon: <Undo2 className="w-3.5 h-3.5" />,
              onSelect: onOpenRewind,
            },
          ]
        : []),
      ...(hasProject && activeThreadId && onShowThreadCost
        ? [
            {
              id: "action-show-cost",
              section: "Actions" as const,
              label: "Show Thread Usage & Cost",
              subtitle: "Inspect token totals, prompt cache hit rate, and estimated spend (/cost)",
              keywords: "cost tokens usage spend cache bill",
              icon: <Coins className="w-3.5 h-3.5" />,
              onSelect: onShowThreadCost,
            },
          ]
        : []),
      ...(hasProject && activeThreadId && onFindInThread
        ? [
            {
              id: "action-find-in-thread",
              section: "Actions" as const,
              label: "Find in Current Thread",
              subtitle: "Search messages, tool outputs, and diffs in this conversation",
              keywords: "search grep find text message",
              shortcut: fmtShortcut("Cmd+F"),
              icon: <Search className="w-3.5 h-3.5" />,
              onSelect: onFindInThread,
            },
          ]
        : []),
      ...(onCompactThread
        ? [
            {
              id: "action-compact-thread",
              section: "Actions" as const,
              label: "Compact Current Thread",
              subtitle: "Summarize older turns into a lean context brief (/compact)",
              keywords: "compress context tokens trim shrink",
              icon: <Minimize2 className="w-3.5 h-3.5" />,
              onSelect: onCompactThread,
            },
          ]
        : []),
      ...(onExportThread
        ? [
            {
              id: "action-export-thread",
              section: "Actions" as const,
              label: "Export Thread as Markdown",
              subtitle: "Download the active conversation transcript as .md (/export)",
              keywords: "download share transcript md save",
              icon: <Download className="w-3.5 h-3.5" />,
              onSelect: onExportThread,
            },
          ]
        : []),
      ...(hasProject
        ? [
            {
              id: "action-experts",
              section: "Actions" as const,
              label: "Manage Expert Squad & Store",
              subtitle: "Configure playbooks, memories, and specialist routing",
              keywords: "experts agents specialists team squad personas",
              shortcut: fmtShortcut("Cmd+Shift+E"),
              icon: <Users className="w-3.5 h-3.5" />,
              onSelect: onOpenExperts,
            },
            {
              id: "action-forum",
              section: "Actions" as const,
              label: "Open Team Forum",
              subtitle: "Convene specialists to align on architecture or tradeoffs",
              keywords: "discuss council debate roundtable @forum",
              icon: <MessagesSquare className="w-3.5 h-3.5" />,
              onSelect: onOpenForum,
            },
            {
              id: "action-handoff",
              section: "Actions" as const,
              label: "View or Edit Project Handoff (.bldy/HANDOFF.md)",
              subtitle: "Inspect continuity log or hand over to another model",
              keywords: "handover switch model continuity log",
              icon: <FileText className="w-3.5 h-3.5" />,
              onSelect: onOpenHandoff,
            },
          ]
        : []),
      {
        id: "action-automations",
        section: "Actions",
        label: "Automations & Background Tasks",
        subtitle: "Manage recurring schedules, cron jobs, and background run history",
        keywords: "cron schedule bg jobs timer queue",
        shortcut: fmtShortcut("Cmd+Shift+A"),
        icon: <CalendarClock className="w-3.5 h-3.5" />,
        onSelect: onOpenAutomations,
      },
      {
        id: "action-run-bg",
        section: "Actions",
        label: "Run Background Task",
        subtitle: "Dispatch a one-off AI agent or shell command asynchronously",
        keywords: "bg async worker job shell",
        icon: <Play className="w-3.5 h-3.5" />,
        onSelect: onRunBackgroundTask,
      },
      {
        id: "action-new-schedule",
        section: "Actions",
        label: "New Scheduled Automation",
        subtitle: "Schedule a daily, weekly, interval, or cron task",
        keywords: "cron recurring schedule timer",
        icon: <Plus className="w-3.5 h-3.5" />,
        onSelect: onCreateAutomation,
      },
      {
        id: "action-analytics",
        section: "Actions",
        label: "Usage & Stats Analytics",
        subtitle: "Tokens, cache hit rate, quotas, and heaviest threads",
        keywords: "cost spend tokens quota stats chart usage",
        shortcut: fmtShortcut("Cmd+Shift+U"),
        icon: <BarChart3 className="w-3.5 h-3.5" />,
        onSelect: onOpenAnalytics,
      },
      ...(hasProject
        ? [
            {
              id: "action-inspector",
              section: "Actions" as const,
              label: "Toggle Right Inspector",
              subtitle: "Summary, Generated Files, Subagents, and Git Changes",
              keywords: "sidebar diff git files subagents summary",
              shortcut: fmtShortcut("Cmd+Shift+]"),
              icon: <PanelRight className="w-3.5 h-3.5" />,
              onSelect: onToggleRightSidebar,
            },
            {
              id: "action-terminal",
              section: "Actions" as const,
              label: "Toggle Local Terminal",
              subtitle: "Run scripts and commands in the active workspace",
              keywords: "shell bash zsh console cli",
              shortcut: fmtShortcut("Ctrl+`"),
              icon: <Terminal className="w-3.5 h-3.5" />,
              onSelect: onToggleTerminal,
            },
          ]
        : []),
      {
        id: "action-mcp",
        section: "Actions",
        label: "MCP Servers",
        subtitle: "Add, import, test, or toggle stdio and HTTP MCP servers",
        keywords: "tools plugins server stdio http",
        icon: <Plug className="w-3.5 h-3.5" />,
        onSelect: onOpenMcpSettings,
      },
      {
        id: "action-settings",
        section: "Actions",
        label: "Settings & Providers",
        subtitle: "Antigravity, Codex / ChatGPT, voice mic, and themes",
        keywords: "preferences config auth voice theme",
        shortcut: fmtShortcut("Cmd+,"),
        icon: <Settings className="w-3.5 h-3.5" />,
        onSelect: onOpenSettings,
      },
      ...(onOpenShortcuts
        ? [
            {
              id: "action-shortcuts",
              section: "Actions" as const,
              label: "Keyboard Shortcuts",
              subtitle: "View all navigation, composer, rewind, and terminal hotkeys (/shortcuts)",
              keywords: "hotkeys keybindings keys help cheatsheet",
              shortcut: fmtShortcut("Cmd+?"),
              icon: <Keyboard className="w-3.5 h-3.5" />,
              onSelect: onOpenShortcuts,
            },
          ]
        : []),
      {
        id: "action-theme",
        section: "Actions",
        label: "Switch Light / Dark Mode",
        subtitle: "Toggle between your saved light and dark themes",
        keywords: "appearance color palette dark light",
        icon: <SunMoon className="w-3.5 h-3.5" />,
        onSelect: onToggleThemeMode,
      },
      {
        id: "action-archive",
        section: "Actions",
        label: "Search Archive",
        subtitle: "Browse or restore archived projects and threads",
        keywords: "trash restore deleted history old",
        icon: <Archive className="w-3.5 h-3.5" />,
        onSelect: onOpenArchive,
      },
      {
        id: "action-new-project",
        section: "Actions",
        label: "Add New Project",
        subtitle: "Attach one or more local folders to a new workspace",
        keywords: "folder workspace open repo",
        icon: <FolderKanban className="w-3.5 h-3.5" />,
        onSelect: onOpenNewProject,
      },
    ];

    const automationItems: CommandPaletteAction[] =
      onRunAutomationTask && automations.length > 0
        ? automations.map((task) => ({
            id: `automation-${task.id}`,
            section: "Automations",
            label: `Run: ${task.name}`,
            subtitle: task.description || (task.kind === "command" ? task.command : task.prompt).slice(0, 80),
            keywords: `automation run trigger ${task.kind} ${task.scheduleType}`,
            icon: <Play className="w-3.5 h-3.5" />,
            onSelect: () => onRunAutomationTask(task.id),
          }))
        : [];

    const threadItems: CommandPaletteAction[] = threads.map((t) => ({
      id: `thread-${t.id}`,
      section: "Threads",
      label: t.title || "Untitled thread",
      subtitle:
        t.id === activeThreadId
          ? "Active thread"
          : t.isRunning
            ? "Running..."
            : t.model || t.providerId,
      keywords: t.worktreeBranch ? `worktree ${t.worktreeBranch}` : undefined,
      icon: <MessageSquare className="w-3.5 h-3.5" />,
      onSelect: () => onSelectThread(t.id),
    }));

    const projectItems: CommandPaletteAction[] = projects.map((p) => ({
      id: `project-${p.id}`,
      section: "Projects",
      label: p.name,
      subtitle: p.id === activeProjectId ? `Current project · ${p.path}` : p.path,
      icon: <FolderKanban className="w-3.5 h-3.5" />,
      onSelect: () => onSelectProject(p.id),
    }));

    return [...actions, ...automationItems, ...threadItems, ...projectItems];
  }, [
    projects,
    activeProjectId,
    threads,
    activeThreadId,
    automations,
    onRunAutomationTask,
    onSelectProject,
    onSelectThread,
    onCreateThread,
    onFocusComposer,
    onCreateWorktreeThread,
    onToggleBtwSidebar,
    onOpenNewProject,
    onOpenExperts,
    onOpenForum,
    onOpenHandoff,
    onOpenRules,
    onCompactThread,
    onExportThread,
    onOpenAutomations,
    onRunBackgroundTask,
    onCreateAutomation,
    onOpenMcpSettings,
    onOpenSettings,
    onOpenShortcuts,
    onOpenModelPicker,
    onOpenRewind,
    onShowThreadCost,
    onFindInThread,
    onOpenAnalytics,
    onOpenArchive,
    onToggleRightSidebar,
    onToggleTerminal,
    onToggleThemeMode,
  ]);

  const correction = useMemo(() => {
    const actions = allItems.filter(i => i.section === "Actions");
    return correctCommand(query, [...actions.map(i => i.label), ...actions.map(i => i.keywords ?? "")]);
  }, [allItems, query]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show compact threads/projects plus ALL available actions so nothing is hidden behind magic search terms
      const t = allItems.filter((i) => i.section === "Threads").slice(0, 5);
      const a = allItems.filter((i) => i.section === "Actions");
      const auto = allItems.filter((i) => i.section === "Automations").slice(0, 4);
      const p = allItems.filter((i) => i.section === "Projects").slice(0, 6);
      return [...t, ...a, ...auto, ...p];
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const phrase = commandPhrase(q);
    const actionTokens = phrase ? phrase.split(" ") : tokens;
    const inferred = commandIntent(q, correction);
    const correctedTokens = correction?.split(" ");
    const scored = allItems
      .map((item) => {
        const lowerLabel = item.label.toLowerCase();
        const hay = `${lowerLabel} ${(item.subtitle ?? "").toLowerCase()} ${(item.keywords ?? "").toLowerCase()} ${item.section.toLowerCase()}`;
        const alias = item.section === "Actions" && aliasMatch(item.id, phrase);
        const actionMatch = item.section === "Actions" && actionTokens.every(tok =>
          hay.includes(tok) || (tok.length > 4 && tok.endsWith("s") && hay.includes(tok.slice(0, -1)))
        );
        const literal = alias || actionMatch || tokens.every(tok => hay.includes(tok));
        const related = item.id === inferred;
        const corrected = item.section === "Actions" && correctedTokens?.every(tok => hay.includes(tok));
        if (!literal && !related && !corrected) return null;
        let score =
          item.section === "Actions"
            ? 0
            : item.section === "Automations"
              ? 1
              : item.section === "Projects"
                ? 2
                : 3;
        if (lowerLabel === q) score -= 10;
        else if (alias) score -= 4;
        else if (related) score -= 3.5;
        else if (!literal) score += 4;
        else if (lowerLabel.startsWith(q)) score -= 3;
        else if (tokens.every((tok) => lowerLabel.includes(tok))) score -= 1;
        return { item: literal ? item : { ...item, suggested: true }, score };
      })
      .filter((x): x is { item: CommandPaletteAction; score: number } => x !== null);
    scored.sort((a, b) => a.score - b.score);

    const baseResults = scored.slice(0, 24).map((x) => x.item);
    const seenThreadIds = new Set(
      baseResults
        .filter((i) => i.id.startsWith("thread-"))
        .map((i) => i.id.slice("thread-".length))
    );
    const extras: CommandPaletteAction[] = [];

    if (globalResults && globalResults.query.toLowerCase() === q) {
      for (const hit of globalResults.threads) {
        if (seenThreadIds.has(hit.threadId)) continue;
        seenThreadIds.add(hit.threadId);
        extras.push({
          id: `global-thread-${hit.threadId}`,
          section: "Threads",
          label: hit.title,
          subtitle: `${hit.projectName}${hit.worktreeBranch ? ` · ${hit.worktreeBranch}` : ""}`,
          icon: <MessageSquare className="w-3.5 h-3.5" />,
          onSelect: () => {
            if (onSelectGlobalThread) onSelectGlobalThread(hit.projectId, hit.threadId);
            else onSelectThread(hit.threadId);
          },
        });
      }
      for (const hit of globalResults.messages.slice(0, 8)) {
        extras.push({
          id: `global-msg-${hit.messageId}`,
          section: "Messages",
          label: hit.threadTitle,
          subtitle: `${hit.projectName} · ${hit.snippet}`,
          icon: <Search className="w-3.5 h-3.5" />,
          onSelect: () => {
            if (onSelectGlobalThread) onSelectGlobalThread(hit.projectId, hit.threadId, hit.messageId);
            else onSelectThread(hit.threadId);
          },
        });
      }
    }

    return [...baseResults, ...extras].slice(0, 36);
  }, [allItems, query, correction, globalResults, threads, onSelectGlobalThread, onSelectThread]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    setActiveIdx((i) => (filtered.length === 0 ? 0 : Math.min(i, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    itemRefs.current[activeIdx]?.scrollIntoView({ block: "nearest" });
  }, [activeIdx]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const controls = Array.from(inputRef.current?.closest('[role="dialog"]')
          ?.querySelectorAll<HTMLElement>('[role="combobox"], [data-palette-clear], [data-palette-retry], [data-palette-correct]') ?? []);
        const index = controls.indexOf(document.activeElement as HTMLElement);
        const next = index < 0 ? 0 : (index + (e.shiftKey ? -1 : 1) + controls.length) % controls.length;
        controls[next]?.focus();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) =>
          filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
        );
        return;
      }
      if (e.key === "Enter") {
        if (e.repeat) { e.preventDefault(); return; }
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl?.matches("[data-palette-clear], [data-palette-retry], [data-palette-correct]")) {
          return;
        }
        const chosen = filtered[Math.min(activeIdx, Math.max(0, filtered.length - 1))];
        if (chosen) {
          e.preventDefault();
          executeItem(chosen);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, filtered, activeIdx, query, onClose, searchFailed]);

  if (!open) return null;

  const selected = filtered[activeIdx];
  const activeThread = threads.find(t => t.id === activeThreadId);
  const activeProject = projects.find(p => p.id === activeProjectId);
  const showCorrection = correction && (!filtered.length || (selected?.suggested && !commandIntent(query)));
  const threadAction = ["show-cost","export-thread","find-in-thread","compact-thread","quick-rewind","switch-model"].some(id => selected?.id === "action-" + id);
  const scope = threadAction ? activeThread?.title : activeProject?.name;
  let lastSection = "";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
      className="fixed inset-0 z-[96] modal-overlay flex items-start justify-center pt-[12vh] px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal w-full max-w-[560px] overflow-hidden flex flex-col max-h-[68vh]"
      >
        <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="command-results"
            aria-activedescendant={filtered[activeIdx] ? "command-option-" + activeIdx : undefined}
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to thread, message, project, or action..."
            aria-label="Search commands, threads, messages, and projects"
            className="flex-1 bg-transparent text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] outline-none"
          />
          {query && (
            <button
              type="button"
              data-palette-clear="1"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="w-6 h-6 rounded inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)] border border-[var(--border)]">
            ESC
          </kbd>
        </div>

        {showCorrection && (
          <button type="button" data-palette-correct="1" onClick={() => {
            setQuery(correction);
            inputRef.current?.focus();
          }} className="px-4 py-2 text-left text-xs text-[var(--accent-ink)] hover:underline cursor-pointer">
            Did you mean “{correction}”?
          </button>
        )}
        {searchFailed && (
          <div role="status" className="px-4 py-2 text-[12.5px] text-[var(--ink-secondary)]">
            Couldn’t search across projects.{" "}
            <button type="button" data-palette-retry="1" className="underline min-h-6 cursor-pointer"
              onClick={() => {
                inputRef.current?.focus();
                setRetry(n => n + 1);
              }}>Try again</button>
          </div>
        )}
        <div id="command-results" role="listbox" aria-label="Command results" className="overflow-y-auto p-1.5 flex-1">
          {filtered.length === 0 ? searchFailed ? null : (
            <div role="status" className="py-10 text-center text-[12.5px] text-[var(--ink-muted)]">
              {searchingGlobal ? "Searching workspace…" : (
                <>
                  <p>No matches. Try fewer words or clear the search to browse actions.</p>
                  <p className="mt-2 text-[var(--ink-secondary)]">
                    {showCorrection ? null : activeProjectId
                      ? "Try “experts”, “handoff” or “archive”."
                      : "Try “add project” or “settings”."}
                  </p>
                </>
              )}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const isSearching = Boolean(query.trim());
              const showHeader = !isSearching && item.section !== lastSection;
              lastSection = item.section;
              const isActive = idx === activeIdx;
              return (
                <React.Fragment key={item.id}>
                  {showHeader && (
                    <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      {item.section}
                    </div>
                  )}
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    id={"command-option-" + idx}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isActive}
                    data-suggested={item.suggested || undefined}
                    data-active={isActive ? "true" : undefined}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => executeItem(item)}
                    className={`w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left cursor-pointer transition-colors ${
                      isActive
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <span className="text-[var(--ink-muted)] shrink-0">{item.icon}</span>
                    {isSearching && (
                      <span className="text-[9.5px] uppercase tracking-wide font-mono px-1.5 py-0.25 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[var(--ink-muted)] shrink-0">
                        {item.section.slice(0, -1)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[var(--ink)] truncate">
                        {item.label}
                      </div>
                      {item.suggested && <span className="text-[11px] text-[var(--accent-ink)]">Suggested · Select to review</span>}
                      {item.subtitle && (
                        <div className="text-[11px] text-[var(--ink-muted)] truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                    {item.shortcut && (
                      <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[var(--ink-muted)] shrink-0">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-1.5 border-t border-[var(--border)] bg-[var(--bg-canvas)]/60 flex items-center justify-between text-[10.5px] text-[var(--ink-muted)]">
          <span className="min-w-0 truncate" title={scope || undefined}>
            {selected?.suggested ? "Enter to review" : "Arrows to navigate · Enter to run"}
            {scope && selected?.section === "Actions" && (threadAction || ["action-inspector","action-project-rules","action-handoff","action-new-thread","action-new-worktree-thread","action-terminal"].includes(selected.id)) ? " · " + scope : ""}
          </span>
          <span className="font-mono">{fmtShortcut("Cmd+K")}</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
