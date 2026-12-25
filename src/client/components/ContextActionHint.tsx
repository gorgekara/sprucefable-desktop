import React, { useEffect, useState } from "react";
import { commandIntent } from "../lib/commandSearch";

const tips = {
  "show-cost": ["View thread usage", "/cost"],
  inspector: ["Review changes", "/diff"],
  handoff: ["Open project handoff", "/handoff"],
  "find-in-thread": ["Find in thread", "Find"],
  "switch-model": ["Choose a model", "/model"],
  shortcuts: ["Keyboard shortcuts", "/shortcuts"],
} as const;

type Action = keyof typeof tips;
export type HintActions = Partial<Record<Action, () => void>>;

export function contextAction(text: string): Action | null {
  const prompt = text.trim();
  if (prompt.length < 5 || prompt.length > 110 || /[\r\n\x60]|^[@/!]/.test(prompt)) return null;
  // Don't advertise shortcuts in the middle of an implementation request.
  if (
    !/^(?:(?:please |can you |could you )?(?:show|open|view|list|switch|change|check|review|see|search|look up|find|resume|catch|what|which|where|how|give me|remind me)|(?:thread |chat )?(?:cost|usage|keyboard shortcuts|handoff|diff))\b/i.test(
      prompt,
    )
  )
    return null;
  const name = commandIntent(prompt)?.slice(7);
  if (!name || !Object.hasOwn(tips, name)) return null;
  if (name === "inspector" && !/\b(?:diff|changes|changed|modified|files)\b/i.test(prompt)) return null;
  if (name === "show-cost" && /\b(?:estimate|pricing|implement|product|customer|invoice)\b/i.test(prompt))
    return null;
  return name as Action;
}

export function ContextActionHint({ text, actions }: { text: string; actions: HintActions }) {
  const [ready, setReady] = useState("");
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("bldy_learned_actions") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const action = contextAction(text);
  const available = action && !hidden.has(action) && !!actions[action];
  useEffect(() => {
    if (!available) return;
    const timer = setTimeout(() => setReady(text), 350);
    return () => clearTimeout(timer);
  }, [available, text]);
  if (!action || !available || ready !== text) return null;

  const [label, keys] = tips[action];
  const shortcut = keys === "Find" ? (/Mac/i.test(navigator.platform) ? "⌘F" : "Ctrl+F") : keys;
  const hide = () => {
    const learned = new Set(hidden).add(action);
    setHidden(learned);
    try {
      localStorage.setItem("bldy_learned_actions", JSON.stringify([...learned]));
    } catch {
      /* Respect the choice even when storage is disabled. */
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 px-3.5 pt-1.5 text-[11.5px] text-[var(--ink-secondary)]">
      <button
        type="button"
        className="min-h-6 text-[var(--accent-ink)] hover:underline cursor-pointer"
        onClick={() => {
          hide();
          actions[action]?.();
        }}
      >
        {label} <kbd className="ml-1">{shortcut}</kbd>
      </button>
      <span>Your draft stays here</span>
      <button
        type="button"
        aria-label={"Dismiss tip for " + label}
        onClick={hide}
        className="ml-auto min-h-6 hover:underline cursor-pointer"
      >
        Dismiss
      </button>
    </div>
  );
}
