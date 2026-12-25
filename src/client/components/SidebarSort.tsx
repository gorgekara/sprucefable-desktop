import { ArrowDownUp, Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const options = {
  projects: {
    updated: "Last updated",
    activity: "Latest thread update",
    newest: "Newest first",
    az: "Name A–Z",
    za: "Name Z–A",
    count: "Most threads",
  },
  threads: {
    updated: "Recently active",
    newest: "Newest first",
    oldest: "Oldest first",
    az: "Title A–Z",
    unread: "Unread first",
  },
};
export type SidebarOrder = { [K in keyof typeof options]: keyof typeof options[K] } & { flat?: boolean };
export const defaultOrder: SidebarOrder = { projects: "activity", threads: "updated" };
const storageKey = "bldy_sidebar_order";

export function readSidebarOrder(): SidebarOrder {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    return {
      flat: saved?.flat === true,
      projects: Object.hasOwn(options.projects, saved?.projects) ? saved.projects : defaultOrder.projects,
      threads: Object.hasOwn(options.threads, saved?.threads) ? saved.threads : defaultOrder.threads,
    };
  } catch {
    return defaultOrder;
  }
}

export function SidebarSort({ order, change }: {
  order: SidebarOrder;
  change: (next: SidebarOrder) => void;
}) {
  const [open, show] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) show(false);
    }
    root.current?.querySelector<HTMLInputElement>("input")?.focus();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  function save(next: SidebarOrder) {
    change(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Session only */ }
  }

  const custom = order.flat || order.projects !== defaultOrder.projects || order.threads !== defaultOrder.threads;
  return (
    <div ref={root} className="relative" onKeyDown={event => {
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        show(false);
        trigger.current?.focus();
      }
    }}>
      <button type="button" ref={trigger} aria-expanded={open} aria-label="Sort and group projects and threads"
        title="Sort and group projects and threads" onClick={() => show(!open)}
        className={`grid size-6 place-items-center rounded cursor-pointer hover:bg-[var(--bg-subtle-hover)] aria-expanded:bg-[var(--bg-subtle-hover)] focus-visible:outline-[var(--accent)] ${custom ? "text-[var(--accent-ink)]" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}>
        <ArrowDownUp size={13} />
      </button>
      {open && (
        <div className="studio-popover absolute right-0 top-full mt-1 z-50 w-48 max-h-[min(50vh,400px)] overflow-y-auto rounded-xl border border-[var(--border)] p-1.5">
          <label className="flex items-center justify-between rounded-md px-2 h-7 cursor-pointer text-[12.5px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent)]">
            Group by project
            <input type="checkbox" className="accent-[var(--accent)]" checked={!order.flat}
              onChange={event => save({ ...order, flat: !event.currentTarget.checked })} />
          </label>
          {(["projects", "threads"] as const).map(group => order.flat && group === "projects" ? null : (
            <fieldset key={group} className="not-first:mt-1">
              <legend className="w-full px-2 py-1 text-[11.5px] font-medium text-[var(--ink-muted)] capitalize">{group}</legend>
              {Object.entries(options[group]).map(([value, label]) => (
                <label key={value} className="flex items-center justify-between rounded-md px-2 h-7 cursor-pointer text-[12.5px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent)]">
                  <input className="sr-only" type="radio" name={"sidebar-sort-" + group}
                    checked={order[group] === value} value={value} onChange={() => save({ ...order, [group]: value })} />
                  {label}
                  {order[group] === value && <Check size={14} className="text-[var(--accent-ink)]" />}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      )}
    </div>
  );
}
