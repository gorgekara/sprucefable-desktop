import { randomUUID } from "node:crypto";
import type { ThreadLoop } from "../shared/types.js";

interface LoopOptions {
  threadId: string;
  goal: string;
  durationMs: number;
  intervalMs: number;
  publish: (loops: ThreadLoop[]) => void;
  launch: (pass: number, finish: (success: boolean) => void, loopId: string) => string | null;
  cancel: (messageId: string) => void;
}

export class ThreadLoops {
  private entries = new Map<string, { state: ThreadLoop; stop: (cancel: boolean) => void }>();

  snapshot() {
    return Array.from(this.entries.values(), entry => entry.state);
  }

  get(threadId: string) {
    return this.entries.get(threadId)?.state;
  }

  stop(threadId: string, id: string, cancel = true) {
    const entry = this.entries.get(threadId);
    if (!entry || entry.state.id !== id) return false;
    entry.stop(cancel);
    return true;
  }

  start(options: LoopOptions) {
    const { threadId, goal, intervalMs, durationMs, publish } = options;
    if (this.get(threadId)) throw new Error("Stop the current loop first.");
    const id = randomUUID();
    const end = Date.now() + durationMs;
    let messageId: string | null = null;
    let next: ReturnType<typeof setTimeout> | undefined;
    const current = () => this.get(threadId)?.id === id;
    const stop = (cancel: boolean) => {
      if (!current()) return;
      clearTimeout(deadline);
      clearTimeout(next);
      this.entries.delete(threadId);
      publish(this.snapshot());
      if (cancel && messageId) options.cancel(messageId);
    };
    const deadline = setTimeout(() => stop(true), durationMs);
    const run = (pass: number) => {
      if (!current() && pass !== 1) return;
      if (Date.now() >= end) return stop(false);
      const state: ThreadLoop = { id, threadId, goal, pass, endsAt: new Date(end).toISOString(), nextRunAt: null };
      this.entries.set(threadId, { state, stop });
      publish(this.snapshot());
      const due = Date.now() + intervalMs;
      let finished = false;
      try {
        const launched = options.launch(pass, success => {
          if (finished || !current()) return;
          finished = true;
          messageId = null;
          const at = Math.max(due, Date.now());
          if (!success || at >= end) return stop(false);
          this.entries.set(threadId, { state: { ...state, nextRunAt: new Date(at).toISOString() }, stop });
          publish(this.snapshot());
          next = setTimeout(() => run(pass + 1), at - Date.now());
        }, id);
        if (!launched) stop(false);
        else if (!finished) messageId = launched;
      } catch (error) {
        stop(false);
        if (pass === 1) throw error;
        console.error("Could not start the next loop pass", error);
      }
    };
    run(1);
  }
}

export const threadLoops = new ThreadLoops();
