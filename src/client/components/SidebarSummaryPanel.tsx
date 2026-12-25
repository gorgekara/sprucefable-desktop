import { activityPreview } from "../lib/chatMarkup";
import { threadEvidence } from "../lib/threadEvidence";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Folder,
  GitBranch,
  Globe,
  Loader2,
  Maximize2,
  Play,
  RefreshCw,
  Send,
  Square,
} from "lucide-react";
import type {
  ExpertSummary,
  GeneratedFileItem,
  Message,
  OpenInAppTarget,
  PlaywrightProjectStatus,
  Project,
  ProjectHandoffDocument,
  RunningServerItem,
  Thread,
} from "@shared/types";
import { api } from "../lib/api";
import { safeCopyText } from "../lib/markdown";
import { extractQuestionForms } from "../lib/questionForms";
import { extractVisualBriefs } from "../lib/visualBriefs";
import { ExpertCharacter } from "./ExpertCharacter";
import type { LightboxImageTarget, LightboxMediaItem } from "./ImageAnnotationLightbox";
import type { TerminalEntry } from "./TerminalPanel";

interface SidebarSummaryPanelProps {
  project: Project;
  thread: Thread | null;
  messages: Message[];
  experts: ExpertSummary[];
  generatedFiles: GeneratedFileItem[];
  changesCount: number;
  gitBranch: string | null;
  isGitRepo: boolean;
  pwStatus: PlaywrightProjectStatus | null;
  runningServers?: RunningServerItem[];
  refreshingServers?: boolean;
  onRefreshRunningServers?: () => void;
  onStopRunningServer?: (server: RunningServerItem) => Promise<void> | void;
  onOpenServerInChrome?: (url: string) => Promise<void> | void;
  terminalEntries?: TerminalEntry[];
  livePhase: string | null;
  pendingPermissionsCount: number;
  providerLabel: string;
  providerIssue?: string | null;
  modelLabel: string | null;
  handoff: ProjectHandoffDocument | null;
  handoffSyncing?: boolean;
  onOpenHandoffModal: () => void;
  onOpenRulesModal?: () => void;
  activeWorktreePath?: string | null;
  onSyncHandoff: () => void;
  onStartHandoverThread: () => void;
  onOpenMessage?: (id: string) => void;
  onDraftFollowup?: (text: string) => void;
  onJumpTab: (tab: "files" | "changes") => void;
  onOpenExpertsModal: () => void;
  onOpenImageLightbox: (target: LightboxImageTarget) => void;
  onStartTerminalRun?: (runId: string, command: string) => void;
  onSendOutputToChat?: (text: string) => void;
  onOpenTerminalTab?: () => void;
}

function formatTokensCompact(n: number): string {
  if (!n || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function summarizePlainText(raw: string, maxLen = 190, streaming = false): string {
  const cleaned = raw.split(/\r?\n/).map((line, i, lines) =>
    activityPreview(line, streaming && i === lines.length - 1)
  ).join("\n")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/```[\s\S]*$/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*`~>]/g, "")
    .replace(/(^|[\s(])__?(?=\S)/g, "$1")
    .replace(/(?<=\S)__?(?=[\s),.:!?]|$)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen).replace(/\s+\S*$/, "").trim();
  return `${cut}...`;
}

export const SidebarSummaryPanel: React.FC<SidebarSummaryPanelProps> = ({
  project,
  thread,
  messages,
  experts,
  generatedFiles,
  changesCount,
  gitBranch,
  isGitRepo,
  pwStatus,
  runningServers = [],
  refreshingServers = false,
  onRefreshRunningServers,
  onStopRunningServer,
  onOpenServerInChrome,
  terminalEntries = [],
  livePhase,
  pendingPermissionsCount,
  providerLabel,
  providerIssue,
  modelLabel,
  handoff,
  handoffSyncing = false,
  onOpenHandoffModal,
  onOpenRulesModal,
  activeWorktreePath = null,
  onSyncHandoff,
  onStartHandoverThread,
  onOpenMessage,
  onDraftFollowup,
  onJumpTab,
  onOpenExpertsModal,
  onOpenImageLightbox,
  onStartTerminalRun,
  onSendOutputToChat,
  onOpenTerminalTab,
}) => {
  const [copiedFolder, setCopiedFolder] = useState<string | null>(null);
  const [copiedHandoff, setCopiedHandoff] = useState(false);
  const [teamExpanded, setTeamExpanded] = useState(false);
  const [showAllSpecs, setShowAllSpecs] = useState(false);
  const [expandedPwRunId, setExpandedPwRunId] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [startingPw, setStartingPw] = useState(false);
  const [stoppingServerId, setStoppingServerId] = useState<string | null>(null);
  const [openingServerId, setOpeningServerId] = useState<string | null>(null);
  const [copiedServerId, setCopiedServerId] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [openInMenuOpen, setOpenInMenuOpen] = useState(false);
  const [openInTargets, setOpenInTargets] = useState<OpenInAppTarget[] | null>(null);
  const [openInBusy, setOpenInBusy] = useState<string | null>(null);
  const openInRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openInMenuOpen) return;
    if (openInTargets === null) {
      void api
        .listOpenInTargets()
        .then((res) => setOpenInTargets(res.targets ?? []))
        .catch(() => setOpenInTargets([]));
    }
    const onPointerDown = (e: MouseEvent) => {
      if (openInRef.current && !openInRef.current.contains(e.target as Node)) {
        setOpenInMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenInMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openInMenuOpen, openInTargets]);

  React.useEffect(() => {
    setShowAllSpecs(false);
    setExpandedPwRunId(null);
    setPwError(null);
    setStartingPw(false);
    setStoppingServerId(null);
    setOpeningServerId(null);
    setCopiedServerId(null);
    setServerError(null);
  }, [project.id]);

  const threadStats = useMemo(() => {
    let userTurns = 0;
    let totalTokens = 0;
    let toolRuns = 0;
    const consultedSlugs = new Set<string>();
    let latestAssistant: Message | null = null;
    let latestAssistantWithText: Message | null = null;

    for (const m of messages) {
      if (m.role === "user") {
        userTurns++;
      } else if (m.role === "assistant") {
        if (m.content.trim() || (m.toolCalls?.length ?? 0) > 0) {
          latestAssistant = m;
        }
        if (m.content.trim()) {
          latestAssistantWithText = m;
        }
        totalTokens += m.usage?.totalTokens ?? 0;
        toolRuns += m.toolCalls?.length ?? 0;
        if (m.orchestration?.managerSlug) consultedSlugs.add(m.orchestration.managerSlug);
        for (const c of m.consultations ?? []) {
          if (c.slug) consultedSlugs.add(c.slug);
        }
      }
    }

    return {
      userTurns,
      totalTokens,
      toolRuns,
      consultedSlugs,
      latestAssistant,
      latestAssistantWithText,
    };
  }, [messages]);

  const evidence = useMemo(() => threadEvidence(messages), [messages]);
  const dismissalKey = evidence ? "bldy_followup_dismissed:" + evidence.id : null;
  const [dismissed, setDismissed] = useState<string | null>(null);
  const hideFollowup = useMemo(() => {
    if (!dismissalKey) return false;
    if (dismissalKey === dismissed) return true;
    try { return localStorage.getItem(dismissalKey) === "1"; } catch { return false; }
  }, [dismissalKey, dismissed]);
  const latestVisualSnapshot = useMemo(() => {
    const inspectMessage = (msg: Message | null) => {
      if (!msg) return null;
      if (msg.content.trim()) {
        const extracted = extractVisualBriefs(msg.content, msg.status === "streaming");
        const firstBrief = extracted.segments.find((s) => s.type === "visual");
        if (firstBrief && firstBrief.type === "visual") {
          return {
            kind: "brief" as const,
            brief: firstBrief.brief,
          };
        }
        const cleanedForSummary = extracted.segments
          .filter((s) => s.type === "markdown")
          .map((s) => (s.type === "markdown" ? s.content : ""))
          .join("\n");
        const qExtracted = extractQuestionForms(
          cleanedForSummary || msg.content,
          msg.toolCalls,
          msg.status === "streaming"
        );
        const excerpt = summarizePlainText(qExtracted.cleanedContent, 190, msg.status === "streaming");
        if (excerpt) {
          return {
            kind: "text" as const,
            excerpt,
          };
        }
        const forumMatch = msg.content.match(/```bldy-forum\s*\r?\n([\s\S]*?)```/i);
        if (forumMatch) {
          try {
            const parsed = JSON.parse(forumMatch[1].trim()) as {
              title?: string;
              consensus?: { summary?: string } | null;
            };
            const forumSummary = parsed.consensus?.summary?.trim() || parsed.title?.trim();
            if (forumSummary) {
              return {
                kind: "text" as const,
                excerpt: `Team Forum: ${forumSummary.slice(0, 180)}`,
              };
            }
          } catch {
            // ignore malformed forum JSON
          }
        }
        if (qExtracted.forms.length > 0) {
          const firstForm = qExtracted.forms[0];
          return {
            kind: "text" as const,
            excerpt: `Waiting for input: ${firstForm.title} (${firstForm.questions.length} ${firstForm.questions.length === 1 ? "question" : "questions"}).`,
          };
        }
      }
      if ((msg.toolCalls?.length ?? 0) > 0) {
        const recentTools = (msg.toolCalls ?? [])
          .slice(-3)
          .reverse()
          .map((tc) => ({
            id: tc.toolCallId,
            title: tc.title || tc.kind || "Tool step",
            status: tc.status,
          }));
        return {
          kind: "activity" as const,
          recentTools,
        };
      }
      return null;
    };

    const primary = inspectMessage(threadStats.latestAssistant);
    if (primary) return primary;
    if (
      threadStats.latestAssistantWithText &&
      threadStats.latestAssistantWithText.id !== threadStats.latestAssistant?.id
    ) {
      return inspectMessage(threadStats.latestAssistantWithText);
    }
    return null;
  }, [threadStats.latestAssistant, threadStats.latestAssistantWithText]);

  // Strictly scope outputs in Summary to files generated inside THIS chat (never leak outputs from other threads)
  const threadFiles = useMemo(
    () => (thread ? generatedFiles.filter((f) => f.threadId === thread.id) : []),
    [generatedFiles, thread]
  );
  const previewImages = useMemo(
    () => threadFiles.filter((f) => f.kind === "image" && f.previewUrl).slice(0, 3),
    [threadFiles]
  );

  const latestVideo = useMemo(
    () => threadFiles.find((f) => f.kind === "video" && f.previewUrl) ?? null,
    [threadFiles]
  );

  const pwRuns = useMemo(
    () =>
      terminalEntries
        .filter((e) => /\b(?:playwright|test:e2e|e2e)\b/i.test(e.command))
        .slice(-3)
        .reverse(),
    [terminalEntries]
  );
  const activePwRun = pwRuns.find((r) => r.running) ?? null;
  const specFiles = pwStatus?.testFiles ?? [];
  const hasPlaywrightContent = specFiles.length > 0 || pwRuns.length > 0;

  const quotePosixArg = (val: string): string => `'${val.replace(/'/g, "'\\''")}'`;

  const buildPlaywrightCmd = (extraArgs = ""): string => {
    const pm = pwStatus?.packageManager ?? "npm";
    const base =
      pm === "pnpm"
        ? "pnpm exec playwright"
        : pm === "yarn"
          ? "yarn playwright"
          : pm === "bun"
            ? "bunx playwright"
            : "npx playwright";
    const full = `${base} ${extraArgs}`.trim();
    if (pwStatus?.configDir) {
      return `cd ${quotePosixArg(pwStatus.configDir)} && ${full}`;
    }
    return full;
  };

  const runPlaywrightCmd = async (extraArgs: string) => {
    if (startingPw || activePwRun) return;
    setStartingPw(true);
    setPwError(null);
    const cmd = buildPlaywrightCmd(extraArgs);
    try {
      const { runId } = await api.runTerminalCommand(project.id, cmd);
      onStartTerminalRun?.(runId, cmd);
    } catch (err) {
      setPwError(err instanceof Error ? err.message : String(err));
    } finally {
      setStartingPw(false);
    }
  };

  const projectFolders =
    project.folders && project.folders.length > 0 ? project.folders : [project.path];

  const statusTone =
    pendingPermissionsCount > 0
      ? "warning"
      : thread?.isRunning
        ? "running"
        : "idle";

  return (
    <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border)]">
      {/* Thread overview */}
      <section className="px-4 py-3.5 space-y-1.5">
        <h3 className="text-[15px] font-semibold text-[var(--ink)] leading-snug line-clamp-2 break-words">
          {thread?.title || project.name}
        </h3>
        <div className="flex items-center gap-2 text-[12px]">
          {statusTone === "running" ? (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--accent-ink)] shrink-0">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Running</span>
            </span>
          ) : statusTone === "warning" ? (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--warning)] shrink-0">
              <AlertTriangle className="w-3 h-3" />
              <span>Needs approval</span>
            </span>
          ) : (
            <span className="font-medium text-[var(--ink-secondary)] shrink-0">Idle</span>
          )}
          {thread?.isRunning && livePhase ? (
            <span title={livePhase} className="truncate text-[var(--ink-secondary)]">{livePhase}</span>
          ) : providerIssue && (
            <span className="break-words min-w-0 text-[var(--warning)]">{providerIssue}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] text-[var(--ink-muted)]">
          <span className="truncate text-[var(--ink-secondary)]" title={[providerLabel, modelLabel].filter(Boolean).join(" · ")}>
            {modelLabel || providerLabel}
          </span>
          <span className="tabular-nums">
            {messages[0]?.historyBefore ? "Loaded · " : ""}{threadStats.userTurns} {threadStats.userTurns === 1 ? "turn" : "turns"}
            {threadStats.totalTokens > 0 ? ` · ${formatTokensCompact(threadStats.totalTokens)} tokens` : ""}
          </span>
        </div>

        {evidence && dismissalKey && !hideFollowup && (evidence.question || evidence.failure) && (
          <div className="rounded-lg bg-[var(--bg-subtle)] p-3 text-[12px] text-[var(--ink-secondary)] space-y-2 break-words">
            <strong className="text-[var(--ink)]">This thread · Follow-up</strong>
            {evidence.question && <p>{evidence.question}</p>}
            {evidence.failure && <p>Failure reported · {evidence.failure}</p>}
            <div className="flex flex-wrap gap-3 text-[var(--accent-ink)]">
              <button type="button" onClick={() => onOpenMessage?.(evidence.id)}>View source</button>
              <button type="button" onClick={() => onDraftFollowup?.(
                `Please follow up on this point from the last reply and show how you verified it. “${evidence.claim}”`
              )}>Draft follow-up</button>
              <button type="button" aria-label="Dismiss this follow-up" className="ml-auto text-[var(--ink-muted)] hover:underline"
                onClick={() => {
                  setDismissed(dismissalKey);
                  try { localStorage.setItem(dismissalKey, "1"); } catch { /* Keep hidden in this session. */ }
                }}>Dismiss</button>
            </div>
          </div>
        )}
        <div className="flex items-center gap-x-4 gap-y-1 pt-0.5 text-[11.5px] text-[var(--ink-muted)] flex-wrap">
          <button
            type="button"
            onClick={() => onJumpTab("files")}
            title="Files touched or generated in this thread (click for full project Files tab)"
            className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <span>Thread files</span>
            <span className="tabular-nums font-medium text-[var(--ink-secondary)]">
              {threadFiles.length}
            </span>
          </button>
          {hasPlaywrightContent && (
            <span className="inline-flex items-center gap-1">
              <span>Specs</span>
              <span
                className={`tabular-nums font-medium ${
                  activePwRun
                    ? "text-[var(--accent-ink)]"
                    : pwRuns[0] && !pwRuns[0].running && pwRuns[0].exitCode !== 0
                      ? "text-[var(--danger)]"
                      : "text-[var(--ink-secondary)]"
                }`}
              >
                {activePwRun ? "Running" : specFiles.length}
              </span>
            </span>
          )}
          <button
            type="button"
            onClick={() => onJumpTab("changes")}
            className="inline-flex items-center gap-1 hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <span>Git</span>
            <span className="tabular-nums font-medium text-[var(--ink-secondary)]">
              {!isGitRepo ? "None" : changesCount > 0 ? `${changesCount}` : "Clean"}
            </span>
          </button>
        </div>
      </section>

      {/* Latest thread activity */}
      <section className="px-4 py-3.5 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold text-[var(--ink)]">
            {latestVisualSnapshot?.kind === "brief" ? "Thread plan" : latestVisualSnapshot?.kind === "activity" ? "Recent activity" : "Latest reply"}
          </span>
          {threadStats.toolRuns > 0 && (
            <span className="text-[11px] tabular-nums text-[var(--ink-muted)]">
              {threadStats.toolRuns} {threadStats.toolRuns === 1 ? "step" : "steps"}
            </span>
          )}
        </div>

        {latestVisualSnapshot?.kind === "brief" ? (
          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12.5px] font-medium text-[var(--ink)] truncate">
                {latestVisualSnapshot.brief.title}
              </span>
              {latestVisualSnapshot.brief.metrics.length > 0 && (
                <span className="text-[11px] tabular-nums text-[var(--ink-muted)] shrink-0">
                  {latestVisualSnapshot.brief.metrics
                    .slice(0, 3)
                    .map((m) => `${m.label} ${m.value.replace(/\s*items?$/i, "")}`)
                    .join(" · ")}
                </span>
              )}
            </div>
            {latestVisualSnapshot.brief.flow.length > 0 && (
              <div className="space-y-2">
                {latestVisualSnapshot.brief.flow.slice(0, 3).map((step, idx) => (
                  <div
                    key={step.id}
                    className="flex items-baseline gap-2 text-[12px] leading-relaxed"
                  >
                    <span className="text-[10.5px] font-mono text-[var(--accent-ink)] shrink-0">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="text-[var(--ink)] font-medium">{step.label}</span>
                      {step.detail && (
                        <span className="text-[var(--ink-muted)]"> · {step.detail}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : latestVisualSnapshot?.kind === "text" ? (
          <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed line-clamp-3">
            {latestVisualSnapshot.excerpt}
          </p>
        ) : latestVisualSnapshot?.kind === "activity" ? (
          <div className="space-y-1.5">
            {latestVisualSnapshot.recentTools.map((tool) => (
              <div
                key={tool.id}
                className="flex items-center gap-2 text-[12px] text-[var(--ink-secondary)] min-w-0"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    tool.status === "in_progress" || tool.status === "pending"
                      ? "bg-[var(--accent)] animate-pulse"
                      : tool.status === "failed"
                        ? "bg-[var(--danger)]"
                        : "bg-[var(--success)]"
                  }`}
                />
                <span className="truncate font-mono text-[11.5px]">{tool.title}</span>
              </div>
            ))}
          </div>
        ) : threadStats.userTurns > 0 ? (
          <p className="text-[12px] text-[var(--ink-muted)] leading-relaxed">
            {thread?.isRunning
              ? "Waiting for the first reply…"
              : "No summary text recorded for this turn yet."}
          </p>
        ) : (
          <p className="text-[12px] text-[var(--ink-muted)] leading-relaxed">
            Send a prompt in Chat to start working with your {experts.length}-expert team.
          </p>
        )}
      </section>

      {/* Running servers */}
      {runningServers.length > 0 && (
        <section className="px-4 py-3.5 space-y-1.5" aria-label="Running servers">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] shrink-0" />
              <span className="text-[12px] font-semibold text-[var(--ink)]">
                {runningServers.length === 1 ? "Running server" : `Running servers (${runningServers.length})`}
              </span>
            </div>
            {onRefreshRunningServers && (
              <button
                type="button"
                disabled={refreshingServers}
                onClick={onRefreshRunningServers}
                title="Refresh running servers"
                aria-label="Refresh running servers"
                className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3 h-3 ${refreshingServers ? "animate-spin" : ""}`} />
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            {runningServers.map((srv) => {
              const isStopping = stoppingServerId === srv.id;
              const isOpening = openingServerId === srv.id;
              const isCopied = copiedServerId === srv.id;
              return (
                <div
                  key={srv.id}
                  className="flex items-center justify-between gap-2 min-w-0 py-0.5"
                >
                  <button
                    type="button"
                    title={`${srv.url} (click to copy)\n${srv.command}`}
                    onClick={async () => {
                      await safeCopyText(srv.url);
                      setCopiedServerId(srv.id);
                      setTimeout(
                        () => setCopiedServerId((cur) => (cur === srv.id ? null : cur)),
                        1400
                      );
                    }}
                    className="flex items-center gap-1.5 min-w-0 text-left group cursor-pointer"
                  >
                    <span className="text-[12.5px] font-medium text-[var(--ink)] truncate">
                      {srv.name}
                    </span>
                    <span className="text-[11.5px] font-mono text-[var(--ink-muted)] group-hover:text-[var(--ink-secondary)] shrink-0 transition-colors">
                      :{srv.port}
                    </span>
                    {isCopied && <Check className="w-3 h-3 text-[var(--success)] shrink-0" />}
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {srv.isWebApp && onOpenServerInChrome && (
                      <button
                        type="button"
                        disabled={isOpening || isStopping}
                        title={`Open ${srv.url} in Google Chrome`}
                        onClick={async () => {
                          setOpeningServerId(srv.id);
                          setServerError(null);
                          try {
                            await onOpenServerInChrome(srv.url);
                          } catch (err) {
                            setServerError(
                              err instanceof Error ? err.message : "Could not open in Chrome."
                            );
                          } finally {
                            setOpeningServerId((cur) => (cur === srv.id ? null : cur));
                          }
                        }}
                        className="inline-flex items-center gap-1 h-6 px-2 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {isOpening ? (
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                        ) : (
                          <Globe className="w-2.5 h-2.5" />
                        )}
                        <span>Chrome</span>
                      </button>
                    )}

                    {onStopRunningServer && (
                      <button
                        type="button"
                        disabled={isStopping}
                        aria-label={`Stop ${srv.name} on port ${srv.port}`}
                        title={`Stop ${srv.name} (PID ${srv.pid})`}
                        onClick={async () => {
                          setStoppingServerId(srv.id);
                          setServerError(null);
                          try {
                            await onStopRunningServer(srv);
                          } catch (err) {
                            setServerError(
                              err instanceof Error ? err.message : "Could not stop server."
                            );
                          } finally {
                            setStoppingServerId((cur) => (cur === srv.id ? null : cur));
                          }
                        }}
                        className="inline-flex items-center gap-1 h-6 px-2 rounded-md hover:bg-[var(--danger-soft)] text-[var(--ink-secondary)] hover:text-[var(--danger)] text-[11px] font-medium cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {isStopping ? (
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                        ) : (
                          <Square className="w-2.5 h-2.5 fill-current" />
                        )}
                        <span>Stop</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {serverError && (
            <div className="text-[11px] text-[var(--danger)] leading-snug">{serverError}</div>
          )}
        </section>
      )}

      {/* Project handoff */}
      <section className="px-4 py-3.5 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold text-[var(--ink)]">Project handoff</span>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={handoffSyncing}
              onClick={onSyncHandoff}
              title="Sync .bldy/HANDOFF.md now"
              aria-label="Sync handoff file"
              className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${handoffSyncing ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={async () => {
                await safeCopyText(handoff?.content || handoff?.filePath || ".bldy/HANDOFF.md");
                setCopiedHandoff(true);
                setTimeout(() => setCopiedHandoff(false), 1400);
              }}
              title="Copy handoff markdown"
              aria-label="Copy handoff markdown"
              className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
            >
              {copiedHandoff ? (
                <Check className="w-3 h-3 text-[var(--success)]" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
          <span className="truncate">
            {handoff?.lastModel ? (
              <>
                Last: <span className="text-[var(--ink-secondary)]">{handoff.lastModel}</span>
              </>
            ) : (
              "Auto-synced across models"
            )}
          </span>
          {handoff && (
            <span className="tabular-nums shrink-0">
              {handoff.doneCount} done · {handoff.nextStepsCount} next
            </span>
          )}
        </div>

        <div className="flex items-center gap-x-4 gap-y-1 pt-1 text-[11.5px] font-medium flex-wrap">
          <button
            type="button"
            onClick={onOpenHandoffModal}
            title={handoff?.filePath ?? ".bldy/HANDOFF.md"}
            className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <FileText className="w-3 h-3" />
            <span>View or edit</span>
          </button>
          <button
            type="button"
            onClick={onStartHandoverThread}
            title="Start a new thread pre-loaded with .bldy/HANDOFF.md to hand over to another model"
            className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline cursor-pointer"
          >
            <ArrowRightLeft className="w-3 h-3" />
            <span>Hand over</span>
          </button>
          {onOpenRulesModal && (
            <button
              type="button"
              onClick={onOpenRulesModal}
              title="Edit AGENTS.md, CLAUDE.md, or global ~/.bldy/AGENTS.md project instructions"
              className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors ml-auto"
            >
              <BookOpen className="w-3 h-3" />
              <span>Rules</span>
            </button>
          )}
        </div>
      </section>

      {/* 4. Chat outputs (only shown when this specific chat generated images or videos) */}
      {(previewImages.length > 0 || latestVideo) && (
        <section className="px-4 py-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--ink)]">
              Chat outputs
            </span>
            <button
              type="button"
              onClick={() => onJumpTab("files")}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent-ink)] hover:underline cursor-pointer"
            >
              <span>All {threadFiles.length}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {previewImages.length > 0 && (
            <div
              className={`grid gap-2.5 ${
                previewImages.length === 1
                  ? "grid-cols-1"
                  : previewImages.length === 2
                    ? "grid-cols-2"
                    : "grid-cols-3"
              }`}
            >
              {previewImages.map((img) => {
                const mediaGallery: LightboxMediaItem[] = threadFiles
                  .filter((f) => (f.kind === "image" || f.kind === "video") && Boolean(f.previewUrl))
                  .map((f) => ({
                    src: f.previewUrl!,
                    name: f.uatTitle || f.name,
                    kind: f.kind === "video" ? "video" : "image",
                    downloadUrl: f.downloadUrl ?? undefined,
                    localPath: f.localPath ?? undefined,
                  }));
                return (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() =>
                      onOpenImageLightbox({
                        src: img.previewUrl!,
                        name: img.name,
                        kind: "image",
                        downloadUrl: img.downloadUrl ?? undefined,
                        localPath: img.localPath ?? undefined,
                        gallery: mediaGallery.length > 1 ? mediaGallery : undefined,
                      })
                    }
                    title={img.name}
                    className="group relative aspect-[4/3] rounded-lg overflow-hidden bg-[var(--bg-surface)] cursor-zoom-in block"
                  >
                    <img
                      src={img.previewUrl!}
                      alt={img.name}
                      loading="lazy"
                      className="w-full h-full object-cover block group-hover:scale-[1.03] transition-transform duration-200"
                    />
                    <span className="absolute top-1 right-1 w-4 h-4 rounded bg-black/60 text-white inline-flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <Maximize2 className="w-2.5 h-2.5" />
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {latestVideo && (
            <button
              type="button"
              onClick={() => {
                if (latestVideo.previewUrl) {
                  const mediaGallery: LightboxMediaItem[] = threadFiles
                    .filter((f) => (f.kind === "image" || f.kind === "video") && Boolean(f.previewUrl))
                    .map((f) => ({
                      src: f.previewUrl!,
                      name: f.uatTitle || f.name,
                      kind: f.kind === "video" ? "video" : "image",
                      downloadUrl: f.downloadUrl ?? undefined,
                      localPath: f.localPath ?? undefined,
                    }));
                  onOpenImageLightbox({
                    src: latestVideo.previewUrl,
                    name: latestVideo.uatTitle || latestVideo.name,
                    kind: "video",
                    downloadUrl: latestVideo.downloadUrl ?? undefined,
                    localPath: latestVideo.localPath ?? undefined,
                    gallery: mediaGallery.length > 1 ? mediaGallery : undefined,
                  });
                } else {
                  onJumpTab("files");
                }
              }}
              className="w-[calc(100%+1rem)] -mx-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-subtle-hover)] flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Film className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
                <span className="text-[12px] text-[var(--ink-secondary)] truncate">
                  {latestVideo.name}
                </span>
              </div>
              <span className="text-[11.5px] font-medium text-[var(--accent-ink)] shrink-0">
                Watch
              </span>
            </button>
          )}
        </section>
      )}

      {/* 4b. Playwright Specs & Runs (only rendered when specs or test runs exist) */}
      {hasPlaywrightContent && (
        <section className="px-4 py-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[12px] font-semibold text-[var(--ink)]">
                Playwright
              </span>
              {specFiles.length > 0 && (
                <span className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                  {specFiles.length} {specFiles.length === 1 ? "spec" : "specs"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[11px]">
              {activePwRun ? (
                <button
                  type="button"
                  onClick={() => void api.stopTerminalRun(activePwRun.runId).catch(() => undefined)}
                  className="inline-flex items-center gap-1 text-[var(--danger)] hover:underline cursor-pointer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                specFiles.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => void runPlaywrightCmd("test")}
                      className="inline-flex items-center gap-1 font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                    >
                      <Play className="w-2.5 h-2.5" />
                      <span>Run all</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void runPlaywrightCmd("show-report")}
                      className="text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                    >
                      Report
                    </button>
                  </>
                )
              )}
            </div>
          </div>

          {pwError && (
            <div className="text-[11px] text-[var(--danger)] leading-snug">{pwError}</div>
          )}

          {specFiles.length > 0 && (
            <div className="space-y-0.5">
              {(showAllSpecs ? specFiles : specFiles.slice(0, 5)).map((file) => {
                const targetArg =
                  pwStatus?.configDir && file.startsWith(`${pwStatus.configDir}/`)
                    ? file.slice(pwStatus.configDir.length + 1)
                    : file;
                return (
                  <div
                    key={file}
                    className="-mx-1.5 px-1.5 py-1 rounded-md hover:bg-[var(--bg-subtle-hover)] flex items-center justify-between gap-2 group transition-colors"
                  >
                    <span
                      title={file}
                      className="text-[11px] font-mono text-[var(--ink-secondary)] group-hover:text-[var(--ink)] truncate"
                    >
                      {file}
                    </span>
                    <div className="flex items-center gap-1 shrink-0 opacity-75 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        disabled={startingPw || Boolean(activePwRun)}
                        title={`Run ${file}`}
                        onClick={() => void runPlaywrightCmd(`test ${quotePosixArg(targetArg)}`)}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-40 transition-colors"
                      >
                        <Play className="w-2.5 h-2.5" />
                        <span>Run</span>
                      </button>
                      <button
                        type="button"
                        disabled={startingPw || Boolean(activePwRun)}
                        title={`Run ${file} headed`}
                        onClick={() =>
                          void runPlaywrightCmd(`test ${quotePosixArg(targetArg)} --headed`)
                        }
                        className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-40 transition-colors"
                      >
                        <Eye className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
              {specFiles.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllSpecs((v) => !v)}
                  className="pt-0.5 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  {showAllSpecs ? "Show fewer" : `+${specFiles.length - 5} more specs`}
                </button>
              )}
            </div>
          )}

          {pwRuns.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-[var(--border)]/70">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium text-[var(--ink-muted)]">
                  Recent runs
                </span>
                {onOpenTerminalTab && (
                  <button
                    type="button"
                    onClick={onOpenTerminalTab}
                    className="text-[10.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    Terminal
                  </button>
                )}
              </div>
              {pwRuns.map((run) => {
                const isOpen = expandedPwRunId === run.runId;
                return (
                  <div key={run.runId} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPwRunId((cur) => (cur === run.runId ? null : run.runId))
                        }
                        className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer group"
                      >
                        {run.running ? (
                          <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-ink)] shrink-0" />
                        ) : (
                          <span
                            className={`text-[10px] font-mono font-semibold shrink-0 ${
                              run.exitCode === 0
                                ? "text-[var(--success)]"
                                : "text-[var(--danger)]"
                            }`}
                          >
                            {run.exitCode === 0 ? "PASS" : "FAIL"}
                          </span>
                        )}
                        <span className="text-[11px] font-mono text-[var(--ink-secondary)] group-hover:text-[var(--ink)] truncate">
                          {run.command}
                        </span>
                      </button>
                      {!run.running && run.exitCode !== 0 && onSendOutputToChat && (
                        <button
                          type="button"
                          onClick={() => {
                            const snippet = run.output.trim().slice(-2500);
                            onSendOutputToChat(
                              `Playwright run \`${run.command}\` failed (exit ${run.exitCode ?? 1}):\n\`\`\`\n${snippet || "(no output)"}\n\`\`\`\nDiagnose and fix these test failures.`
                            );
                          }}
                          className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer shrink-0"
                        >
                          <Send className="w-2.5 h-2.5" />
                          <span>Fix</span>
                        </button>
                      )}
                    </div>
                    {isOpen && run.output && (
                      <pre className="m-0 p-2 max-h-36 overflow-auto rounded-md bg-[var(--bg-app)] font-mono text-[10.5px] leading-snug text-[var(--ink-secondary)] whitespace-pre-wrap break-words">
                        {run.output.slice(-2000)}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Team */}
      <section className="px-4 py-3.5">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-expanded={teamExpanded}
              onClick={() => setTeamExpanded((open) => !open)}
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink)] cursor-pointer"
            >
              Team <span className="font-normal text-[var(--ink-muted)]">{experts.length}</span>
              <ChevronDown className={`size-3 text-[var(--ink-muted)] ${teamExpanded ? "rotate-180" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onOpenExpertsModal}
              className="text-[11.5px] font-medium text-[var(--accent-ink)] hover:underline cursor-pointer"
            >
              Manage
            </button>
          </div>

          <div className={teamExpanded ? "grid grid-cols-2 gap-x-3 gap-y-1" : "flex flex-wrap gap-1"}>
            {experts.map((ex) => {
              const consulted = threadStats.consultedSlugs.has(ex.slug);
              return (
                <button
                  key={ex.slug}
                  type="button"
                  onClick={onOpenExpertsModal}
                  aria-label={`${ex.name}${consulted ? " · Consulted on this thread" : ""}`}
                  title={`${ex.name} (@${ex.slug})${consulted ? " · Consulted on this thread" : ""}`}
                  className={`inline-flex min-w-0 items-center gap-1.5 p-0.5 rounded-md hover:bg-[var(--bg-subtle-hover)] text-[12px] cursor-pointer transition-colors ${
                    consulted
                      ? "text-[var(--ink)] font-medium"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                  }`}
                >
                  <ExpertCharacter
                    slug={ex.slug}
                    color={ex.color}
                    avatar={ex.avatar}
                    category={ex.category}
                    role={ex.role}
                    size={teamExpanded ? 18 : 22}
                    mood={thread?.isRunning && consulted ? "working" : "idle"}
                  />
                  {teamExpanded && <span className="truncate">{ex.name.split(/[&,]/)[0].trim()}</span>}
                </button>
              );
            })}
          </div>
        </div>

      </section>

      <section className="px-4 py-3.5">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 pb-0.5">
            <span className="text-[12px] font-semibold text-[var(--ink)]">
              Workspace
            </span>
            <div ref={openInRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={openInMenuOpen}
                onClick={() => setOpenInMenuOpen((o) => !o)}
                title={`Open ${activeWorktreePath ? "worktree" : "project"} in local IDE, terminal, or Finder`}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
              >
                <ExternalLink className="w-2.5 h-2.5" />
                <span>Open in</span>
                <ChevronDown className="w-2.5 h-2.5 opacity-65" />
              </button>
              {openInMenuOpen && (
                <div
                  role="menu"
                  aria-label="Open workspace in application"
                  className="studio-popover absolute right-0 bottom-full mb-1.5 z-40 w-[184px] rounded-xl p-1 space-y-0.5"
                >
                  {openInTargets === null ? (
                    <div className="px-2.5 py-2 text-[11px] text-[var(--ink-muted)] flex items-center gap-1.5">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Detecting apps...</span>
                    </div>
                  ) : openInTargets.length === 0 ? (
                    <div className="px-2.5 py-2 text-[11px] text-[var(--ink-muted)]">
                      No local apps detected
                    </div>
                  ) : (
                    openInTargets.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        role="menuitem"
                        disabled={openInBusy === target.id}
                        onClick={() => {
                          setOpenInBusy(target.id);
                          void api
                            .openProjectInApp(
                              project.id,
                              target.id,
                              activeWorktreePath ?? undefined
                            )
                            .catch(() => undefined)
                            .finally(() => {
                              setOpenInBusy(null);
                              setOpenInMenuOpen(false);
                            });
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50"
                      >
                        <span className="truncate">{target.name}</span>
                        <span className="text-[10px] font-mono text-[var(--ink-muted)] uppercase shrink-0">
                          {target.kind}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
          {projectFolders.map((folder) => {
            const parts = folder.split("/").filter(Boolean);
            const short = parts.slice(-2).join("/") || folder;
            return (
              <button
                key={folder}
                type="button"
                title={`Copy path: ${folder}`}
                onClick={() => {
                  void safeCopyText(folder).then((ok) => {
                    if (ok) {
                      setCopiedFolder(folder);
                      setTimeout(() => setCopiedFolder((cur) => (cur === folder ? null : cur)), 1300);
                    }
                  });
                }}
                className="w-[calc(100%+1rem)] -mx-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-subtle-hover)] flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Folder className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                  <span className="text-[11.5px] font-mono text-[var(--ink-secondary)] truncate">
                    {short}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isGitRepo && gitBranch && folder === projectFolders[0] && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-[var(--ink-muted)]">
                      <GitBranch className="w-2.5 h-2.5" />
                      <span className="max-w-[80px] truncate">{gitBranch}</span>
                    </span>
                  )}
                  {copiedFolder === folder ? (
                    <Check className="w-3 h-3 text-[var(--success)]" />
                  ) : (
                    <Copy className="w-3 h-3 text-[var(--ink-muted)] opacity-70" />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
