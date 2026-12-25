import { ModalClose } from "./ModalHeader";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  ArrowLeft,
  Check,
  Copy,
  Eye,
  Folder,
  Loader2,
  MessageSquare,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type {
  ArchiveSearchResult,
  ArchivedProjectSummary,
  ArchivedThreadPreview,
  ArchivedThreadSummary,
  Project,
  Thread,
} from "@shared/types";
import { api } from "../lib/api";
import { MarkdownContent, safeCopyText } from "../lib/markdown";
import { ProjectIcon } from "./ProjectIcon";

interface ArchiveModalProps {
  open: boolean;
  initialPreviewThreadId?: string | null;
  onClose: () => void;
  onRestoredProject: (project: Project) => void;
  onRestoredThread: (thread: Thread, restoredProject: Project | null) => void;
  onRequestConfirm?: (req: {
    title: string;
    body: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  }) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

function formatArchivedTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export const ArchiveModal: React.FC<ArchiveModalProps> = ({
  open,
  initialPreviewThreadId = null,
  onClose,
  onRestoredProject,
  onRestoredThread,
  onRequestConfirm,
  onNotify,
}) => {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "threads" | "projects">("all");
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<ArchiveSearchResult>({
    projects: [],
    threads: [],
    totalCount: 0,
  });
  const [preview, setPreview] = useState<ArchivedThreadPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [copiedPreview, setCopiedPreview] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const backdropMouseDownRef = useRef(false);
  const fetchGenRef = useRef(0);
  const previewGenRef = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;

  const loadArchive = useCallback(
    async (q: string, filterKind: "all" | "threads" | "projects"): Promise<ArchiveSearchResult | null> => {
      const gen = ++fetchGenRef.current;
      setLoading(true);
      try {
        const res = await api.searchArchive(q, filterKind);
        if (fetchGenRef.current !== gen || !openRef.current) return null;
        setResult(res);
        return res;
      } catch (err) {
        if (fetchGenRef.current !== gen || !openRef.current) return null;
        onNotify("error", err instanceof Error ? err.message : "Could not load archive.");
        return null;
      } finally {
        if (fetchGenRef.current === gen) {
          setLoading(false);
        }
      }
    },
    [onNotify]
  );

  const handleOpenPreview = useCallback(
    async (threadId: string, limit = 100, appendOffset = 0) => {
      const gen = ++previewGenRef.current;
      setPreviewLoading(true);
      setCopiedPreview(false);
      try {
        const data = await api.getArchivedThreadPreview(threadId, limit, appendOffset);
        if (previewGenRef.current !== gen || !openRef.current) return;
        if (appendOffset > 0) {
          setPreview((prev) =>
            prev && prev.thread.id === threadId
              ? {
                  ...data,
                  messages: [
                    ...prev.messages,
                    ...data.messages.filter((m) => !prev.messages.some((pm) => pm.id === m.id)),
                  ],
                }
              : data
          );
        } else {
          setPreview(data);
        }
      } catch (err) {
        if (previewGenRef.current !== gen || !openRef.current) return;
        onNotify("error", err instanceof Error ? err.message : "Could not preview archived thread.");
      } finally {
        if (previewGenRef.current === gen) {
          setPreviewLoading(false);
        }
      }
    },
    [onNotify]
  );

  useEffect(() => {
    previewGenRef.current += 1;
    setPreviewLoading(false);
    setPreview(null);
    setCopiedPreview(false);
    if (!open) {
      setQuery("");
      setKind("all");
      return;
    }
    if (initialPreviewThreadId) {
      void handleOpenPreview(initialPreviewThreadId);
    } else {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, initialPreviewThreadId, handleOpenPreview]);

  useEffect(() => {
    if (!open) return;
    const delay = query.trim() ? 140 : 0;
    const timer = setTimeout(() => {
      void loadArchive(query, kind);
    }, delay);
    return () => clearTimeout(timer);
  }, [open, query, kind, loadArchive]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // If a higher-priority confirm modal is open on top of Archive, let App handle Escape for it
      const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (modals.length > 1) return;
      if (preview) {
        e.preventDefault();
        e.stopPropagation();
        handleClosePreview();
        return;
      }
      if (query.trim()) {
        e.preventDefault();
        e.stopPropagation();
        setQuery("");
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, preview, query]);

  if (!open) return null;

  const handleClosePreview = () => {
    previewGenRef.current += 1;
    setPreviewLoading(false);
    setPreview(null);
  };

  const handleCopyPreview = async () => {
    if (!preview) return;
    let transcript = "";
    let exportedFull = false;
    try {
      const exported = await api.exportArchivedThread(preview.thread.id, "markdown");
      if (exported.markdown) {
        transcript = exported.markdown;
        exportedFull = true;
      }
    } catch {
      // Fall back to currently loaded preview messages below
    }
    if (!transcript) {
      transcript = preview.messages
        .map((m) => {
          const roleLabel = m.role === "user" ? "User" : m.role === "system" ? "System" : "Assistant";
          const body =
            m.content ||
            m.errorText ||
            [
              m.attachmentsCount ? `[${m.attachmentsCount} attachment${m.attachmentsCount === 1 ? "" : "s"}]` : "",
              m.toolCallsCount ? `[${m.toolCallsCount} tool call${m.toolCallsCount === 1 ? "" : "s"}]` : "",
            ]
              .filter(Boolean)
              .join(" ") ||
            "(empty message)";
          return `## ${roleLabel}\n\n${body}`;
        })
        .join("\n\n---\n\n");
    }
    const ok = await safeCopyText(transcript);
    if (ok) {
      setCopiedPreview(true);
      onNotify(
        "success",
        exportedFull || preview.messages.length >= preview.totalMessages
          ? `Copied full transcript (${preview.totalMessages} ${preview.totalMessages === 1 ? "message" : "messages"}).`
          : `Copied ${preview.messages.length} of ${preview.totalMessages} loaded messages.`
      );
      setTimeout(() => setCopiedPreview(false), 1800);
    } else {
      onNotify("error", "Could not copy transcript.");
    }
  };

  const handleExportPreviewMarkdown = async () => {
    if (!preview) return;
    try {
      const exported = await api.exportArchivedThread(preview.thread.id, "markdown");
      const md = exported.markdown ?? "";
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const slug = (preview.thread.title || "archived-thread")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48);
      a.download = `${slug || "archived-thread"}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      onNotify("success", `Exported ${exported.totalMessages} messages as Markdown.`);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not export archived thread.");
    }
  };

  const handleRestoreProject = async (project: ArchivedProjectSummary) => {
    if (busyId) return;
    setBusyId(project.id);
    try {
      const res = await api.restoreProject(project.id);
      onRestoredProject(res.project);
      const refreshed = await loadArchive(query, kind);
      if (refreshed && refreshed.totalCount === 0) {
        onClose();
      }
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not restore project.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRestoreThreadById = async (threadId: string) => {
    if (busyId) return;
    setBusyId(threadId);
    try {
      const res = await api.restoreThread(threadId);
      onRestoredThread(res.thread, res.restoredProject);
      if (preview?.thread.id === threadId) {
        handleClosePreview();
      }
      const refreshed = await loadArchive(query, kind);
      if (refreshed && refreshed.totalCount === 0) {
        onClose();
      }
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not restore thread.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRestoreThread = (thread: ArchivedThreadSummary) => handleRestoreThreadById(thread.id);

  const runPurgeProject = async (project: ArchivedProjectSummary) => {
    setBusyId(project.id);
    try {
      await api.purgeProject(project.id);
      onNotify("info", `Permanently deleted "${project.name}" and its threads.`);
      void loadArchive(query, kind);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not permanently delete project.");
    } finally {
      setBusyId(null);
    }
  };

  const runPurgeThread = async (thread: ArchivedThreadSummary) => {
    setBusyId(thread.id);
    try {
      await api.purgeThread(thread.id);
      if (preview?.thread.id === thread.id) setPreview(null);
      onNotify("info", `Permanently deleted "${thread.title}".`);
      void loadArchive(query, kind);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not permanently delete thread.");
    } finally {
      setBusyId(null);
    }
  };

  const requestPurgeProject = (project: ArchivedProjectSummary) => {
    const req = {
      title: `Permanently delete "${project.name}"?`,
      body: `This permanently erases ${project.threadCount} archived thread${project.threadCount === 1 ? "" : "s"} and ${project.messageCount} messages from SpruceFable. Your local code folders on disk are never touched.`,
      confirmLabel: "Delete forever",
      destructive: true,
      onConfirm: () => runPurgeProject(project),
    };
    if (onRequestConfirm) onRequestConfirm(req);
    else void runPurgeProject(project);
  };

  const requestPurgeThread = (thread: ArchivedThreadSummary) => {
    const req = {
      title: `Permanently delete "${thread.title}"?`,
      body: `This permanently removes ${thread.messageCount} saved message${thread.messageCount === 1 ? "" : "s"} and cannot be undone.`,
      confirmLabel: "Delete forever",
      destructive: true,
      onConfirm: () => runPurgeThread(thread),
    };
    if (onRequestConfirm) onRequestConfirm(req);
    else void runPurgeThread(thread);
  };

  const requestEmptyArchive = () => {
    const runPurgeAll = async () => {
      setBusyId("__all__");
      try {
        const res = await api.purgeAllArchived();
        setPreview(null);
        onNotify(
          "info",
          `Emptied archive (${res.deletedProjects} projects, ${res.deletedThreads} threads removed).`
        );
        void loadArchive(query, kind);
      } catch (err) {
        onNotify("error", err instanceof Error ? err.message : "Could not empty archive.");
      } finally {
        setBusyId(null);
      }
    };
    const req = {
      title: "Empty entire archive?",
      body: "This permanently erases every archived project, thread, and unreferenced upload from local storage. Your local workspace folders on disk are untouched.",
      confirmLabel: "Empty archive",
      destructive: true,
      onConfirm: runPurgeAll,
    };
    if (onRequestConfirm) onRequestConfirm(req);
    else void runPurgeAll();
  };

  const hasResults = result.projects.length > 0 || result.threads.length > 0;
  const trimmedQ = query.trim();

  const emptyHeadline = trimmedQ
    ? `No archived matches for "${trimmedQ}"`
    : result.totalCount === 0
      ? "Your archive is empty"
      : kind === "projects"
        ? "No archived projects"
        : kind === "threads"
          ? "No archived threads"
          : "Your archive is empty";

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
        aria-label="Searchable Archive"
        className="studio-modal w-full max-w-[700px] h-[560px] max-h-[86vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="modal-header">
          <div className="flex items-center gap-2.5 min-w-0">
            {preview ? (
              <button
                type="button"
                onClick={handleClosePreview}
                className="w-8 h-8 rounded-lg bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[var(--ink)] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                aria-label="Back to archive list"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] text-[var(--accent-ink)] flex items-center justify-center shrink-0">
                <Archive className="w-4 h-4" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="modal-title truncate">
                  {preview ? preview.thread.title : "Archive"}
                </h2>
                {!preview && (
                  <span className="text-[11px] font-mono px-1.5 py-0.25 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                    {trimmedQ || kind !== "all"
                      ? `${result.projects.length + result.threads.length} / ${result.totalCount}`
                      : result.totalCount}
                  </span>
                )}
              </div>
              <p className="text-[11.5px] text-[var(--ink-muted)] truncate">
                {preview
                  ? `Read-only preview from ${preview.projectName} (${preview.totalMessages} messages)`
                  : "Archived projects and threads stay searchable here. Preview, restore, or purge permanently."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {preview ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopyPreview()}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[var(--ink)] cursor-pointer transition-colors"
                >
                  {copiedPreview ? (
                    <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedPreview ? "Copied" : "Copy"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportPreviewMarkdown()}
                  title="Download complete transcript as Markdown"
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[var(--ink)] cursor-pointer transition-colors"
                >
                  <span>.md</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => void handleRestoreThreadById(preview.thread.id)}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11.5px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer transition-colors disabled:opacity-45"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{preview.projectArchived ? "Restore (+ project)" : "Restore"}</span>
                </button>
              </>
            ) : (
              result.totalCount > 0 && (
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={requestEmptyArchive}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer transition-colors disabled:opacity-45"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Empty archive</span>
                </button>
              )
            )}
            <ModalClose onClose={onClose} closeLabel="Close archive" />
          </div>
        </div>

        {preview ? (
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-[var(--bg-canvas)]/40">
            {preview.messages.length === 0 ? (
              <div className="py-12 text-center text-[12.5px] text-[var(--ink-muted)]">
                This archived thread has no saved messages.
              </div>
            ) : (
              preview.messages.map((m) => {
                const roleLabel = m.role === "user" ? "You" : m.role === "system" ? "System" : "Assistant";
                const metaParts: string[] = [];
                if (m.attachmentsCount && m.attachmentsCount > 0) {
                  metaParts.push(`${m.attachmentsCount} attachment${m.attachmentsCount === 1 ? "" : "s"}`);
                }
                if (m.toolCallsCount && m.toolCallsCount > 0) {
                  metaParts.push(`${m.toolCallsCount} tool call${m.toolCallsCount === 1 ? "" : "s"}`);
                }
                return (
                <div
                  key={m.id}
                  className={`p-3 rounded-xl border text-[12.5px] leading-relaxed break-words ${
                    m.role === "user"
                      ? "bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--ink)] ml-8 whitespace-pre-wrap"
                      : m.role === "system"
                        ? "bg-[var(--bg-subtle)]/70 border-[var(--border)] text-[var(--ink-muted)] mx-4 whitespace-pre-wrap"
                        : "bg-[var(--bg-canvas)] border-[var(--border)] text-[var(--ink-secondary)] mr-6"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1 text-[10.5px] font-mono text-[var(--ink-muted)]">
                    <span className="uppercase">{roleLabel}</span>
                    <span>{new Date(m.createdAt).toLocaleString()}</span>
                  </div>
                  {m.content ? (
                    m.role === "assistant" ? (
                      <MarkdownContent content={m.content} projectId={preview.thread.projectId} />
                    ) : (
                      <div dir="auto">{m.content}</div>
                    )
                  ) : m.errorText ? (
                    <div className="text-[var(--danger)]">{m.errorText}</div>
                  ) : metaParts.length > 0 ? (
                    <div className="text-[11.5px] italic text-[var(--ink-muted)]">
                      {metaParts.join(" · ")}
                    </div>
                  ) : (
                    <div className="text-[11.5px] italic text-[var(--ink-muted)]">(empty message)</div>
                  )}
                  {m.content && metaParts.length > 0 && (
                    <div className="mt-1.5 text-[10.5px] font-mono text-[var(--ink-muted)]">
                      {metaParts.join(" · ")}
                    </div>
                  )}
                </div>
                );
              })
            )}
            {preview.totalMessages > preview.messages.length && (
              <div className="flex flex-col items-center gap-1.5 pt-2">
                <div className="text-center text-[11px] text-[var(--ink-muted)]">
                  Showing {preview.messages.length} of {preview.totalMessages} messages.
                </div>
                <button
                  type="button"
                  disabled={previewLoading}
                  onClick={() =>
                    void handleOpenPreview(
                      preview.thread.id,
                      200,
                      preview.messages.length
                    )
                  }
                  className="h-7 px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)] text-[11.5px] font-medium text-[var(--ink)] cursor-pointer disabled:opacity-45"
                >
                  {previewLoading ? "Loading..." : "Load more messages"}
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Search input & filter tabs */}
            <div className="px-5 py-3 border-b border-[var(--border)] bg-[var(--bg-sidebar)]/55 space-y-2.5 shrink-0">
              <div className="flex items-center gap-2 h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] focus-within:border-[var(--border-strong)]">
                <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search archived projects, thread titles, and message content..."
                  aria-label="Search archive"
                  className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
                {(loading || previewLoading) && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--ink-muted)] shrink-0" />
                )}
                {query && (
                  <button
                    type="button"
                    aria-label="Clear archive search"
                    onClick={() => {
                      setQuery("");
                      searchRef.current?.focus();
                    }}
                    className="text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {(
                  [
                    ["all", "All"],
                    ["threads", "Threads"],
                    ["projects", "Projects"],
                  ] as const
                ).map(([value, label]) => {
                  const active = kind === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setKind(value)}
                      className={`h-7 px-2.5 rounded-md text-[12px] font-medium cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Archive results */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {!hasResults && !loading ? (
                <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center px-6 space-y-2">
                  <div className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-muted)] flex items-center justify-center">
                    <Archive className="w-5 h-5" />
                  </div>
                  <div className="text-[13.5px] font-medium text-[var(--ink)]">
                    {emptyHeadline}
                  </div>
                  <p className="text-[12px] text-[var(--ink-muted)] max-w-sm leading-relaxed">
                    {trimmedQ
                      ? "Try a different keyword from a project name, folder path, thread title, or message."
                      : result.totalCount > 0
                        ? "Switch tabs above to browse the other archived items."
                        : "When you archive a project or thread from the sidebar, all its conversations, experts, and files stay preserved here for search and instant restore."}
                  </p>
                </div>
              ) : (
                <>
                  {result.projects.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        Archived projects ({result.projects.length})
                      </div>
                      <div className="space-y-1.5">
                        {result.projects.map((p) => {
                          const folderSubtitle =
                            p.folders.length > 1
                              ? `${p.folders.length} folders`
                              : p.folders.length === 1
                                ? p.folders[0]
                                : "No folders attached";
                          const busy = busyId === p.id;
                          return (
                            <div
                              key={p.id}
                              className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3"
                            >
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-secondary)] flex items-center justify-center shrink-0 mt-0.5">
                                  {p.kind ? (
                                    <ProjectIcon icon={p.icon} kind={p.kind} className="w-3.5 h-3.5" />
                                  ) : (
                                    <Folder className="w-3.5 h-3.5" />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-[13px] font-semibold text-[var(--ink)] truncate">
                                      {p.name}
                                    </span>
                                    <span className="text-[10.5px] font-mono text-[var(--ink-muted)]">
                                      {p.threadCount} {p.threadCount === 1 ? "thread" : "threads"}
                                      {p.messageCount > 0 ? ` · ${p.messageCount} msgs` : ""}
                                    </span>
                                  </div>
                                  <div className="text-[11px] font-mono text-[var(--ink-muted)] truncate mt-0.5">
                                    {folderSubtitle}
                                  </div>
                                  <div className="text-[10.5px] text-[var(--ink-muted)] mt-1">
                                    Archived {formatArchivedTime(p.archivedAt)}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={Boolean(busyId)}
                                  onClick={() => void handleRestoreProject(p)}
                                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-strong)] text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
                                >
                                  {busy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <RotateCcw className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                                  )}
                                  <span>Restore</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(busyId)}
                                  aria-label={`Permanently delete ${p.name}`}
                                  title="Delete permanently"
                                  onClick={() => requestPurgeProject(p)}
                                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer disabled:opacity-45 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {result.threads.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        Archived threads ({result.threads.length})
                      </div>
                      <div className="space-y-1.5">
                        {result.threads.map((t) => {
                          const busy = busyId === t.id;
                          return (
                            <div
                              key={t.id}
                              className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-start justify-between gap-3"
                            >
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-muted)] flex items-center justify-center shrink-0 mt-0.5">
                                  <MessageSquare className="w-3.5 h-3.5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenPreview(t.id)}
                                    dir="auto"
                                    className="text-start text-[13px] font-medium text-[var(--ink)] hover:text-[var(--accent-ink)] truncate block max-w-full cursor-pointer transition-colors"
                                  >
                                    {t.title}
                                  </button>
                                  <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[11px] text-[var(--ink-muted)]">
                                    <span className="inline-flex items-center gap-1 font-medium text-[var(--ink-secondary)]">
                                      <ProjectIcon icon={t.projectIcon} kind={t.projectKind} className="w-3 h-3" />
                                      <span>{t.projectName}</span>
                                    </span>
                                    {t.projectArchived && (
                                      <span className="text-[10px] px-1.5 py-0.25 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                                        Restores parent project
                                      </span>
                                    )}
                                    <span>·</span>
                                    <span className="font-mono">
                                      {t.messageCount} {t.messageCount === 1 ? "msg" : "msgs"}
                                    </span>
                                    <span>·</span>
                                    <span>Archived {formatArchivedTime(t.archivedAt)}</span>
                                  </div>
                                  {t.matchedSnippet && (
                                    <div
                                      dir="auto"
                                      className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px] text-[var(--ink-secondary)] line-clamp-2"
                                    >
                                      {t.matchedSnippet}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={previewLoading}
                                  aria-label={`Preview ${t.title}`}
                                  title="Preview conversation"
                                  onClick={() => void handleOpenPreview(t.id)}
                                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(busyId)}
                                  title={
                                    t.projectArchived
                                      ? `Restores this thread and its parent project "${t.projectName}"`
                                      : "Restore thread"
                                  }
                                  onClick={() => void handleRestoreThread(t)}
                                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-strong)] text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
                                >
                                  {busy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <RotateCcw className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                                  )}
                                  <span>Restore</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(busyId)}
                                  aria-label={`Permanently delete ${t.title}`}
                                  title="Delete permanently"
                                  onClick={() => requestPurgeThread(t)}
                                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer disabled:opacity-45 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
