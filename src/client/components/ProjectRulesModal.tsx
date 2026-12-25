import { ModalClose } from "./ModalHeader";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Check,
  Copy,
  Eye,
  Globe,
  Loader2,
  Pencil,
  Save,
  Sparkles,
} from "lucide-react";
import type { Project, ProjectRulesDocument } from "@shared/types";
import { api } from "../lib/api";
import { MarkdownContent, safeCopyText } from "../lib/markdown";

interface ProjectRulesModalProps {
  open: boolean;
  project: Project;
  onClose: () => void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}

const PROJECT_RULE_FILES = ["AGENTS.md", "CLAUDE.md", ".bldy/RULES.md"] as const;

export const ProjectRulesModal: React.FC<ProjectRulesModalProps> = ({
  open,
  project,
  onClose,
  onNotify,
}) => {
  const [scope, setScope] = useState<"project" | "global">("project");
  const [viewMode, setViewMode] = useState<"edit" | "preview">("edit");
  const [doc, setDoc] = useState<ProjectRulesDocument | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState<string>("AGENTS.md");
  const [projectDraft, setProjectDraft] = useState("");
  const [globalDraft, setGlobalDraft] = useState("");
  const [copiedPath, setCopiedPath] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [confirmOverwriteInit, setConfirmOverwriteInit] = useState(false);
  const [confirmDiscardAction, setConfirmDiscardAction] = useState<(() => void) | null>(null);
  const backdropMouseDownRef = useRef(false);

  const loadRules = async (fileName?: string, preserveGlobalDraft = false) => {
    setLoading(true);
    setStatusMsg(null);
    try {
      const res = await api.getProjectRules(project.id, fileName);
      setDoc(res);
      setSelectedFileName(res.fileName);
      setProjectDraft(res.content ?? "");
      if (!preserveGlobalDraft) {
        setGlobalDraft(res.globalContent ?? "");
      }
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not load project rules.",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setConfirmOverwriteInit(false);
      setConfirmDiscardAction(null);
      return;
    }
    setScope("project");
    setViewMode("edit");
    setConfirmOverwriteInit(false);
    setConfirmDiscardAction(null);
    void loadRules();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project.id]);

  const activeFileRecord =
    doc?.availableFiles.find((f) => f.fileName === selectedFileName) ?? null;
  const projectBaseline = doc?.fileName === selectedFileName ? doc.content : "";
  const globalBaseline = doc?.globalContent ?? "";
  const activeDraft = scope === "project" ? projectDraft : globalDraft;
  const isProjectDirty = projectDraft !== projectBaseline;
  const isGlobalDirty = globalDraft !== globalBaseline;
  const isDirty = scope === "project" ? isProjectDirty : isGlobalDirty;
  const isAnyDirty = isProjectDirty || isGlobalDirty;

  const requestGuardedAction = (action: () => void, scopeCheck: "active" | "any" = "any") => {
    const dirtyFlag = scopeCheck === "active" ? isDirty : isAnyDirty;
    if (dirtyFlag) {
      setConfirmOverwriteInit(false);
      setConfirmDiscardAction(() => action);
      return;
    }
    action();
  };

  const handleSelectProjectFile = (fileName: string) => {
    if (fileName === selectedFileName) return;
    const doSwitch = () => {
      setSelectedFileName(fileName);
      setStatusMsg(null);
      setConfirmOverwriteInit(false);
      void loadRules(fileName, isGlobalDirty);
    };
    if (isProjectDirty) {
      setConfirmOverwriteInit(false);
      setConfirmDiscardAction(() => doSwitch);
      return;
    }
    doSwitch();
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const updated = await api.saveProjectRules(project.id, {
        target: scope,
        fileName: scope === "project" ? selectedFileName : undefined,
        content: activeDraft,
      });
      setDoc(updated);
      if (scope === "project") {
        setSelectedFileName(updated.fileName);
        setProjectDraft(updated.content ?? activeDraft);
      } else {
        setGlobalDraft(updated.globalContent);
      }
      const label = scope === "project" ? selectedFileName : "~/.bldy/AGENTS.md";
      setStatusMsg({ kind: "ok", text: `Saved ${label}. Automatically injected on every turn.` });
      onNotify?.("success", `Saved ${label}.`);
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not save rules file.",
      });
    } finally {
      setSaving(false);
    }
  };

  const runAutoGenerate = async () => {
    if (generating) return;
    setConfirmOverwriteInit(false);
    setGenerating(true);
    setStatusMsg(null);
    try {
      const updated = await api.initProjectRules(project.id);
      setDoc(updated);
      setScope("project");
      setSelectedFileName(updated.fileName);
      setProjectDraft(updated.content ?? "");
      setStatusMsg({
        kind: "ok",
        text: `Generated ${updated.fileName} from workspace structure and scripts.`,
      });
      onNotify?.("success", `Generated ${updated.fileName} for this project.`);
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not generate AGENTS.md.",
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleAutoGenerate = async () => {
    if (generating) return;
    const agentsExists = Boolean(
      doc?.availableFiles.some((f) => f.fileName === "AGENTS.md" && f.exists) ||
        (selectedFileName === "AGENTS.md" && projectDraft.trim().length > 0)
    );
    const triggerInit = () => {
      if (agentsExists && !confirmOverwriteInit) {
        setConfirmDiscardAction(null);
        setConfirmOverwriteInit(true);
        return;
      }
      void runAutoGenerate();
    };
    if (isProjectDirty && selectedFileName !== "AGENTS.md") {
      setConfirmOverwriteInit(false);
      setConfirmDiscardAction(() => triggerInit);
      return;
    }
    triggerInit();
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (confirmOverwriteInit) {
          setConfirmOverwriteInit(false);
          return;
        }
        if (confirmDiscardAction) {
          setConfirmDiscardAction(null);
          return;
        }
        requestGuardedAction(onClose);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (isDirty && !saving) {
          void handleSave();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isDirty, saving, scope, selectedFileName, projectDraft, globalDraft, confirmOverwriteInit, confirmDiscardAction, onClose]);

  if (!open) return null;

  const activeFilePath =
    scope === "global"
      ? doc?.globalFilePath ?? "~/.bldy/AGENTS.md"
      : activeFileRecord?.filePath ?? `${project.path}/${selectedFileName}`;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Project Rules and Instructions"
      className="fixed inset-0 z-[95] modal-overlay flex items-center justify-center p-4"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          requestGuardedAction(onClose);
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div className="studio-modal w-full max-w-[820px] h-[82vh] max-h-[760px] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="modal-header">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="modal-title inline-flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
                <span>Project Rules & Memory</span>
              </span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await safeCopyText(activeFilePath);
                  if (ok) {
                    setCopiedPath(true);
                    setTimeout(() => setCopiedPath(false), 1400);
                  }
                }}
                title={`Copy path: ${activeFilePath}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[11px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
              >
                <span className="truncate max-w-[260px]">
                  {scope === "global" ? "~/.bldy/AGENTS.md" : selectedFileName}
                </span>
                {copiedPath ? (
                  <Check className="w-3 h-3 text-[var(--success)]" />
                ) : (
                  <Copy className="w-2.5 h-2.5 opacity-65" />
                )}
              </button>
            </div>
            <p className="text-[11.5px] text-[var(--ink-muted)]">
              Loaded automatically into every Antigravity and Codex turn for{" "}
              <span className="text-[var(--ink-secondary)] font-medium">{project.name}</span>.
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div
              role="tablist"
              aria-label="Rules view mode"
              className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "edit"}
                onClick={() => setViewMode("edit")}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  viewMode === "edit"
                    ? "bg-[var(--bg-surface)] text-[var(--ink)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Pencil className="w-3 h-3" />
                <span>Edit{isDirty ? " *" : ""}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "preview"}
                onClick={() => setViewMode("preview")}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  viewMode === "preview"
                    ? "bg-[var(--bg-surface)] text-[var(--ink)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>Preview</span>
              </button>
            </div>

            <ModalClose onClose={() => requestGuardedAction(onClose)} closeLabel="Close project rules modal" />
          </div>
        </div>

        {/* Scope switcher & toolbar */}
        <div className="px-4 py-2 border-b border-[var(--border)] bg-[var(--bg-canvas)]/60 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
              <button
                type="button"
                onClick={() => {
                  setScope("project");
                  setStatusMsg(null);
                }}
                className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  scope === "project"
                    ? "bg-[var(--bg-canvas)] text-[var(--ink)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <BookOpen className="w-3 h-3" />
                <span>Project{isProjectDirty ? " *" : ""}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope("global");
                  setStatusMsg(null);
                }}
                className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  scope === "global"
                    ? "bg-[var(--bg-canvas)] text-[var(--ink)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Globe className="w-3 h-3" />
                <span>Global{isGlobalDirty ? " *" : ""}</span>
              </button>
            </div>

            {scope === "project" && (
              <div className="flex items-center gap-1 flex-wrap">
                {PROJECT_RULE_FILES.map((fname) => {
                  const exists = doc?.availableFiles.some((f) => f.fileName === fname && f.exists);
                  const active = selectedFileName === fname;
                  return (
                    <button
                      key={fname}
                      type="button"
                      onClick={() => handleSelectProjectFile(fname)}
                      className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-md border text-[11px] font-mono cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--accent-soft)] border-[var(--accent-ring)]/40 text-[var(--accent-ink)] font-medium"
                          : "bg-[var(--bg-surface)] border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <span>{fname}</span>
                      {exists && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {scope === "project" && (
              <button
                type="button"
                disabled={generating || loading}
                onClick={() => void handleAutoGenerate()}
                title="Scan repository stack and scripts to generate AGENTS.md (/init)"
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--accent-ring)]/40 bg-[var(--accent-soft)]/60 hover:bg-[var(--accent-soft)] text-[11.5px] font-medium text-[var(--accent-ink)] cursor-pointer disabled:opacity-50 transition-colors"
              >
                {generating ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>{generating ? "Scanning repo..." : "Generate (/init)"}</span>
              </button>
            )}
            <button
              type="button"
              disabled={!isDirty || saving || loading}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[11.5px] font-medium cursor-pointer disabled:opacity-40 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Save className="w-3 h-3" />
              )}
              <span>{saving ? "Saving..." : "Save"}</span>
            </button>
          </div>
        </div>

        {confirmOverwriteInit && (
          <div className="px-4 py-2 text-[11.5px] border-b border-[var(--border)] bg-[var(--warning-soft)]/60 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[var(--ink)]">
              <strong className="font-semibold">AGENTS.md</strong> already exists. Overwrite it with a freshly scanned template?
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmOverwriteInit(false)}
                className="h-6 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] text-[11px] text-[var(--ink)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void runAutoGenerate()}
                className="h-6 px-2.5 rounded-md bg-[var(--accent)] text-[var(--on-accent)] text-[11px] font-medium cursor-pointer"
              >
                Overwrite
              </button>
            </div>
          </div>
        )}

        {confirmDiscardAction && (
          <div className="px-4 py-2 text-[11.5px] border-b border-[var(--border)] bg-[var(--warning-soft)]/60 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[var(--ink)]">
              You have unsaved changes to <strong className="font-mono">{scope === "global" ? "~/.bldy/AGENTS.md" : selectedFileName}</strong>.
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDiscardAction(null)}
                className="h-6 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] text-[11px] text-[var(--ink)] cursor-pointer"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = confirmDiscardAction;
                  setConfirmDiscardAction(null);
                  fn();
                }}
                className="h-6 px-2.5 rounded-md bg-[var(--danger-solid)] text-white text-[11px] font-medium cursor-pointer"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {statusMsg && (
          <div
            className={`px-4 py-1.5 text-[11.5px] border-b border-[var(--border)] shrink-0 ${
              statusMsg.kind === "err"
                ? "bg-[var(--danger-soft)]/60 text-[var(--danger)]"
                : "bg-[var(--success-soft)]/60 text-[var(--success)]"
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--bg-canvas)]">
          {loading ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" />
              <span>Loading instructions...</span>
            </div>
          ) : viewMode === "edit" ? (
            <textarea
              value={activeDraft}
              onChange={(e) =>
                scope === "project"
                  ? setProjectDraft(e.target.value)
                  : setGlobalDraft(e.target.value)
              }
              placeholder={
                scope === "project"
                  ? `# ${project.name} Instructions\n\nAdd build commands, coding conventions, architectural boundaries, and verification rules here.\nOr click Generate (/init) above to auto-populate from this repository.`
                  : "# Global SpruceFable Instructions (~/.bldy/AGENTS.md)\n\nPersonal rules and preferences applied to every workspace in SpruceFable."
              }
              spellCheck={false}
              className="flex-1 w-full p-4 bg-transparent font-mono text-[12.5px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-none focus:outline-none"
            />
          ) : (
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {activeDraft.trim() ? (
                <MarkdownContent content={activeDraft} />
              ) : (
                <div className="py-12 text-center space-y-2 text-[12.5px] text-[var(--ink-muted)]">
                  <p>No instructions written in this file yet.</p>
                  <button
                    type="button"
                    onClick={() => setViewMode("edit")}
                    className="text-[var(--accent-ink)] hover:underline cursor-pointer font-medium"
                  >
                    Switch to Edit
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer tip */}
        <div className="px-4 py-2 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/60 flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)] shrink-0">
          <span>
            Custom commands in <code className="font-mono">.bldy/commands/*.md</code> or{" "}
            <code className="font-mono">.claude/commands/*.md</code> also appear in{" "}
            <code className="font-mono">/</code> autocomplete.
          </span>
          <span className="font-mono shrink-0">Cmd+S to save</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
