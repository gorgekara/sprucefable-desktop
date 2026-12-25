import { ModalClose } from "./ModalHeader";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRightLeft,
  Check,
  Copy,
  Eye,
  FileText,
  GitBranch,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
} from "lucide-react";
import type { Project, ProjectHandoffDocument, ProviderStatus } from "@shared/types";
import { api } from "../lib/api";
import { MarkdownContent, safeCopyText } from "../lib/markdown";

interface HandoffModalProps {
  open: boolean;
  project: Project;
  handoff: ProjectHandoffDocument | null;
  activeProviderId?: string;
  activeModel?: string | null;
  providersList?: ProviderStatus[];
  onClose: () => void;
  onUpdated: (doc: ProjectHandoffDocument) => void;
  onStartHandoverThread: (target?: {
    providerId?: string;
    model?: string | null;
    thoughtLevel?: string | null;
  }) => void;
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const sec = Math.floor(ms / 1000);
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

export const HandoffModal: React.FC<HandoffModalProps> = ({
  open,
  project,
  handoff,
  activeProviderId,
  activeModel,
  providersList = [],
  onClose,
  onUpdated,
  onStartHandoverThread,
}) => {
  const [tab, setTab] = useState<"preview" | "edit">("preview");
  const [draft, setDraft] = useState<string>(handoff?.content ?? "");
  const [baseContent, setBaseContent] = useState<string>(handoff?.content ?? "");
  const [hasRemoteUpdateWhileEditing, setHasRemoteUpdateWhileEditing] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [pendingHandoverAfterDiscard, setPendingHandoverAfterDiscard] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedMode, setCopiedMode] = useState<"path" | "content" | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [targetModelKey, setTargetModelKey] = useState<string>("");
  const backdropMouseDownRef = useRef(false);

  const availableTargets = useMemo(() => {
    const items: Array<{
      key: string;
      providerId: string;
      model: string;
      thoughtLevel: string | null;
      label: string;
    }> = [];
    for (const p of providersList) {
      if (!p.installed || !p.authenticated) continue;
      for (const m of p.models ?? []) {
        items.push({
          key: `${p.providerId}::${m.value}`,
          providerId: p.providerId,
          model: m.value,
          thoughtLevel: p.defaultThoughtLevel ?? null,
          label: `${m.name} (${p.providerName})`,
        });
      }
    }
    return items;
  }, [providersList]);

  const prevOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (justOpened) {
      setPendingHandoverAfterDiscard(false);
    }
    if (!open) return;
    if (!justOpened && targetModelKey && availableTargets.some((t) => t.key === targetModelKey)) {
      return;
    }
    // Pre-select a different authenticated provider/model when modal opens or providers hydrate asynchronously
    const different = availableTargets.find(
      (t) => t.providerId !== activeProviderId || t.model !== activeModel
    );
    const current = availableTargets.find(
      (t) => t.providerId === activeProviderId && t.model === activeModel
    );
    setTargetModelKey((different ?? current)?.key ?? "");
  }, [open, activeProviderId, activeModel, availableTargets, targetModelKey]);

  const selectedTarget =
    availableTargets.find((t) => t.key === targetModelKey) ?? null;

  const dirty = draft !== baseContent;
  const dirtyRef = React.useRef(dirty);
  dirtyRef.current = dirty;

  // Reset draft and baseline when modal opens fresh or active project changes
  useEffect(() => {
    if (!open) return;
    const initial = handoff?.content ?? "";
    setDraft(initial);
    setBaseContent(initial);
    setHasRemoteUpdateWhileEditing(false);
    setConfirmDiscardOpen(false);
    setStatusMsg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project.id]);

  // If background handoff.updated arrives while modal is open, never wipe an unsaved edit draft
  useEffect(() => {
    if (!open) return;
    const incoming = handoff?.content ?? "";
    if (!dirtyRef.current) {
      setDraft(incoming);
      setBaseContent(incoming);
      setHasRemoteUpdateWhileEditing(false);
    } else if (incoming !== baseContent && incoming !== draft) {
      setHasRemoteUpdateWhileEditing(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff?.content]);

  const requestClose = () => {
    if (dirtyRef.current) {
      setPendingHandoverAfterDiscard(false);
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const saved = await api.saveProjectHandoff(project.id, draft);
      onUpdated(saved);
      setDraft(saved.content);
      setBaseContent(saved.content);
      setHasRemoteUpdateWhileEditing(false);
      setStatusMsg({ kind: "ok", text: `Saved ${saved.relativePath}` });
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Failed to save handoff file.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    if (syncing) return;
    if (dirtyRef.current) {
      setStatusMsg({
        kind: "err",
        text: "Save or discard your edits before syncing so manual notes are preserved.",
      });
      return;
    }
    setSyncing(true);
    setStatusMsg(null);
    try {
      const synced = await api.syncProjectHandoff(project.id);
      onUpdated(synced);
      setDraft(synced.content);
      setBaseContent(synced.content);
      setHasRemoteUpdateWhileEditing(false);
      setStatusMsg({ kind: "ok", text: "Synced from threads, plans, forum, and git." });
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not sync handoff file.",
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleAiSummarize = async () => {
    if (summarizing) return;
    if (dirtyRef.current) {
      setStatusMsg({
        kind: "err",
        text: "Save your edits first before generating an AI handover brief.",
      });
      return;
    }
    setSummarizing(true);
    setStatusMsg(null);
    try {
      const updated = await api.summarizeProjectHandoff(project.id, {
        providerId: activeProviderId,
        model: activeModel,
      });
      onUpdated(updated);
      setDraft(updated.content);
      setBaseContent(updated.content);
      setHasRemoteUpdateWhileEditing(false);
      setTab("preview");
      setStatusMsg({ kind: "ok", text: "Updated Executive Handover Brief in .bldy/HANDOFF.md." });
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not generate AI handover brief.",
      });
    } finally {
      setSummarizing(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
          setPendingHandoverAfterDiscard(false);
        } else {
          requestClose();
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && tab === "edit") {
        e.preventDefault();
        if (dirtyRef.current) {
          void handleSave();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, draft, saving, confirmDiscardOpen, onClose]);

  if (!open) return null;

  const content = handoff?.content ?? "";
  const filePath = handoff?.filePath ?? `${project.path}/.bldy/HANDOFF.md`;
  const relPath = handoff?.relativePath ?? ".bldy/HANDOFF.md";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Project Handoff File"
      className="fixed inset-0 z-[95] modal-overlay flex items-center justify-center p-4"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          requestClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div className="studio-modal w-full max-w-[820px] h-[84vh] max-h-[780px] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="modal-header">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="modal-title inline-flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
                <span>Project Handoff</span>
              </span>
              <button
                type="button"
                onClick={async () => {
                  await safeCopyText(filePath);
                  setCopiedMode("path");
                  setTimeout(() => setCopiedMode((c) => (c === "path" ? null : c)), 1400);
                }}
                title={`Copy full path: ${filePath}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[11px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
              >
                <span>{relPath}</span>
                {copiedMode === "path" ? (
                  <Check className="w-3 h-3 text-[var(--success)]" />
                ) : (
                  <Copy className="w-2.5 h-2.5 opacity-65" />
                )}
              </button>
              {handoff?.lastModel && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-ink)] text-[10.5px] font-medium">
                  <span>Last: {handoff.lastModel}</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5 text-[11px] text-[var(--ink-muted)] flex-wrap">
              <span>{project.name}</span>
              {handoff?.gitBranch && (
                <span className="inline-flex items-center gap-1 font-mono">
                  <GitBranch className="w-3 h-3" />
                  <span>{handoff.gitBranch}</span>
                </span>
              )}
              {handoff && (
                <span>
                  {handoff.doneCount} logged · {handoff.nextStepsCount} next
                </span>
              )}
              {handoff?.updatedAt && <span>Updated {formatRelativeTime(handoff.updatedAt)}</span>}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div
              role="tablist"
              aria-label="Handoff view mode"
              className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "preview"}
                onClick={() => setTab("preview")}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  tab === "preview"
                    ? "bg-[var(--bg-surface)] text-[var(--ink)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>Preview</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "edit"}
                onClick={() => setTab("edit")}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  tab === "edit"
                    ? "bg-[var(--bg-surface)] text-[var(--ink)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Pencil className="w-3 h-3" />
                <span>Edit{dirty ? " *" : ""}</span>
              </button>
            </div>
            <ModalClose onClose={requestClose} closeLabel="Close project handoff modal" />
          </div>
        </div>

        {/* Action toolbar */}
        <div className="px-4 py-2 border-b border-[var(--border)] bg-[var(--bg-canvas)]/60 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSync()}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[11.5px] font-medium text-[var(--ink)] cursor-pointer disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`} />
              <span>Sync now</span>
            </button>

            <button
              type="button"
              disabled={summarizing}
              onClick={() => void handleAiSummarize()}
              title="Distill a concise executive handover brief into .bldy/HANDOFF.md using the active model"
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--accent-ring)]/40 bg-[var(--accent-soft)]/60 hover:bg-[var(--accent-soft)] text-[11.5px] font-medium text-[var(--accent-ink)] cursor-pointer disabled:opacity-50 transition-colors"
            >
              {summarizing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              <span>{summarizing ? "Summarizing..." : "AI Handover Brief"}</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                const ok = await safeCopyText(tab === "edit" ? draft : content);
                if (ok) {
                  setCopiedMode("content");
                  setTimeout(() => setCopiedMode((c) => (c === "content" ? null : c)), 1400);
                }
              }}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
            >
              {copiedMode === "content" ? (
                <Check className="w-3 h-3 text-[var(--success)]" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copiedMode === "content" ? "Copied" : "Copy markdown"}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {availableTargets.length > 0 && (
              <select
                aria-label="Target model for handover"
                value={targetModelKey}
                onChange={(e) => setTargetModelKey(e.target.value)}
                className="h-7 max-w-[210px] px-2 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer truncate"
              >
                {availableTargets.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => {
                if (dirtyRef.current) {
                  setPendingHandoverAfterDiscard(true);
                  setConfirmDiscardOpen(true);
                  return;
                }
                onClose();
                onStartHandoverThread(
                  selectedTarget
                    ? {
                        providerId: selectedTarget.providerId,
                        model: selectedTarget.model,
                        thoughtLevel: selectedTarget.thoughtLevel,
                      }
                    : undefined
                );
              }}
              title="Start a new thread pre-loaded with .bldy/HANDOFF.md on the chosen target model"
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[11.5px] font-medium cursor-pointer transition-colors"
            >
              <ArrowRightLeft className="w-3 h-3" />
              <span>Hand over in new thread</span>
            </button>
          </div>
        </div>

        {hasRemoteUpdateWhileEditing && (
          <div className="px-4 py-1.5 text-[11.5px] border-b border-[var(--border)] bg-[var(--warning-soft)]/60 text-[var(--warning)] flex items-center justify-between gap-2 shrink-0">
            <span>Handoff file updated in the background. Your unsaved edits are preserved.</span>
            <button
              type="button"
              onClick={() => {
                const latest = handoff?.content ?? "";
                setDraft(latest);
                setBaseContent(latest);
                setHasRemoteUpdateWhileEditing(false);
              }}
              className="underline font-medium cursor-pointer shrink-0"
            >
              Load latest
            </button>
          </div>
        )}
        {confirmDiscardOpen && (
          <div className="px-4 py-2 text-[11.5px] border-b border-[var(--border)] bg-[var(--danger-soft)]/70 text-[var(--danger)] flex items-center justify-between gap-2 shrink-0">
            <span>You have unsaved edits to {relPath}.</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardOpen(false);
                  setPendingHandoverAfterDiscard(false);
                }}
                className="px-2 py-0.5 rounded border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--ink)] cursor-pointer"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => {
                  const shouldHandover = pendingHandoverAfterDiscard;
                  setConfirmDiscardOpen(false);
                  setPendingHandoverAfterDiscard(false);
                  onClose();
                  if (shouldHandover) {
                    onStartHandoverThread(
                      selectedTarget
                        ? {
                            providerId: selectedTarget.providerId,
                            model: selectedTarget.model,
                            thoughtLevel: selectedTarget.thoughtLevel,
                          }
                        : undefined
                    );
                  }
                }}
                className="px-2 py-0.5 rounded bg-[var(--danger)] text-white font-medium cursor-pointer"
              >
                {pendingHandoverAfterDiscard ? "Discard & hand over" : "Discard & close"}
              </button>
            </div>
          </div>
        )}

        {/* Status feedback */}
        {statusMsg && (
          <div
            className={`px-4 py-1.5 text-[11.5px] border-b border-[var(--border)] shrink-0 ${
              statusMsg.kind === "err"
                ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                : "bg-[var(--success-soft)]/50 text-[var(--success)]"
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          {tab === "preview" ? (
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
                SpruceFable automatically updates <code className="font-mono text-[var(--ink)]">{relPath}</code> after every completed turn, Team Forum consensus, and model switch. Whenever you switch models (for example from Gemini Neon to Astra 6.3) or open a new thread, SpruceFable injects this file so the next model knows what was done, what changed, and what needs to be done next.
              </div>
              {content.trim() ? (
                <MarkdownContent content={content} projectId={project.id} />
              ) : (
                <div className="py-10 text-center text-[12.5px] text-[var(--ink-muted)]">
                  Handoff log is empty. Click Sync now to generate it.
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={false}
                aria-label="Edit project handoff markdown"
                className="flex-1 min-h-0 w-full resize-none p-4 bg-[var(--bg-app)] text-[var(--ink)] font-mono text-[12px] leading-relaxed focus:outline-none"
              />
              <div className="px-4 py-2.5 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/80 flex items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] text-[var(--ink-muted)]">
                  {dirty ? "Unsaved changes (Cmd+S to save)" : `Editing ${filePath}`}
                </span>
                <div className="flex items-center gap-2">
                  {dirty && (
                    <button
                      type="button"
                      onClick={() => {
                        const latest = handoff?.content ?? "";
                        setDraft(latest);
                        setBaseContent(latest);
                        setHasRemoteUpdateWhileEditing(false);
                        setConfirmDiscardOpen(false);
                        setPendingHandoverAfterDiscard(false);
                      }}
                      className="h-7 px-2.5 rounded-md border border-[var(--border)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                    >
                      Discard
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={saving || !dirty}
                    onClick={() => void handleSave()}
                    className="inline-flex items-center gap-1.5 h-7 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[11.5px] font-medium cursor-pointer disabled:opacity-45 transition-colors"
                  >
                    {saving ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Save className="w-3 h-3" />
                    )}
                    <span>Save file</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
