import type { Thread } from "../shared/types.js";

const modes = ["plan", "default", "accept-edits", "bypass"] as const;

function level(mode: string): number {
  if (mode === "auto") return 3;
  return Math.max(
    0,
    modes.findIndex((value) => value === mode)
  );
}

/** Unknown modes and advisory-only threads fail closed. */
export function childMode(parent: Pick<Thread, "mode" | "expertsOnly">, requested = parent.mode) {
  return parent.expertsOnly ? "plan" : modes[Math.min(level(parent.mode), level(requested))];
}
