import React, { useEffect, useState, useSyncExternalStore } from "react";
import { Gauge, X } from "lucide-react";
import type { ProviderStatus, Thread } from "@shared/types";

const key = "sprucefable.quotaWarningPercent";
const thresholds = [0, 5, 10, 15, 20, 25, 30, 40, 50];
let temporary: number | undefined;

function readThreshold() {
  if (temporary !== undefined) return temporary;
  try {
    const value = Number(window.localStorage.getItem(key) ?? 20);
    if (thresholds.includes(value)) return value;
  } catch { /* Storage may be unavailable in private windows. */ }
  return 20;
}

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(key, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(key, refresh);
  };
}

function useThreshold() {
  return useSyncExternalStore(subscribe, readThreshold, () => 20);
}

export function UsageGuardrailSetting() {
  const threshold = useThreshold();
  return (
    <label className="flex items-center justify-between gap-4 px-1 py-2">
      <span>
        <span className="block text-[12.5px] font-semibold text-[var(--ink)]">Low quota warning</span>
        <span className="block text-[11.5px] text-[var(--ink-muted)] mt-1">
          Warn me in chat when any limit on the current provider reaches this amount remaining.
          I can switch to another connected provider or keep working.
        </span>
      </span>
      <select aria-label="Warn at remaining quota" value={threshold}
        className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-1.5 text-xs text-[var(--ink)] cursor-pointer"
        onChange={event => {
          const next = Number(event.target.value);
          try {
            window.localStorage.setItem(key, String(next));
            temporary = undefined;
          } catch { temporary = next; }
          window.dispatchEvent(new window.Event(key));
        }}>
        {thresholds.map(n => <option key={n} value={n}>{n ? n + "%" : "Off"}</option>)}
      </select>
    </label>
  );
}

function lowestQuota(provider: ProviderStatus, now: number) {
  return provider.quotaGroups.flatMap(group => group.buckets.map(bucket => ({
    group: group.name, bucket, percent: Math.round(bucket.remainingFraction * 1e6) / 1e4,
  }))).filter(({ bucket, percent }) =>
    Number.isFinite(bucket.remainingFraction) && percent >= 0 && percent <= 100 &&
    !(bucket.resetTime && Date.parse(bucket.resetTime) <= now)
  ).sort((a, b) => a.percent - b.percent)[0];
}

export function quotaWarning(providers: ProviderStatus[], id: string, threshold: number, now = Date.now()) {
  const current = providers.find(p => p.providerId === id);
  if (!threshold || !current?.authenticated) return null;
  const low = lowestQuota(current, now);
  if (!low || low.percent > threshold) return null;

  const target = providers.filter(p => p.providerId !== id && p.installed && p.authenticated && p.models.length)
    .map(p => ({
      provider: p,
      model: p.models.find(m => m.value === p.defaultModel) ?? p.models[0],
      percent: lowestQuota(p, now)?.percent,
    }))
    .filter(p => p.percent === undefined || p.percent > threshold)
    .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1))[0];
  return { current, low, target };
}

type Props = {
  providers: ProviderStatus[];
  currentId: string;
  running: boolean;
  update: (patch: Partial<Thread>) => Promise<void> | void;
};

function displayPercent(value: number) {
  return value > 0 && value < 1 ? "<1%" : Math.round(value) + "%";
}

export function UsageGuardrail({ providers, currentId, running, update }: Props) {
  const threshold = useThreshold();
  const warning = quotaWarning(providers, currentId, threshold);
  const [dismissed, setDismissed] = useState("");
  const [busy, setBusy] = useState(false);
  const episode = warning ? JSON.stringify([currentId, threshold, warning.low.group,
    warning.low.bucket.id, warning.low.bucket.resetTime, warning.low.percent === 0]) : "";
  useEffect(() => {
    if (!episode) setDismissed("");
  }, [episode]);
  if (!warning || dismissed === episode) return null;
  const { current, low, target } = warning;
  const limit = [low.group, low.bucket.name, low.bucket.window].filter(Boolean).join(" · ");
  return (
    <div className="mb-2 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-[var(--ink)]">
      <Gauge aria-hidden className="w-4 h-4 shrink-0 text-amber-500" />
      <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0">
        <div role="status" className="flex-1 min-w-[130px] text-[12px]">
          <strong>{current.providerName} has {displayPercent(low.percent)} left</strong>
          <div className="text-[11px] text-[var(--ink-muted)]">{limit}</div>
          {target && <div className="text-[11px] text-[var(--ink-muted)]">
            {running ? "Switch after this turn finishes." :
              target.model.name + " · " + (target.percent === undefined ? "Quota unknown" : displayPercent(target.percent) + " left")}
          </div>}
        </div>
        {target && <button type="button" disabled={busy || running}
          className="rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50 disabled:cursor-default"
          onClick={async () => {
            setBusy(true);
            try {
              await update({ providerId: target.provider.providerId, model: target.model.value,
                thoughtLevel: target.provider.defaultThoughtLevel });
            } finally { setBusy(false); }
          }}>
          {busy ? "Switching…" : "Switch to " + target.provider.providerName}
        </button>}
      </div>
      <button type="button" aria-label="Dismiss low quota warning" title="Keep current provider"
        className="p-1 rounded-md cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-surface-hover)]"
        onClick={() => setDismissed(episode)}><X className="w-4 h-4" /></button>
    </div>
  );
}
