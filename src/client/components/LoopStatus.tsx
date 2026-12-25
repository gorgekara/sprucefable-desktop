import { useEffect, useState } from "react";
import { Repeat2 } from "lucide-react";
import type { ThreadLoop } from "@shared/types";

interface LoopStatusProps {
  loop: ThreadLoop;
  activity?: string | null;
  onStop: () => Promise<void>;
  onResults?: () => void;
}

function countdown(milliseconds: number) {
  const seconds = Math.ceil(milliseconds / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (hours ? hours + ":" : "") + pad(minutes) + ":" + pad(seconds % 60);
}

export function LoopStatus(props: LoopStatusProps) {
  // A stop request can finish after the user has switched to another loop.
  return <LoopPanel key={props.loop.id} {...props} />;
}

function LoopPanel({ loop, activity, onStop, onResults }: LoopStatusProps) {
  const [now, setNow] = useState(Date.now);
  const [stop, setStop] = useState<"idle" | "pending" | "failed">("idle");
  const remaining = Date.parse(loop.endsAt) - now;
  const waiting = loop.nextRunAt !== null;
  const delay = loop.nextRunAt ? Date.parse(loop.nextRunAt) - now : 0;
  const expired = remaining <= 0;
  const ticking = Number.isFinite(remaining) && !expired;

  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking]);

  async function stopLoop() {
    if (stop === "pending") return;
    setStop("pending");
    try {
      await onStop();
      setStop("idle");
    } catch {
      setStop("failed");
    }
  }

  const status = expired ? "Time limit reached" : waiting
    ? delay > 0 ? "Next pass in " + countdown(delay) : "Waiting for the next pass"
    : activity?.trim() || "Working…";

  return (
    <section aria-label="Loop status"
      className="@container mb-2 min-w-0 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--ink)]">
      <div className="flex items-center gap-2 @max-[14rem]:flex-col @max-[14rem]:items-stretch">
        <Repeat2 aria-hidden="true" size={15} className="@max-[14rem]:hidden shrink-0 text-[var(--accent-ink)]" />
        <span dir="auto" title={loop.goal} className="min-w-0 flex-1 truncate font-medium @max-[14rem]:flex-none @max-[14rem]:whitespace-normal @max-[14rem]:line-clamp-2 @max-[14rem]:break-all">
          {loop.goal}
        </span>
        <button type="button" disabled={stop === "pending"} onClick={stopLoop}
          className="min-h-7 @max-[14rem]:px-0 shrink-0 rounded-md border border-[var(--border-strong)] px-2 font-medium cursor-pointer hover:bg-[var(--bg-subtle-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:opacity-60">
          {stop === "pending" ? "Stopping…" : "Stop loop"}
        </button>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--ink-secondary)] tabular-nums">
        <span>Pass {loop.pass}</span>
        {ticking && <span role="timer">{countdown(remaining)} left</span>}
        <span dir="auto" role={waiting && !expired ? "timer" : "status"} title={status}
          className="min-w-0 flex-[1_1_10rem] truncate @max-[14rem]:whitespace-normal @max-[14rem]:line-clamp-2 @max-[14rem]:break-all">{status}</span>
      </div>
      {onResults && (
        <button type="button" onClick={onResults}
          className="mt-1 min-h-6 text-left text-[var(--accent-ink)] hover:underline">
          View loop results
        </button>
      )}
      {stop === "failed" && (
        <p role="alert" className="mt-1 text-[var(--danger)]">
          Couldn’t stop the loop. Select Stop loop to try again.
        </p>
      )}
    </section>
  );
}
