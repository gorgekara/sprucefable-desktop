import type { Message } from "@shared/types";
import { ChevronDown, ArrowUpRight } from "lucide-react";

// Keep one recap per loop, anchored below its latest non-streaming reply.
export function loopResults(messages: Message[]) {
  const groups = new Map<string, Message[]>();
  for (const message of messages) {
    if (message.role !== "assistant" || !message.loopPass || message.status === "streaming") continue;
    const id = message.loopPass.id;
    const entries = groups.get(id) ?? [];
    entries.push(message);
    groups.set(id, entries);
  }
  const byMessage = new Map<string, Message[]>();
  for (const entries of groups.values()) byMessage.set(entries[entries.length - 1].id, entries);
  return { groups, byMessage };
}

export function passResult(message: Message) {
  const text = message.content
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*#`]/g, "").replace(/\s+/g, " ").trim();
  const steps = message.turnPlan?.steps.filter(step => step.status === "done").map(step => step.title);
  const blocked = /^blocked\s*[:—-]/i.test(text);
  const label = message.status === "cancelled" ? "Stopped" : message.status === "error" ? "Failed"
    : blocked ? "Blocked" : "Completed";
  const summary = (message.status === "error" && message.errorMessage) ||
    (blocked ? text.replace(/^blocked\s*[:—-]\s*/i, "") : text) ||
    steps?.join(" · ") || "No written result was recorded.";
  return { label, summary: summary.length > 260 ? summary.slice(0, 259) + "…" : summary };
}

export function LoopResults({ entries, onOpen }: { entries: Message[]; onOpen: (id: string) => void }) {
  const latest = entries[entries.length - 1];
  function row(message: Message) {
    const { label, summary } = passResult(message);
    return (
      <button type="button" key={message.id} onClick={() => onOpen(message.id)}
        className="block w-full rounded-lg p-2 text-left hover:bg-[var(--bg-subtle-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--ink-secondary)]">
          <span>Pass {message.loopPass?.pass}</span>
          <span className={label === "Failed" ? "text-[var(--danger)]" : ""}>{label}</span>
          <span className="ml-auto inline-flex items-center gap-1 text-[var(--accent-ink)]">
            View reply <ArrowUpRight aria-hidden size={13} />
          </span>
        </span>
        <span className="mt-1 block text-[13px] leading-5 [overflow-wrap:anywhere]">{summary}</span>
      </button>
    );
  }
  return (
    <section tabIndex={-1} aria-label="Loop results" className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-2 text-[var(--ink)]">
      <header className="flex flex-wrap items-baseline gap-x-2 px-2 pt-1">
        <h3 className="text-[13px] font-semibold">Loop results</h3>
        <span className="min-w-0 flex-1 truncate text-xs text-[var(--ink-secondary)]" title={latest.loopPass?.goal}>{latest.loopPass?.goal}</span>
      </header>
      {row(latest)}
      {entries.length > 1 && (
        <details className="group border-t border-[var(--border)]">
          <summary className="flex cursor-pointer items-center gap-1 p-2 text-xs text-[var(--ink-secondary)]">
            <ChevronDown aria-hidden size={14} className="group-open:rotate-180" />
            {entries.length - 1} earlier {entries.length === 2 ? "pass" : "passes"}
          </summary>
          <div className="max-h-64 overflow-y-auto">{entries.slice(0, -1).reverse().map(row)}</div>
        </details>
      )}
    </section>
  );
}
