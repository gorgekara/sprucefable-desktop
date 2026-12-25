import { ModalHeader } from "./ModalHeader";
import { ProjectIconPicker } from "./ProjectIcon";
import type { ProjectIconName } from "@shared/projectIcons";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Plus,
  Search,
  X,
} from "lucide-react";
import type { Project, ProjectFileEntry } from "@shared/types";
import { api } from "../lib/api";

interface AddProjectModalProps {
  open: boolean;
  /** When provided, edits this existing project's name and attached folders instead of creating a new one */
  editingProject?: Project | null;
  onClose: () => void;
  onCreated: (project: Project, alreadyExists?: boolean) => Promise<void> | void;
  onUpdated?: (project: Project) => Promise<void> | void;
}

function getFolderBaseName(folderPath: string): string {
  const clean = folderPath.replace(/[\\/]+$/, "");
  if (!clean) return folderPath;
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

function normalizePathKey(p: string): string {
  return p.trim().replace(/[\\/]+$/, "").toLowerCase();
}

export const AddProjectModal: React.FC<AddProjectModalProps> = ({
  open,
  editingProject = null,
  onClose,
  onCreated,
  onUpdated,
}) => {
  const isEditing = Boolean(editingProject);

  const [projectName, setProjectName] = useState("");
  const [icon, setIcon] = useState<ProjectIconName | null>(null);
  const [folders, setFolders] = useState<string[]>([]);
  const [storeExpertsInRepo, setStoreExpertsInRepo] = useState(false);
  const [showPathInput, setShowPathInput] = useState(false);
  const [pathDraft, setPathDraft] = useState("");
  const [showBrowser, setShowBrowser] = useState(false);

  const [browsePath, setBrowsePath] = useState("");
  const [browseParent, setBrowseParent] = useState<string | null>(null);
  const [browseEntries, setBrowseEntries] = useState<ProjectFileEntry[]>([]);
  const [filterText, setFilterText] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [loadingBrowse, setLoadingBrowse] = useState(false);

  const [pickingNative, setPickingNative] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const browseReqRef = useRef(0);
  const nativePickGenRef = useRef(0);
  const submitGenRef = useRef(0);
  const backdropMouseDownRef = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;

  const loadDirectory = async (dir?: string, hidden = showHidden) => {
    const reqId = ++browseReqRef.current;
    setLoadingBrowse(true);
    setError(null);
    try {
      const res = await api.listDirectory(dir, hidden);
      if (browseReqRef.current !== reqId) return;
      setBrowsePath(res.currentPath);
      setBrowseParent(res.parentPath);
      setBrowseEntries(res.entries.filter((e) => e.isDirectory));
      setFilterText("");
    } catch (err) {
      if (browseReqRef.current !== reqId) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (browseReqRef.current === reqId) {
        setLoadingBrowse(false);
      }
    }
  };

  useEffect(() => {
    nativePickGenRef.current += 1;
    submitGenRef.current += 1;
    if (!open) {
      setSubmitting(false);
      return;
    }
    setError(null);
    setSubmitting(false);
    setIcon(editingProject?.icon ?? null);
    setProjectName(editingProject?.name ?? "");
    setFolders(editingProject?.folders ? [...editingProject.folders] : []);
    setStoreExpertsInRepo(Boolean(editingProject?.storeExpertsInRepo));
    setShowPathInput(false);
    setPathDraft("");
    setShowBrowser(false);
    setFilterText("");
    setShowHidden(false);
    setPickingNative(false);
    setBrowsePath("");
    setBrowseEntries([]);
  }, [open, editingProject]);

  // Prevent Escape from closing the modal while a create/update request is still in flight
  useEffect(() => {
    if (!open || !submitting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, submitting]);

  const filteredEntries = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return browseEntries;
    return browseEntries.filter((e) => e.name.toLowerCase().includes(q));
  }, [browseEntries, filterText]);

  if (!open) return null;

  const appendFolders = (incoming: string[]) => {
    setFolders((prev) => {
      const existing = new Set(prev.map(normalizePathKey));
      const next = [...prev];
      for (const raw of incoming) {
        const clean = raw.trim().replace(/[\\/]+$/, "") || raw.trim();
        if (!clean) continue;
        const key = normalizePathKey(clean);
        if (existing.has(key)) continue;
        existing.add(key);
        next.push(clean);
      }
      return next;
    });
  };

  const removeFolder = (target: string) => {
    setFolders((prev) => prev.filter((f) => f !== target));
  };

  const makePrimaryFolder = (target: string) => {
    setFolders((prev) => {
      const idx = prev.indexOf(target);
      if (idx <= 0) return prev;
      return [target, ...prev.slice(0, idx), ...prev.slice(idx + 1)];
    });
  };

  const handlePickNative = async () => {
    if (pickingNative || submitting) return;
    const gen = ++nativePickGenRef.current;
    setError(null);
    setPickingNative(true);
    try {
      const initialDir = folders[folders.length - 1] || browsePath || undefined;
      const res = await api.pickNativeFolder(initialDir);
      if (!openRef.current || nativePickGenRef.current !== gen) return;
      const picked =
        Array.isArray(res.paths) && res.paths.length > 0
          ? res.paths
          : res.path
            ? [res.path]
            : [];
      if (picked.length > 0) {
        appendFolders(picked);
      }
    } catch (err) {
      if (openRef.current && nativePickGenRef.current === gen) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (nativePickGenRef.current === gen) {
        setPickingNative(false);
      }
    }
  };

  const handleAddDraftPath = () => {
    const clean = pathDraft.trim();
    if (!clean) return;
    setError(null);
    appendFolders([clean]);
    setPathDraft("");
  };

  const handleToggleBrowser = () => {
    const next = !showBrowser;
    setShowBrowser(next);
    if (next && !browsePath) {
      void loadDirectory(folders[folders.length - 1] || undefined, showHidden);
    }
  };

  const firstFolderName = folders[0] ? getFolderBaseName(folders[0]) : "";
  const canSubmit = isEditing
    ? Boolean(projectName.trim())
    : Boolean(projectName.trim() || folders.length > 0 || pathDraft.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting) return;

    const finalFolders =
      showPathInput && pathDraft.trim()
        ? Array.from(new Set([...folders, pathDraft.trim()]))
        : folders;
    const trimmedName = projectName.trim();

    const gen = ++submitGenRef.current;
    setSubmitting(true);
    setError(null);
    try {
      if (isEditing && editingProject) {
        const updated = await api.updateProject(editingProject.id, {
          name: trimmedName || editingProject.name,
          icon,
          folders: finalFolders,
          storeExpertsInRepo: finalFolders.length > 0 ? storeExpertsInRepo : false,
        });
        if ((updated.icon ?? null) !== icon) {
          throw new Error("The server didn’t save the icon. Restart the updated server and try again.");
        }
        await onUpdated?.(updated);
        if (submitGenRef.current === gen && openRef.current) {
          onClose();
        }
      } else {
        const { project, alreadyExists } = await api.createProject({
          name: trimmedName || undefined,
          icon,
          folders: finalFolders,
          storeExpertsInRepo: finalFolders.length > 0 ? storeExpertsInRepo : false,
        });
        // Adding an existing folder reopens its project. Only apply an explicit choice.
        const saved = alreadyExists && icon && project.icon !== icon
          ? await api.updateProject(project.id, { icon })
          : project;
        if (icon && saved.icon !== icon) {
          throw new Error("The project exists, but the server didn’t save its icon. Restart the updated server and edit the project.");
        }
        await onCreated(saved, alreadyExists);
        if (submitGenRef.current === gen && openRef.current) {
          onClose();
        }
      }
    } catch (err) {
      if (submitGenRef.current === gen && openRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (submitGenRef.current === gen) {
        setSubmitting(false);
      }
    }
  };

  const safeClose = () => {
    if (submitting) return;
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 modal-overlay flex items-center justify-center p-4"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) safeClose();
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEditing ? "Edit project" : "New project"}
        className="studio-modal w-full max-w-[440px] overflow-hidden flex flex-col max-h-[84vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <ModalHeader title={isEditing ? "Edit project" : "New project"}
          onClose={safeClose} disabled={submitting} closeLabel="Close project dialog" />

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col min-h-0 flex-1">
          <div className="modal-padded space-y-4 overflow-y-auto">
            {/* Project name */}
            <div className="space-y-1.5">
              <label
                htmlFor="bldy-project-name"
                className="block text-[12px] font-medium text-[var(--ink)]"
              >
                Project name
              </label>
              <input
                id="bldy-project-name"
                type="text"
                autoFocus
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder={firstFolderName || "e.g. Acme App"}
                disabled={submitting}
                className="w-full h-9 px-3 rounded-lg text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
              />
            </div>

            <ProjectIconPicker value={icon} onChange={setIcon} disabled={submitting} />

            {/* Folders list */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] font-medium text-[var(--ink)]">Folders</span>
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    {folders.length === 0
                      ? "Optional"
                      : `${folders.length} ${folders.length === 1 ? "folder" : "folders"}`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePickNative()}
                  disabled={pickingNative || submitting}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-strong)] text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
                >
                  {pickingNative ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Plus className="w-3 h-3" />
                  )}
                  <span>{pickingNative ? "Waiting..." : "Add folder"}</span>
                </button>
              </div>

              {folders.length === 0 ? (
                <button
                  type="button"
                  onClick={() => void handlePickNative()}
                  disabled={pickingNative || submitting}
                  className="w-full py-5 px-4 rounded-xl border border-dashed border-[var(--border-strong)] hover:border-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] text-center flex flex-col items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {pickingNative ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" />
                  ) : (
                    <FolderPlus className="w-4 h-4 text-[var(--ink-muted)]" />
                  )}
                  <span className="text-[12.5px] font-medium text-[var(--ink)]">
                    Add folder or folders
                  </span>
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    Pick one or more local folders, or create now and attach later.
                  </span>
                </button>
              ) : (
                <div className="space-y-1.5">
                  {folders.map((folder, index) => (
                    <div
                      key={folder}
                      className="px-2.5 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center gap-2.5"
                    >
                      <Folder className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12px] font-medium text-[var(--ink)] truncate">
                            {getFolderBaseName(folder)}
                          </span>
                          {index === 0 && folders.length > 1 && (
                            <span className="text-[9.5px] px-1.5 py-0.25 rounded bg-[var(--bg-subtle-hover)] text-[var(--ink-muted)] shrink-0">
                              Primary
                            </span>
                          )}
                        </div>
                        <div
                          className="text-[10.5px] font-mono text-[var(--ink-muted)] truncate"
                          title={folder}
                        >
                          {folder}
                        </div>
                      </div>
                      {index > 0 && (
                        <button
                          type="button"
                          onClick={() => makePrimaryFolder(folder)}
                          title="Set as primary working folder"
                          className="h-6 px-2 rounded-md text-[10.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer shrink-0 transition-colors"
                        >
                          Set primary
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${getFolderBaseName(folder)}`}
                        onClick={() => removeFolder(folder)}
                        className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Optional minimal links for typing a path or browsing inline */}
              <div className="flex items-center gap-3 pt-0.5 text-[11px] text-[var(--ink-muted)]">
                <button
                  type="button"
                  onClick={() =>
                    setShowPathInput((v) => {
                      if (v) setPathDraft("");
                      return !v;
                    })
                  }
                  className="hover:text-[var(--ink)] cursor-pointer transition-colors"
                >
                  {showPathInput ? "Hide path input" : "Paste path"}
                </button>
                <span className="opacity-40">·</span>
                <button
                  type="button"
                  onClick={handleToggleBrowser}
                  className="hover:text-[var(--ink)] cursor-pointer transition-colors"
                >
                  {showBrowser ? "Hide folder browser" : "Browse folders"}
                </button>
              </div>

              {showPathInput && (
                <div className="flex gap-1.5 pt-0.5">
                  <input
                    type="text"
                    aria-label="Folder path"
                    value={pathDraft}
                    onChange={(e) => setPathDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddDraftPath();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        if (pathDraft) setPathDraft("");
                        else setShowPathInput(false);
                      }
                    }}
                    placeholder="~/Development/my-app"
                    className="flex-1 h-8 px-2.5 rounded-lg text-[12px] font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                  <button
                    type="button"
                    disabled={!pathDraft.trim()}
                    onClick={handleAddDraftPath}
                    className="h-8 px-3 rounded-lg text-[12px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-strong)] text-[var(--ink)] cursor-pointer disabled:opacity-40 shrink-0 transition-colors"
                  >
                    Add
                  </button>
                </div>
              )}

              {showBrowser && (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] overflow-hidden">
                  <div className="px-2.5 py-1.5 border-b border-[var(--border)] flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className="font-mono text-[var(--ink-secondary)] truncate"
                      title={browsePath}
                    >
                      {browsePath || "~"}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title={showHidden ? "Hide hidden dotfiles" : "Show hidden dotfiles"}
                        onClick={() => {
                          const next = !showHidden;
                          setShowHidden(next);
                          void loadDirectory(browsePath || undefined, next);
                        }}
                        className="h-6 px-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer inline-flex items-center"
                      >
                        {showHidden ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadDirectory(undefined, showHidden)}
                        disabled={loadingBrowse}
                        title="Go to Home folder"
                        className="h-6 px-2 rounded bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-surface-hover)] cursor-pointer disabled:opacity-50"
                      >
                        ~
                      </button>
                      {browseParent && (
                        <button
                          type="button"
                          onClick={() => void loadDirectory(browseParent)}
                          disabled={loadingBrowse}
                          className="h-6 px-2 rounded bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink)] hover:bg-[var(--bg-surface-hover)] cursor-pointer disabled:opacity-50"
                        >
                          Up
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => browsePath && appendFolders([browsePath])}
                        disabled={!browsePath}
                        className="h-6 px-2 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] font-medium cursor-pointer disabled:opacity-50"
                      >
                        Add current
                      </button>
                    </div>
                  </div>

                  {browseEntries.length > 5 && (
                    <div className="px-2.5 py-1.5 border-b border-[var(--border)] flex items-center gap-1.5 bg-[var(--bg-surface)]/40">
                      <Search className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
                      <input
                        type="text"
                        value={filterText}
                        onChange={(e) => setFilterText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            if (filterText) setFilterText("");
                            else setShowBrowser(false);
                          }
                        }}
                        placeholder="Filter subfolders..."
                        className="flex-1 bg-transparent text-[11.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                      />
                    </div>
                  )}

                  <div className="max-h-44 overflow-y-auto p-1 space-y-0.5">
                    {loadingBrowse ? (
                      <div className="px-2.5 py-3 text-[11.5px] text-[var(--ink-muted)] flex items-center gap-2">
                        <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-ink)]" />
                        <span>Loading folders...</span>
                      </div>
                    ) : filteredEntries.length === 0 ? (
                      <div className="px-2.5 py-3 text-[11.5px] text-[var(--ink-muted)]">
                        {filterText.trim() ? "No matching folders." : "No subfolders here."}
                      </div>
                    ) : (
                      filteredEntries.map((entry) => {
                        const alreadyAdded = folders.some(
                          (f) => normalizePathKey(f) === normalizePathKey(entry.path)
                        );
                        return (
                          <div
                            key={entry.path}
                            className="group px-2 py-1 rounded-md flex items-center gap-2 text-[12px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => void loadDirectory(entry.path)}
                              className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                            >
                              <FolderOpen className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                              <span className="truncate flex-1">{entry.name}</span>
                            </button>
                            <button
                              type="button"
                              disabled={alreadyAdded}
                              onClick={() => appendFolders([entry.path])}
                              className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[10.5px] font-medium text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent-ink)] disabled:opacity-45 cursor-pointer shrink-0"
                            >
                              {alreadyAdded ? "Added" : "Add"}
                            </button>
                            <button
                              type="button"
                              aria-label={`Open ${entry.name}`}
                              onClick={() => void loadDirectory(entry.path)}
                              className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                            >
                              <ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {(folders.length > 0 || (showPathInput && pathDraft.trim().length > 0)) && (
              <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={storeExpertsInRepo}
                  onChange={(e) => setStoreExpertsInRepo(e.target.checked)}
                  className="mt-0.5 accent-[var(--accent)] cursor-pointer"
                />
                <span className="text-[11.5px] leading-snug text-[var(--ink-secondary)]">
                  Store project experts inside repo (<code className="font-mono text-[10.5px]">.harness/experts</code>) for Git sharing
                </span>
              </label>
            )}

            {error && (
              <div
                role="alert"
                className="p-2.5 rounded-lg bg-[var(--danger-soft)] text-[12px] text-[var(--danger)]"
              >
                {error}
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              disabled={submitting}
              onClick={safeClose}
              className="modal-button"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit || submitting}
              className="modal-button primary"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isEditing ? "Save changes" : "Create project"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
