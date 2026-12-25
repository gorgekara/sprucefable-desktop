import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  FileSpreadsheet,
  FlaskConical,
  Loader2,
  Play,
  RotateCw,
  Send,
  Square,
  Terminal,
  Trash2,
  Video,
  X,
} from "lucide-react";
import type {
  PlaywrightProjectStatus,
  Project,
  ProjectScriptItem,
  TerminalRunEvent,
  TerminalRunSnapshot,
} from "@shared/types";
import { api } from "../lib/api";
import { safeCopyText } from "../lib/markdown";
import { CustomSelect } from "./CustomSelect";

export interface TerminalOutputChunk {
  stream: "stdout" | "stderr";
  text: string;
}

export interface TerminalEntry {
  runId: string;
  command: string;
  output: string;
  outputTick?: number;
  chunks?: TerminalOutputChunk[];
  running: boolean;
  exitCode: number | null;
  signal?: string | null;
}

interface TerminalPanelProps {
  open: boolean;
  embedded?: boolean;
  project: Project | null;
  activeWorktreePath?: string | null;
  activeWorktreeBranch?: string | null;
  entries: TerminalEntry[];
  onClose: () => void;
  onStartRun: (runId: string, command: string) => void;
  onClear: () => void;
  onSendOutputToChat: (text: string) => void;
  onPromptCreatePlaywright: () => void;
  onPromptRecordUat?: () => void;
}

export const TerminalPanel: React.FC<TerminalPanelProps> = ({
  open,
  embedded = false,
  project,
  activeWorktreePath = null,
  activeWorktreeBranch = null,
  entries,
  onClose,
  onStartRun,
  onClear,
  onSendOutputToChat,
  onPromptCreatePlaywright,
  onPromptRecordUat,
}) => {
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [pwStatus, setPwStatus] = useState<PlaywrightProjectStatus | null>(null);
  const [scripts, setScripts] = useState<ProjectScriptItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [copiedRunId, setCopiedRunId] = useState<string | null>(null);
  const [panelHeight, setPanelHeight] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem("bldy_terminal_height") ?? "220");
    return Number.isFinite(saved) ? Math.max(150, Math.min(480, saved)) : 220;
  });

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stickToBottomRef = useRef(true);
  const dragStartRef = useRef<{ y: number; h: number } | null>(null);

  const activeRun = [...entries].reverse().find((e) => e.running) ?? null;
  const lastEntry = entries[entries.length - 1] ?? null;

  const baseFolders =
    project?.folders && project.folders.length > 0
      ? project.folders
      : project?.path
        ? [project.path]
        : [];
  const projectFolders =
    activeWorktreePath && !baseFolders.includes(activeWorktreePath)
      ? [activeWorktreePath, ...baseFolders]
      : baseFolders;
  const activeFolder =
    selectedFolder && projectFolders.includes(selectedFolder)
      ? selectedFolder
      : (activeWorktreePath ?? projectFolders[0] ?? project?.path ?? "");

  useEffect(() => {
    if (!project) return;
    setSelectedFolder(activeWorktreePath ?? project.folders?.[0] ?? project.path ?? "");
    try {
      const raw = window.localStorage.getItem(`bldy_term_hist_${project.id}`);
      setHistory(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      setHistory([]);
    }
    setHistoryIdx(-1);
  }, [project?.id, activeWorktreePath]);

  useEffect(() => {
    if (!open || !project) return;
    let active = true;
    const folderArg = activeFolder || undefined;
    void api
      .getPlaywrightStatus(project.id, folderArg)
      .then((res) => {
        if (active) setPwStatus(res);
      })
      .catch(() => {
        if (active) setPwStatus(null);
      });
    void api
      .getProjectScripts(project.id, folderArg)
      .then((res) => {
        if (active) setScripts(res.scripts ?? []);
      })
      .catch(() => {
        if (active) setScripts([]);
      });
    setTimeout(() => inputRef.current?.focus(), 40);
    return () => {
      active = false;
    };
  }, [open, project?.id, activeFolder]);

  useEffect(() => {
    if (stickToBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries.length, lastEntry?.outputTick, lastEntry?.output.length]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragStartRef.current) return;
      const delta = dragStartRef.current.y - e.clientY;
      const next = Math.max(
        150,
        Math.min(Math.round(window.innerHeight * 0.55), dragStartRef.current.h + delta)
      );
      setPanelHeight(next);
    };
    const onUp = () => {
      if (!dragStartRef.current) return;
      dragStartRef.current = null;
      window.localStorage.setItem("bldy_terminal_height", String(panelHeight));
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [panelHeight]);

  if (!open || !project) return null;

  const execute = async (cmdText: string) => {
    const clean = cmdText.trim();
    if (!clean) return;
    setError(null);
    setCommand("");
    setHistory((prev) => {
      const next = [clean, ...prev.filter((c) => c !== clean)].slice(0, 40);
      try {
        window.localStorage.setItem(`bldy_term_hist_${project.id}`, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
    setHistoryIdx(-1);
    stickToBottomRef.current = true;
    try {
      const { runId } = await api.runTerminalCommand(
        project.id,
        clean,
        activeFolder || undefined
      );
      onStartRun(runId, clean);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStopRun = async (runId: string) => {
    await api.stopTerminalRun(runId).catch(() => undefined);
  };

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
      return `cd ${JSON.stringify(pwStatus.configDir)} && ${full}`;
    }
    return full;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey && e.key.toLowerCase() === "c" && activeRun && !command) {
      e.preventDefault();
      void handleStopRun(activeRun.runId);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      void execute(command);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (history.length === 0) return;
      const next = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(next);
      setCommand(history[next] ?? "");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCommand("");
      } else {
        const next = historyIdx - 1;
        setHistoryIdx(next);
        setCommand(history[next] ?? "");
      }
    }
  };

  const handleCopyOutput = async (entry: TerminalEntry) => {
    const ok = await safeCopyText(entry.output || entry.command);
    if (ok) {
      setCopiedRunId(entry.runId);
      setTimeout(() => setCopiedRunId((prev) => (prev === entry.runId ? null : prev)), 1500);
    }
  };

  const hasPlaywright = Boolean(
    pwStatus && (pwStatus.hasConfig || pwStatus.hasDependency || pwStatus.testFiles.length > 0)
  );

  return (
    <section
      aria-label="Project terminal"
      style={embedded ? undefined : { height: `${panelHeight}px` }}
      className={
        embedded
          ? "flex-1 min-h-0 flex flex-col bg-[var(--bg-sidebar)] relative overflow-hidden"
          : "max-h-[45vh] shrink-0 border-t border-[var(--border)] bg-[var(--bg-sidebar)] flex flex-col relative"
      }
    >
      {/* Top resize drag handle (standalone bottom drawer only) */}
      {!embedded && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal height"
          onMouseDown={(e) => {
            e.preventDefault();
            dragStartRef.current = { y: e.clientY, h: panelHeight };
          }}
          className="h-1.5 w-full cursor-ns-resize hover:bg-[var(--accent)]/40 transition-colors shrink-0"
        />
      )}

      {/* Compact desktop terminal bar */}
      <div className="px-3 py-2 border-b border-[var(--border)] flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {!embedded && <Terminal className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />}
            {!embedded && <span className="text-[11.5px] font-medium text-[var(--ink)]">Terminal</span>}
            {projectFolders.length > 1 ? (
              <CustomSelect
                ariaLabel="Terminal working directory"
                placement={embedded ? "down" : "up"}
                value={activeFolder}
                options={projectFolders.map((folder) => {
                  if (activeWorktreePath && folder === activeWorktreePath) {
                    return {
                      value: folder,
                      label: activeWorktreeBranch
                        ? `Worktree (${activeWorktreeBranch})`
                        : "Worktree",
                      description: folder,
                    };
                  }
                  const parts = folder.split("/").filter(Boolean);
                  const label = parts[parts.length - 1] ?? folder;
                  return { value: folder, label, description: folder };
                })}
                onChange={(val) => setSelectedFolder(val)}
                minMenuWidth={260}
              />
            ) : (
              <span
                title={activeFolder || project.path}
                className="text-[11px] font-mono text-[var(--ink-muted)] truncate max-w-[220px]"
              >
                {activeFolder || project.path}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!embedded && (
              <>
                {hasPlaywright ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void execute(buildPlaywrightCmd("test"))}
                      title="Run Playwright test suite"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--accent-soft)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] text-[var(--accent-ink)] cursor-pointer transition-colors"
                    >
                      <Play className="w-3 h-3" />
                      <span>
                        Playwright
                        {pwStatus && pwStatus.testFiles.length > 0
                          ? ` (${pwStatus.testFiles.length})`
                          : ""}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void execute(buildPlaywrightCmd("test --headed"))}
                      title="Run Playwright tests in headed browser"
                      className="hidden sm:inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                    >
                      <Eye className="w-3 h-3" />
                      <span>Headed</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void execute(buildPlaywrightCmd("show-report"))}
                      title="Open Playwright HTML report"
                      className="hidden sm:inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                    >
                      <FileSpreadsheet className="w-3 h-3" />
                      <span>Report</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={onPromptCreatePlaywright}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                  >
                    <FlaskConical className="w-3 h-3 text-[var(--accent-ink)]" />
                    <span>Create Playwright tests</span>
                  </button>
                )}

                {onPromptRecordUat && (
                  <button
                    type="button"
                    onClick={onPromptRecordUat}
                    title="Ask QA to record a narrated UAT validation video"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--warning-soft)] hover:bg-[var(--warning)]/20 text-[var(--warning)] cursor-pointer transition-colors"
                  >
                    <Video className="w-3 h-3" />
                    <span>Record UAT</span>
                  </button>
                )}
              </>
            )}

            {lastEntry && !lastEntry.running && (
              <button
                type="button"
                onClick={() => {
                  const snippet = lastEntry.output.trim().slice(-2500);
                  onSendOutputToChat(
                    `Command \`${lastEntry.command}\` exited with code ${lastEntry.exitCode ?? 0}:\n\`\`\`\n${snippet || "(no output)"}\n\`\`\`\nHelp inspect or fix any issues.`
                  );
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                title="Send latest terminal output to chat"
              >
                <Send className="w-3 h-3" />
                <span>Send to chat</span>
              </button>
            )}

            {activeRun && (
              <button
                type="button"
                onClick={() => void handleStopRun(activeRun.runId)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--danger-solid)] text-white hover:opacity-90 cursor-pointer transition-opacity"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>Stop</span>
              </button>
            )}

            {entries.length > 0 && (
              <button
                type="button"
                aria-label="Clear terminal"
                title="Clear terminal"
                onClick={() => {
                  onClear();
                  void api.clearTerminalRuns(project.id).catch(() => undefined);
                }}
                className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

            {!embedded && (
              <button
                type="button"
                aria-label="Close terminal"
                title="Close terminal (Ctrl+`)"
                onClick={onClose}
                className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Clickable project scripts strip */}
        {scripts.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap">
            {scripts.slice(0, embedded ? 6 : 4).map((sc) => (
              <button
                key={sc.name}
                type="button"
                title={sc.runnerCommand}
                onClick={() => void execute(sc.runnerCommand)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
              >
                <Play className="w-2.5 h-2.5 text-[var(--accent-ink)]" />
                <span>{sc.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Output stream */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="flex-1 min-h-0 overflow-y-auto px-3 py-2 font-mono text-[11.5px] leading-snug bg-[var(--bg-app)] space-y-2.5"
      >
        {entries.length === 0 ? (
          <div className="text-[var(--ink-muted)] text-[11.5px]">
            Run any local shell command, build script, or Playwright test inside {project.name}.
          </div>
        ) : (
          entries.map((entry) => (
            <div key={entry.runId} className="group space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[var(--accent-ink)] shrink-0">$</span>
                  <span className="text-[var(--ink)] font-medium truncate">{entry.command}</span>
                  {entry.running ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-ink)] shrink-0" />
                  ) : (
                    <span
                      className={`text-[10px] px-1.5 py-0.25 rounded font-medium shrink-0 ${
                        entry.exitCode === 0
                          ? "bg-[var(--success-soft)] text-[var(--success)]"
                          : "bg-[var(--danger-soft)] text-[var(--danger)]"
                      }`}
                    >
                      {entry.signal
                        ? `killed (${entry.signal})`
                        : `exit ${entry.exitCode ?? 0}`}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                  {entry.running ? (
                    <button
                      type="button"
                      onClick={() => void handleStopRun(entry.runId)}
                      title="Stop this command"
                      className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--danger-soft)] text-[var(--danger)] hover:bg-[var(--danger-solid)] hover:text-white cursor-pointer"
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void execute(entry.command)}
                      title="Rerun command"
                      className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                    >
                      <RotateCw className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyOutput(entry)}
                    title="Copy output"
                    className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                  >
                    {copiedRunId === entry.runId ? (
                      <Check className="w-3 h-3 text-[var(--success)]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
              </div>

              {entry.chunks && entry.chunks.length > 0 ? (
                <pre className="m-0 pl-4 whitespace-pre-wrap break-words text-[var(--ink-secondary)]">
                  {entry.chunks.map((ch, idx) => (
                    <span
                      key={idx}
                      className={ch.stream === "stderr" ? "text-[var(--danger)]/90" : undefined}
                    >
                      {ch.text}
                    </span>
                  ))}
                </pre>
              ) : (
                entry.output && (
                  <pre className="m-0 pl-4 whitespace-pre-wrap break-words text-[var(--ink-secondary)]">
                    {entry.output}
                  </pre>
                )
              )}
            </div>
          ))
        )}
        {error && (
          <div role="alert" className="text-[var(--danger)] text-xs">
            {error}
          </div>
        )}
      </div>

      {/* Command input */}
      <div className="px-3 py-2 border-t border-[var(--border)] bg-[var(--bg-sidebar)] flex items-center gap-2 shrink-0">
        <span className="font-mono text-[12px] text-[var(--accent-ink)] shrink-0">$</span>
        <input
          ref={inputRef}
          type="text"
          aria-label="Terminal command input"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Run command (npm test, git status)... Ctrl+C stops"
          className="flex-1 min-w-0 bg-transparent font-mono text-[11.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] rounded-sm"
        />
        <button
          type="button"
          disabled={!command.trim()}
          onClick={() => void execute(command)}
          title="Run command (Enter)"
          className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] text-[var(--ink-secondary)] hover:text-[var(--ink)] disabled:opacity-35 cursor-pointer transition-colors shrink-0"
        >
          <Play className="w-3 h-3" />
        </button>
      </div>
    </section>
  );
};

function capTerminalEntries(entries: TerminalEntry[], limit = 20): TerminalEntry[] {
  if (entries.length <= limit) return entries;
  const result = [...entries];
  while (result.length > limit) {
    const completedIdx = result.findIndex((e) => !e.running);
    if (completedIdx !== -1) {
      result.splice(completedIdx, 1);
    } else {
      break;
    }
  }
  return result;
}

export function upsertTerminalRun(
  prev: TerminalEntry[],
  runId: string,
  command: string
): TerminalEntry[] {
  // Prevent ghost duplicate running entry if WS done event arrived before HTTP 202 returned
  if (prev.some((e) => e.runId === runId)) {
    return prev;
  }
  return capTerminalEntries([
    ...prev,
    {
      runId,
      command,
      output: "",
      chunks: [],
      running: true,
      exitCode: null,
      signal: null,
    },
  ]);
}

export function snapshotsToTerminalEntries(snapshots: TerminalRunSnapshot[]): TerminalEntry[] {
  return snapshots.map((s) => ({
    runId: s.runId,
    command: s.command,
    output: s.output,
    running: s.running,
    exitCode: s.exitCode,
    signal: s.signal ?? null,
  }));
}

export function applyTerminalEvent(
  prev: TerminalEntry[],
  event: TerminalRunEvent
): TerminalEntry[] {
  const exists = prev.some((e) => e.runId === event.runId);
  const stream = event.stream ?? "stdout";
  if (!exists) {
    return capTerminalEntries([
      ...prev,
      {
        runId: event.runId,
        command: event.command,
        output: event.chunk ?? "",
        outputTick: event.chunk ? 1 : 0,
        chunks: event.chunk ? [{ stream, text: event.chunk }] : [],
        running: !event.done,
        exitCode: event.done ? (event.exitCode ?? 0) : null,
        signal: event.done ? (event.signal ?? null) : null,
      },
    ]);
  }
  return prev.map((e) => {
    if (e.runId !== event.runId) return e;
    const nextOut = event.chunk ? (e.output + event.chunk).slice(-80000) : e.output;
    let nextChunks = e.chunks ?? (e.output ? [{ stream: "stdout" as const, text: e.output }] : []);
    if (event.chunk) {
      const last = nextChunks[nextChunks.length - 1];
      if (last && last.stream === stream) {
        nextChunks = [
          ...nextChunks.slice(0, -1),
          { stream, text: (last.text + event.chunk).slice(-80000) },
        ];
      } else {
        nextChunks = [...nextChunks.slice(-399), { stream, text: event.chunk }];
      }
      // Trim only the overflow prefix from the oldest chunk instead of dropping an entire 80 KB chunk
      let totalLen = nextChunks.reduce((sum, ch) => sum + ch.text.length, 0);
      while (totalLen > 80000 && nextChunks.length > 0) {
        const overflow = totalLen - 80000;
        if (nextChunks[0].text.length <= overflow && nextChunks.length > 1) {
          totalLen -= nextChunks[0].text.length;
          nextChunks = nextChunks.slice(1);
        } else {
          nextChunks = [
            { ...nextChunks[0], text: nextChunks[0].text.slice(overflow) },
            ...nextChunks.slice(1),
          ];
          break;
        }
      }
    }
    return {
      ...e,
      output: nextOut,
      outputTick: (e.outputTick ?? 0) + (event.chunk ? 1 : 0),
      chunks: nextChunks,
      running: event.done ? false : e.running,
      exitCode: event.done ? (event.exitCode ?? 0) : e.exitCode,
      signal: event.done ? (event.signal ?? null) : e.signal,
    };
  });
}
