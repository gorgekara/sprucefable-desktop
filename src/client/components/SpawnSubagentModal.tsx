import { ModalHeader } from "./ModalHeader";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { GitBranch, Layers, Loader2, Play, Shield } from "lucide-react";
import type { ExpertSummary, Project, ProviderStatus } from "@shared/types";

interface SpawnSubagentModalProps {
  open: boolean;
  project: Project | null;
  experts: ExpertSummary[];
  providersList?: ProviderStatus[];
  activeProviderId?: string;
  activeModel?: string | null;
  parentThreadRunning?: boolean;
  parentThreadTitle?: string | null;
  initialPrompt?: string;
  onClose: () => void;
  onLaunch: (payload: {
    prompt: string;
    role: string;
    expertSlug?: string;
    roles?: Array<{ role: string; expertSlug?: string }>;
    providerId?: string;
    model?: string | null;
    thoughtLevel?: string | null;
    mode?: string;
    useWorktree: boolean;
    openImmediately: boolean;
  }) => Promise<void>;
}

const BUILTIN_ROLES = [
  { id: "Subagent", label: "General", hint: "Parallel autonomous task" },
  { id: "Researcher", label: "Researcher", hint: "Explore codebase or docs" },
  { id: "Code Reviewer", label: "Reviewer", hint: "Audit diffs & edge cases" },
  { id: "Debugger", label: "Debugger", hint: "Reproduce & isolate bugs" },
] as const;

export const SpawnSubagentModal: React.FC<SpawnSubagentModalProps> = ({
  open,
  project,
  experts,
  providersList = [],
  activeProviderId,
  activeModel,
  parentThreadRunning = false,
  parentThreadTitle,
  initialPrompt = "",
  onClose,
  onLaunch,
}) => {
  const [role, setRole] = useState("Researcher");
  const [expertSlug, setExpertSlug] = useState<string>("");
  const [fanOutEnabled, setFanOutEnabled] = useState(false);
  const [selectedRoles, setSelectedRoles] = useState<Array<{ role: string; expertSlug?: string }>>([
    { role: "Researcher" },
  ]);
  const [modelKey, setModelKey] = useState<string>("");
  const [mode, setMode] = useState<string>("accept-edits");
  const [prompt, setPrompt] = useState(initialPrompt);
  const [useWorktree, setUseWorktree] = useState(false);
  const [openImmediately, setOpenImmediately] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const backdropMouseDownRef = useRef(false);

  const modelChoices = useMemo(() => {
    const out: Array<{
      key: string;
      providerId: string;
      model: string;
      thoughtLevel: string | null;
      label: string;
    }> = [];
    for (const p of providersList) {
      if (!p.installed || !p.authenticated) continue;
      for (const m of p.models ?? []) {
        out.push({
          key: `${p.providerId}::${m.value}`,
          providerId: p.providerId,
          model: m.value,
          thoughtLevel: p.defaultThoughtLevel ?? null,
          label: `${m.name} (${p.providerName})`,
        });
      }
    }
    return out;
  }, [providersList]);

  useEffect(() => {
    setExpertSlug("");
    setRole("Researcher");
    setFanOutEnabled(false);
    setSelectedRoles([{ role: "Researcher" }]);
  }, [project?.id]);

  useEffect(() => {
    if (!open) return;
    setPrompt(initialPrompt);
    setError(null);
    setSubmitting(false);
    setUseWorktree(false);
    setFanOutEnabled(false);
    setSelectedRoles([{ role: expertSlug ? role : role, ...(expertSlug ? { expertSlug } : {}) }]);
    setMode(parentThreadRunning ? "plan" : "accept-edits");
    const activeKey =
      activeProviderId && activeModel
        ? `${activeProviderId}::${activeModel}`
        : modelChoices[0]?.key ?? "";
    setModelKey(modelChoices.some((c) => c.key === activeKey) ? activeKey : modelChoices[0]?.key ?? "");
    requestAnimationFrame(() => textareaRef.current?.focus());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPrompt]);

  useEffect(() => {
    if (!open || modelKey || modelChoices.length === 0) return;
    const activeKey =
      activeProviderId && activeModel
        ? `${activeProviderId}::${activeModel}`
        : modelChoices[0]?.key ?? "";
    setModelKey(modelChoices.some((c) => c.key === activeKey) ? activeKey : modelChoices[0]?.key ?? "");
  }, [open, modelKey, modelChoices, activeProviderId, activeModel]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!submitting) {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, submitting, onClose]);

  if (!open || !project) return null;

  const toggleFanOutRole = (nextRole: string, nextSlug?: string) => {
    setSelectedRoles((prev) => {
      const exists = prev.some((r) =>
        nextSlug ? r.expertSlug === nextSlug : !r.expertSlug && r.role === nextRole
      );
      if (exists) {
        if (prev.length <= 1) return prev;
        return prev.filter((r) =>
          nextSlug ? r.expertSlug !== nextSlug : Boolean(r.expertSlug) || r.role !== nextRole
        );
      }
      if (prev.length >= 6) return prev;
      return [...prev, nextSlug ? { role: nextRole, expertSlug: nextSlug } : { role: nextRole }];
    });
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    const chosenModel = modelChoices.find((c) => c.key === modelKey) ?? null;
    const effectiveRole =
      fanOutEnabled && selectedRoles.length === 1 ? selectedRoles[0].role : role;
    const effectiveSlug =
      fanOutEnabled && selectedRoles.length === 1
        ? selectedRoles[0].expertSlug
        : expertSlug || undefined;
    try {
      await onLaunch({
        prompt: trimmed,
        role: effectiveRole,
        expertSlug: effectiveSlug,
        ...(fanOutEnabled && selectedRoles.length > 1 ? { roles: selectedRoles } : {}),
        ...(chosenModel
          ? {
              providerId: chosenModel.providerId,
              model: chosenModel.model,
              thoughtLevel: chosenModel.thoughtLevel,
            }
          : {}),
        mode,
        useWorktree: Boolean(project.isGitRepo && useWorktree),
        openImmediately: fanOutEnabled && selectedRoles.length > 1 ? false : openImmediately,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not launch subagent.");
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Run subagent"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget && !submitting) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
      className="fixed inset-0 z-[95] modal-overlay flex items-center justify-center p-4"
    >
      <div className="studio-modal modal-scroll w-full max-w-[500px]">
        <ModalHeader title="Run subagent" onClose={onClose} disabled={submitting}
          closeLabel="Close run subagent dialog">
          {parentThreadTitle && (
            <span className="flex-1 truncate text-[12px] text-[var(--ink-muted)]">for {parentThreadTitle}</span>
          )}
        </ModalHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="modal-padded space-y-3.5">
          {/* Role / Specialist selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-medium text-[var(--ink-muted)]">
                {fanOutEnabled ? `Roles (${selectedRoles.length} selected)` : "Role"}
              </div>
              <button
                type="button"
                onClick={() => {
                  setFanOutEnabled((v) => {
                    const next = !v;
                    if (next) {
                      setSelectedRoles([
                        expertSlug ? { role, expertSlug } : { role },
                      ]);
                    } else if (selectedRoles.length > 0) {
                      setRole(selectedRoles[0].role);
                      setExpertSlug(selectedRoles[0].expertSlug ?? "");
                    }
                    return next;
                  });
                }}
                title="Run this task across multiple specialist perspectives in parallel"
                className={`inline-flex items-center gap-1 h-5 px-2 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                  fanOutEnabled
                    ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                }`}
              >
                <Layers className="w-2.5 h-2.5" />
                <span>Multi-role fan-out</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-[116px] overflow-y-auto pr-0.5">
              {BUILTIN_ROLES.map((r) => {
                const active = fanOutEnabled
                  ? selectedRoles.some((s) => !s.expertSlug && s.role === r.id)
                  : !expertSlug && role === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    title={r.hint}
                    onClick={() => {
                      if (fanOutEnabled) {
                        toggleFanOutRole(r.id);
                      } else {
                        setExpertSlug("");
                        setRole(r.id);
                      }
                    }}
                    className={`h-7 px-2.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors ${
                      active
                        ? "bg-[var(--action-bg)] text-[var(--action-fg)]"
                        : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                    }`}
                  >
                    {r.label}
                  </button>
                );
              })}
              {experts
                .filter((ex) => ex.role !== "manager" && ex.slug !== "project-manager")
                .map((ex) => {
                  const active = fanOutEnabled
                    ? selectedRoles.some((s) => s.expertSlug === ex.slug)
                    : expertSlug === ex.slug;
                  return (
                    <button
                      key={ex.slug}
                      type="button"
                      title={ex.summary || ex.field || ex.name}
                      onClick={() => {
                        if (fanOutEnabled) {
                          toggleFanOutRole(ex.name, ex.slug);
                        } else {
                          setExpertSlug(ex.slug);
                          setRole(ex.name);
                        }
                      }}
                      className={`h-7 px-2.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--action-bg)] text-[var(--action-fg)]"
                          : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                      }`}
                    >
                      {ex.name}
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Task prompt */}
          <div className="space-y-1.5">
            <label htmlFor="subagent-prompt" className="block text-[11px] font-medium text-[var(--ink-muted)]">
              Task
            </label>
            <textarea
              id="subagent-prompt"
              ref={textareaRef}
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Audit the API routes for missing input validation, or investigate the failing tests in parallel..."
              className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] focus:border-[var(--border-strong)] text-[13px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-none"
            />
          </div>

          {/* Model & Permission Mode */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {modelChoices.length > 0 && (
              <div className="space-y-1">
                <label
                  htmlFor="subagent-model"
                  className="block text-[11px] font-medium text-[var(--ink-muted)]"
                >
                  Model
                </label>
                <select
                  id="subagent-model"
                  value={modelKey}
                  onChange={(e) => setModelKey(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[12px] text-[var(--ink)] cursor-pointer"
                >
                  {modelChoices.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--ink-muted)]">
                <Shield className="w-3 h-3" />
                <span>Permissions</span>
              </div>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)]">
                {(
                  [
                    { id: "plan", label: "Read-only" },
                    { id: "accept-edits", label: "Accept edits" },
                    { id: "bypass", label: "Full access" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={mode === opt.id}
                    onClick={() => setMode(opt.id)}
                    className={`h-7 px-1.5 rounded-md text-[11px] font-medium truncate cursor-pointer transition-colors ${
                      mode === opt.id
                        ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Options */}
          <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--ink-secondary)]">
            {!(fanOutEnabled && selectedRoles.length > 1) && (
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!openImmediately}
                  onChange={(e) => setOpenImmediately(!e.target.checked)}
                  className="accent-[var(--accent)] cursor-pointer"
                />
                <span>Run in background (keep current chat open)</span>
              </label>
            )}

            {project.isGitRepo && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useWorktree}
                  onChange={(e) => {
                    const nextWt = e.target.checked;
                    setUseWorktree(nextWt);
                    if (nextWt && parentThreadRunning && mode === "plan") {
                      setMode("accept-edits");
                    }
                  }}
                  className="accent-[var(--accent)] cursor-pointer"
                />
                <GitBranch className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                <span>Isolated Git worktree</span>
              </label>
            )}
          </div>

          {error && (
            <div className="px-3 py-2 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-[12px]">
              {error}
            </div>
          )}

          <div className="modal-footer between">
            <span className="text-[11px] text-[var(--ink-muted)] truncate min-w-0">
              Tip: type <code className="font-mono">/subagent &lt;task&gt;</code> in chat
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="modal-button"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!prompt.trim() || submitting}
                className="modal-button primary"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
                <span>
                  {fanOutEnabled && selectedRoles.length > 1
                    ? `Run ${selectedRoles.length} subagents`
                    : "Run subagent"}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
