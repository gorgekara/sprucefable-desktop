import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageSquare,
  RefreshCw,
  Search,
  Volume2,
  X,
} from "lucide-react";
import type { GeneratedFileItem, Project } from "@shared/types";
import { api } from "../lib/api";
import { inferLangFromPath, renderHighlightedCode, safeCopyText } from "../lib/markdown";
import { CustomVideoPlayer } from "./CustomVideoPlayer";
import type { LightboxImageTarget, LightboxMediaItem } from "./ImageAnnotationLightbox";

interface GeneratedFilesPanelProps {
  project: Project;
  activeThreadId: string | null;
  activeWorktreePath?: string | null;
  activeWorktreeBranch?: string | null;
  refreshSignal: number;
  onCountChange?: (count: number) => void;
  onOpenThread: (threadId: string) => void;
  onOpenImageLightbox: (target: LightboxImageTarget) => void;
  onDraftPromptToChat?: (text: string) => void;
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec?: number | null): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function extLabel(name: string): string {
  const idx = name.lastIndexOf(".");
  if (idx === -1 || idx === name.length - 1) return "FILE";
  return name.slice(idx + 1).toUpperCase().slice(0, 5);
}

function isVisualFile(item: GeneratedFileItem): boolean {
  return (
    item.kind === "image" ||
    item.kind === "video" ||
    item.kind === "audio" ||
    item.kind === "pdf"
  );
}

export const GeneratedFilesPanel: React.FC<GeneratedFilesPanelProps> = ({
  project,
  activeThreadId,
  activeWorktreePath = null,
  activeWorktreeBranch = null,
  refreshSignal,
  onCountChange,
  onOpenThread,
  onOpenImageLightbox,
  onDraftPromptToChat,
}) => {
  const [viewMode, setViewMode] = useState<"generated" | "workspace">("generated");
  const [files, setFiles] = useState<GeneratedFileItem[]>([]);
  const [threadScopedFiles, setThreadScopedFiles] = useState<GeneratedFileItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<"all" | "thread">("all");
  const [category, setCategory] = useState<"all" | "visual" | "code">("all");
  const [query, setQuery] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [openVideoId, setOpenVideoId] = useState<string | null>(null);
  const [previewById, setPreviewById] = useState<
    Record<string, { loading: boolean; content?: string; error?: string; open: boolean }>
  >({});

  // Workspace Explorer state (includes active thread worktree when present)
  const projectFolders = useMemo(() => {
    const base =
      project.folders && project.folders.length > 0 ? project.folders : [project.path];
    return activeWorktreePath && !base.includes(activeWorktreePath)
      ? [activeWorktreePath, ...base]
      : base;
  }, [project.folders, project.path, activeWorktreePath]);
  const [selectedWsFolder, setSelectedWsFolder] = useState<string>(
    activeWorktreePath ?? projectFolders[0] ?? project.path
  );
  const activeWsFolder = projectFolders.includes(selectedWsFolder)
    ? selectedWsFolder
    : (activeWorktreePath ?? projectFolders[0] ?? project.path);
  const [wsDir, setWsDir] = useState<string>("");
  const [wsParentDir, setWsParentDir] = useState<string | null>(null);
  const [wsEntries, setWsEntries] = useState<
    Array<{ name: string; relativePath: string; isDirectory: boolean; size: number }>
  >([]);
  const [wsLoading, setWsLoading] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const [wsSearch, setWsSearch] = useState("");
  const [wsSearchResults, setWsSearchResults] = useState<
    Array<{ relativePath: string; name: string; size: number; kind?: "file" | "folder" }>
  >([]);
  const [wsSearching, setWsSearching] = useState(false);
  const [wsPreview, setWsPreview] = useState<{
    path: string;
    content: string;
    truncated: boolean;
  } | null>(null);
  const filesReqGenRef = useRef(0);
  const textPreviewGenRef = useRef(0);
  const textPreviewGenByIdRef = useRef<Map<string, number>>(new Map());
  const wsReqGenRef = useRef(0);
  const wsPreviewGenRef = useRef(0);
  const wsSearchGenRef = useRef(0);

  const disambiguatedFolderLabels = useMemo(() => {
    const baseCounts = new Map<string, number>();
    for (const f of projectFolders) {
      const base = f.split(/[\\/]/).filter(Boolean).pop() ?? f;
      baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
    }
    const labels = new Map<string, string>();
    for (const f of projectFolders) {
      if (activeWorktreePath && f === activeWorktreePath) {
        labels.set(f, activeWorktreeBranch ? `wt:${activeWorktreeBranch}` : "Worktree");
        continue;
      }
      const parts = f.split(/[\\/]/).filter(Boolean);
      const base = parts[parts.length - 1] ?? f;
      const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
      labels.set(f, (baseCounts.get(base) ?? 0) > 1 && parent ? `${parent}/${base}` : base);
    }
    return labels;
  }, [projectFolders, activeWorktreePath, activeWorktreeBranch]);

  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;

  const loadFiles = useCallback(async (clearPreviews = false) => {
    const gen = ++filesReqGenRef.current;
    setLoading(true);
    setError(null);
    try {
      const [allRes, threadRes] = await Promise.all([
        api.listGeneratedFiles(project.id),
        scope === "thread" && activeThreadId
          ? api.listGeneratedFiles(project.id, activeThreadId)
          : Promise.resolve(null),
      ]);
      if (filesReqGenRef.current !== gen) return;
      setFiles(allRes.files);
      setThreadScopedFiles(threadRes ? threadRes.files : null);
      if (clearPreviews) {
        setPreviewById({});
      }
      onCountChangeRef.current?.(allRes.files.length);
    } catch (err) {
      if (filesReqGenRef.current !== gen) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (filesReqGenRef.current === gen) {
        setLoading(false);
      }
    }
  }, [project.id, scope, activeThreadId]);

  const loadWorkspaceDir = useCallback(
    async (dir = "", folderOverride?: string) => {
      const gen = ++wsReqGenRef.current;
      setWsLoading(true);
      setWsError(null);
      try {
        const res = await api.browseProjectFolder(project.id, {
          dir,
          folder: folderOverride ?? activeWsFolder,
        });
        if (wsReqGenRef.current !== gen) return;
        setWsDir(res.relativePath);
        setWsParentDir(res.parentRelativePath);
        setWsEntries(res.entries);
      } catch (err) {
        if (wsReqGenRef.current !== gen) return;
        setWsError(err instanceof Error ? err.message : String(err));
      } finally {
        if (wsReqGenRef.current === gen) {
          setWsLoading(false);
        }
      }
    },
    [project.id, activeWsFolder]
  );

  useEffect(() => {
    filesReqGenRef.current += 1;
    textPreviewGenRef.current += 1;
    wsReqGenRef.current += 1;
    wsPreviewGenRef.current += 1;
    wsSearchGenRef.current += 1;
    setFiles([]);
    setThreadScopedFiles(null);
    setPreviewById({});
    setOpenVideoId(null);
    setSelectedWsFolder(activeWorktreePath ?? project.folders?.[0] ?? project.path);
    setWsDir("");
    setWsParentDir(null);
    setWsEntries([]);
    setWsSearch("");
    setWsSearchResults([]);
    setWsPreview(null);
    setWsError(null);
  }, [project.id, activeWorktreePath]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles, refreshSignal]);

  useEffect(() => {
    if (viewMode === "workspace") {
      void loadWorkspaceDir(wsDir, activeWsFolder);
    }
  }, [viewMode, wsDir, activeWsFolder, refreshSignal, loadWorkspaceDir]);

  // Debounced workspace filename search
  useEffect(() => {
    if (viewMode !== "workspace") return;
    const trimmed = wsSearch.trim();
    if (!trimmed) {
      wsSearchGenRef.current += 1;
      setWsSearchResults([]);
      setWsSearching(false);
      return;
    }
    const gen = ++wsSearchGenRef.current;
    setWsSearching(true);
    const timer = window.setTimeout(() => {
      void api
        .searchProjectFiles(project.id, trimmed, activeWsFolder)
        .then((res) => {
          if (wsSearchGenRef.current === gen) {
            setWsSearchResults(res);
          }
        })
        .catch(() => {
          if (wsSearchGenRef.current === gen) {
            setWsSearchResults([]);
          }
        })
        .finally(() => {
          if (wsSearchGenRef.current === gen) {
            setWsSearching(false);
          }
        });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [viewMode, wsSearch, project.id, activeWsFolder]);

  const wsPreviewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (wsPreview && wsPreviewRef.current) {
      wsPreviewRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [wsPreview]);

  useEffect(() => {
    if (!activeThreadId && scope === "thread") {
      setScope("all");
    }
  }, [activeThreadId, scope]);

  const threadCount = useMemo(
    () =>
      scope === "thread" && threadScopedFiles
        ? threadScopedFiles.length
        : activeThreadId
          ? files.filter((f) => f.threadId === activeThreadId).length
          : 0,
    [files, threadScopedFiles, scope, activeThreadId]
  );

  const scopedFiles = useMemo(() => {
    if (scope === "thread" && activeThreadId) {
      return threadScopedFiles ?? files.filter((f) => f.threadId === activeThreadId);
    }
    return files;
  }, [files, threadScopedFiles, scope, activeThreadId]);

  const visualCount = useMemo(
    () => scopedFiles.filter((f) => isVisualFile(f)).length,
    [scopedFiles]
  );
  const codeCount = scopedFiles.length - visualCount;

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scopedFiles.filter((f) => {
      if (category === "visual" && !isVisualFile(f)) return false;
      if (category === "code" && isVisualFile(f)) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.displayPath.toLowerCase().includes(q) ||
        f.threadTitle.toLowerCase().includes(q)
      );
    });
  }, [scopedFiles, category, query]);

  const imageItems = useMemo(
    () => filteredFiles.filter((f) => f.kind === "image" && f.previewUrl),
    [filteredFiles]
  );
  const avPdfItems = useMemo(
    () =>
      filteredFiles.filter(
        (f) => (f.kind === "video" || f.kind === "audio" || f.kind === "pdf") && f.previewUrl
      ),
    [filteredFiles]
  );
  const codeItems = useMemo(
    () =>
      filteredFiles.filter(
        (f) =>
          f.kind === "code" ||
          f.kind === "file" ||
          ((f.kind === "image" || f.kind === "video" || f.kind === "audio" || f.kind === "pdf") &&
            !f.previewUrl)
      ),
    [filteredFiles]
  );

  const handleCopy = (key: string, value: string) => {
    void safeCopyText(value).then((ok) => {
      if (ok) {
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1400);
      }
    });
  };

  const toggleTextPreview = async (item: GeneratedFileItem) => {
    const cur = previewById[item.id];
    if (cur?.open) {
      setPreviewById((prev) => ({ ...prev, [item.id]: { ...cur, open: false } }));
      return;
    }
    if (cur?.content !== undefined) {
      setPreviewById((prev) => ({ ...prev, [item.id]: { ...cur, open: true } }));
      return;
    }
    const scopeGen = textPreviewGenRef.current;
    const itemGen = (textPreviewGenByIdRef.current.get(item.id) ?? 0) + 1;
    textPreviewGenByIdRef.current.set(item.id, itemGen);
    const pid = project.id;
    setPreviewById((prev) => ({ ...prev, [item.id]: { loading: true, open: true } }));
    try {
      const target = item.displayPath || item.localPath || item.name;
      const res = await api.readProjectFile(pid, target, activeWorktreePath ?? undefined);
      if (
        textPreviewGenRef.current !== scopeGen ||
        textPreviewGenByIdRef.current.get(item.id) !== itemGen
      ) {
        return;
      }
      setPreviewById((prev) => ({
        ...prev,
        [item.id]: { loading: false, content: res.content, open: true },
      }));
    } catch (err) {
      if (
        textPreviewGenRef.current !== scopeGen ||
        textPreviewGenByIdRef.current.get(item.id) !== itemGen
      ) {
        return;
      }
      setPreviewById((prev) => ({
        ...prev,
        [item.id]: {
          loading: false,
          error: err instanceof Error ? err.message : "Could not load file preview.",
          open: true,
        },
      }));
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Top filter bar */}
      <div className="px-5 py-3.5 border-b border-[var(--border)] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] font-medium">
            <button
              type="button"
              onClick={() => setViewMode("generated")}
              className={`px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                viewMode === "generated"
                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              Generated ({files.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode("workspace")}
              className={`px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                viewMode === "workspace"
                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              Workspace
            </button>
          </div>

          <button
            type="button"
            aria-label={viewMode === "workspace" ? "Refresh workspace folder" : "Refresh generated files"}
            onClick={() => {
              if (viewMode === "workspace") {
                setWsPreview(null);
                void loadWorkspaceDir(wsDir);
              } else {
                void loadFiles(true);
              }
            }}
            disabled={loading || wsLoading}
            title={viewMode === "workspace" ? "Refresh folder" : "Refresh generated files"}
            className="inline-flex items-center justify-center w-6 h-6 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${loading || wsLoading ? "animate-spin" : ""}`} />
          </button>
        </div>

        {viewMode === "generated" && (
          <div className="flex items-center gap-1.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                scope === "all"
                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)] font-medium"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              All ({files.length})
            </button>
            <button
              type="button"
              disabled={!activeThreadId}
              onClick={() => setScope("thread")}
              className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors disabled:opacity-40 ${
                scope === "thread"
                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)] font-medium"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              This thread ({threadCount})
            </button>
          </div>
        )}

        {/* Category pills */}
        {viewMode === "generated" && scopedFiles.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap">
            {(
              [
                ["all", "All", scopedFiles.length],
                ["visual", "Media", visualCount],
                ["code", "Code & Docs", codeCount],
              ] as const
            ).map(([key, label, count]) => {
              const active = category === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCategory(key)}
                  className={`inline-flex items-center gap-1 h-6 px-2 rounded-full text-[10.5px] font-medium border cursor-pointer transition-colors ${
                    active
                      ? "bg-[var(--action-bg)] text-[var(--action-fg)] border-transparent"
                      : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] border-[var(--border)] hover:text-[var(--ink)]"
                  }`}
                >
                  <span>{label}</span>
                  <span className="font-mono opacity-75">{count}</span>
                </button>
              );
            })}
          </div>
        )}

        {viewMode === "generated" && (scopedFiles.length > 6 || query) && (
          <div className="relative">
            <Search className="w-3 h-3 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Filter generated files"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter generated files..."
              className="w-full h-7 pl-7 pr-6 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear filter"
                onClick={() => setQuery("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scrollable body */}
      {viewMode === "workspace" ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
          {projectFolders.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {projectFolders.map((folderPath) => {
                const label = disambiguatedFolderLabels.get(folderPath) ?? folderPath;
                const active = folderPath === activeWsFolder;
                return (
                  <button
                    key={folderPath}
                    type="button"
                    title={folderPath}
                    onClick={() => {
                      wsPreviewGenRef.current += 1;
                      setSelectedWsFolder(folderPath);
                      setWsDir("");
                      setWsParentDir(null);
                      setWsError(null);
                      setWsPreview(null);
                    }}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-mono border cursor-pointer transition-colors ${
                      active
                        ? "bg-[var(--accent-soft)] border-[var(--accent-ring)] text-[var(--accent-ink)]"
                        : "bg-[var(--bg-surface)] border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Workspace quick filename search */}
          <div className="relative">
            <Search className="w-3 h-3 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Search workspace files"
              value={wsSearch}
              onChange={(e) => setWsSearch(e.target.value)}
              placeholder="Find file in workspace..."
              className="w-full h-7 pl-7 pr-6 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
            {wsSearch && (
              <button
                type="button"
                aria-label="Clear workspace search"
                onClick={() => setWsSearch("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Clickable directory breadcrumbs */}
          {!wsSearch.trim() && (
            <div className="flex items-center gap-1 text-[11px] font-mono text-[var(--ink-muted)] flex-wrap">
              {wsParentDir !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setWsPreview(null);
                    setWsDir(wsParentDir);
                  }}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border)] hover:text-[var(--ink)] cursor-pointer shrink-0 mr-1"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>Up</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setWsPreview(null);
                  setWsDir("");
                }}
                className={`px-1 py-0.5 rounded hover:text-[var(--ink)] cursor-pointer ${
                  !wsDir ? "text-[var(--ink)] font-semibold" : ""
                }`}
              >
                /
              </button>
              {wsDir
                .split("/")
                .filter(Boolean)
                .map((seg, idx, arr) => {
                  const prefix = arr.slice(0, idx + 1).join("/");
                  const isLast = idx === arr.length - 1;
                  return (
                    <React.Fragment key={prefix}>
                      <span className="opacity-45">/</span>
                      <button
                        type="button"
                        onClick={() => {
                          setWsPreview(null);
                          setWsDir(prefix);
                        }}
                        className={`px-1 py-0.5 rounded hover:text-[var(--ink)] cursor-pointer truncate max-w-[140px] ${
                          isLast ? "text-[var(--ink)] font-semibold" : ""
                        }`}
                      >
                        {seg}
                      </button>
                    </React.Fragment>
                  );
                })}
            </div>
          )}

          {wsError && (
            <div className="p-2.5 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/25 text-[11.5px] text-[var(--danger)]">
              {wsError}
            </div>
          )}

          {wsPreview && (
            <div
              ref={wsPreviewRef}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden"
            >
              <div className="px-3 py-2 border-b border-[var(--border)] bg-[var(--code-header)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[11.5px] font-mono text-[var(--ink)] truncate">
                    {wsPreview.path}
                  </span>
                  {wsPreview.truncated && (
                    <span className="px-1.5 py-0.25 rounded bg-[var(--warning-soft)] text-[var(--warning)] text-[9.5px] shrink-0">
                      Truncated
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label="Copy file content"
                    title="Copy file content"
                    onClick={() => handleCopy(`ws-preview:${wsPreview.path}`, wsPreview.content)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    {copiedKey === `ws-preview:${wsPreview.path}` ? (
                      <>
                        <Check className="w-3 h-3 text-[var(--success)]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                  {onDraftPromptToChat && (
                    <button
                      type="button"
                      onClick={() => onDraftPromptToChat(`@${wsPreview.path} `)}
                      className="px-2 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] text-[10.5px] font-medium cursor-pointer"
                    >
                      @Mention
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setWsPreview(null)}
                    aria-label="Close file preview"
                    className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <pre className="p-3 text-[11px] font-mono leading-relaxed text-[var(--ink-secondary)] overflow-x-auto max-h-72 whitespace-pre">
                <code>
                  {renderHighlightedCode(wsPreview.content, inferLangFromPath(wsPreview.path))}
                </code>
              </pre>
            </div>
          )}

          {wsSearch.trim() ? (
            wsSearching ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
                <span>Searching files...</span>
              </div>
            ) : wsSearchResults.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--ink-muted)]">
                No files match &ldquo;{wsSearch.trim()}&rdquo;.
              </div>
            ) : (
              <div className="space-y-0.5">
                {wsSearchResults.map((hit) => {
                  const wsFolderLabel =
                    projectFolders.length > 1
                      ? disambiguatedFolderLabels.get(activeWsFolder) ?? ""
                      : "";
                  const hitMentionPath = wsFolderLabel
                    ? `${wsFolderLabel}/${hit.relativePath}`
                    : hit.relativePath;
                  return (
                  <div
                    key={hit.relativePath}
                    className="group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        if (hit.kind === "folder") {
                          setWsSearch("");
                          setWsPreview(null);
                          setWsDir(hit.relativePath);
                          return;
                        }
                        const pGen = ++wsPreviewGenRef.current;
                        try {
                          const res = await api.readProjectFile(
                            project.id,
                            hit.relativePath,
                            activeWsFolder
                          );
                          if (wsPreviewGenRef.current !== pGen) return;
                          setWsPreview({
                            path: hitMentionPath,
                            content: res.content,
                            truncated: res.truncated,
                          });
                        } catch (err) {
                          if (wsPreviewGenRef.current !== pGen) return;
                          setWsError(err instanceof Error ? err.message : "Could not read file.");
                        }
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      {hit.kind === "folder" ? (
                        <Folder className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                      ) : (
                        <FileCode2 className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                      )}
                      <span className="text-[11.5px] font-mono text-[var(--ink)] truncate">
                        {hit.relativePath}
                      </span>
                    </button>
                    {onDraftPromptToChat && (
                      <button
                        type="button"
                        onClick={() => onDraftPromptToChat(`@${hitMentionPath} `)}
                        className="opacity-0 group-hover:opacity-100 px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border)] text-[10px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-opacity shrink-0"
                      >
                        @
                      </button>
                    )}
                  </div>
                  );
                })}
              </div>
            )
          ) : wsLoading && wsEntries.length === 0 ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
              <span>Loading folder...</span>
            </div>
          ) : wsEntries.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--ink-muted)]">
              This folder is empty.
            </div>
          ) : (
            <div className="space-y-0.5">
              {wsEntries.map((entry) => {
                const wsFolderLabel =
                  projectFolders.length > 1
                    ? disambiguatedFolderLabels.get(activeWsFolder) ?? ""
                    : "";
                const mentionTarget = wsFolderLabel
                  ? `${wsFolderLabel}/${entry.relativePath}`
                  : entry.relativePath;
                return (
                <div
                  key={entry.relativePath}
                  className="group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)] transition-colors"
                >
                  <button
                    type="button"
                    onClick={async () => {
                      if (entry.isDirectory) {
                        wsPreviewGenRef.current += 1;
                        setWsPreview(null);
                        setWsError(null);
                        setWsDir(entry.relativePath);
                        return;
                      }
                      const pGen = ++wsPreviewGenRef.current;
                      try {
                        const res = await api.readProjectFile(
                          project.id,
                          entry.relativePath,
                          activeWsFolder
                        );
                        if (wsPreviewGenRef.current !== pGen) return;
                        setWsPreview({
                          path: mentionTarget,
                          content: res.content,
                          truncated: res.truncated,
                        });
                      } catch (err) {
                        if (wsPreviewGenRef.current !== pGen) return;
                        setWsError(err instanceof Error ? err.message : "Could not read file.");
                      }
                    }}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    {entry.isDirectory ? (
                      <Folder className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                    )}
                    <span className="text-[12px] font-mono text-[var(--ink)] truncate">
                      {entry.name}
                    </span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {!entry.isDirectory && entry.size > 0 && (
                      <span className="text-[10px] font-mono text-[var(--ink-muted)]">
                        {formatBytes(entry.size)}
                      </span>
                    )}
                    {onDraftPromptToChat && (
                      <button
                        type="button"
                        title={`Reference @${mentionTarget} in chat`}
                        onClick={() => onDraftPromptToChat(`@${mentionTarget} `)}
                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border)] text-[10px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-opacity"
                      >
                        @
                      </button>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
      <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
        {error && (
          <div className="p-2.5 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/25 text-[11.5px] text-[var(--danger)]">
            {error}
          </div>
        )}

        {loading && files.length === 0 ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
            <span>Scanning generated files...</span>
          </div>
        ) : filteredFiles.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] p-5 text-center space-y-1.5">
            <FolderOpen className="w-5 h-5 text-[var(--ink-muted)] mx-auto" />
            <div className="text-[12.5px] font-medium text-[var(--ink)]">
              {query
                ? "No matching files"
                : scope === "thread"
                  ? "No files generated in this thread yet"
                  : "No generated files yet"}
            </div>
            <p className="text-[11.5px] text-[var(--ink-muted)] leading-relaxed">
              Images, screenshots, UAT videos, PDFs, and created or edited project files appear here automatically.
            </p>
            {scope === "thread" && files.length > 0 && (
              <button
                type="button"
                onClick={() => setScope("all")}
                className="mt-1 inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border)] text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
              >
                View all {files.length} project files
              </button>
            )}
          </div>
        ) : (
          <>
            {/* 1. Images & Screenshots Grid */}
            {imageItems.length > 0 && (
              <section className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                  <ImageIcon className="w-3 h-3 text-[var(--accent-ink)]" />
                  <span>Images & Screenshots ({imageItems.length})</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {imageItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden group/card flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const panelGallery: LightboxMediaItem[] = [
                            ...imageItems.map((it) => ({
                              src: it.previewUrl!,
                              name: it.name,
                              kind: "image" as const,
                              downloadUrl: it.downloadUrl ?? undefined,
                              localPath: it.localPath ?? undefined,
                            })),
                            ...avPdfItems
                              .filter((it) => it.kind === "video" && Boolean(it.previewUrl))
                              .map((it) => ({
                                src: it.previewUrl!,
                                name: it.uatTitle || it.name,
                                kind: "video" as const,
                                downloadUrl: it.downloadUrl ?? undefined,
                                localPath: it.localPath ?? undefined,
                              })),
                          ];
                          onOpenImageLightbox({
                            src: item.previewUrl!,
                            name: item.name,
                            kind: "image",
                            downloadUrl: item.downloadUrl ?? undefined,
                            localPath: item.localPath ?? undefined,
                            gallery: panelGallery.length > 1 ? panelGallery : undefined,
                          });
                        }}
                        title={`Inspect ${item.name}`}
                        className="relative aspect-[4/3] w-full bg-[var(--bg-canvas)]/50 overflow-hidden cursor-zoom-in block"
                      >
                        <img
                          src={item.previewUrl!}
                          alt={item.name}
                          loading="lazy"
                          className="w-full h-full object-cover block group-hover/card:scale-[1.02] transition-transform duration-200"
                        />
                        <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-black/60 text-white inline-flex items-center justify-center opacity-0 group-hover/card:opacity-100 transition-opacity">
                          <Maximize2 className="w-3 h-3" />
                        </span>
                      </button>

                      <div className="px-2 py-1.5 space-y-1">
                        <div
                          title={item.name}
                          className="text-[11px] font-medium text-[var(--ink)] truncate"
                        >
                          {item.name}
                        </div>
                        <div className="flex items-center justify-between gap-1 text-[10px] text-[var(--ink-muted)]">
                          {item.threadId !== activeThreadId ? (
                            <button
                              type="button"
                              onClick={() => onOpenThread(item.threadId)}
                              title={`Open thread: ${item.threadTitle}`}
                              className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline truncate cursor-pointer min-w-0"
                            >
                              <MessageSquare className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate">{item.threadTitle}</span>
                            </button>
                          ) : (
                            <span className="font-mono truncate">
                              {formatBytes(item.sizeBytes) || "Image"}
                            </span>
                          )}
                          <div className="flex items-center gap-0.5 shrink-0">
                            {item.localPath && (
                              <button
                                type="button"
                                onClick={() => handleCopy(item.id, item.localPath!)}
                                title={`Copy path: ${item.localPath}`}
                                className="p-0.5 rounded hover:text-[var(--ink)] cursor-pointer"
                              >
                                {copiedKey === item.id ? (
                                  <Check className="w-2.5 h-2.5 text-[var(--success)]" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5" />
                                )}
                              </button>
                            )}
                            {item.downloadUrl && (
                              <a
                                href={item.downloadUrl}
                                download={item.name}
                                title={`Download ${item.name}`}
                                className="p-0.5 rounded hover:text-[var(--ink)]"
                              >
                                <Download className="w-2.5 h-2.5" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 2. Videos, Audio & PDFs */}
            {avPdfItems.length > 0 && (
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                  <Film className="w-3 h-3 text-[var(--accent-ink)]" />
                  <span>Videos, Audio & PDFs ({avPdfItems.length})</span>
                </div>
                <div className="space-y-2">
                  {avPdfItems.map((item) => {
                    const isOpen = openVideoId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden"
                      >
                        <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenVideoId((cur) => (cur === item.id ? null : item.id))
                            }
                            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            {item.kind === "video" ? (
                              <Film className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
                            ) : item.kind === "audio" ? (
                              <Volume2 className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-[11.5px] font-medium text-[var(--ink)] truncate">
                                {item.name}
                              </div>
                              <div className="flex items-center gap-1.5 text-[10px] text-[var(--ink-muted)]">
                                <span className="uppercase font-mono">{item.kind}</span>
                                {item.uatDurationSec ? (
                                  <span className="font-mono">
                                    {formatDuration(item.uatDurationSec)}
                                  </span>
                                ) : null}
                                {item.sizeBytes ? (
                                  <span className="font-mono">{formatBytes(item.sizeBytes)}</span>
                                ) : null}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenVideoId((cur) => (cur === item.id ? null : item.id))
                              }
                              className="px-2 py-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
                            >
                              {isOpen ? "Hide" : item.kind === "pdf" ? "Preview" : "Play"}
                            </button>
                            {item.kind === "video" && item.previewUrl && (
                              <button
                                type="button"
                                title="Open video in lightbox gallery"
                                aria-label={`Inspect ${item.name} in lightbox`}
                                onClick={() => {
                                  const panelGallery: LightboxMediaItem[] = [
                                    ...imageItems.map((it) => ({
                                      src: it.previewUrl!,
                                      name: it.name,
                                      kind: "image" as const,
                                      downloadUrl: it.downloadUrl ?? undefined,
                                      localPath: it.localPath ?? undefined,
                                    })),
                                    ...avPdfItems
                                      .filter((it) => it.kind === "video" && Boolean(it.previewUrl))
                                      .map((it) => ({
                                        src: it.previewUrl!,
                                        name: it.uatTitle || it.name,
                                        kind: "video" as const,
                                        downloadUrl: it.downloadUrl ?? undefined,
                                        localPath: it.localPath ?? undefined,
                                      })),
                                  ];
                                  onOpenImageLightbox({
                                    src: item.previewUrl!,
                                    name: item.uatTitle || item.name,
                                    kind: "video",
                                    downloadUrl: item.downloadUrl ?? undefined,
                                    localPath: item.localPath ?? undefined,
                                    gallery: panelGallery.length > 1 ? panelGallery : undefined,
                                  });
                                }}
                                className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                              >
                                <Maximize2 className="w-3 h-3" />
                              </button>
                            )}
                            {item.downloadUrl && (
                              <a
                                href={item.downloadUrl}
                                download={item.name}
                                title={`Download ${item.name}`}
                                aria-label={`Download ${item.name}`}
                                className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)]"
                              >
                                <Download className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>

                        {isOpen && item.previewUrl && (
                          <div className="border-t border-[var(--border)] bg-[var(--bg-canvas)]">
                            {item.kind === "video" ? (
                              <CustomVideoPlayer
                                src={item.previewUrl}
                                title={item.name}
                                compact
                                maxHeightClass="max-h-56"
                                downloadUrl={item.downloadUrl ?? undefined}
                              />
                            ) : item.kind === "audio" ? (
                              <div className="p-2.5">
                                <audio
                                  controls
                                  preload="metadata"
                                  src={item.previewUrl}
                                  className="w-full h-8 block"
                                />
                              </div>
                            ) : item.previewUrl.startsWith("/") ? (
                              <iframe
                                src={item.previewUrl}
                                title={item.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-64 bg-white border-0 block"
                              />
                            ) : (
                              <div className="p-3 text-[11.5px] text-[var(--ink-muted)]">
                                External preview blocked for safety. Use Download instead.
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 3. Created & Edited Code / Document Files */}
            {codeItems.length > 0 && (
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                  <FileCode2 className="w-3 h-3 text-[var(--accent-ink)]" />
                  <span>Code & Docs ({codeItems.length})</span>
                </div>
                <div className="space-y-1.5">
                  {codeItems.map((item) => {
                    const previewState = previewById[item.id];
                    const isOpen = Boolean(previewState?.open);
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden"
                      >
                        <div className="px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-[var(--bg-subtle)]/45 transition-colors">
                          <button
                            type="button"
                            disabled={!item.canPreviewText}
                            onClick={() => void toggleTextPreview(item)}
                            className={`flex items-center gap-2 min-w-0 flex-1 text-left ${
                              item.canPreviewText ? "cursor-pointer" : "cursor-default"
                            }`}
                          >
                            {item.canPreviewText ? (
                              isOpen ? (
                                <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                              )
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                            )}
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--border)] text-[9.5px] font-mono font-semibold text-[var(--ink-secondary)] shrink-0">
                              {extLabel(item.name)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  title={item.displayPath}
                                  className="text-[11.5px] font-mono text-[var(--ink)] truncate"
                                >
                                  {item.displayPath}
                                </span>
                                <span
                                  className={`px-1.5 py-[1px] rounded text-[9.5px] font-medium shrink-0 ${
                                    item.action === "generated"
                                      ? "bg-[var(--success-soft)] text-[var(--success)]"
                                      : "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                                  }`}
                                >
                                  {item.action === "generated" ? "Created" : "Edited"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-[10px] text-[var(--ink-muted)] mt-0.5">
                                {item.sizeBytes ? (
                                  <span className="font-mono">{formatBytes(item.sizeBytes)}</span>
                                ) : null}
                                {item.threadId !== activeThreadId && (
                                  <span className="truncate">{item.threadTitle}</span>
                                )}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            {item.threadId !== activeThreadId && (
                              <button
                                type="button"
                                aria-label={`Open source thread ${item.threadTitle}`}
                                title={`Open thread: ${item.threadTitle}`}
                                onClick={() => onOpenThread(item.threadId)}
                                className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            )}
                            {(item.localPath || item.displayPath) && (
                              <button
                                type="button"
                                aria-label={`Copy path for ${item.name}`}
                                title={`Copy path: ${item.localPath ?? item.displayPath}`}
                                onClick={() =>
                                  handleCopy(item.id, item.localPath ?? item.displayPath)
                                }
                                className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                              >
                                {copiedKey === item.id ? (
                                  <Check className="w-3 h-3 text-[var(--success)]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        {isOpen && (
                          <div className="border-t border-[var(--border)] bg-[var(--bg-app)]">
                            {previewState?.loading ? (
                              <div className="p-3 flex items-center gap-2 text-[11px] text-[var(--ink-muted)]">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Loading file...</span>
                              </div>
                            ) : previewState?.error ? (
                              <div className="p-2.5 text-[11px] text-[var(--danger)]">
                                {previewState.error}
                              </div>
                            ) : (
                              <pre className="m-0 p-2.5 max-h-60 overflow-auto font-mono text-[11px] leading-snug text-[var(--ink-secondary)] whitespace-pre-wrap break-words">
                                <code>
                                  {previewState?.content
                                    ? renderHighlightedCode(
                                        previewState.content.slice(0, 12000),
                                        inferLangFromPath(item.displayPath || item.name)
                                      )
                                    : "(empty file)"}
                                </code>
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>
      )}
    </div>
  );
};
