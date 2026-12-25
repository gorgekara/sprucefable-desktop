import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Pencil, Pin, Plus } from "lucide-react";
import type { Project, SidebarThread, Thread } from "@shared/types";
import { api } from "../lib/api";
import { ProjectIcon } from "./ProjectIcon";

import { defaultOrder, type SidebarOrder } from "./SidebarSort";

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const previewSize = 3;

export interface DraggingThreadInfo {
  id: string;
  pinned: boolean;
  projectId: string;
}

interface Props {
  order?: SidebarOrder;
  projects: Project[];
  active: string;
  threads: Thread[];
  query: string;
  revision: number;
  renderActive: (thread: Thread) => ReactNode;
  editProject: (project: Project) => void;
  select: (project: string, thread?: string | null) => void;
  draggingThread?: DraggingThreadInfo | null;
  onDragStartThread?: (info: DraggingThreadInfo) => void;
  onDragEndThread?: () => void;
  onTogglePinActiveThread?: (thread: Thread) => Promise<void> | void;
  onNotify?: (kind: "info" | "error", message: string) => void;
}

export function ProjectThreads({
  order = defaultOrder,
  projects,
  active,
  threads,
  query,
  revision,
  renderActive,
  editProject,
  select,
  draggingThread = null,
  onDragStartThread,
  onDragEndThread,
  onTogglePinActiveThread,
  onNotify,
}: Props) {
  const [index, setIndex] = useState<SidebarThread[]>();
  const [expanded, setExpanded] = useState(() => new Set<string>());
  const [failed, setFailed] = useState<Set<string> | "all">(() => new Set());
  const [retry, refresh] = useState(0);
  const [dropZone, setDropZone] = useState<"pinned" | "unpinned" | null>(null);
  const projectIds = JSON.stringify(projects.map((p) => p.id));
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      // A running desktop server can predate the newly built client.
      async function load() {
        const missing = new Set<string>();
        try {
          const rows = await api.listSidebarThreads();
          if (rows.every(row => row.createdAt && row.updatedAt)) return { rows, missing };
        } catch (error) {
          if (
            !(error instanceof Error) ||
            error.message !== "API route not found."
          )
            throw error;
        }
        // Older servers may lack the summary endpoint or its sort timestamps.
        const ids: string[] = JSON.parse(projectIds);
        const rows: SidebarThread[] = [];
        for (let i = 0; i < ids.length && !stale; i += 4) {
          const batch = await Promise.allSettled(ids.slice(i, i + 4).map(id => api.listThreads(id)));
          batch.forEach((result, offset) => {
            if (result.status === "rejected") {
              missing.add(ids[i + offset]);
              return;
            }
            rows.push(...result.value.filter(t => !t.isSubagent && !t.archivedAt));
          });
        }
        return { rows, missing };
      }
      load()
        .then(({ rows, missing }) => {
          if (!stale) {
            setIndex(previous => missing.size
              ? rows.concat((previous ?? []).filter(row => missing.has(row.projectId)))
              : rows);
            setFailed(missing);
          }
        })
        .catch(() => {
          if (!stale) setFailed("all");
        });
    }, 100);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [projectIds, active, revision, retry]);

  const activeRows = useMemo(
    () =>
      new Map(
        threads
          .filter(
            (t) => t.projectId === active && !t.isSubagent && !t.archivedAt,
          )
          .map((t) => [t.id, t]),
      ),
    [active, threads],
  );
  const { groups, pinned, flat, projectNames } = useMemo(() => {
    const byProject = new Map<string, SidebarThread[]>();
    for (const row of index ?? []) {
      if (row.projectId === active) continue;
      const group = byProject.get(row.projectId) ?? [];
      group.push(row);
      byProject.set(row.projectId, group);
    }
    byProject.set(active, Array.from(activeRows.values()));
    const pinned: SidebarThread[] = [];
    // Include pins and use the whole project even while filtering threads.
    const latest = new Map<string, string>();
    if (!order.flat && order.projects === "activity") {
      for (const [id, rows] of byProject) {
        let newest = "";
        for (const row of rows) {
          if (row.updatedAt > newest) newest = row.updatedAt;
        }
        latest.set(id, newest);
      }
    }
    const ordered = order.flat ? projects : [...projects].sort((a, b) => {
      switch (order.projects) {
        case "az": return names.compare(a.name, b.name);
        case "za": return names.compare(b.name, a.name);
        case "newest": return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
        case "activity": return (latest.get(b.id) ?? "").localeCompare(latest.get(a.id) ?? "");
        case "count": return (byProject.get(b.id)?.length ?? 0) - (byProject.get(a.id)?.length ?? 0);
        default: return 0; // Server order is most recently updated.
      }
    });
    function compare(a: SidebarThread, b: SidebarThread) {
      switch (order.threads) {
        case "az": return names.compare(a.title, b.title);
        case "newest": return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
        case "oldest": return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
        case "unread": return Number(b.hasUnread) - Number(a.hasUnread) || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
        default: return (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
      }
    }
    const flat: SidebarThread[] = [];
    const groups = ordered.flatMap((project) => {
      const showProject = !query || project.name.toLowerCase().includes(query);
      const items: SidebarThread[] = [];
      for (const thread of byProject.get(project.id) ?? []) {
        if (!showProject && ![thread.title, thread.section, thread.worktreeBranch]
          .some(value => value?.toLowerCase().includes(query))) continue;
        if (thread.pinned) pinned.push(thread);
        else if (order.flat) flat.push(thread);
        else items.push(thread);
      }
      if (order.flat) return [];
      items.sort(compare);
      const count = showProject ? byProject.get(project.id)?.length ?? 0 : items.length;
      return showProject || items.length ? [{ project, items, count }] : [];
    });
    const projectNames = new Map(projects.map(p => [p.id, p.name]));
    return { groups, pinned: pinned.sort(compare), flat: flat.sort(compare), projectNames };
  }, [active, index, projects, query, activeRows, order]);

  useEffect(() => {
    if (!draggingThread) setDropZone(null);
  }, [draggingThread]);

  async function setThreadPinned(info: DraggingThreadInfo, nextPinned: boolean) {
    if (info.pinned === nextPinned) return;
    if (info.projectId === active) {
      const target = activeRows.get(info.id);
      if (target && onTogglePinActiveThread) {
        await onTogglePinActiveThread(target);
      }
      return;
    }
    const existing = index?.find((r) => r.id === info.id);
    setIndex((prev) =>
      prev?.map((r) => (r.id === info.id ? { ...r, pinned: nextPinned } : r))
    );
    try {
      const updated = await api.updateThread(info.id, { pinned: nextPinned });
      setIndex((prev) =>
        prev?.map((r) => (r.id === updated.id ? { ...r, pinned: updated.pinned } : r))
      );
      onNotify?.(
        "info",
        nextPinned ? `Pinned "${updated.title}".` : `Unpinned "${updated.title}".`
      );
    } catch (err) {
      setIndex((prev) =>
        prev?.map((r) =>
          r.id === info.id ? { ...r, pinned: Boolean(existing?.pinned) } : r
        )
      );
      onNotify?.("error", err instanceof Error ? err.message : "Could not update pin state.");
    }
  }

  function handleZoneDragOver(zone: "pinned" | "unpinned", e: React.DragEvent) {
    if (!draggingThread) return;
    const valid = zone === "pinned" ? !draggingThread.pinned : draggingThread.pinned;
    if (!valid) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dropZone !== zone) setDropZone(zone);
  }

  function handleZoneDragLeave(zone: "pinned" | "unpinned", e: React.DragEvent) {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (dropZone === zone) setDropZone(null);
  }

  function handleZoneDrop(zone: "pinned" | "unpinned", e: React.DragEvent) {
    if (!draggingThread) return;
    const targetPinned = zone === "pinned";
    if (draggingThread.pinned === targetPinned) return;
    e.preventDefault();
    const info = draggingThread;
    setDropZone(null);
    onDragEndThread?.();
    void setThreadPinned(info, targetPinned);
  }

  function renderRow(t: SidebarThread) {
    if (t.projectId === active) return renderActive(activeRows.get(t.id)!);
    const isDragging = draggingThread?.id === t.id;
    return (
      <div
        role="listitem"
        key={t.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", t.id);
          onDragStartThread?.({ id: t.id, pinned: Boolean(t.pinned), projectId: t.projectId });
        }}
        onDragEnd={() => {
          setDropZone(null);
          onDragEndThread?.();
        }}
        className={isDragging ? "opacity-45" : undefined}
      >
        <button
          className="sidebar-thread-row rounded-md flex items-center text-left w-full gap-2 px-2.5 py-1.5 text-[13.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
          title={order.flat ? `${projectNames.get(t.projectId)} · ${t.title || "Untitled thread"}` : t.title}
          onClick={() => select(t.projectId, t.id)}
        >
          {(t.isRunning || t.hasUnread) && (
            <span
              title={t.isRunning ? "Running" : "Unread"}
              className="w-2 h-2 shrink-0 rounded-full bg-[var(--accent)]"
            />
          )}
          <span className="truncate flex-1" dir="auto">
            {t.title || "Untitled thread"}
          </span>
          {t.pinned && <Pin size={12} aria-label="Pinned" />}
        </button>
      </div>
    );
  }

  const showPinnedDropPlaceholder = pinned.length === 0 && Boolean(draggingThread && !draggingThread.pinned);

  return (
    <>
      {failed === "all" || failed.size > 0 ? (
        <button
          type="button"
          className="project-tree-button px-2 text-[var(--accent-ink)]"
          onClick={() => refresh((v) => v + 1)}
        >
          Couldn't refresh all threads · Retry
        </button>
      ) : !index ? (
        <p role="status" className="p-2 text-xs text-[var(--ink-muted)]">
          Loading threads…
        </p>
      ) : (
        !groups.length && !flat.length && !pinned.length && (
          <p className="p-2 text-xs text-[var(--ink-muted)]">
            {order.flat ? (query ? "No matching threads." : "No threads yet.") : "No matching projects or threads."}
          </p>
        )
      )}
      {(pinned.length > 0 || showPinnedDropPlaceholder) && (
        <section
          data-drop-zone="pinned"
          onDragOver={(e) => handleZoneDragOver("pinned", e)}
          onDragLeave={(e) => handleZoneDragLeave("pinned", e)}
          onDrop={(e) => handleZoneDrop("pinned", e)}
          className="relative pb-2 mb-2 border-b border-[var(--border)]"
        >
          {pinned.length > 0 ? (
            <div role="list" aria-label="Pinned threads" className="space-y-0.5">
              {pinned.map(renderRow)}
            </div>
          ) : (
            <div
              className={`px-2.5 py-1.5 flex items-center gap-1.5 text-[12px] transition-colors ${
                dropZone === "pinned"
                  ? "text-[var(--ink)]"
                  : "text-[var(--ink-muted)]"
              }`}
            >
              <Pin size={12} className="shrink-0" />
              <span>Pin thread</span>
            </div>
          )}
          {dropZone === "pinned" && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-2 -bottom-px h-[2px] rounded-full bg-[var(--accent)]"
            />
          )}
        </section>
      )}
      <div
        data-drop-zone="unpinned"
        onDragOver={(e) => handleZoneDragOver("unpinned", e)}
        onDragLeave={(e) => handleZoneDragLeave("unpinned", e)}
        onDrop={(e) => handleZoneDrop("unpinned", e)}
        className="relative"
      >
        {dropZone === "unpinned" && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-2 top-0 h-[2px] rounded-full bg-[var(--accent)]"
          />
        )}
      {flat.length > 0 && (
        <div role="list" aria-label="All threads" className="mt-1 space-y-0.5">
          {flat.map(renderRow)}
        </div>
      )}
      {groups.map(({ project, items, count }) => {
        const current = project.id === active;
        const name = project.name;
        const canExpand = !query && items.length > previewSize;
        const open = expanded.has(project.id);
        const visible = canExpand && !open ? items.slice(0, previewSize) : items;
        return (
          <section key={project.id} className="mt-2 first:mt-1" aria-label={name}>
            <div className="flex items-center">
              <div
                onContextMenu={event => {
                  event.preventDefault();
                  event.stopPropagation();
                  editProject(project);
                }}
                className="project-tree-label group/project flex items-center min-w-0 flex-1 gap-2 px-1 text-[12.5px] font-[550] text-[var(--ink-secondary)]"
                aria-current={current ? "true" : undefined}
                title={name + " · Right-click to edit project"}
              >
                <ProjectIcon
                  icon={project.icon}
                  kind={project.kind}
                  className="w-3.5 h-3.5 shrink-0"
                />
                <span className="truncate">{name}</span>
                <button
                  type="button"
                  className="project-tree-button relative ml-auto min-w-6 shrink-0 justify-center"
                  aria-label={"Edit project settings for " + name}
                  title="Edit project name, icon and folders"
                  onClick={() => editProject(project)}
                >
                  <span className="text-[11px] tabular-nums text-[var(--ink-muted)] group-hover/project:invisible group-focus-within/project:invisible">
                    {current || (index && failed !== "all" && !failed.has(project.id)) ? count : ""}
                  </span>
                  <Pencil size={13} aria-hidden="true" className="absolute invisible group-hover/project:visible group-focus-within/project:visible" />
                </button>
              </div>
              <button
                className="project-tree-button w-7 justify-center"
                aria-label={"New thread in " + name}
                title={"New thread in " + name}
                onClick={() => select(project.id, null)}
              >
                <Plus size={14} />
              </button>
            </div>
            <div
              role="list"
              aria-label={name + " threads"}
              className="mt-0.5 space-y-0.5"
            >
              {visible.map(renderRow)}
            </div>
            {canExpand && (
              <button
                type="button"
                aria-expanded={open}
                aria-label={open ? "Show less in " + name : "Show more threads in " + name}
                className="mt-0.5 flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-[var(--ink-muted)] hover:bg-[var(--bg-subtle-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] cursor-pointer"
                onClick={() => setExpanded(previous => {
                  const next = new Set(previous);
                  if (next.has(project.id)) next.delete(project.id);
                  else next.add(project.id);
                  return next;
                })}
              >
                <ChevronDown aria-hidden="true" size={13} className={open ? "rotate-180" : ""} />
                {open ? "Show less" : `Show more (${items.length - previewSize})`}
              </button>
            )}
          </section>
        );
      })}
      </div>
    </>
  );
}
