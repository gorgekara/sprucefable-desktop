import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookmarkCheck,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  CornerDownRight,
  ExternalLink,
  GitBranch,
  Layers,
  Loader2,
  MessageSquare,
  MessagesSquare,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  User,
  Users,
  X,
  Zap,
} from "lucide-react";
import type {
  ExpertSummary,
  ForumDiscussionDepth,
  ForumPost,
  ForumPostKind,
  ForumTopic,
  Project,
  Thread,
} from "@shared/types";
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
import { MarkdownContent, safeCopyText } from "../lib/markdown";
import { BldyLogo } from "./BldyLogo";
import { CustomSelect, type CustomSelectOption } from "./CustomSelect";
import { ExpertCharacter } from "./ExpertCharacter";

interface ForumCanvasProps {
  embedded?: boolean;
  inModal?: boolean;
  sidebarOpen?: boolean;
  onExpandSidebar?: () => void;
  project: Project | null;
  thread: Thread | null;
  experts: ExpertSummary[];
  topics: ForumTopic[];
  activeTopicId: string | null;
  posts: ForumPost[];
  livePhase: string | null;
  rightSidebarOpen?: boolean;
  rightSidebarRunning?: boolean;
  onToggleRightSidebar?: () => void;
  onBackToChat?: () => void;
  onSelectTopic: (topicId: string) => void;
  onCreateTopic: (payload: {
    title?: string;
    prompt: string;
    depth: ForumDiscussionDepth;
    participantSlugs?: string[];
  }) => Promise<void>;
  onPostReply: (topicId: string, content: string) => Promise<void>;
  onContinueTopic: (topicId: string) => Promise<void>;
  onStopTopic: (topicId: string) => Promise<void>;
  onTogglePinTopic: (topicId: string, pinned: boolean) => Promise<void>;
  onRenameTopic: (topicId: string, title: string) => Promise<void>;
  onRequestDeleteTopic: (topic: ForumTopic) => void;
  onOpenSourceThread: (threadId: string) => void;
  onOpenExpertsDrawer: () => void;
  onOpenChatFromTerminal: (prompt: string) => void;
}

function buildTaskStarterAspects(taskTitle: string | null): Array<{ title: string; prompt: string }> {
  const cleanTitle =
    taskTitle && !/^new thread$/i.test(taskTitle.trim()) ? `"${taskTitle.trim()}"` : "this task";
  return [
    {
      title: "Approach & tradeoffs",
      prompt: `Align on the cleanest architecture, implementation approach, and top tradeoffs for ${cleanTitle}.`,
    },
    {
      title: "Edge cases & risks",
      prompt: `Identify security boundaries, failure modes, and tricky edge cases we need to guard against in ${cleanTitle}.`,
    },
    {
      title: "UX, API & QA handoff",
      prompt: `Agree on the UI states, API contracts, and verification tests needed to ship ${cleanTitle} cleanly.`,
    },
  ];
}

const DEPTH_OPTIONS: CustomSelectOption[] = [
  {
    value: "full",
    label: "Full debate",
    description: "2 rounds of cross-team rebuttal + PM alignment",
    icon: <Layers className="w-3.5 h-3.5" />,
  },
  {
    value: "quick",
    label: "Quick alignment",
    description: "1 round of parallel specialist views + PM decision",
    icon: <Zap className="w-3.5 h-3.5" />,
  },
];

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export const ForumCanvas: React.FC<ForumCanvasProps> = ({
  embedded = false,
  inModal = false,
  sidebarOpen = true,
  onExpandSidebar,
  project,
  thread,
  experts,
  topics,
  activeTopicId,
  posts,
  livePhase,
  rightSidebarOpen = false,
  rightSidebarRunning = false,
  onToggleRightSidebar,
  onBackToChat,
  onSelectTopic,
  onCreateTopic,
  onPostReply,
  onContinueTopic,
  onStopTopic,
  onTogglePinTopic,
  onRenameTopic,
  onRequestDeleteTopic,
  onOpenSourceThread,
  onOpenExpertsDrawer,
  onOpenChatFromTerminal,
}) => {
  const [scope, setScope] = useState<"task" | "all">("task");
  const [filter, setFilter] = useState<"all" | "aligned" | "discussing">("all");
  const [topicSearch, setTopicSearch] = useState("");
  const [composingNew, setComposingNew] = useState(false);
  const [mobileShowList, setMobileShowList] = useState(false);

  // New discussion composer state
  const [newTitle, setNewTitle] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
  const [newDepth, setNewDepth] = useState<ForumDiscussionDepth>("full");
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>([]);
  const [submittingNew, setSubmittingNew] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Inline title editing
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  // Reply composer + @mention and :emoji autocomplete
  const [replyInput, setReplyInput] = useState("");
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [replyEmojiQuery, setReplyEmojiQuery] = useState<string | null>(null);
  const [replyEmojiIdx, setReplyEmojiIdx] = useState(0);
  const [sendingReply, setSendingReply] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [savedMemoryLabel, setSavedMemoryLabel] = useState<string | null>(null);
  const [copiedAlignment, setCopiedAlignment] = useState(false);
  const [showJumpBottom, setShowJumpBottom] = useState(false);

  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const feedBottomRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(false);
  const prevTopicRunningRef = useRef(false);
  const replyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const taskTopics = useMemo(
    () => (thread ? topics.filter((t) => t.sourceThreadId === thread.id) : []),
    [topics, thread]
  );

  const otherTaskTopicsCount = useMemo(
    () => Math.max(0, topics.length - taskTopics.length),
    [topics.length, taskTopics.length]
  );

  const scopedTopics = useMemo(
    () => (scope === "all" ? topics : taskTopics),
    [scope, topics, taskTopics]
  );

  const activeTopic = useMemo(() => {
    const found = scopedTopics.find((t) => t.id === activeTopicId);
    if (found) return found;
    // Allow viewing any explicitly selected topic (including pinned cross-task or project-wide topics)
    return topics.find((t) => t.id === activeTopicId) ?? null;
  }, [scopedTopics, topics, activeTopicId]);

  const starterAspects = useMemo(
    () => buildTaskStarterAspects(thread?.title ?? null),
    [thread?.title]
  );

  const manager = useMemo(
    () => experts.find((e) => e.role === "manager") ?? null,
    [experts]
  );
  const specialists = useMemo(
    () => experts.filter((e) => e.role !== "manager"),
    [experts]
  );

  const expertBySlug = useMemo(() => {
    const map = new Map<string, ExpertSummary>();
    for (const ex of experts) map.set(ex.slug, ex);
    return map;
  }, [experts]);

  const filteredTopics = useMemo(() => {
    const q = topicSearch.trim().toLowerCase();
    return scopedTopics.filter((t) => {
      if (filter === "aligned" && t.status !== "aligned") return false;
      if (filter === "discussing" && !(t.isRunning || t.status === "discussing")) return false;
      if (q) {
        const hay = `${t.title} ${t.prompt} ${t.consensus?.summary ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedTopics, filter, topicSearch]);

  const alignedCount = useMemo(
    () => scopedTopics.filter((t) => t.status === "aligned").length,
    [scopedTopics]
  );

  const taskForumRunning = useMemo(
    () => taskTopics.some((t) => t.isRunning),
    [taskTopics]
  );

  const mentionMatches = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return experts
      .filter((e) => !q || e.slug.includes(q) || e.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [mentionQuery, experts]);

  // Reset task-scoped composer/filter state when switching projects or tasks
  useEffect(() => {
    setScope("task");
    setComposingNew(false);
    setFilter("all");
    setTopicSearch("");
    setNewTitle("");
    setNewPrompt("");
    setSelectedSlugs([]);
    setReplyInput("");
    setMentionQuery(null);
    setReplyEmojiQuery(null);
    setFormError(null);
    setEditingTitle(false);
    setSavedMemoryLabel(null);
  }, [project?.id, thread?.id]);

  useEffect(() => {
    setSavedMemoryLabel(null);
    setEditingTitle(false);
    setCopiedAlignment(false);
    setReplyInput("");
    setMentionQuery(null);
    setReplyEmojiQuery(null);
    const shouldStick = Boolean(activeTopic?.isRunning);
    stickToBottomRef.current = shouldStick;
    prevTopicRunningRef.current = shouldStick;
    setShowJumpBottom(false);
    if (shouldStick) {
      requestAnimationFrame(() => {
        feedBottomRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
      });
    } else if (feedScrollRef.current) {
      feedScrollRef.current.scrollTop = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTopicId]);

  // Re-engage auto-follow when an existing topic transitions from settled to running (e.g. Another round)
  useEffect(() => {
    const runningNow = Boolean(activeTopic?.isRunning);
    if (runningNow && !prevTopicRunningRef.current) {
      stickToBottomRef.current = true;
      feedBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
    prevTopicRunningRef.current = runningNow;
  }, [activeTopic?.isRunning]);

  // Smart sticky scroll when new live posts arrive (do not auto-scroll past Consensus on settled topics)
  useEffect(() => {
    if (activeTopic && !composingNew && stickToBottomRef.current) {
      feedBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [posts.length, activeTopic?.id, composingNew]);

  // Auto-grow reply textarea cleanly
  useEffect(() => {
    const el = replyTextareaRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(112, Math.max(30, el.scrollHeight))}px`;
  }, [replyInput]);

  const toggleSlug = (slug: string) => {
    setSelectedSlugs((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  const handleStartDiscussion = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPrompt.trim();
    if (!trimmed || submittingNew) return;
    setFormError(null);
    setSubmittingNew(true);
    try {
      await onCreateTopic({
        title: newTitle.trim() || undefined,
        prompt: trimmed,
        depth: newDepth,
        participantSlugs: selectedSlugs.length > 0 ? selectedSlugs : undefined,
      });
      setNewTitle("");
      setNewPrompt("");
      setSelectedSlugs([]);
      setComposingNew(false);
      setMobileShowList(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not start discussion.");
    } finally {
      setSubmittingNew(false);
    }
  };

  const replyEmojiMatches = useMemo<EmojiMatch[]>(() => {
    if (replyEmojiQuery === null) return [];
    return searchEmojiShortcodes(replyEmojiQuery, 8);
  }, [replyEmojiQuery]);

  const syncReplyAutocomplete = (val: string, cursor: number) => {
    const before = val.slice(0, cursor);
    const m = before.match(/(?:^|\s)@([a-z0-9_-]*)$/i);
    if (m) {
      setMentionQuery(m[1].toLowerCase());
      setMentionIdx(0);
      setReplyEmojiQuery(null);
      return;
    }
    setMentionQuery(null);

    const em = matchEmojiAutocomplete(before);
    if (em) {
      setReplyEmojiQuery(em.query);
      setReplyEmojiIdx(0);
    } else {
      setReplyEmojiQuery(null);
    }
  };

  const handleReplyInputChange = (val: string) => {
    const cursor = replyTextareaRef.current?.selectionStart ?? val.length;
    const autoReplaced = tryAutoReplaceCompletedShortcode(val, cursor);
    if (autoReplaced) {
      setReplyInput(autoReplaced.nextValue);
      setReplyEmojiQuery(null);
      setMentionQuery(null);
      requestAnimationFrame(() => {
        const el = replyTextareaRef.current;
        if (el) {
          el.setSelectionRange(autoReplaced.nextCursor, autoReplaced.nextCursor);
        }
      });
      return;
    }

    setReplyInput(val);
    syncReplyAutocomplete(val, cursor);
  };

  const insertReplyEmoji = (entry?: EmojiMatch) => {
    if (!entry) return;
    const el = replyTextareaRef.current;
    const cursor = el?.selectionStart ?? replyInput.length;
    const before = replyInput.slice(0, cursor);
    const after = replyInput.slice(cursor);
    const match = matchEmojiAutocomplete(before);
    if (!match) return;
    const replaced = `${before.slice(0, match.startIndex)}${entry.emoji} `;
    setReplyInput(replaced + after);
    setReplyEmojiQuery(null);
    setTimeout(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(replaced.length, replaced.length);
      }
    }, 10);
  };

  const insertReplyMention = (slug: string) => {
    const el = replyTextareaRef.current;
    const cursor = el?.selectionStart ?? replyInput.length;
    const before = replyInput.slice(0, cursor);
    const after = replyInput.slice(cursor);
    const replaced = before.replace(/@[a-z0-9_-]*$/i, `@${slug} `);
    setReplyInput(replaced + after);
    setMentionQuery(null);
    setTimeout(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(replaced.length, replaced.length);
      }
    }, 10);
  };

  const handleSendReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeTopic) return;
    const trimmed = replaceEmojiShortcodesInText(replyInput.trim());
    if (!trimmed || sendingReply) return;
    setSendingReply(true);
    setReplyInput("");
    setMentionQuery(null);
    setReplyEmojiQuery(null);
    stickToBottomRef.current = true;
    try {
      await onPostReply(activeTopic.id, trimmed);
    } catch {
      // Restore draft if posting failed
      setReplyInput((prev) => prev || trimmed);
    } finally {
      setSendingReply(false);
    }
  };

  const handleSaveToMemory = async () => {
    if (!activeTopic || savingMemory) return;
    setSavingMemory(true);
    setFormError(null);
    try {
      const res = await api.saveForumConsensusToMemory(activeTopic.id);
      setSavedMemoryLabel(
        res.savedExperts.length > 0
          ? `Saved to ${res.savedExperts.length} ${res.savedExperts.length === 1 ? "memory" : "memories"}`
          : "Already up to date"
      );
      setTimeout(() => setSavedMemoryLabel(null), 3200);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not save alignment to expert memory."
      );
    } finally {
      setSavingMemory(false);
    }
  };

  const handleCopyAlignment = async () => {
    if (!activeTopic?.consensus) return;
    const lines = [
      `# ${activeTopic.title}`,
      "",
      activeTopic.consensus.summary,
      "",
      ...(activeTopic.consensus.decisions.length > 0
        ? ["## Agreed Decisions", ...activeTopic.consensus.decisions.map((d) => `- ${d}`), ""]
        : []),
      ...(activeTopic.consensus.tradeoffs.length > 0
        ? ["## Tradeoffs Resolved", ...activeTopic.consensus.tradeoffs.map((t) => `- ${t}`), ""]
        : []),
      ...(activeTopic.consensus.actionItems.length > 0
        ? [
            "## Action Items",
            ...activeTopic.consensus.actionItems.map((a) => `- @${a.ownerSlug}: ${a.task}`),
          ]
        : []),
    ];
    if (await safeCopyText(lines.join("\n"))) {
      setCopiedAlignment(true);
      setTimeout(() => setCopiedAlignment(false), 1800);
    }
  };

  const handleImplementAlignment = () => {
    if (!activeTopic?.consensus) return;
    const actions = activeTopic.consensus.actionItems
      .map((a) => `- (@${a.ownerSlug}) ${a.task}`)
      .join("\n");
    const decisions = activeTopic.consensus.decisions.map((d) => `- ${d}`).join("\n");
    const tradeoffs = activeTopic.consensus.tradeoffs.map((t) => `- ${t}`).join("\n");
    const prompt = [
      `Implement our aligned Team Forum decision for "${activeTopic.title}":`,
      "",
      `Consensus: ${activeTopic.consensus.summary}`,
      decisions ? `\nAgreed decisions:\n${decisions}` : "",
      tradeoffs ? `\nTradeoffs to respect:\n${tradeoffs}` : "",
      actions ? `\nAction items:\n${actions}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    onOpenChatFromTerminal(prompt);
  };

  const commitTitleRename = async () => {
    if (!activeTopic) return;
    const clean = titleDraft.trim();
    setEditingTitle(false);
    if (!clean || clean === activeTopic.title) return;
    await onRenameTopic(activeTopic.id, clean);
  };

  const postMap = useMemo(() => {
    const map = new Map<string, ForumPost>();
    for (const p of posts) map.set(p.id, p);
    return map;
  }, [posts]);

  const showComposer = composingNew || !activeTopic;
  const showTopicsRail = scopedTopics.length > 0 || scope === "all" || topics.length > 0;
  const isAppliedToThisTask = Boolean(
    activeTopic &&
      activeTopic.status === "aligned" &&
      activeTopic.consensus &&
      (activeTopic.pinned || (thread && activeTopic.sourceThreadId === thread.id))
  );

  if (!project) {
    return (
      <div className="studio-canvas flex-1 min-w-0 h-full flex items-center justify-center p-8 text-sm text-[var(--ink-muted)]">
        Select a project to open its Task Forum.
      </div>
    );
  }

  const WrapperTag = embedded || inModal ? "div" : "main";

  return (
    <WrapperTag
      className={
        embedded || inModal
          ? "flex-1 min-h-0 h-full flex flex-col overflow-hidden"
          : "studio-canvas flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      }
    >
      {/* Desktop titlebar (standalone full-page mode only) */}
      {!embedded && !inModal && (
        <header
          onMouseDown={handleMacTitlebarMouseDown}
          onDoubleClick={handleMacTitlebarDoubleClick}
          className={`h-12 px-4 border-b border-[var(--border)] bg-[var(--bg-canvas)] flex items-center justify-between gap-3 shrink-0 overflow-hidden ${
            !sidebarOpen ? "mac-collapsed-header" : ""
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {!sidebarOpen && onExpandSidebar && (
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
            <h1 className="text-[14px] font-medium tracking-[-0.01em] text-[var(--ink)] truncate">
              {thread?.title ?? project.name}
            </h1>
            {project.gitBranch && (
              <span
                title={project.gitBranch}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[11.5px] font-mono text-[var(--ink-muted)] max-w-[150px] shrink-0"
              >
                <GitBranch className="w-3 h-3 shrink-0" />
                <span className="truncate">{project.gitBranch}</span>
              </span>
            )}
            {activeTopic?.isRunning && livePhase && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[12px] font-medium text-[var(--accent-ink)] truncate"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{livePhase}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onBackToChat && (
              <button
                type="button"
                onClick={onBackToChat}
                className="inline-flex items-center h-7 px-2.5 rounded-md text-[12px] font-medium bg-[var(--bg-subtle)] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
              >
                Back to Chat
              </button>
            )}
            {onToggleRightSidebar && (
              <button
                type="button"
                onClick={onToggleRightSidebar}
                aria-label={rightSidebarOpen ? "Collapse right sidebar" : "Open right sidebar"}
                aria-expanded={rightSidebarOpen}
                className="relative inline-flex items-center justify-center w-7 h-7 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
              >
                {rightSidebarOpen ? (
                  <PanelRightClose className="w-4 h-4" />
                ) : (
                  <PanelRightOpen className="w-4 h-4" />
                )}
                {!rightSidebarOpen && rightSidebarRunning && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--success)] animate-pulse" />
                )}
              </button>
            )}
          </div>
        </header>
      )}

      {/* Task-scoped Forum workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left task-aspects rail (single-column master-detail when embedded in Right Sidebar) */}
        {showTopicsRail && (
          <section
            aria-label="Task discussions"
            className={`${
              embedded
                ? mobileShowList
                  ? "flex w-full"
                  : "hidden"
                : mobileShowList
                  ? "flex w-full"
                  : "hidden lg:flex lg:w-[244px] border-r border-[var(--border)]"
            } shrink-0 bg-[var(--bg-sidebar)]/50 flex-col min-h-0`}
          >
            <div className="p-2.5 space-y-2 border-b border-[var(--border)] shrink-0">
              <button
                type="button"
                onClick={() => {
                  setComposingNew(true);
                  setMobileShowList(false);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-md text-[12px] font-medium bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)] cursor-pointer transition-opacity"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New task aspect</span>
              </button>

              {otherTaskTopicsCount > 0 && (
                <div className="grid grid-cols-2 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] font-medium">
                  <button
                    type="button"
                    onClick={() => setScope("task")}
                    className={`py-1 rounded-[4px] cursor-pointer transition-colors ${
                      scope === "task"
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                    }`}
                  >
                    This task ({taskTopics.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope("all")}
                    className={`py-1 rounded-[4px] cursor-pointer transition-colors ${
                      scope === "all"
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                    }`}
                  >
                    All tasks ({topics.length})
                  </button>
                </div>
              )}

              {(scopedTopics.length >= 4 || topicSearch) && (
                <div className="relative">
                  <Search className="w-3 h-3 text-[var(--ink-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    aria-label="Search task discussions"
                    value={topicSearch}
                    onChange={(e) => setTopicSearch(e.target.value)}
                    placeholder="Search aspects..."
                    className="w-full h-7 pl-6.5 pr-6 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                  {topicSearch && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setTopicSearch("")}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}

              {scopedTopics.length > 1 && (
                <div className="flex items-center gap-3.5 px-1">
                  {(
                    [
                      ["all", "All", scopedTopics.length],
                      ["aligned", "Aligned", alignedCount],
                      [
                        "discussing",
                        "Live",
                        scopedTopics.filter((t) => t.isRunning || t.status === "discussing").length,
                      ],
                    ] as const
                  ).map(([key, label, count]) => {
                    const active = filter === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setFilter(key)}
                        className={`relative pb-1 text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                          active
                            ? "text-[var(--ink)]"
                            : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                        }`}
                      >
                        <span>{label}</span>
                        {count > 0 && (
                          <span className="ml-1 font-mono text-[10px] opacity-70">{count}</span>
                        )}
                        {active && (
                          <span className="absolute left-0 right-0 bottom-0 h-[1.5px] rounded-full bg-[var(--ink)]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {filteredTopics.length === 0 ? (
                <div className="px-2.5 py-5 text-center space-y-1">
                  <p className="text-[12px] font-medium text-[var(--ink-secondary)]">
                    {topicSearch
                      ? "No matching aspects"
                      : filter === "all"
                        ? "No discussions on this task yet"
                        : `No ${filter} aspects`}
                  </p>
                  <p className="text-[11px] text-[var(--ink-muted)] leading-snug">
                    Start an aspect discussion so specialists can align on this task.
                  </p>
                </div>
              ) : (
                filteredTopics.map((topic) => {
                  const selected = !composingNew && topic.id === activeTopicId;
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      aria-current={selected ? "page" : undefined}
                      onClick={() => {
                        setComposingNew(false);
                        setMobileShowList(false);
                        onSelectTopic(topic.id);
                      }}
                      className={`w-full text-left p-2.5 rounded-lg border cursor-pointer transition-colors space-y-1.5 ${
                        selected
                          ? "bg-[var(--bg-surface)] border-[var(--border-strong)]"
                          : "bg-transparent border-transparent hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-[12px] font-medium text-[var(--ink)] leading-snug line-clamp-2">
                          {topic.title}
                        </div>
                        <div className="flex items-center gap-1 shrink-0 pt-0.5">
                          {topic.pinned && (
                            <Pin className="w-2.5 h-2.5 text-[var(--accent-ink)]" />
                          )}
                          {topic.isRunning ? (
                            <span
                              title="Experts discussing live"
                              className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse"
                            />
                          ) : topic.status === "aligned" ? (
                            <CheckCircle2 className="w-3 h-3 text-[var(--success)]" />
                          ) : (
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--ink-muted)]/60" />
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-muted)]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="flex items-center -space-x-1 shrink-0">
                            {topic.participants.slice(0, 4).map((p) => {
                              const ex = expertBySlug.get(p.slug);
                              return (
                                <span
                                  key={p.slug}
                                  title={p.name}
                                  className="inline-flex rounded-full bg-[var(--bg-sidebar)] ring-1 ring-[var(--bg-sidebar)]"
                                >
                                  <ExpertCharacter
                                    slug={p.slug}
                                    color={ex?.color ?? p.color}
                                    avatar={ex?.avatar}
                                    category={ex?.category}
                                    role={p.role}
                                    size={16}
                                    mood={topic.isRunning ? "working" : "idle"}
                                  />
                                </span>
                              );
                            })}
                          </span>
                          <span className="font-mono">
                            {topic.postCount} {topic.postCount === 1 ? "post" : "posts"}
                          </span>
                        </div>
                        <span className="shrink-0">{formatRelativeTime(topic.updatedAt)}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* Right active topic or composer pane */}
        <section
          className={`${
            embedded
              ? mobileShowList
                ? "hidden"
                : "flex"
              : mobileShowList
                ? "hidden lg:flex"
                : "flex"
          } flex-1 min-w-0 flex-col min-h-0 overflow-hidden relative`}
        >
          {showComposer ? (
            <div className={embedded ? "flex-1 overflow-y-auto px-3.5 py-3.5" : "flex-1 overflow-y-auto px-5 py-5"}>
              <div className="max-w-[660px] mx-auto space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent-ink)]">
                      <ExpertCharacter
                        slug={manager?.slug ?? "project-manager"}
                        color={manager?.color ?? "#6366F1"}
                        avatar={manager?.avatar}
                        category={manager?.category}
                        role="manager"
                        size={18}
                      />
                      <span>Facilitated by {manager?.name ?? "Project Manager"}</span>
                    </div>
                    <h2 className={embedded ? "text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink)]" : "text-[18px] font-semibold tracking-[-0.02em] text-[var(--ink)]"}>
                      Align the team on this task
                    </h2>
                    <p className="text-[12px] text-[var(--ink-secondary)] leading-relaxed">
                      Have specialists debate a specific aspect of{" "}
                      <span className="text-[var(--ink)] font-medium">
                        {thread && !/^new thread$/i.test(thread.title.trim())
                          ? thread.title
                          : "this task"}
                      </span>{" "}
                      and converge on concrete decisions that apply directly in Chat.
                    </p>
                  </div>
                  {scopedTopics.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setComposingNew(false);
                        setMobileShowList(true);
                      }}
                      className={`${embedded ? "inline-flex" : "lg:hidden inline-flex"} items-center gap-1 h-7 px-2 rounded-md text-[11.5px] bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer shrink-0`}
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Topics</span>
                    </button>
                  )}
                </div>

                {/* Task-focused aspect starter cards */}
                <div className={embedded ? "grid grid-cols-1 gap-1.5" : "grid grid-cols-1 sm:grid-cols-3 gap-2"}>
                  {starterAspects.map((st) => (
                    <button
                      key={st.title}
                      type="button"
                      onClick={() => {
                        setNewTitle(st.title);
                        setNewPrompt(st.prompt);
                      }}
                      className="p-2.5 rounded-lg text-left bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] hover:border-[var(--border-strong)] cursor-pointer transition-colors space-y-0.5"
                    >
                      <div className="text-[11.5px] font-medium text-[var(--ink)]">{st.title}</div>
                      <div className="text-[10.5px] text-[var(--ink-muted)] line-clamp-2 leading-snug">
                        {st.prompt}
                      </div>
                    </button>
                  ))}
                </div>

                <form onSubmit={(e) => void handleStartDiscussion(e)} className="space-y-3">
                  <div className="p-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] space-y-3">
                    <input
                      type="text"
                      aria-label="Task aspect title"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="Aspect title (optional, e.g. Auth edge cases or State design)"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[12.5px] font-medium text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                    />

                    <textarea
                      rows={3}
                      required
                      aria-label="Task question for the team"
                      value={newPrompt}
                      onChange={(e) => setNewPrompt(e.target.value)}
                      placeholder="Which aspect of this task should the team debate and align on?"
                      className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[13px] leading-snug text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-none"
                    />

                    {/* Specialist participant selector */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-[var(--ink-secondary)]">
                          Participants
                        </span>
                        <div className="flex items-center gap-2.5">
                          <span className="text-[var(--ink-muted)]">
                            {selectedSlugs.length === 0
                              ? "Project Manager auto-picks the best specialists"
                              : `${selectedSlugs.length} specialist${selectedSlugs.length === 1 ? "" : "s"} invited`}
                          </span>
                          <button
                            type="button"
                            onClick={onOpenExpertsDrawer}
                            className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline cursor-pointer shrink-0"
                          >
                            <Users className="w-3 h-3" />
                            <span>Manage team</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {manager && (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--accent-soft)] border border-[var(--accent-ring)] text-[var(--accent-ink)]">
                            <ExpertCharacter
                              slug={manager.slug}
                              color={manager.color}
                              avatar={manager.avatar}
                              category={manager.category}
                              role="manager"
                              size={16}
                            />
                            <span>{manager.name}</span>
                            <span className="text-[9.5px] opacity-80">Lead</span>
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => setSelectedSlugs([])}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
                            selectedSlugs.length === 0
                              ? "bg-[var(--bg-subtle-hover)] border-[var(--border-strong)] text-[var(--ink)]"
                              : "bg-transparent border-[var(--border)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          Auto (PM picks)
                        </button>

                        {specialists.map((sp) => {
                          const picked = selectedSlugs.includes(sp.slug);
                          return (
                            <button
                              key={sp.slug}
                              type="button"
                              onClick={() => toggleSlug(sp.slug)}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] border cursor-pointer transition-colors ${
                                picked
                                  ? "bg-[var(--bg-subtle-hover)] border-[var(--accent-ring)] text-[var(--ink)] font-medium"
                                  : "bg-[var(--bg-canvas)] border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                              }`}
                            >
                              <ExpertCharacter
                                slug={sp.slug}
                                color={sp.color}
                                avatar={sp.avatar}
                                category={sp.category}
                                role={sp.role}
                                size={16}
                              />
                              <span>{sp.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {formError && (
                      <div
                        role="alert"
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--danger-soft)] text-[11.5px] text-[var(--danger)]"
                      >
                        {formError}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                      <CustomSelect
                        ariaLabel="Discussion depth"
                        placement="up"
                        value={newDepth}
                        options={DEPTH_OPTIONS}
                        onChange={(v) => setNewDepth(v as ForumDiscussionDepth)}
                        minMenuWidth={270}
                      />

                      <div className="flex items-center gap-1.5">
                        {activeTopic && (
                          <button
                            type="button"
                            onClick={() => setComposingNew(false)}
                            className="h-7 px-2.5 rounded-md text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={!newPrompt.trim() || submittingNew}
                          className="inline-flex items-center gap-1.5 h-7 px-3 rounded-md text-[11.5px] font-medium bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)] cursor-pointer disabled:opacity-35 transition-opacity"
                        >
                          {submittingNew ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>Start discussion</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </form>

                {scope === "task" && otherTaskTopicsCount > 0 && taskTopics.length === 0 && (
                  <div className="pt-1 flex items-center justify-between text-[11.5px] text-[var(--ink-muted)]">
                    <span>No aspects discussed for this task yet.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setScope("all");
                        setComposingNew(false);
                        const first = topics[0];
                        if (first) onSelectTopic(first.id);
                      }}
                      className="text-[var(--accent-ink)] hover:underline cursor-pointer"
                    >
                      View {otherTaskTopicsCount} from other tasks
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Compact topic subheader */}
              <div
                className={`${
                  embedded ? "px-3 py-2 bg-[var(--bg-sidebar)]" : "px-4 py-2.5 bg-[var(--bg-canvas)]"
                } border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2 shrink-0`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setMobileShowList(true)}
                    className={`${
                      embedded ? "inline-flex" : "lg:hidden inline-flex"
                    } items-center gap-1 h-7 px-1.5 rounded-md text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0`}
                    aria-label="Back to topics"
                    title="All task discussions"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    {embedded && <span className="font-medium">Topics</span>}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {editingTitle ? (
                        <input
                          type="text"
                          autoFocus
                          aria-label="Rename forum topic"
                          value={titleDraft}
                          onChange={(e) => setTitleDraft(e.target.value)}
                          onBlur={() => void commitTitleRename()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void commitTitleRename();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              e.stopPropagation();
                              setEditingTitle(false);
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[13px] font-semibold text-[var(--ink)] min-w-[200px]"
                        />
                      ) : (
                        <button
                          type="button"
                          onDoubleClick={() => {
                            setTitleDraft(activeTopic.title);
                            setEditingTitle(true);
                          }}
                          onClick={() => {
                            setTitleDraft(activeTopic.title);
                            setEditingTitle(true);
                          }}
                          title="Click to rename topic"
                          className="group inline-flex items-center gap-1.5 text-left min-w-0 cursor-pointer"
                        >
                          <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--ink)] truncate">
                            {activeTopic.title}
                          </h2>
                          <Pencil className="w-3 h-3 text-[var(--ink-muted)] opacity-0 group-hover:opacity-100 shrink-0" />
                        </button>
                      )}
                      <TopicStatusBadge topic={activeTopic} />
                      {activeTopic.sourceThreadId &&
                        activeTopic.sourceThreadId !== thread?.id && (
                          <button
                            type="button"
                            onClick={() => onOpenSourceThread(activeTopic.sourceThreadId!)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                            title="Open originating task thread"
                          >
                            <MessageSquare className="w-2.5 h-2.5" />
                            <span>Open task chat</span>
                          </button>
                        )}
                    </div>
                    <div className="flex items-center gap-2.5 mt-1 flex-wrap">
                      {activeTopic.participants.map((p) => {
                        const ex = expertBySlug.get(p.slug);
                        return (
                          <span
                            key={p.slug}
                            className="inline-flex items-center gap-1 text-[10.5px] text-[var(--ink-muted)]"
                          >
                            <ExpertCharacter
                              slug={p.slug}
                              color={ex?.color ?? p.color}
                              avatar={ex?.avatar}
                              category={ex?.category}
                              role={p.role}
                              size={15}
                              mood={activeTopic.isRunning ? "working" : "idle"}
                            />
                            <span>{p.name}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {activeTopic.isRunning ? (
                    <button
                      type="button"
                      onClick={() => void onStopTopic(activeTopic.id)}
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium bg-[var(--danger-solid)] text-white hover:opacity-90 cursor-pointer transition-opacity"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void onTogglePinTopic(activeTopic.id, !activeTopic.pinned)}
                        title={
                          activeTopic.pinned
                            ? "Pinned across all tasks in this project"
                            : "Pin this alignment across all tasks in this project"
                        }
                        className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
                          activeTopic.pinned
                            ? "bg-[var(--accent-soft)] border-[var(--accent-ring)] text-[var(--accent-ink)]"
                            : "bg-transparent border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        <Pin className="w-3 h-3" />
                        <span>{activeTopic.pinned ? "Pinned to project" : "Pin to project"}</span>
                      </button>

                      {activeTopic.consensus && (
                        <button
                          type="button"
                          onClick={() => void handleSaveToMemory()}
                          disabled={savingMemory}
                          className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium bg-transparent hover:bg-[var(--bg-subtle)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                        >
                          {savedMemoryLabel ? (
                            <Check className="w-3 h-3 text-[var(--success)]" />
                          ) : (
                            <BookmarkCheck className="w-3 h-3 text-[var(--ink-muted)]" />
                          )}
                          <span>{savedMemoryLabel ?? "Save to memory"}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          stickToBottomRef.current = true;
                          void onContinueTopic(activeTopic.id);
                        }}
                        title="Run another alignment round"
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium bg-transparent hover:bg-[var(--bg-subtle)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span className="hidden sm:inline">Another round</span>
                      </button>
                    </>
                  )}

                  {embedded && (
                    <button
                      type="button"
                      onClick={() => {
                        setComposingNew(true);
                        setMobileShowList(false);
                      }}
                      title="Start a new task discussion"
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors"
                    >
                      <Plus className="w-3 h-3" />
                      <span>New</span>
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label="Delete discussion"
                    title="Delete discussion"
                    onClick={() => onRequestDeleteTopic(activeTopic)}
                    className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Scrollable forum discussion stream */}
              <div
                ref={feedScrollRef}
                role="log"
                aria-label="Team discussion messages"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
                  const atBottom = dist < 72;
                  stickToBottomRef.current = atBottom;
                  setShowJumpBottom(!atBottom && posts.length > 3);
                }}
                className={
                  embedded
                    ? "flex-1 min-h-0 overflow-y-auto px-3.5 py-3"
                    : "flex-1 min-h-0 overflow-y-auto px-5 py-4"
                }
              >
                <div className="max-w-[820px] mx-auto space-y-3.5">
                  {/* Aligned Consensus Card */}
                  {activeTopic.consensus && (
                    <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--bg-surface)] overflow-hidden">
                      <div className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--success-soft)]/45 flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)]" />
                          <span className="text-[12px] font-semibold text-[var(--ink)]">
                            Team Alignment
                          </span>
                          <span className="text-[10.5px] px-1.5 py-0.25 rounded bg-[var(--bg-canvas)] text-[var(--ink-secondary)] border border-[var(--border)]">
                            {activeTopic.pinned
                              ? "Pinned to project"
                              : isAppliedToThisTask
                                ? "Active in this task"
                                : "Active in source task"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyAlignment()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                          >
                            {copiedAlignment ? (
                              <Check className="w-3 h-3 text-[var(--success)]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedAlignment ? "Copied" : "Copy"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleImplementAlignment}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 cursor-pointer transition-opacity"
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            <span>Implement in Chat</span>
                          </button>
                        </div>
                      </div>

                      <div className="p-3.5 space-y-3">
                        <p className="text-[12.5px] text-[var(--ink)] leading-relaxed">
                          {activeTopic.consensus.summary}
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {activeTopic.consensus.decisions.length > 0 && (
                            <div className="p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] space-y-1.5">
                              <div className="text-[10.5px] font-semibold text-[var(--success)] flex items-center gap-1">
                                <Check className="w-3 h-3" />
                                <span>Agreed decisions</span>
                              </div>
                              <ul className="space-y-1 text-[12px] text-[var(--ink-secondary)] leading-snug">
                                {activeTopic.consensus.decisions.map((d, idx) => (
                                  <li key={idx} className="flex items-start gap-1.5">
                                    <span className="w-1 h-1 rounded-full bg-[var(--success)] mt-1.5 shrink-0" />
                                    <span>{d}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {activeTopic.consensus.tradeoffs.length > 0 && (
                            <div className="p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] space-y-1.5">
                              <div className="text-[10.5px] font-semibold text-[var(--accent-ink)] flex items-center gap-1">
                                <Scale className="w-3 h-3" />
                                <span>Tradeoffs resolved</span>
                              </div>
                              <ul className="space-y-1 text-[12px] text-[var(--ink-secondary)] leading-snug">
                                {activeTopic.consensus.tradeoffs.map((t, idx) => (
                                  <li key={idx} className="flex items-start gap-1.5">
                                    <span className="w-1 h-1 rounded-full bg-[var(--accent)] mt-1.5 shrink-0" />
                                    <span>{t}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>

                        {activeTopic.consensus.actionItems.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">
                              Action items
                            </div>
                            <div className="space-y-1">
                              {activeTopic.consensus.actionItems.map((item, idx) => {
                                const owner = activeTopic.participants.find(
                                  (p) => p.slug === item.ownerSlug
                                );
                                return (
                                  <div
                                    key={idx}
                                    className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] flex items-start gap-2 text-[12px]"
                                  >
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.25 rounded bg-[var(--bg-subtle-hover)] text-[10.5px] font-mono text-[var(--ink)] shrink-0 mt-0.5">
                                      <ExpertCharacter
                                        slug={item.ownerSlug}
                                        color={expertBySlug.get(item.ownerSlug)?.color ?? owner?.color ?? "#6E73FF"}
                                        avatar={expertBySlug.get(item.ownerSlug)?.avatar}
                                        category={expertBySlug.get(item.ownerSlug)?.category}
                                        role={owner?.role}
                                        size={14}
                                      />
                                      @{item.ownerSlug}
                                    </span>
                                    <span className="text-[var(--ink-secondary)] leading-snug">
                                      {item.task}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Chronological discussion posts with round dividers */}
                  {posts.map((post, idx) => {
                    const prev = idx > 0 ? posts[idx - 1] : null;
                    const showRoundDivider = !prev || prev.round !== post.round;
                    const replyTarget = post.replyToPostId
                      ? postMap.get(post.replyToPostId) ?? null
                      : null;

                    return (
                      <React.Fragment key={post.id}>
                        {showRoundDivider && (
                          <div className="flex items-center gap-3 pt-1">
                            <div className="h-px flex-1 bg-[var(--border)]" />
                            <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                              {formatRoundLabel(post.round, post.kind)}
                            </span>
                            <div className="h-px flex-1 bg-[var(--border)]" />
                          </div>
                        )}
                        <ForumPostCard
                          post={post}
                          replyTarget={replyTarget}
                          expertMeta={expertBySlug.get(post.authorSlug)}
                          projectId={project.id}
                        />
                      </React.Fragment>
                    );
                  })}

                  {/* Live discussion activity card */}
                  {activeTopic.isRunning && (
                    <div
                      role="status"
                      className="p-4 rounded-2xl border border-[var(--accent-ring)] bg-[var(--accent-soft)]/35 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex items-center -space-x-1 shrink-0">
                          {activeTopic.participants.slice(0, 4).map((p) => {
                            const ex = expertBySlug.get(p.slug);
                            return (
                              <span
                                key={p.slug}
                                className="inline-flex rounded-full bg-[var(--bg-surface)] ring-1 ring-[var(--bg-surface)]"
                              >
                                <ExpertCharacter
                                  slug={p.slug}
                                  color={ex?.color ?? p.color}
                                  avatar={ex?.avatar}
                                  category={ex?.category}
                                  role={p.role}
                                  size={22}
                                  mood="working"
                                />
                              </span>
                            );
                          })}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium text-[var(--ink)] truncate">
                            {livePhase || "Experts are discussing and aligning..."}
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-muted)] truncate">
                            {activeTopic.participants.length > 0
                              ? `Active panel: ${activeTopic.participants
                                  .slice(0, 5)
                                  .map((p) => p.name)
                                  .join(", ")}`
                              : "Posts appear live as each specialist weighs in."}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onStopTopic(activeTopic.id)}
                        className="px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer shrink-0"
                      >
                        Stop
                      </button>
                    </div>
                  )}

                  <div ref={feedBottomRef} />
                </div>
              </div>

              {/* Floating Jump to latest button */}
              {showJumpBottom && mentionQuery === null && replyEmojiQuery === null && (
                <button
                  type="button"
                  onClick={() => {
                    stickToBottomRef.current = true;
                    setShowJumpBottom(false);
                    feedBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
                  }}
                  className="absolute bottom-16 right-6 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-md text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                >
                  <ArrowDown className="w-3 h-3" />
                  <span>Jump to latest</span>
                </button>
              )}

              {/* Bottom user interjection composer with @mention autocomplete */}
              <div className="px-4 pb-3 pt-1.5 shrink-0 relative">
                {mentionQuery !== null && mentionMatches.length > 0 && (
                  <div
                    role="listbox"
                    aria-label="Tag a specialist"
                    className="max-w-[760px] mx-auto mb-1.5 p-1 rounded-xl studio-popover border border-[var(--border-strong)] space-y-0.5"
                  >
                    {mentionMatches.map((ex, i) => (
                      <button
                        key={ex.slug}
                        type="button"
                        role="option"
                        aria-selected={i === mentionIdx}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          insertReplyMention(ex.slug);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 text-[12px] cursor-pointer ${
                          i === mentionIdx
                            ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        <ExpertCharacter
                          slug={ex.slug}
                          color={ex.color}
                          avatar={ex.avatar}
                          category={ex.category}
                          role={ex.role}
                          size={22}
                          framed
                        />
                        <span className="font-mono text-[11px] text-[var(--ink)]">@{ex.slug}</span>
                        <span className="text-[11px] text-[var(--ink-muted)] truncate">
                          {ex.name}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {replyEmojiQuery !== null && replyEmojiMatches.length > 0 && (
                  <div
                    role="listbox"
                    aria-label="Emoji suggestions"
                    className="max-w-[760px] mx-auto mb-1.5 p-1 rounded-xl studio-popover border border-[var(--border-strong)] space-y-0.5"
                  >
                    {replyEmojiMatches.map((entry, i) => (
                      <button
                        key={`${entry.shortcode}-${entry.displayCode}`}
                        type="button"
                        role="option"
                        aria-selected={i === replyEmojiIdx}
                        onMouseEnter={() => setReplyEmojiIdx(i)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          insertReplyEmoji(entry);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 text-[12px] cursor-pointer ${
                          i === replyEmojiIdx
                            ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        <span className="text-[16px] leading-none w-5 text-center shrink-0">
                          {entry.emoji}
                        </span>
                        <span className="font-mono text-[11.5px] text-[var(--ink)]">
                          :{entry.displayCode}:
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => void handleSendReply(e)}
                  className="max-w-[760px] mx-auto composer-shell rounded-xl px-2.5 py-1.5 flex items-end gap-2"
                >
                  <textarea
                    ref={replyTextareaRef}
                    rows={1}
                    aria-label="Chime in on forum discussion"
                    value={replyInput}
                    onChange={(e) => handleReplyInputChange(e.target.value)}
                    onClick={(e) =>
                      syncReplyAutocomplete(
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
                        syncReplyAutocomplete(
                          e.currentTarget.value,
                          e.currentTarget.selectionStart ?? e.currentTarget.value.length
                        );
                      }
                    }}
                    onBlur={() =>
                      setTimeout(() => {
                        setMentionQuery(null);
                        setReplyEmojiQuery(null);
                      }, 120)
                    }
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (mentionQuery !== null && mentionMatches.length > 0) {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          setMentionIdx((i) => (i + 1) % mentionMatches.length);
                          return;
                        }
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setMentionIdx((i) => (i - 1 + mentionMatches.length) % mentionMatches.length);
                          return;
                        }
                        if (e.key === "Enter" || e.key === "Tab") {
                          e.preventDefault();
                          const pick = mentionMatches[mentionIdx];
                          if (pick) insertReplyMention(pick.slug);
                          return;
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setMentionQuery(null);
                          return;
                        }
                      }
                      if (replyEmojiQuery !== null && replyEmojiMatches.length > 0) {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          setReplyEmojiIdx((i) => (i + 1) % replyEmojiMatches.length);
                          return;
                        }
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setReplyEmojiIdx(
                            (i) => (i - 1 + replyEmojiMatches.length) % replyEmojiMatches.length
                          );
                          return;
                        }
                        if (e.key === "Enter" || e.key === "Tab") {
                          e.preventDefault();
                          insertReplyEmoji(
                            replyEmojiMatches[Math.min(replyEmojiIdx, replyEmojiMatches.length - 1)]
                          );
                          return;
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setReplyEmojiQuery(null);
                          return;
                        }
                      }
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendReply();
                      }
                    }}
                    placeholder="Chime in, add a constraint, or @tag a specialist to steer the discussion..."
                    className="flex-1 px-1.5 py-1 bg-transparent text-[13px] leading-snug text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-none max-h-28"
                  />
                  <button
                    type="submit"
                    disabled={!replyInput.trim() || sendingReply}
                    aria-label="Post to forum"
                    className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 cursor-pointer disabled:opacity-25 transition-opacity shrink-0"
                  >
                    {sendingReply ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowUp className="w-3.5 h-3.5 stroke-[2.25]" />
                    )}
                  </button>
                </form>
              </div>
            </>
          )}
        </section>
      </div>
    </WrapperTag>
  );
};

function TopicStatusBadge({ topic }: { topic: ForumTopic }) {
  if (topic.isRunning) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--accent-soft)] text-[var(--accent-ink)]">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
        <span>Discussing</span>
      </span>
    );
  }
  if (topic.status === "aligned") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--success-soft)] text-[var(--success)]">
        <CheckCircle2 className="w-3 h-3" />
        <span>Aligned</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
      <span>Open</span>
    </span>
  );
}

const ForumPostCard: React.FC<{
  post: ForumPost;
  replyTarget: ForumPost | null;
  expertMeta?: ExpertSummary;
  projectId?: string;
}> = ({ post, replyTarget, expertMeta, projectId }) => {
  const isManager = post.authorRole === "manager";
  const isUser = post.authorType === "user";
  const isDecision = post.kind === "decision";

  return (
    <article
      className={`rounded-xl border p-3 space-y-2 transition-colors ${
        isDecision
          ? "bg-[var(--bg-surface)] border-[var(--success)]/35"
          : isUser
            ? "bg-[var(--accent-soft)]/30 border-[var(--accent-ring)]/55"
            : isManager
              ? "bg-[var(--bg-surface)] border-[var(--border-strong)]"
              : "bg-[var(--bg-surface)] border-[var(--border)]"
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {isUser ? (
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-subtle-hover)] border border-[var(--border-strong)] text-[var(--ink)] flex items-center justify-center shrink-0">
              <User className="w-4 h-4" />
            </div>
          ) : (
            <ExpertCharacter
              slug={post.authorSlug}
              color={expertMeta?.color ?? post.authorColor}
              avatar={expertMeta?.avatar}
              category={expertMeta?.category}
              role={post.authorRole}
              size={32}
              framed
            />
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[12.5px] font-semibold text-[var(--ink)]">
                {post.authorName}
              </span>
              {!isUser && (
                <span className="text-[10.5px] font-mono text-[var(--ink-muted)]">
                  @{post.authorSlug}
                </span>
              )}
              <PostKindPill kind={post.kind} />
            </div>
            <div className="text-[10.5px] text-[var(--ink-muted)] truncate">
              {post.authorField}
            </div>
          </div>
        </div>

        <span className="text-[10.5px] font-mono text-[var(--ink-muted)] shrink-0">
          {formatRelativeTime(post.createdAt)}
        </span>
      </div>

      {replyTarget && (
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[11px] text-[var(--ink-muted)]">
          <CornerDownRight className="w-3 h-3 text-[var(--accent-ink)]" />
          <span>Replying to</span>
          <span className="font-mono text-[var(--ink-secondary)]">
            @{replyTarget.authorSlug}
          </span>
        </div>
      )}

      <div className="pl-0.5 text-[var(--ink)]">
        <MarkdownContent content={post.content} compact projectId={projectId} />
      </div>

      {post.citations.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {post.citations.slice(0, 3).map((cit, idx) =>
            isSafeHttpUrl(cit.sourceUrl) ? (
              <a
                key={idx}
                href={cit.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
              >
                <span className="truncate max-w-[180px]">{cit.title}</span>
                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
              </a>
            ) : (
              <span
                key={idx}
                className="inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] text-[var(--ink-muted)]"
              >
                {cit.title}
              </span>
            )
          )}
        </div>
      )}
    </article>
  );
};

function PostKindPill({ kind }: { kind: ForumPostKind }) {
  const styles: Record<ForumPostKind, { label: string; cls: string }> = {
    opening: {
      label: "Kickoff",
      cls: "bg-[var(--accent-soft)] text-[var(--accent-ink)]",
    },
    position: {
      label: "Position",
      cls: "bg-[var(--bg-subtle-hover)] text-[var(--ink-secondary)]",
    },
    concern: {
      label: "Concern",
      cls: "bg-[var(--warning-soft)] text-[var(--warning)]",
    },
    refinement: {
      label: "Refinement",
      cls: "bg-[var(--accent-soft)] text-[var(--accent-ink)]",
    },
    agreement: {
      label: "Agreement",
      cls: "bg-[var(--success-soft)] text-[var(--success)]",
    },
    decision: {
      label: "Alignment decision",
      cls: "bg-[var(--success-soft)] text-[var(--success)]",
    },
    user_note: {
      label: "Your input",
      cls: "bg-[var(--accent-soft)] text-[var(--accent-ink)]",
    },
  };
  const cfg = styles[kind] ?? styles.position;
  return (
    <span className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

function formatRoundLabel(round: number, kind: ForumPostKind): string {
  if (round === 0 || kind === "opening") return "Kickoff · Project Manager";
  if (kind === "decision") return "Consensus · Project Manager Decision";
  if (round === 1) return "Round 1 · Specialist Positions";
  if (round === 2) return "Round 2 · Cross-Team Alignment";
  return `Round ${round} · Follow-Up Discussion`;
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 45) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
