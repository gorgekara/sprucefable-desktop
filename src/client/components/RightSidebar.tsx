import { threadEvidence } from "../lib/threadEvidence";
import { useSidebarSize } from "./SidebarSize";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Minus,
  PanelRightClose,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import type {
  ExpertSummary,
  GeneratedFileItem,
  GitBranchDiffResponse,
  GitFileChange,
  Message,
  PlaywrightProjectStatus,
  Project,
  ProjectHandoffDocument,
  QaUatJob,
  RunningServerItem,
  Thread,
} from "@shared/types";
import { api } from "../lib/api";
import {
  handleMacTitlebarDoubleClick,
  handleMacTitlebarMouseDown,
} from "../lib/macWindow";
import { safeCopyText } from "../lib/markdown";
import { CustomSelect } from "./CustomSelect";
import { GeneratedFilesPanel } from "./GeneratedFilesPanel";
import type { LightboxImageTarget } from "./ImageAnnotationLightbox";
import { QaJobInspectorPanel } from "./QaJobInspectorPanel";
import { SidebarSummaryPanel } from "./SidebarSummaryPanel";
import {
  SubagentInspectorPanel,
  type InspectedToolSubagent,
} from "./SubagentInspectorPanel";
import { SubagentsPanel } from "./SubagentsPanel";
import { TerminalPanel, type TerminalEntry } from "./TerminalPanel";

export type RightSidebarTab = "summary" | "files" | "changes" | "subagents" | "terminal";

interface RightSidebarProps {
  open: boolean;
  activeTab: RightSidebarTab;
  showTerminalTab?: boolean;
  onRevealTerminalTab?: () => void;
  onSelectTab: (tab: RightSidebarTab) => void;
  onClose: () => void;
  project: Project | null;
  thread: Thread | null;
  experts: ExpertSummary[];
  messages: Message[];
  livePhase?: string | null;
  inspectedQaJob?: QaUatJob | null;
  onCloseInspectedQaJob?: () => void;
  inspectedSubagent?: InspectedToolSubagent | null;
  onCloseInspectedSubagent?: () => void;
  subagentThreads?: Thread[];
  projectQaJobs?: QaUatJob[];
  toolSubagents?: InspectedToolSubagent[];
  pendingPermissionThreadIds?: Set<string>;
  onOpenSpawnSubagent?: () => void;
  onStopThreadById?: (threadId: string) => Promise<void> | void;
  onArchiveThread?: (thread: Thread) => void;
  onArchiveFinishedSubagents?: (scope?: "all" | "workers" | "btw") => Promise<void> | void;
  onSynthesizeSubagent?: (thread: Thread) => Promise<void> | void;
  onSynthesizeAllSubagents?: (threads: Thread[]) => Promise<void> | void;
  onSynthesizeToolSubagent?: (subagent: InspectedToolSubagent) => void;
  onInspectQaJob?: (job: QaUatJob) => void;
  onOpenMessage?: (id: string) => void;
  onJumpToQaVideo?: (job: QaUatJob) => void;
  onInspectToolSubagent?: (subagent: InspectedToolSubagent) => void;
  onCancelQaUatJob?: (jobId: string) => Promise<void> | void;
  onDismissQaUatJob?: (messageId: string) => void;
  onRetryQaUatJob?: (messageId: string) => Promise<void> | void;
  pendingPermissionsCount?: number;
  providerLabel?: string;
  providerIssue?: string | null;
  modelLabel?: string | null;
  activeProviderId?: string;
  activeModelValue?: string | null;
  handoff?: ProjectHandoffDocument | null;
  onHandoffChange?: (doc: ProjectHandoffDocument) => void;
  onOpenHandoffModal?: () => void;
  onOpenRulesModal?: () => void;
  onStartHandoverThread?: () => void;
  filesRefreshSignal?: number;
  runningServers?: RunningServerItem[];
  refreshingServers?: boolean;
  onRefreshRunningServers?: () => Promise<void> | void;
  onStopRunningServer?: (server: RunningServerItem) => Promise<void> | void;
  onOpenServerInChrome?: (url: string) => Promise<void> | void;
  terminalEntries: TerminalEntry[];
  onOpenSourceThread: (threadId: string) => void;
  onOpenExpertsModal: () => void;
  onStartTerminalRun: (runId: string, command: string) => void;
  onClearTerminal: () => void;
  onDraftPromptToChat: (text: string) => void;
  onSendOutputToChat: (text: string) => void;
  onOpenImageLightbox: (target: LightboxImageTarget) => void;
}

const RIGHT_SIDEBAR_WIDTH_KEY = "bldy_right_sidebar_width_v3";

function isPlaywrightCommand(cmd: string): boolean {
  return /\b(?:playwright|test:e2e|e2e)\b/i.test(cmd);
}

const ColorizedDiffView: React.FC<{ diff: string }> = ({ diff }) => {
  const [expandedFull, setExpandedFull] = useState(false);
  if (!diff.trim()) {
    return (
      <div className="px-3 py-2 text-[11px] text-[var(--ink-muted)] italic">
        No textual diff available (binary or empty change).
      </div>
    );
  }
  const allLines = diff.split("\n");
  const isLong = allLines.length > 400;
  const lines = expandedFull || !isLong ? allLines : allLines.slice(0, 400);
  let seenHunk = false;
  return (
    <pre className="m-0 py-2 font-mono text-[11px] leading-[1.45] overflow-x-auto bg-[var(--bg-app)] text-[var(--ink-secondary)]">
      <div className="min-w-max w-full">
        {lines.map((line, idx) => {
          if (line.startsWith("@@")) {
            seenHunk = true;
            return (
              <div key={idx} className="px-3 text-[var(--accent-ink)] bg-[var(--accent-soft)]/30">
                {line}
              </div>
            );
          }
          if (
            !seenHunk &&
            (line.startsWith("+++ ") ||
              line.startsWith("--- ") ||
              line.startsWith("diff --git ") ||
              line.startsWith("index "))
          ) {
            return (
              <div key={idx} className="px-3 text-[var(--ink-muted)] font-semibold">
                {line}
              </div>
            );
          }
          if (line.startsWith("+")) {
            return (
              <div
                key={idx}
                className="px-3 bg-[var(--diff-add-bg)] text-[var(--diff-add-ink)]"
              >
                {line || " "}
              </div>
            );
          }
          if (line.startsWith("-")) {
            return (
              <div
                key={idx}
                className="px-3 bg-[var(--diff-del-bg)] text-[var(--diff-del-ink)]"
              >
                {line || " "}
              </div>
            );
          }
          return (
            <div key={idx} className="px-3">
              {line || " "}
            </div>
          );
        })}
        {isLong && (
          <div className="px-3 pt-1.5 flex items-center gap-2 text-[10.5px] text-[var(--ink-muted)]">
            <span>
              {expandedFull
                ? `Showing all ${allLines.length} lines`
                : `Showing 400 of ${allLines.length} lines`}
            </span>
            <button
              type="button"
              onClick={() => setExpandedFull((v) => !v)}
              className="text-[var(--accent-ink)] hover:underline font-sans font-medium cursor-pointer"
            >
              {expandedFull ? "Collapse diff" : "Show full diff"}
            </button>
          </div>
        )}
      </div>
    </pre>
  );
};

function renderColorizedDiff(diff: string): React.ReactNode {
  return <ColorizedDiffView diff={diff} />;
}

function gitStatusBadge(status: string, conflicted?: boolean): { label: string; cls: string } {
  if (conflicted) {
    return {
      label: "!",
      cls: "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/35",
    };
  }
  const clean = status.trim();
  if (clean === "??" || clean.includes("A")) {
    return {
      label: clean === "??" ? "U" : "A",
      cls: "bg-[var(--success-soft)] text-[var(--success)] border-[var(--success)]/25",
    };
  }
  if (clean.includes("D")) {
    return {
      label: "D",
      cls: "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/25",
    };
  }
  if (clean.includes("R")) {
    return {
      label: "R",
      cls: "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[var(--accent-ring)]/35",
    };
  }
  return {
    label: "M",
    cls: "bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning)]/25",
  };
}

// --- Dedicated Actionable Git Changes & Diff Workbench Tab ---
const ChangesWorkbench: React.FC<{
  project: Project;
  activeWorktreePath?: string | null;
  activeWorktreeBranch?: string | null;
  refreshSignal: number;
  onCountChange?: (count: number) => void;
  onGitMetaChange?: (meta: { isGitRepo: boolean; branch: string | null; count: number }) => void;
  onDraftPromptToChat: (text: string) => void;
}> = ({
  project,
  activeWorktreePath = null,
  activeWorktreeBranch = null,
  refreshSignal,
  onCountChange,
  onGitMetaChange,
  onDraftPromptToChat,
}) => {
  const baseFolders =
    project.folders && project.folders.length > 0 ? project.folders : [project.path];
  const projectFolders =
    activeWorktreePath && !baseFolders.includes(activeWorktreePath)
      ? [activeWorktreePath, ...baseFolders]
      : baseFolders;
  const [selectedFolder, setSelectedFolder] = useState<string>(
    activeWorktreePath ?? projectFolders[0] ?? project.path
  );
  const activeFolder = projectFolders.includes(selectedFolder)
    ? selectedFolder
    : (activeWorktreePath ?? projectFolders[0] ?? project.path);

  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [generatingCommitMsg, setGeneratingCommitMsg] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isGitRepo, setIsGitRepo] = useState(Boolean(project.isGitRepo));
  const [branch, setBranch] = useState<string | null>(project.gitBranch ?? null);
  const [branches, setBranches] = useState<string[]>([]);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [changes, setChanges] = useState<GitFileChange[]>([]);
  const [changesTruncated, setChangesTruncated] = useState(false);
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [confirmDiscardPath, setConfirmDiscardPath] = useState<string | null>(null);
  const [gitViewMode, setGitViewMode] = useState<"working" | "branch">("working");
  const [branchDiff, setBranchDiff] = useState<GitBranchDiffResponse | null>(null);
  const [branchDiffLoading, setBranchDiffLoading] = useState(false);
  const [baseBranchOverride, setBaseBranchOverride] = useState<string>("");
  const [copiedCommitHash, setCopiedCommitHash] = useState<string | null>(null);
  const [expandedBranchPaths, setExpandedBranchPaths] = useState<Set<string>>(() => new Set());
  const branchDiffReqGenRef = useRef(0);

  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;
  const onGitMetaChangeRef = useRef(onGitMetaChange);
  onGitMetaChangeRef.current = onGitMetaChange;
  const changesReqGenRef = useRef(0);

  useEffect(() => {
    changesReqGenRef.current += 1;
    branchDiffReqGenRef.current += 1;
    setSelectedFolder(activeWorktreePath ?? project.folders?.[0] ?? project.path);
    setBranch(activeWorktreeBranch ?? project.gitBranch ?? null);
    setChanges([]);
    setChangesTruncated(false);
    setBranchDiff(null);
    setBranches([]);
    setCommitMessage("");
    setError(null);
    setNotice(null);
    setExpandedPaths(new Set());
    setExpandedBranchPaths(new Set());
    setBaseBranchOverride("");
    setIsGitRepo(Boolean(project.isGitRepo));
    setConfirmDiscardPath(null);
    setBranchMenuOpen(false);
    setNewBranchName("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, activeWorktreePath]);

  const busyActionRef = useRef(busyAction);
  busyActionRef.current = busyAction;
  const isPrimaryFolder = activeFolder === (activeWorktreePath ?? projectFolders[0] ?? project.path);
  // Sync branch label passively on primary folder only, without reverting right after local checkout/commit
  useEffect(() => {
    if (busyActionRef.current || !isPrimaryFolder) return;
    setBranch(activeWorktreeBranch ?? project.gitBranch ?? null);
  }, [activeWorktreeBranch, project.gitBranch, isPrimaryFolder]);

  // Reset folder-scoped transient state whenever the user switches attached folders in a multi-folder project
  useEffect(() => {
    changesReqGenRef.current += 1;
    branchDiffReqGenRef.current += 1;
    setBranches([]);
    setBranchDiff(null);
    setBranchMenuOpen(false);
    setNewBranchName("");
    setExpandedPaths(new Set());
    setExpandedBranchPaths(new Set());
    setBaseBranchOverride("");
    setConfirmDiscardPath(null);
    setError(null);
  }, [activeFolder]);

  const loadBranchDiff = useCallback(async () => {
    const gen = ++branchDiffReqGenRef.current;
    setBranchDiffLoading(true);
    try {
      const [res, brList] = await Promise.all([
        api.getGitBranchDiff(
          project.id,
          activeFolder || undefined,
          baseBranchOverride || undefined
        ),
        branches.length === 0
          ? api.listGitBranches(project.id, activeFolder || undefined).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (branchDiffReqGenRef.current !== gen) return;
      setBranchDiff(res);
      if (brList?.branches?.length) setBranches(brList.branches);
    } catch {
      if (branchDiffReqGenRef.current === gen) {
        setBranchDiff(null);
      }
    } finally {
      if (branchDiffReqGenRef.current === gen) {
        setBranchDiffLoading(false);
      }
    }
  }, [project.id, activeFolder, baseBranchOverride, branches.length]);

  useEffect(() => {
    if (gitViewMode === "branch") {
      void loadBranchDiff();
    }
  }, [gitViewMode, branch, activeWorktreeBranch, baseBranchOverride, loadBranchDiff, refreshSignal]);

  const applyGitResult = useCallback(
    (res: { isGitRepo: boolean; branch: string | null; changes: GitFileChange[]; truncated?: boolean }) => {
      setIsGitRepo(res.isGitRepo);
      setBranch(res.branch);
      setChanges(res.changes);
      setChangesTruncated(Boolean(res.truncated));
      onCountChangeRef.current?.(res.changes.length);
      onGitMetaChangeRef.current?.({
        isGitRepo: res.isGitRepo,
        branch: res.branch,
        count: res.changes.length,
      });
    },
    []
  );

  const loadChanges = useCallback(async () => {
    const gen = ++changesReqGenRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getProjectChanges(project.id, activeFolder || undefined);
      if (changesReqGenRef.current !== gen) return;
      applyGitResult(res);
    } catch (err) {
      if (changesReqGenRef.current !== gen) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (changesReqGenRef.current === gen) {
        setLoading(false);
      }
    }
  }, [project.id, activeFolder, applyGitResult]);

  useEffect(() => {
    void loadChanges();
  }, [loadChanges, refreshSignal]);

  const openBranchMenu = async () => {
    if (branchMenuOpen) {
      setBranchMenuOpen(false);
      return;
    }
    const gen = changesReqGenRef.current;
    setBranchMenuOpen(true);
    try {
      const res = await api.listGitBranches(project.id, activeFolder || undefined);
      if (changesReqGenRef.current !== gen) return;
      setBranches(res.branches);
      if (res.current) setBranch(res.current);
    } catch {
      // keep existing
    }
  };

  const runGitAction = async (
    label: string,
    fn: () => Promise<{ isGitRepo: boolean; branch: string | null; changes: GitFileChange[] }>,
    successMsg?: string
  ) => {
    const gen = ++changesReqGenRef.current;
    setBusyAction(label);
    setError(null);
    setNotice(null);
    try {
      const res = await fn();
      if (changesReqGenRef.current !== gen) return;
      applyGitResult(res);
      if (successMsg) {
        setNotice(successMsg);
        setTimeout(() => setNotice((cur) => (cur === successMsg ? null : cur)), 2800);
      }
    } catch (err) {
      if (changesReqGenRef.current !== gen) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (changesReqGenRef.current === gen) {
        setBusyAction(null);
      }
    }
  };

  const toggleFile = (filePath: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const stagedCount = changes.filter((c) => c.staged).length;
  const unstagedCount = changes.filter((c) => c.unstaged ?? !c.staged).length;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
      {/* Header controls */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0 relative">
          {projectFolders.length > 1 && (
            <CustomSelect
              ariaLabel="Git folder"
              placement="down"
              value={activeFolder}
              options={projectFolders.map((folder) => {
                if (activeWorktreePath && folder === activeWorktreePath) {
                  return {
                    value: folder,
                    label: `Worktree (${activeWorktreeBranch || "branch"})`,
                    description: folder,
                  };
                }
                const parts = folder.split("/").filter(Boolean);
                return { value: folder, label: parts[parts.length - 1] ?? folder, description: folder };
              })}
              onChange={(val) => setSelectedFolder(val)}
              minMenuWidth={220}
            />
          )}
          {isGitRepo && branch && (
            <button
              type="button"
              onClick={() => void openBranchMenu()}
              title="Switch or create Git branch"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[11px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink)] max-w-[168px] cursor-pointer transition-colors"
            >
              <GitBranch className="w-3 h-3 text-[var(--accent-ink)] shrink-0" />
              <span className="truncate">{branch}</span>
              <ChevronDown className="w-2.5 h-2.5 opacity-60 shrink-0" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isGitRepo && changes.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onDraftPromptToChat(
                  `Review my uncommitted git changes (${changes.length} ${changes.length === 1 ? "file" : "files"}: ${changes
                    .slice(0, 8)
                    .map((c) => c.path)
                    .join(", ")}) for bugs, edge cases, and regressions.`
                )
              }
              className="inline-flex items-center gap-1 h-6 px-2 rounded-md bg-[var(--accent-soft)] hover:bg-[var(--accent)] text-[var(--accent-ink)] hover:text-[var(--on-accent)] text-[11px] font-medium cursor-pointer transition-colors"
            >
              <Sparkles className="w-3 h-3" />
              <span>Review</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void loadChanges();
              if (gitViewMode === "branch") void loadBranchDiff();
            }}
            disabled={loading || branchDiffLoading || Boolean(busyAction)}
            title="Refresh git status"
            className="inline-flex items-center justify-center w-6 h-6 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3 h-3 ${loading || branchDiffLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Inline branch switcher & creator */}
      {branchMenuOpen && isGitRepo && (
        <div
          role="menu"
          aria-label="Git branches"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setBranchMenuOpen(false);
            }
          }}
          className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
            <span className="font-medium text-[var(--ink)]">Branches</span>
            <button
              type="button"
              onClick={() => setBranchMenuOpen(false)}
              className="p-0.5 hover:text-[var(--ink)] cursor-pointer"
              aria-label="Close branches"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          {branches.length > 0 && (
            <div className="max-h-32 overflow-y-auto space-y-0.5">
              {branches.map((b) => (
                <button
                  key={b}
                  type="button"
                  disabled={b === branch || Boolean(busyAction)}
                  onClick={() => {
                    setBranchMenuOpen(false);
                    void runGitAction(
                      `checkout-${b}`,
                      () => api.checkoutGitBranch(project.id, { folder: activeFolder, branch: b }),
                      `Switched to ${b}`
                    );
                  }}
                  className={`w-full px-2 py-1 rounded text-left text-[11.5px] font-mono flex items-center justify-between cursor-pointer ${
                    b === branch
                      ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)] font-semibold"
                      : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                  }`}
                >
                  <span className="truncate">{b}</span>
                  {b === branch && <Check className="w-3 h-3 text-[var(--success)] shrink-0" />}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = newBranchName.trim();
              if (!clean) return;
              setBranchMenuOpen(false);
              setNewBranchName("");
              void runGitAction(
                `create-${clean}`,
                () =>
                  api.checkoutGitBranch(project.id, {
                    folder: activeFolder,
                    branch: clean,
                    create: true,
                  }),
                `Created & switched to ${clean}`
              );
            }}
            className="flex items-center gap-1.5 pt-1 border-t border-[var(--border)]"
          >
            <input
              type="text"
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder="New branch name..."
              className="flex-1 h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
            <button
              type="submit"
              disabled={!newBranchName.trim() || Boolean(busyAction)}
              className="h-7 px-2 rounded-md bg-[var(--action-bg)] text-[var(--action-fg)] text-[11px] font-medium disabled:opacity-40 cursor-pointer"
            >
              Create
            </button>
          </form>
        </div>
      )}

      {error && (
        <div className="p-2.5 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/25 text-[11.5px] text-[var(--danger)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="px-2.5 py-1.5 rounded-lg bg-[var(--success-soft)]/70 border border-[var(--success)]/25 text-[11.5px] text-[var(--success)]">
          {notice}
        </div>
      )}

      {isGitRepo && (
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] font-medium">
            <button
              type="button"
              onClick={() => setGitViewMode("working")}
              className={`px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                gitViewMode === "working"
                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              Working tree ({changes.length})
            </button>
            <button
              type="button"
              onClick={() => setGitViewMode("branch")}
              className={`px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                gitViewMode === "branch"
                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              Branch & commits
            </button>
          </div>
          {gitViewMode === "branch" && branchDiff?.baseBranch && branchDiff.files.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onDraftPromptToChat(
                  `Review my branch diff (${branchDiff.currentBranch || "HEAD"} vs ${branchDiff.baseBranch}, ${branchDiff.commits.length} commits, ${branchDiff.files.length} files: ${branchDiff.files
                    .slice(0, 8)
                    .map((f) => f.path)
                    .join(", ")}) for bugs, regressions, and edge cases.`
                )
              }
              className="inline-flex items-center gap-1 h-6 px-2 rounded-md bg-[var(--accent-soft)] hover:bg-[var(--accent)] text-[var(--accent-ink)] hover:text-[var(--on-accent)] text-[11px] font-medium cursor-pointer transition-colors"
            >
              <Sparkles className="w-3 h-3" />
              <span>Review branch</span>
            </button>
          )}
        </div>
      )}

      {!isGitRepo ? (
        <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center space-y-2.5">
          <GitBranch className="w-5 h-5 text-[var(--ink-muted)] mx-auto" />
          <div className="text-[12.5px] font-medium text-[var(--ink)]">Not a Git repository</div>
          <p className="text-[11.5px] text-[var(--ink-muted)]">
            Initialize Git in this folder to inspect live diffs, create worktrees, and commit changes here.
          </p>
          <button
            type="button"
            disabled={busyAction === "git-init"}
            onClick={async () => {
              setBusyAction("git-init");
              setError(null);
              try {
                const res = await api.initGitRepo(project.id, activeFolder);
                setIsGitRepo(res.isGitRepo);
                setBranch(res.branch);
                setChanges(res.changes);
                onGitMetaChangeRef.current?.({
                  isGitRepo: res.isGitRepo,
                  branch: res.branch,
                  count: res.changes.length,
                });
                setNotice("Initialized Git repository cleanly.");
              } catch (err) {
                setError(err instanceof Error ? err.message : "Could not initialize Git repository.");
              } finally {
                setBusyAction(null);
              }
            }}
            className="inline-flex items-center gap-1.5 h-7 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[11.5px] font-medium cursor-pointer disabled:opacity-45 transition-colors"
          >
            {busyAction === "git-init" ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <GitBranch className="w-3 h-3" />
            )}
            <span>{busyAction === "git-init" ? "Initializing..." : "Initialize Git repository"}</span>
          </button>
        </div>
      ) : gitViewMode === "branch" ? (
        <div className="space-y-3">
          {branchDiffLoading && !branchDiff ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
              <span>Comparing branch commits...</span>
            </div>
          ) : !branchDiff ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 text-center text-[11.5px] text-[var(--ink-muted)]">
              Could not load branch comparison.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2.5 flex items-center justify-between gap-2 text-[11.5px] flex-wrap">
                <div className="min-w-0 flex items-center gap-1.5 font-mono text-[var(--ink)]">
                  <span className="truncate">{branchDiff.currentBranch || "HEAD"}</span>
                  {branches.length > 1 && (
                    <>
                      <span className="text-[var(--ink-muted)]">vs</span>
                      <select
                        aria-label="Base branch for comparison"
                        value={baseBranchOverride || branchDiff.baseBranch || ""}
                        onChange={(e) => setBaseBranchOverride(e.target.value)}
                        className="h-6 px-1.5 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[11px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer max-w-[130px]"
                      >
                        <option value="">Auto base</option>
                        {branches
                          .filter((b) => b !== branchDiff.currentBranch)
                          .map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                      </select>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10.5px]">
                  {branchDiff.baseBranch && (
                    <>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--success-soft)] text-[var(--success)]">
                        +{branchDiff.aheadCount} ahead
                      </span>
                      {branchDiff.behindCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-[var(--warning-soft)] text-[var(--warning)]">
                          -{branchDiff.behindCount} behind
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              {branchDiff.commits.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                    {branchDiff.baseBranch ? `Commits on branch (${branchDiff.commits.length})` : `Recent commits (${branchDiff.commits.length})`}
                  </div>
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] divide-y divide-[var(--border)] max-h-44 overflow-y-auto">
                    {branchDiff.commits.map((c) => (
                      <button
                        key={c.hash}
                        type="button"
                        onClick={() => {
                          void safeCopyText(c.hash).then((ok) => {
                            if (ok) {
                              setCopiedCommitHash(c.hash);
                              setTimeout(() => setCopiedCommitHash((cur) => (cur === c.hash ? null : cur)), 1400);
                            }
                          });
                        }}
                        title={`Click to copy commit SHA ${c.hash}`}
                        className="w-full px-3 py-2 flex items-start justify-between gap-2 text-left hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[12px] text-[var(--ink)] truncate" title={c.subject}>
                            {c.subject}
                          </div>
                          <div className="text-[10.5px] text-[var(--ink-muted)]">
                            {c.author} · {c.relativeTime}
                          </div>
                        </div>
                        <span className="text-[10.5px] font-mono text-[var(--accent-ink)] shrink-0">
                          {copiedCommitHash === c.hash ? "Copied" : c.shortHash}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {branchDiff.files.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                    Branch file diff ({branchDiff.files.length}{branchDiff.truncated ? "+" : ""})
                  </div>
                  {branchDiff.files.map((f) => {
                    const isOpen = expandedBranchPaths.has(f.path);
                    const badge = gitStatusBadge(f.status, false);
                    return (
                      <div
                        key={f.path}
                        className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBranchPaths((prev) => {
                              const next = new Set(prev);
                              if (next.has(f.path)) next.delete(f.path);
                              else next.add(f.path);
                              return next;
                            })
                          }
                          className="w-full px-2.5 py-2 flex items-center gap-2 text-left hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                          )}
                          <span
                            className={`inline-flex items-center justify-center w-4 h-4 rounded text-[9.5px] font-mono font-bold border shrink-0 ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          <span className="flex-1 min-w-0 font-mono text-[11.5px] text-[var(--ink)] truncate">
                            {f.path}
                          </span>
                          <span className="font-mono text-[10.5px] shrink-0 flex items-center gap-1">
                            {f.additions > 0 && (
                              <span className="text-[var(--success)]">+{f.additions}</span>
                            )}
                            {f.deletions > 0 && (
                              <span className="text-[var(--danger)]">-{f.deletions}</span>
                            )}
                          </span>
                        </button>
                        {isOpen && (
                          <div className="border-t border-[var(--border)]">
                            {renderColorizedDiff(f.diff)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 text-center text-[11.5px] text-[var(--ink-muted)]">
                  {branchDiff.baseBranch
                    ? `No committed diff between ${branchDiff.baseBranch} and ${branchDiff.currentBranch || "HEAD"}.`
                    : "Already on the base branch. Switch to a feature or worktree branch to view branch diffs."}
                </div>
              )}
            </>
          )}
        </div>
      ) : loading && changes.length === 0 ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
          <span>Inspecting working tree...</span>
        </div>
      ) : changes.length === 0 ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 text-center space-y-2">
          <Check className="w-4 h-4 text-[var(--success)] mx-auto" />
          <div className="text-[12.5px] font-medium text-[var(--ink)]">Working tree clean</div>
          <p className="text-[11.5px] text-[var(--ink-muted)]">
            No modified or untracked files on <span className="font-mono">{branch || "HEAD"}</span>.
          </p>
          <button
            type="button"
            onClick={() => setGitViewMode("branch")}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <GitCommitHorizontal className="w-3.5 h-3.5" />
            <span>Inspect branch commits & diff</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {changesTruncated && (
            <div className="px-2.5 py-1.5 rounded-lg bg-[var(--warning-soft)]/70 border border-[var(--warning)]/25 text-[11px] text-[var(--warning)]">
              Showing first 120 modified files. Commit or stage in batches to inspect remaining files.
            </div>
          )}
          {/* Multi-line Commit composer (Cmd+Enter commits staged, or stages all & commits when unstaged) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!commitMessage.trim() || changes.length === 0 || busyAction) return;
              const msg = commitMessage.trim();
              const needsStageAll = stagedCount === 0;
              void runGitAction(
                "commit",
                async () => {
                  if (needsStageAll) {
                    await api.stageGitFiles(project.id, { folder: activeFolder });
                  }
                  const res = await api.commitGitChanges(project.id, {
                    folder: activeFolder,
                    message: msg,
                  });
                  setCommitMessage("");
                  return res;
                },
                needsStageAll ? "Staged all & committed changes" : "Committed staged changes"
              );
            }}
            className="space-y-1.5"
          >
            <div className="flex flex-wrap items-start gap-1.5">
              <textarea
                rows={commitMessage.includes("\n") ? 3 : 1}
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    if (commitMessage.trim() && changes.length > 0 && !busyAction) {
                      const msg = commitMessage.trim();
                      const needsStageAll = stagedCount === 0;
                      void runGitAction(
                        "commit",
                        async () => {
                          if (needsStageAll) {
                            await api.stageGitFiles(project.id, { folder: activeFolder });
                          }
                          const res = await api.commitGitChanges(project.id, {
                            folder: activeFolder,
                            message: msg,
                          });
                          setCommitMessage("");
                          return res;
                        },
                        needsStageAll ? "Staged all & committed changes" : "Committed staged changes"
                      );
                    }
                  }
                }}
                placeholder="Commit message"
                aria-label="Git commit message"
                className="basis-full min-w-0 min-h-[32px] max-h-28 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] focus:border-[var(--border-strong)] text-[12px] leading-snug text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-y"
              />
              <button
                type="button"
                disabled={generatingCommitMsg || Boolean(busyAction) || changes.length === 0}
                title="Generate commit message from current diff"
                aria-label="Generate commit message"
                onClick={() => {
                  if (generatingCommitMsg) return;
                  const gen = changesReqGenRef.current;
                  setGeneratingCommitMsg(true);
                  setError(null);
                  void api
                    .generateGitCommitMessage(project.id, activeFolder)
                    .then((res) => {
                      if (changesReqGenRef.current === gen && res.message) {
                        setCommitMessage(res.message);
                      }
                    })
                    .catch((err) => {
                      if (changesReqGenRef.current === gen) {
                        setError(
                          err instanceof Error ? err.message : "Could not generate commit message."
                        );
                      }
                    })
                    .finally(() => {
                      if (changesReqGenRef.current === gen) {
                        setGeneratingCommitMsg(false);
                      }
                    });
                }}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)] text-[var(--accent-ink)] disabled:opacity-40 cursor-pointer shrink-0 transition-colors"
              >
                {generatingCommitMsg ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="submit"
                disabled={!commitMessage.trim() || changes.length === 0 || Boolean(busyAction)}
                title={
                  stagedCount === 0
                    ? "Stage all changes and commit (Cmd+Enter)"
                    : "Commit staged changes (Cmd+Enter)"
                }
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-[var(--action-bg)] text-[var(--action-fg)] text-[11.5px] font-medium disabled:opacity-35 cursor-pointer shrink-0"
              >
                <kbd className="text-[11px]">{/Mac/.test(navigator.platform) ? "⌘" : "Ctrl+"}↵</kbd>
                <span>{stagedCount === 0 ? "Stage & Commit" : "Commit"} ({stagedCount || changes.length})</span>
              </button>
            </div>
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
              <span>
                {changes.length} changed ({stagedCount} staged · {unstagedCount} unstaged)
              </span>
              <div className="flex items-center gap-2">
                {unstagedCount > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() =>
                      void runGitAction("stage-all", () =>
                        api.stageGitFiles(project.id, { folder: activeFolder })
                      )
                    }
                    className="hover:text-[var(--ink)] cursor-pointer disabled:opacity-40"
                  >
                    Stage all
                  </button>
                )}
                {stagedCount > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() =>
                      void runGitAction("unstage-all", () =>
                        api.unstageGitFiles(project.id, { folder: activeFolder })
                      )
                    }
                    className="hover:text-[var(--ink)] cursor-pointer disabled:opacity-40"
                  >
                    Unstage all
                  </button>
                )}
              </div>
            </div>
          </form>

          <div className="space-y-2">
            {changes.map((chg) => {
              const isOpen = expandedPaths.has(chg.path);
              const badge = gitStatusBadge(chg.status, chg.conflicted);
              const targetRepoPath = chg.repoPath || chg.path;
              const isConfirmingDiscard = confirmDiscardPath === chg.path;
              return (
                <div
                  key={chg.path}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-1 px-2.5 py-2 hover:bg-[var(--bg-subtle)]/50 transition-colors">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleFile(chg.path)}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                      )}
                      <span
                        className={`inline-flex items-center justify-center w-4 h-4 rounded border text-[9.5px] font-mono font-bold shrink-0 ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <span
                        title={chg.oldPath ? `${chg.oldPath} -> ${chg.path}` : chg.path}
                        className="text-[11.5px] font-mono text-[var(--ink)] truncate"
                      >
                        {chg.path}
                      </span>
                      {chg.conflicted ? (
                        <span className="text-[9.5px] px-1 rounded bg-[var(--danger-soft)] text-[var(--danger)] font-medium shrink-0">
                          Conflict
                        </span>
                      ) : chg.staged ? (
                        <span className="text-[9.5px] px-1 rounded bg-[var(--success-soft)] text-[var(--success)] font-medium shrink-0">
                          {chg.unstaged ? "Partial" : "Staged"}
                        </span>
                      ) : null}
                      {(chg.additions !== undefined || chg.deletions !== undefined) && (
                        <span className="text-[10px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
                          {chg.additions ? <span className="text-[var(--success)]">+{chg.additions}</span> : null}
                          {chg.deletions ? <span className="text-[var(--danger)] ml-0.5">-{chg.deletions}</span> : null}
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {(!chg.staged || chg.unstaged) && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          title={chg.conflicted ? "Mark resolved & stage" : "Stage file"}
                          onClick={() =>
                            void runGitAction(`stage-${chg.path}`, () =>
                              api.stageGitFiles(project.id, {
                                folder: activeFolder,
                                paths: [targetRepoPath],
                              })
                            )
                          }
                          className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-40"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      )}
                      {chg.staged && !chg.conflicted && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          title="Unstage file"
                          onClick={() =>
                            void runGitAction(`unstage-${chg.path}`, () =>
                              api.unstageGitFiles(project.id, {
                                folder: activeFolder,
                                paths: chg.oldPath ? [targetRepoPath, chg.oldPath] : [targetRepoPath],
                              })
                            )
                          }
                          className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-40"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        title="Discard changes to this file"
                        onClick={() =>
                          setConfirmDiscardPath((cur) => (cur === chg.path ? null : chg.path))
                        }
                        className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-40"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Copy file path"
                        onClick={() => {
                          void safeCopyText(chg.path).then((ok) => {
                            if (ok) {
                              setCopiedPath(chg.path);
                              setTimeout(() => setCopiedPath((cur) => (cur === chg.path ? null : cur)), 1300);
                            }
                          });
                        }}
                        className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                      >
                        {copiedPath === chg.path ? (
                          <Check className="w-3 h-3 text-[var(--success)]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isConfirmingDiscard && (
                    <div className="px-3 py-2 border-t border-[var(--border)] bg-[var(--danger-soft)]/50 flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-[var(--danger)]">
                        {chg.status === "??"
                          ? "Delete untracked file from disk?"
                          : chg.status.startsWith("A")
                            ? "Unstage and remove newly added file?"
                            : chg.staged && chg.unstaged
                              ? "Discard both staged and unstaged edits?"
                              : "Discard local edits?"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDiscardPath(null)}
                          className="px-2 py-0.5 rounded border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--ink)] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDiscardPath(null);
                            void runGitAction(
                              `discard-${chg.path}`,
                              () =>
                                api.discardGitFile(project.id, {
                                  folder: activeFolder,
                                  path: targetRepoPath,
                                  untracked: chg.status === "??",
                                  oldPath: chg.oldPath,
                                }),
                              `Discarded ${chg.path}`
                            );
                          }}
                          className="px-2 py-0.5 rounded bg-[var(--danger-solid)] text-white font-medium cursor-pointer"
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  )}

                  {isOpen && (
                    <div className="border-t border-[var(--border)]">
                      {renderColorizedDiff(chg.diff)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

// --- Unified Right Workspace Sidebar ---
export const RightSidebar: React.FC<RightSidebarProps> = ({
  open,
  activeTab,
  showTerminalTab = false,
  onRevealTerminalTab,
  onSelectTab,
  onClose,
  project,
  thread,
  experts,
  messages,
  livePhase = null,
  inspectedQaJob = null,
  onCloseInspectedQaJob,
  inspectedSubagent = null,
  onCloseInspectedSubagent,
  subagentThreads = [],
  projectQaJobs = [],
  toolSubagents = [],
  pendingPermissionThreadIds = new Set<string>(),
  onOpenSpawnSubagent,
  onStopThreadById,
  onArchiveThread,
  onArchiveFinishedSubagents,
  onSynthesizeSubagent,
  onSynthesizeAllSubagents,
  onSynthesizeToolSubagent,
  onInspectQaJob,
  onOpenMessage,
  onJumpToQaVideo,
  onInspectToolSubagent,
  onCancelQaUatJob,
  onDismissQaUatJob,
  onRetryQaUatJob,
  pendingPermissionsCount = 0,
  providerLabel = "Antigravity",
  providerIssue,
  modelLabel = null,
  activeProviderId,
  activeModelValue = null,
  handoff = null,
  onHandoffChange,
  onOpenHandoffModal,
  onOpenRulesModal,
  onStartHandoverThread,
  filesRefreshSignal = 0,
  runningServers = [],
  refreshingServers = false,
  onRefreshRunningServers,
  onStopRunningServer,
  onOpenServerInChrome,
  terminalEntries,
  onOpenSourceThread,
  onOpenExpertsModal,
  onStartTerminalRun,
  onClearTerminal,
  onDraftPromptToChat,
  onSendOutputToChat,
  onOpenImageLightbox,
}) => {
  const { width: leftWidth } = useSidebarSize();
  const [width, setWidth] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem(RIGHT_SIDEBAR_WIDTH_KEY) ?? "392");
    return Number.isFinite(saved) ? Math.max(330, Math.min(640, saved)) : 392;
  });
  const [changesCount, setChangesCount] = useState<number>(0);
  const [gitBranch, setGitBranch] = useState<string | null>(project?.gitBranch ?? null);
  const [isGitRepo, setIsGitRepo] = useState<boolean>(Boolean(project?.isGitRepo));
  const [generatedFiles, setGeneratedFiles] = useState<GeneratedFileItem[]>([]);
  const [pwStatus, setPwStatus] = useState<PlaywrightProjectStatus | null>(null);
  const [localHandoff, setLocalHandoff] = useState<ProjectHandoffDocument | null>(null);
  const [handoffSyncing, setHandoffSyncing] = useState(false);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;
  const activeProjectIdRef = useRef<string | null>(project?.id ?? null);
  activeProjectIdRef.current = project?.id ?? null;
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!open) return;
    tabButtonRefs.current[activeTab]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [open, activeTab]);

  useEffect(() => {
    setChangesCount(0);
    setGitBranch(project?.gitBranch ?? null);
    setIsGitRepo(Boolean(project?.isGitRepo));
    setGeneratedFiles([]);
    setPwStatus(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  const effectiveHandoff =
    handoff && project && handoff.projectId === project.id
      ? handoff
      : localHandoff && project && localHandoff.projectId === project.id
        ? localHandoff
        : null;

  const onHandoffChangeRef = useRef(onHandoffChange);
  onHandoffChangeRef.current = onHandoffChange;

  const updateHandoffDoc = useCallback((doc: ProjectHandoffDocument) => {
    setLocalHandoff(doc);
    onHandoffChangeRef.current?.(doc);
  }, []);

  const handleSyncHandoff = useCallback(async () => {
    if (!project || handoffSyncing) return;
    setHandoffSyncing(true);
    try {
      const synced = await api.syncProjectHandoff(project.id);
      updateHandoffDoc(synced);
    } catch {
      // ignore transient errors
    } finally {
      setHandoffSyncing(false);
    }
  }, [project, handoffSyncing, updateHandoffDoc]);

  useEffect(() => {
    const computeMaxAllowed = () => {
      const byChatGuard = window.innerWidth < 1024 ? 640 : window.innerWidth - leftWidth - 460;
      return Math.max(330, Math.min(640, Math.round(window.innerWidth * 0.45), byChatGuard));
    };
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const delta = dragRef.current.startX - e.clientX;
      const maxAllowed = computeMaxAllowed();
      const next = Math.max(330, Math.min(maxAllowed, dragRef.current.startW + delta));
      widthRef.current = next;
      setWidth(next);
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      window.localStorage.setItem(RIGHT_SIDEBAR_WIDTH_KEY, String(widthRef.current));
    };
    const onResize = () => {
      const maxAllowed = computeMaxAllowed();
      if (widthRef.current > maxAllowed) {
        const clamped = Math.max(330, maxAllowed);
        widthRef.current = clamped;
        setWidth(clamped);
      }
    };
    onResize();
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
  }, [leftWidth]);

  // Keep local branch badge in sync when WS broadcasts project.updated (e.g. after branch checkout)
  useEffect(() => {
    if (project?.gitBranch !== undefined) {
      setGitBranch(project.gitBranch ?? null);
    }
  }, [project?.gitBranch]);

  // Quietly track git state, generated files, and Playwright status when inspector opens or a turn completes
  // Skip redundant git fetch while ChangesWorkbench is actively mounted (it reports meta via onGitMetaChange)
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  useEffect(() => {
    if (!open || !project) return;
    let active = true;
    const timer = setTimeout(() => {
      if (activeTabRef.current !== "changes") {
        void api
          .getProjectChanges(project.id, thread?.worktreePath ?? undefined)
          .then((res) => {
            if (!active) return;
            setChangesCount(res.changes.length);
            setGitBranch(res.branch);
            setIsGitRepo(res.isGitRepo);
          })
          .catch(() => {
            // Preserve previous isGitRepo state on transient network error
          });
      }
      void api
        .listGeneratedFiles(project.id)
        .then((res) => {
          if (active) setGeneratedFiles(res.files);
        })
        .catch(() => undefined);
      void api
        .getPlaywrightStatus(project.id)
        .then((res) => {
          if (active) setPwStatus(res);
        })
        .catch(() => undefined);
      void api
        .getProjectHandoff(project.id)
        .then((doc) => {
          if (active) updateHandoffDoc(doc);
        })
        .catch(() => undefined);
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, project?.id, thread?.worktreePath, filesRefreshSignal, updateHandoffDoc]);

  const generatedFilesCountRef = useRef(generatedFiles.length);
  generatedFilesCountRef.current = generatedFiles.length;

  const handleGeneratedFilesCountChange = useCallback(
    (count: number) => {
      const pid = project?.id;
      if (!pid || generatedFilesCountRef.current === count) return;
      void api
        .listGeneratedFiles(pid)
        .then((res) => {
          if (activeProjectIdRef.current === pid) {
            setGeneratedFiles(res.files);
          }
        })
        .catch(() => undefined);
    },
    [project?.id]
  );

  const generatedFilesCount = generatedFiles.length;

  const anyTerminalRunning = terminalEntries.some((e) => e.running);
  const anyPlaywrightRunning = terminalEntries.some(
    (e) => e.running && isPlaywrightCommand(e.command)
  );
  const totalSubagentsCount =
    subagentThreads.length + projectQaJobs.length + toolSubagents.length;
  const runningSubagentsCount =
    subagentThreads.filter((t) => t.isRunning).length +
    projectQaJobs.filter((j) => j.status === "running").length +
    (thread?.isRunning
      ? toolSubagents.filter(
          (s) =>
            (s.status === "running" || s.status === "pending") &&
            s.messageStatus !== "done" &&
            s.messageStatus !== "cancelled" &&
            s.messageStatus !== "error"
        ).length
      : 0);

  if (!open || !project) return null;

  const tabs: Array<{
    id: RightSidebarTab;
    label: string;
    badge?: string | number;
    pulse?: boolean;
  }> = [
    {
      id: "summary",
      label: "Summary",
      pulse: Boolean(thread?.isRunning) || anyPlaywrightRunning,
    },
    {
      id: "files",
      label: "Files",
      badge: generatedFilesCount > 0 ? generatedFilesCount : undefined,
    },
    ...(showTerminalTab
      ? [
          {
            id: "terminal" as RightSidebarTab,
            label: "Terminal",
            pulse: anyTerminalRunning && !anyPlaywrightRunning,
          },
        ]
      : []),
    {
      id: "changes",
      label: "Changes",
      badge: changesCount > 0 ? changesCount : undefined,
    },
    {
      id: "subagents",
      label: "Subagents",
      badge: totalSubagentsCount > 0 ? totalSubagentsCount : undefined,
      pulse: runningSubagentsCount > 0,
    },
  ];

  const evidence = activeTab === "changes" ? threadEvidence(messages) : null;
  return (
    <>
      {/* Backdrop overlay on smaller windows */}
      <div
        className="fixed inset-0 z-20 bg-black/45 backdrop-blur-[2px] lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Integrated right sidebar sharing the main canvas surface and topbar hairline */}
      <div
        style={{ width: `${width}px` }}
        className="fixed inset-y-0 right-0 z-30 lg:relative lg:z-auto max-w-[92vw] shrink-0 h-full bg-[var(--bg-canvas)] border-l border-[var(--border)] shadow-2xl lg:shadow-none flex flex-col"
      >
        {/* Left drag-resize handle along the seam between Chat and the right sidebar */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize right sidebar"
          onMouseDown={(e) => {
            e.preventDefault();
            dragRef.current = { startX: e.clientX, startW: width };
          }}
          className="hidden lg:block absolute inset-y-0 -left-1 w-2 cursor-ew-resize hover:bg-[var(--accent)]/35 transition-colors z-10"
        />

        <aside
          role="complementary"
          aria-label="Workspace right sidebar"
          className="flex-1 min-h-0 bg-[var(--bg-canvas)] overflow-hidden flex flex-col"
        >
          {/* Single h-12 top bar aligned pixel-for-pixel with ChatCanvas header */}
          <div
            onMouseDown={handleMacTitlebarMouseDown}
            onDoubleClick={handleMacTitlebarDoubleClick}
            className="h-12 px-3.5 border-b border-[var(--border)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2 shrink-0"
          >
            <div
              role="tablist"
              aria-label="Right sidebar panels"
              onKeyDown={(e) => {
                if (
                  e.key !== "ArrowLeft" &&
                  e.key !== "ArrowRight" &&
                  e.key !== "Home" &&
                  e.key !== "End"
                ) {
                  return;
                }
                const idx = tabs.findIndex((t) => t.id === activeTab);
                if (idx === -1) return;
                e.preventDefault();
                const nextIdx =
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? tabs.length - 1
                      : e.key === "ArrowRight"
                        ? (idx + 1) % tabs.length
                        : (idx - 1 + tabs.length) % tabs.length;
                const nextTab = tabs[nextIdx];
                onCloseInspectedQaJob?.();
                onCloseInspectedSubagent?.();
                onSelectTab(nextTab.id);
                tabButtonRefs.current[nextTab.id]?.focus();
              }}
              className="flex items-center gap-2.5 h-full overflow-x-auto no-scrollbar min-w-0"
            >
              {tabs.map((tab) => {
                const selected = activeTab === tab.id;
                const displayLabel =
                  tab.id === "subagents" && width < 365 && showTerminalTab
                    ? "Agents"
                    : tab.label;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabButtonRefs.current[tab.id] = el;
                    }}
                    type="button"
                    role="tab"
                    tabIndex={selected ? 0 : -1}
                    aria-selected={selected}
                    aria-label={tab.label}
                    title={tab.badge !== undefined ? `${tab.label} (${tab.badge})` : tab.label}
                    onClick={() => {
                      onCloseInspectedQaJob?.();
                      onCloseInspectedSubagent?.();
                      onSelectTab(tab.id);
                    }}
                    className={`relative h-full px-0.5 inline-flex items-center gap-1 text-[12px] whitespace-nowrap cursor-pointer transition-colors shrink-0 ${
                      selected
                        ? "text-[var(--ink)] font-medium"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] font-normal"
                    }`}
                  >
                    <span>{displayLabel}</span>
                    {tab.pulse ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] animate-pulse" />
                    ) : tab.badge !== undefined ? (
                      <span className="text-[10.5px] font-mono text-[var(--ink-muted)]">
                        {typeof tab.badge === "number" && tab.badge > 99 ? "99+" : tab.badge}
                      </span>
                    ) : null}
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 inset-x-0 h-[2px] rounded-full bg-[var(--ink)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close right sidebar"
              title="Hide inspector sidebar (Cmd+Shift+])"
              className="w-7 h-7 -mr-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-center cursor-pointer transition-colors shrink-0"
            >
              <PanelRightClose className="w-3.5 h-3.5" />
            </button>
          </div>

          {evidence && !inspectedQaJob && (
            <button type="button" onClick={() => onOpenMessage?.(evidence.id)}
              className="lg:hidden text-left shrink-0 p-3 text-xs border-b border-[var(--border)] bg-[var(--bg-subtle)]">
              <span className="font-medium text-[var(--accent-ink)]">Latest reply · View source</span>
              <span className="mt-1 block max-h-16 overflow-auto break-words">{evidence.claim}</span>
            </button>
          )}
          {/* Tab body */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {inspectedQaJob ? (
              <QaJobInspectorPanel
                job={inspectedQaJob}
                qaExpert={experts.find((e) => e.slug === (inspectedQaJob.expertSlug ?? "testing-qa"))}
                backLabel={activeTab === "subagents" ? "Back to Subagents" : "Back to Summary"}
                onBack={() => onCloseInspectedQaJob?.()}
                onCancel={onCancelQaUatJob}
                onRetry={onRetryQaUatJob}
                onJumpToVideo={onJumpToQaVideo}
              />
            ) : inspectedSubagent ? (
              <SubagentInspectorPanel
                subagent={inspectedSubagent}
                activeThreadRunning={Boolean(thread?.isRunning)}
                backLabel={activeTab === "subagents" ? "Back to Subagents" : "Back to Summary"}
                onClose={() => onCloseInspectedSubagent?.()}
                onOpenParentThread={onOpenSourceThread}
                onSynthesizeToParent={onSynthesizeToolSubagent}
              />
            ) : activeTab === "subagents" ? (
              <SubagentsPanel
                subagentThreads={subagentThreads}
                qaJobs={projectQaJobs}
                toolSubagents={toolSubagents}
                activeThreadId={thread?.id ?? null}
                activeThreadRunning={Boolean(thread?.isRunning)}
                pendingPermissionThreadIds={pendingPermissionThreadIds}
                onOpenSpawnSubagent={onOpenSpawnSubagent}
                onSelectThread={onOpenSourceThread}
                onStopThreadById={onStopThreadById}
                onArchiveThread={onArchiveThread}
                onArchiveFinished={onArchiveFinishedSubagents}
                onSynthesizeSubagent={onSynthesizeSubagent}
                onSynthesizeAllSubagents={onSynthesizeAllSubagents}
                onInspectQaJob={onInspectQaJob}
                onCancelQaJob={onCancelQaUatJob}
                onDismissQaJob={onDismissQaUatJob}
                onInspectToolSubagent={onInspectToolSubagent}
              />
            ) : activeTab === "summary" && (
              <SidebarSummaryPanel
                project={project}
                thread={thread}
                messages={messages}
                experts={experts}
                generatedFiles={generatedFiles}
                changesCount={changesCount}
                gitBranch={gitBranch}
                isGitRepo={isGitRepo}
                pwStatus={pwStatus}
                runningServers={runningServers}
                refreshingServers={refreshingServers}
                onRefreshRunningServers={
                  onRefreshRunningServers ? () => void onRefreshRunningServers() : undefined
                }
                onStopRunningServer={onStopRunningServer}
                onOpenServerInChrome={onOpenServerInChrome}
                terminalEntries={terminalEntries}
                livePhase={livePhase}
                pendingPermissionsCount={pendingPermissionsCount}
                providerLabel={providerLabel}
                providerIssue={providerIssue}
                modelLabel={modelLabel}
                handoff={effectiveHandoff}
                handoffSyncing={handoffSyncing}
                onOpenHandoffModal={() => onOpenHandoffModal?.()}
                onOpenRulesModal={onOpenRulesModal}
                activeWorktreePath={thread?.worktreePath ?? null}
                onSyncHandoff={() => void handleSyncHandoff()}
                onStartHandoverThread={() => onStartHandoverThread?.()}
                onOpenMessage={onOpenMessage}
                onDraftFollowup={text => {
                  (onSendOutputToChat ?? onDraftPromptToChat)(text);
                  if (window.innerWidth < 1024) onClose();
                }}
                onJumpTab={(t) => onSelectTab(t)}
                onOpenExpertsModal={onOpenExpertsModal}
                onOpenImageLightbox={onOpenImageLightbox}
                onStartTerminalRun={onStartTerminalRun}
                onSendOutputToChat={onSendOutputToChat}
                onOpenTerminalTab={() => {
                  onRevealTerminalTab?.();
                  onSelectTab("terminal");
                }}
              />
            )}

            {!inspectedQaJob && !inspectedSubagent && activeTab === "files" && (
              <GeneratedFilesPanel
                project={project}
                activeThreadId={thread?.id ?? null}
                activeWorktreePath={thread?.worktreePath ?? null}
                activeWorktreeBranch={thread?.worktreeBranch ?? null}
                refreshSignal={filesRefreshSignal}
                onCountChange={handleGeneratedFilesCountChange}
                onOpenThread={onOpenSourceThread}
                onOpenImageLightbox={onOpenImageLightbox}
                onDraftPromptToChat={onSendOutputToChat ?? onDraftPromptToChat}
              />
            )}

            {!inspectedQaJob && !inspectedSubagent && activeTab === "terminal" && showTerminalTab && (
              <TerminalPanel
                open={true}
                embedded={true}
                project={project}
                activeWorktreePath={thread?.worktreePath ?? null}
                activeWorktreeBranch={thread?.worktreeBranch ?? null}
                entries={terminalEntries}
                onClose={onClose}
                onStartRun={onStartTerminalRun}
                onClear={onClearTerminal}
                onSendOutputToChat={onSendOutputToChat}
                onPromptCreatePlaywright={() =>
                  onDraftPromptToChat(
                    "@testing-qa Set up Playwright E2E testing for this project with playwright.config.ts and starter smoke tests covering the main user flow, then run them to verify."
                  )
                }
                onPromptRecordUat={() =>
                  onDraftPromptToChat(
                    "@testing-qa Record a narrated UAT validation video demonstrating and verifying what we just built."
                  )
                }
              />
            )}

            {!inspectedQaJob && !inspectedSubagent && activeTab === "changes" && (
              <ChangesWorkbench
                project={project}
                activeWorktreePath={thread?.worktreePath ?? null}
                activeWorktreeBranch={thread?.worktreeBranch ?? null}
                refreshSignal={filesRefreshSignal}
                onCountChange={setChangesCount}
                onGitMetaChange={({ isGitRepo: repoFlag, branch: br, count }) => {
                  setIsGitRepo(repoFlag);
                  setGitBranch(br);
                  setChangesCount(count);
                }}
                onDraftPromptToChat={onDraftPromptToChat}
              />
            )}
          </div>
        </aside>
      </div>
    </>
  );
};
