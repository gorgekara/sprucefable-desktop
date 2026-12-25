import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  Clock,
  Database,
  Download,
  Film,
  Folder,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  MessagesSquare,
  PanelLeftOpen,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  VolumeX,
  Wrench,
} from "lucide-react";
import type {
  AnalyticsRange,
  AnalyticsTimeBucket,
  AnalyticsToolCategoryKey,
  ExpertSummary,
  ProviderStatus,
  UsageAnalyticsResponse,
} from "@shared/types";
import { api } from "../lib/api";
import {
  handleMacTitlebarDoubleClick,
  handleMacTitlebarMouseDown,
} from "../lib/macWindow";
import { CustomSelect, type CustomSelectOption } from "./CustomSelect";
import { ExpertCharacter } from "./ExpertCharacter";

type ChartMetric = "tokens" | "turns" | "tools" | "value";
type ChartStyle = "bars" | "curve";

interface AnalyticsCanvasProps {
  sidebarOpen: boolean;
  onExpandSidebar: () => void;
  onBackToChat: () => void;
  providersList: ProviderStatus[];
  experts: ExpertSummary[];
  refreshToken: number;
  onRefreshProviders: () => Promise<void> | void;
  onOpenThread: (projectId: string, threadId: string) => void;
  onOpenArchivedThread?: (threadId: string) => void;
  onOpenProviderSettings: (providerId: string) => void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}

const RANGE_OPTIONS: Array<{ value: AnalyticsRange; label: string; fullLabel: string }> = [
  { value: "24h", label: "24H", fullLabel: "Last 24 hours" },
  { value: "7d", label: "7D", fullLabel: "Last 7 days" },
  { value: "30d", label: "30D", fullLabel: "Last 30 days" },
  { value: "90d", label: "90D", fullLabel: "Last 90 days" },
  { value: "all", label: "All", fullLabel: "All time" },
];

const TOKEN_COLORS = {
  cached: "#10B981",
  input: "#6366F1",
  output: "#F59E0B",
  thought: "#A855F7",
};

const TOOL_CATEGORY_COLORS: Record<AnalyticsToolCategoryKey, string> = {
  terminal: "#6366F1",
  read: "#10B981",
  browser: "#38BDF8",
  edit: "#F59E0B",
  subagents: "#EC4899",
  other: "#A855F7",
};

function escapeCsvCell(value: string | number): string {
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatCompactNumber(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return n.toLocaleString();
}

function formatExactNumber(n: number): string {
  return Math.round(n).toLocaleString();
}

function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  if (n < 0.01) return "<$0.01";
  if (n >= 100) return `$${n.toFixed(0)}`;
  return `$${n.toFixed(2)}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

function formatDurationSec(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  if (safe < 60) return `${safe}s`;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function formatShortReset(iso: string | null): string {
  if (!iso) return "Full";
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return "Full";
  const diffMs = target - Date.now();
  if (diffMs <= 0) return "Soon";
  const totalMin = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function humanizeModelName(model: string | null, modelLabelMap: Map<string, string>): string {
  if (!model || model === "default") return "Default model";
  const known = modelLabelMap.get(model);
  if (known) return known;
  return model
    .replace(/^gemini-\d+(?:\.\d+)?-/i, "Gemini ")
    .replace(/^claude-/i, "Claude ")
    .replace(/^gpt-/i, "GPT-")
    .replace(/-/g, " ")
    .replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "Idle";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.floor(diffH / 24);
  if (diffD < 30) return `${diffD}d ago`;
  return new Date(ms).toLocaleDateString();
}

function toolCategoryIcon(category: AnalyticsToolCategoryKey) {
  switch (category) {
    case "terminal":
      return <Terminal className="w-3.5 h-3.5" style={{ color: TOOL_CATEGORY_COLORS.terminal }} />;
    case "browser":
      return <Globe className="w-3.5 h-3.5" style={{ color: TOOL_CATEGORY_COLORS.browser }} />;
    case "edit":
      return <Sparkles className="w-3.5 h-3.5" style={{ color: TOOL_CATEGORY_COLORS.edit }} />;
    case "read":
      return <Layers className="w-3.5 h-3.5" style={{ color: TOOL_CATEGORY_COLORS.read }} />;
    case "subagents":
      return <Users className="w-3.5 h-3.5" style={{ color: TOOL_CATEGORY_COLORS.subagents }} />;
    default:
      return <Wrench className="w-3.5 h-3.5" style={{ color: TOOL_CATEGORY_COLORS.other }} />;
  }
}

interface FlattenedQuotaRing {
  id: string;
  providerId: string;
  providerName: string;
  shortLabel: string;
  subLabel: string;
  pct: number;
  resetLabel: string;
  accentColor: string;
  tooltip: string;
}

function flattenQuotaRings(providersList: ProviderStatus[]): FlattenedQuotaRing[] {
  const byProvider: FlattenedQuotaRing[][] = [];
  for (const prov of providersList) {
    if (!prov.authenticated || !prov.acpConnected) continue;
    const isCodex = prov.providerId === "codex";
    const provRings: FlattenedQuotaRing[] = [];
    for (const group of prov.quotaGroups ?? []) {
      const isGemini = /gemini/i.test(group.name);
      const isThirdParty = /claude|gpt/i.test(group.name) && !isCodex;
      for (const b of group.buckets ?? []) {
        const pct = Math.max(0, Math.min(100, b.remainingFraction * 100));
        // Keep the hero compact: skip redundant 100% duplicate windows when a group has multiple full buckets
        if (isThirdParty && b.window === "5h" && pct >= 99.9) continue;
        const shortLabel = isCodex
          ? `Codex ${b.window === "5h" ? "5h" : b.window === "weekly" || b.window === "7d" ? "7d" : b.window}`
          : isGemini
            ? `Gemini ${b.window === "5h" ? "5h" : "7d"}`
            : isThirdParty
              ? "Claude / GPT"
              : `${prov.providerName.split(" ")[0]} ${b.window}`;
        const subLabel =
          b.window === "5h"
            ? "5h window"
            : b.window === "weekly" || b.window === "7d"
              ? "Weekly"
              : b.window;
        const accentColor =
          pct <= 10
            ? "#F87171"
            : pct <= 25
              ? "#FBBF24"
              : isCodex
                ? "#10B981"
                : isThirdParty
                  ? "#A855F7"
                  : "#6366F1";
        provRings.push({
          id: `${prov.providerId}:${b.id}`,
          providerId: prov.providerId,
          providerName: prov.providerName,
          shortLabel,
          subLabel,
          pct,
          resetLabel: formatShortReset(b.resetTime),
          accentColor,
          tooltip: `${prov.providerName} (${group.name}): ${b.name} ${pct.toFixed(1)}% remaining`,
        });
      }
    }
    if (provRings.length > 0) byProvider.push(provRings);
  }
  // Round-robin across connected providers so Codex is never crowded out by Antigravity buckets
  const selected: FlattenedQuotaRing[] = [];
  let idx = 0;
  while (selected.length < 4) {
    let added = false;
    for (const list of byProvider) {
      if (idx < list.length && selected.length < 4) {
        selected.push(list[idx]);
        added = true;
      }
    }
    if (!added) break;
    idx += 1;
  }
  return selected;
}

function buildSmoothCurvePath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.min(176, Math.max(16, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.min(176, Math.max(16, p2.y - (p3.y - p1.y) / 6));
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export const AnalyticsCanvas: React.FC<AnalyticsCanvasProps> = ({
  sidebarOpen,
  onExpandSidebar,
  onBackToChat,
  providersList,
  experts,
  refreshToken,
  onRefreshProviders,
  onOpenThread,
  onOpenArchivedThread,
  onOpenProviderSettings,
  onNotify,
}) => {
  const uid = useId().replace(/:/g, "");
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [projectId, setProjectId] = useState<string>("");
  const [includeArchived, setIncludeArchived] = useState<boolean>(false);
  const [chartMetric, setChartMetric] = useState<ChartMetric>("tokens");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("bars");
  const [hoveredBucketIdx, setHoveredBucketIdx] = useState<number | null>(null);
  const [hoveredMixKey, setHoveredMixKey] = useState<string | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [showAllModels, setShowAllModels] = useState(false);
  const [showAllExperts, setShowAllExperts] = useState(false);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const fetchGenRef = useRef<number>(0);

  const [data, setData] = useState<UsageAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAnalytics = useCallback(
    async (silent = false) => {
      const gen = ++fetchGenRef.current;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await api.getAnalytics({
          range,
          projectId: projectId || null,
          includeArchived,
        });
        if (gen !== fetchGenRef.current) return;
        setData(res);
      } catch (err) {
        if (gen !== fetchGenRef.current) return;
        setError(err instanceof Error ? err.message : "Could not load usage analytics.");
      } finally {
        if (gen === fetchGenRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [range, projectId, includeArchived]
  );

  useEffect(() => {
    void fetchAnalytics(Boolean(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, projectId, includeArchived, refreshToken]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setExportMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [exportMenuOpen]);

  const modelLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of providersList) {
      for (const m of p.models ?? []) {
        map.set(m.value, m.name);
      }
    }
    return map;
  }, [providersList]);

  const expertMetaBySlug = useMemo(() => {
    const map = new Map<string, ExpertSummary>();
    for (const ex of experts) map.set(ex.slug, ex);
    return map;
  }, [experts]);

  const projectOptions = useMemo<CustomSelectOption[]>(() => {
    const opts: CustomSelectOption[] = [
      { value: "", label: "All projects", description: "Aggregate across every workspace" },
    ];
    for (const p of data?.projects ?? []) {
      opts.push({
        value: p.id,
        label: p.name,
        badge: p.archived ? "Archived" : undefined,
      });
    }
    return opts;
  }, [data?.projects]);

  const quotaRings = useMemo(() => flattenQuotaRings(providersList), [providersList]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchAnalytics(true), Promise.resolve(onRefreshProviders())]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bldy-usage-${data.range}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    setExportMenuOpen(false);
    onNotify?.("success", "Exported usage analytics JSON.");
  };

  const handleExportCsv = () => {
    if (!data) return;
    const headers = [
      "bucket",
      "label",
      "turns",
      "tool_calls",
      "consultations",
      "input_tokens",
      "cached_read_tokens",
      "output_tokens",
      "thought_tokens",
      "total_tokens",
      "est_api_value_usd",
    ];
    const rows = data.timeseries.map((b) =>
      [
        escapeCsvCell(b.bucket),
        escapeCsvCell(b.label),
        b.turns,
        b.toolCalls,
        b.consultations,
        b.inputTokens,
        b.cachedReadTokens,
        b.outputTokens,
        b.thoughtTokens,
        b.totalTokens,
        b.estValueUsd.toFixed(2),
      ].join(",")
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bldy-usage-${data.range}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    setExportMenuOpen(false);
    onNotify?.("success", "Exported usage timeline CSV.");
  };

  const overview = data?.overview;

  const tokenMix = useMemo(() => {
    if (!overview) return [];
    const items = [
      { key: "cached", label: "Cached reads", value: overview.cachedReadTokens, color: TOKEN_COLORS.cached },
      { key: "input", label: "Fresh input", value: overview.inputTokens, color: TOKEN_COLORS.input },
      { key: "output", label: "Output", value: overview.outputTokens, color: TOKEN_COLORS.output },
      { key: "thought", label: "Reasoning", value: overview.thoughtTokens, color: TOKEN_COLORS.thought },
    ];
    const sum = items.reduce((acc, i) => acc + i.value, 0);
    return items.map((i) => ({
      ...i,
      pct: sum > 0 ? Math.round((i.value / sum) * 1000) / 10 : 0,
    }));
  }, [overview]);

  const activeMixItem = useMemo(
    () => (hoveredMixKey ? tokenMix.find((m) => m.key === hoveredMixKey) ?? null : null),
    [hoveredMixKey, tokenMix]
  );

  const timeseries = data?.timeseries ?? [];

  const getBucketMetricValue = useCallback(
    (b: AnalyticsTimeBucket): number => {
      switch (chartMetric) {
        case "turns":
          return b.turns;
        case "tools":
          return b.toolCalls;
        case "value":
          return b.estValueUsd;
        case "tokens":
        default: {
          const splitSum = b.cachedReadTokens + b.inputTokens + b.outputTokens + b.thoughtTokens;
          return splitSum > 0 ? splitSum : b.totalTokens;
        }
      }
    },
    [chartMetric]
  );

  const chartMax = useMemo(() => {
    let max = 0;
    for (const b of timeseries) {
      const v = getBucketMetricValue(b);
      if (v > max) max = v;
    }
    return max > 0 ? max : 1;
  }, [timeseries, getBucketMetricValue]);

  const yAxisTicks = useMemo(() => {
    const formatTick = (val: number): string => {
      if (chartMetric === "value") return formatUsd(val);
      if (chartMetric === "tokens") {
        return val < 1000 ? formatCompactNumber(Math.round(val)) : formatCompactNumber(val);
      }
      return String(Math.round(val));
    };

    if ((chartMetric === "turns" || chartMetric === "tools") && chartMax <= 4) {
      const maxInt = Math.max(1, Math.round(chartMax));
      const ticks: Array<{ frac: number; y: number; label: string }> = [];
      for (let k = 0; k <= maxInt; k++) {
        const frac = k / maxInt;
        ticks.push({ frac, y: 176 - frac * 154, label: String(k) });
      }
      return ticks;
    }

    const rawFracs = [0, 0.25, 0.5, 0.75, 1];
    const bottomLabel = formatTick(0);
    const topLabel = formatTick(chartMax);
    const seen = new Set<string>([bottomLabel, topLabel]);
    const ticks: Array<{ frac: number; y: number; label: string }> = [];
    for (const frac of rawFracs) {
      const val = chartMax * frac;
      const label = frac === 0 ? bottomLabel : frac === 1 ? topLabel : formatTick(val);
      if (frac > 0 && frac < 1 && seen.has(label)) continue;
      seen.add(label);
      ticks.push({ frac, y: 176 - frac * 154, label });
    }
    return ticks;
  }, [chartMax, chartMetric]);

  const curvePoints = useMemo(() => {
    const plotW = 614;
    const slotW = plotW / Math.max(1, timeseries.length);
    return timeseries.map((b, idx) => {
      const val = getBucketMetricValue(b);
      return {
        x: 56 + idx * slotW + slotW / 2,
        y: 176 - (val / chartMax) * 154,
        val,
      };
    });
  }, [timeseries, getBucketMetricValue, chartMax]);

  const curveColor =
    chartMetric === "tools"
      ? "#F59E0B"
      : chartMetric === "value"
        ? "#10B981"
        : chartMetric === "turns"
          ? "#38BDF8"
          : "#6366F1";

  const hourlyMax = useMemo(() => {
    let max = 0;
    for (const h of data?.hourlyProfile ?? []) {
      const v = h.totalTokens + h.turns * 1000;
      if (v > max) max = v;
    }
    return max > 0 ? max : 1;
  }, [data?.hourlyProfile]);

  const hoveredHourPoint = useMemo(() => {
    if (hoveredHour === null || !data?.hourlyProfile) return null;
    return data.hourlyProfile[hoveredHour] ?? null;
  }, [hoveredHour, data?.hourlyProfile]);

  const hoveredBucket =
    hoveredBucketIdx !== null && hoveredBucketIdx >= 0 && hoveredBucketIdx < timeseries.length
      ? timeseries[hoveredBucketIdx]
      : null;

  const activeRangeFullLabel =
    RANGE_OPTIONS.find((r) => r.value === range)?.fullLabel ?? "Last 7 days";
  const selectedProjectLabel =
    projectId && data?.projects.find((p) => p.id === projectId)?.name;

  const maxExpertActivity = useMemo(() => {
    let max = 1;
    for (const ex of data?.byExpert ?? []) {
      const score = ex.consultations + (ex.subagentRuns ?? 0) + ex.forumPosts;
      if (score > max) max = score;
    }
    return max;
  }, [data?.byExpert]);

  const maxThreadTokens = useMemo(() => {
    let max = 1;
    for (const t of data?.topThreads ?? []) {
      if (t.totalTokens > max) max = t.totalTokens;
    }
    return max;
  }, [data?.topThreads]);

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-[var(--bg-canvas)] overflow-hidden">
      {/* Calm, decluttered desktop top bar */}
      <header
        onMouseDown={handleMacTitlebarMouseDown}
        onDoubleClick={handleMacTitlebarDoubleClick}
        className={`h-12 px-4 border-b border-[var(--border)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-canvas)] ${
          !sidebarOpen ? "mac-collapsed-header" : ""
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={onExpandSidebar}
              aria-label="Open sidebar"
              title="Open sidebar"
              className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onBackToChat}
            aria-label="Back to chat"
            className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Chat</span>
          </button>
          <span className="h-3.5 w-px bg-[var(--border)] shrink-0" aria-hidden="true" />
          <h1 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--ink)] truncate">
            Usage & Stats
          </h1>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Clean segmented timeframe pill */}
          <div
            role="group"
            aria-label="Analytics time range"
            className="inline-flex items-center p-0.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border)] h-7"
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = range === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setRange(opt.value)}
                  aria-pressed={active}
                  className={`h-full px-2.5 rounded-[4px] text-[11.5px] font-medium cursor-pointer transition-colors ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Borderless custom project filter (always accessible) */}
          <div className="block">
            <CustomSelect
              value={projectId}
              options={projectOptions}
              onChange={(v) => {
                setProjectId(v);
                const picked = data?.projects.find((p) => p.id === v);
                if (picked?.archived && !includeArchived) {
                  setIncludeArchived(true);
                }
              }}
              ariaLabel="Filter analytics by project"
              variant="ghost"
              className="h-7 min-w-[96px] max-w-[165px]"
              minMenuWidth={220}
              align="right"
              icon={<Folder className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
            />
          </div>

          <span className="hidden sm:inline-block mx-0.5 h-3.5 w-px bg-[var(--border)] shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={() => {
              const next = !includeArchived;
              setIncludeArchived(next);
              if (!next && projectId) {
                const activeProj = data?.projects.find((p) => p.id === projectId);
                if (activeProj?.archived) setProjectId("");
              }
            }}
            aria-pressed={includeArchived}
            title="Include archived projects and threads"
            className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium cursor-pointer transition-colors ${
              includeArchived
                ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Archived</span>
          </button>

          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              disabled={!data}
              onClick={() => setExportMenuOpen((o) => !o)}
              aria-label="Export usage report"
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              className="inline-flex items-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export</span>
            </button>
            {exportMenuOpen && (
              <div
                role="menu"
                aria-label="Export format"
                className="studio-popover absolute right-0 top-8 z-40 w-44 rounded-xl p-1 space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportJson}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left text-[12px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-between cursor-pointer"
                >
                  <span>Full JSON snapshot</span>
                  <span className="text-[10px] font-mono text-[var(--ink-muted)]">.json</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportCsv}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left text-[12px] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-between cursor-pointer"
                >
                  <span>Timeline CSV</span>
                  <span className="text-[10px] font-mono text-[var(--ink-muted)]">.csv</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={refreshing}
            aria-label="Refresh usage analytics"
            title="Refresh local telemetry and live quotas"
            className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* Editorial scrollable telemetry canvas */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-6">
        <div className="max-w-[1140px] mx-auto space-y-6 pb-10">
          {loading && !data ? (
            <div className="py-28 flex flex-col items-center justify-center gap-3 text-[var(--ink-muted)]">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-ink)]" />
              <span className="text-[12.5px]">Computing local telemetry...</span>
            </div>
          ) : error && !data ? (
            <div className="p-5 rounded-2xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] text-[13px] flex items-center justify-between gap-4">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void fetchAnalytics(false)}
                className="px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] text-[var(--ink)] text-[12px] font-medium cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : data && overview ? (
            <>
              {error && (
                <div
                  role="alert"
                  className="px-4 py-2.5 rounded-xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] text-[12px] flex items-center justify-between gap-3"
                >
                  <span>Could not refresh telemetry: {error}</span>
                  <button
                    type="button"
                    onClick={() => void fetchAnalytics(false)}
                    className="px-2.5 py-1 rounded-md bg-[var(--bg-surface)] text-[var(--ink)] text-[11.5px] font-medium cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}
              {/* HERO SPOTLIGHT BANNER: Unified Compute Overview + Circular Live Quota Gauges */}
              <section
                aria-label="Usage overview and live provider quotas"
                className="relative rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden"
                style={{
                  backgroundImage:
                    "radial-gradient(640px circle at 12% 0%, rgba(99, 102, 241, 0.13), transparent 58%), radial-gradient(520px circle at 92% 10%, rgba(16, 185, 129, 0.10), transparent 56%)",
                }}
              >
                <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                  {/* Left: Sculpted hero figure + hairline stat ribbon + token spectrum */}
                  <div className="lg:col-span-7 space-y-5">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                        <span>Total compute volume</span>
                        <span className="opacity-40">/</span>
                        <span className="text-[var(--ink-secondary)]">
                          {activeRangeFullLabel}
                          {selectedProjectLabel ? ` in ${selectedProjectLabel}` : ""}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-3 flex-wrap">
                        <span className="text-[42px] font-semibold tracking-[-0.035em] text-[var(--ink)] tabular-nums leading-none">
                          {formatCompactNumber(overview.totalTokens)}
                        </span>
                        <span className="text-[14px] text-[var(--ink-muted)] font-normal">
                          tokens
                        </span>
                        {overview.deltas?.tokensPct !== null && overview.deltas?.tokensPct !== undefined && (
                          <span
                            title={`Previous equal period: ${formatCompactNumber(overview.deltas.prevTotalTokens)} tokens`}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums ${
                              overview.deltas.tokensPct >= 0
                                ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                                : "bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                            }`}
                          >
                            {overview.deltas.tokensPct >= 0 ? "+" : ""}
                            {overview.deltas.tokensPct.toFixed(1)}% vs prev
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono bg-[var(--success)]/14 text-[var(--success)]">
                          {overview.cacheHitRatePct.toFixed(1)}% cached
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
                          ~{formatCompactNumber(overview.avgTokensPerTurn)} / turn
                        </span>
                      </div>
                    </div>

                    {/* Hairline-divided KPI strip (zero heavy nested boxes) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-[var(--border)]">
                      <div>
                        <div className="text-[11px] text-[var(--ink-muted)]">Cache Savings</div>
                        <div className="mt-1 text-[18px] font-semibold text-[var(--success)] tabular-nums leading-tight">
                          ~{formatUsd(overview.estimatedCacheSavingsUsd)}
                        </div>
                        <div className="mt-0.5 text-[10.5px] font-mono text-[var(--ink-muted)]">
                          {formatCompactNumber(overview.cachedReadTokens)} hits
                        </div>
                      </div>

                      <div className="sm:pl-4 sm:border-l sm:border-[var(--border)]">
                        <div className="text-[11px] text-[var(--ink-muted)]">Est. API Value</div>
                        <div className="mt-1 flex items-baseline gap-1.5">
                          <span className="text-[18px] font-semibold text-[var(--ink)] tabular-nums leading-tight">
                            {formatUsd(overview.estimatedApiValueUsd)}
                          </span>
                          {overview.deltas?.estValueUsdPct !== null &&
                            overview.deltas?.estValueUsdPct !== undefined && (
                              <span
                                title={`Previous equal period: ${formatUsd(overview.deltas.prevEstimatedApiValueUsd)}`}
                                className="text-[10.5px] font-mono tabular-nums text-[var(--ink-muted)]"
                              >
                                {overview.deltas.estValueUsdPct >= 0 ? "+" : ""}
                                {overview.deltas.estValueUsdPct.toFixed(0)}%
                              </span>
                            )}
                        </div>
                        <div className="mt-0.5 text-[10.5px] text-[var(--ink-muted)]">
                          Plan covered
                        </div>
                      </div>

                      <div className="sm:pl-4 sm:border-l sm:border-[var(--border)]">
                        <div className="text-[11px] text-[var(--ink-muted)]">Agent Runs</div>
                        <div className="mt-1 flex items-baseline gap-1.5">
                          <span className="text-[18px] font-semibold text-[var(--ink)] tabular-nums leading-tight">
                            {overview.assistantTurns}
                            <span className="text-[12px] font-normal text-[var(--ink-muted)]">
                              {" "}
                              / {overview.totalToolCalls} tools
                            </span>
                          </span>
                          {overview.deltas?.turnsPct !== null &&
                            overview.deltas?.turnsPct !== undefined && (
                              <span
                                title={`Previous equal period: ${overview.deltas.prevAssistantTurns} turns`}
                                className="text-[10.5px] font-mono tabular-nums text-[var(--ink-muted)]"
                              >
                                {overview.deltas.turnsPct >= 0 ? "+" : ""}
                                {overview.deltas.turnsPct.toFixed(0)}%
                              </span>
                            )}
                        </div>
                        <div className="mt-0.5 text-[10.5px] font-mono text-[var(--ink-muted)]">
                          {overview.totalToolCalls > 0
                            ? `${overview.toolSuccessRatePct.toFixed(0)}% tool ok`
                            : "No tool calls"}
                        </div>
                      </div>

                      <div className="sm:pl-4 sm:border-l sm:border-[var(--border)]">
                        <div className="text-[11px] text-[var(--ink-muted)]">Cadence</div>
                        <div className="mt-1 text-[18px] font-semibold text-[var(--ink)] tabular-nums leading-tight">
                          {overview.currentStreakDays > 0
                            ? `${overview.currentStreakDays}d`
                            : `${overview.activeDays}d`}
                          <span className="text-[12px] font-normal text-[var(--ink-muted)]">
                            {overview.currentStreakDays > 0 ? " streak" : " active"}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10.5px] font-mono text-[var(--ink-muted)]">
                          {overview.peakHourLocal !== null
                            ? `Peak ${String(overview.peakHourLocal).padStart(2, "0")}:00`
                            : "No peak yet"}
                        </div>
                      </div>
                    </div>

                    {/* Sleek proportional Token Spectrum Bar */}
                    <div className="space-y-2">
                      <div className="h-2 w-full rounded-full bg-[var(--bg-canvas)]/90 overflow-hidden flex gap-[2px] p-[1px]">
                        {tokenMix.map((seg) =>
                          seg.pct > 0 ? (
                            <div
                              key={seg.key}
                              onMouseEnter={() => setHoveredMixKey(seg.key)}
                              onMouseLeave={() => setHoveredMixKey(null)}
                              title={`${seg.label}: ${formatExactNumber(seg.value)} (${seg.pct}%)`}
                              style={{
                                width: `${Math.max(1.5, seg.pct)}%`,
                                backgroundColor: seg.color,
                                opacity: hoveredMixKey && hoveredMixKey !== seg.key ? 0.35 : 0.92,
                              }}
                              className="h-full rounded-full transition-opacity cursor-pointer"
                            />
                          ) : null
                        )}
                      </div>
                      <div className="flex items-center gap-4 flex-wrap text-[11px]">
                        {tokenMix.map((seg) => (
                          <button
                            key={seg.key}
                            type="button"
                            onMouseEnter={() => setHoveredMixKey(seg.key)}
                            onMouseLeave={() => setHoveredMixKey(null)}
                            className={`inline-flex items-center gap-1.5 cursor-pointer transition-opacity ${
                              hoveredMixKey && hoveredMixKey !== seg.key ? "opacity-45" : "opacity-100"
                            }`}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: seg.color }}
                            />
                            <span className="text-[var(--ink-secondary)]">{seg.label}</span>
                            <span className="font-mono text-[var(--ink-muted)]">
                              {formatCompactNumber(seg.value)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Right: Circular Radial Live Subscription Quota Gauges */}
                  <div className="lg:col-span-5 lg:pl-6 lg:border-l lg:border-[var(--border)] space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            quotaRings.length > 0 ? "bg-[var(--success)]" : "bg-[var(--ink-muted)]/50"
                          }`}
                        />
                        <span className="text-[11px] font-mono uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                          Live Quotas
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 text-[11px]">
                        {providersList.map((p) => (
                          <button
                            key={p.providerId}
                            type="button"
                            onClick={() => onOpenProviderSettings(p.providerId)}
                            className="inline-flex items-center gap-1 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                          >
                            <span>{p.providerId === "codex" ? "Codex" : "Antigravity"}</span>
                            <ArrowUpRight className="w-3 h-3 opacity-70" />
                          </button>
                        ))}
                      </div>
                    </div>

                    {quotaRings.length === 0 ? (
                      <div className="py-8 text-center text-[12px] text-[var(--ink-muted)]">
                        Connect Antigravity or Codex in Settings to view live subscription quota rings.
                      </div>
                    ) : (
                      <div
                        className={`grid gap-3 ${
                          quotaRings.length >= 4
                            ? "grid-cols-2 sm:grid-cols-4 lg:grid-cols-2"
                            : quotaRings.length === 3
                              ? "grid-cols-3"
                              : "grid-cols-2"
                        }`}
                      >
                        {quotaRings.map((ring) => {
                          const radius = 26;
                          const circumference = 2 * Math.PI * radius;
                          const filled = (ring.pct / 100) * circumference;
                          return (
                            <button
                              key={ring.id}
                              type="button"
                              title={ring.tooltip}
                              onClick={() => onOpenProviderSettings(ring.providerId)}
                              className="group flex items-center gap-2.5 p-2 rounded-xl bg-[var(--bg-canvas)]/65 hover:bg-[var(--bg-canvas)] border border-[var(--border)]/70 hover:border-[var(--border-strong)] text-left cursor-pointer transition-all"
                            >
                              <div className="relative w-11 h-11 shrink-0">
                                <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90">
                                  <circle
                                    cx="32"
                                    cy="32"
                                    r={radius}
                                    fill="none"
                                    stroke="var(--bg-subtle-hover)"
                                    strokeWidth="5.5"
                                  />
                                  <circle
                                    cx="32"
                                    cy="32"
                                    r={radius}
                                    fill="none"
                                    stroke={ring.accentColor}
                                    strokeWidth="5.5"
                                    strokeLinecap="round"
                                    strokeDasharray={`${filled} ${circumference}`}
                                    style={{
                                      filter: `drop-shadow(0 0 5px ${ring.accentColor}45)`,
                                    }}
                                  />
                                </svg>
                                <div className="absolute inset-0 flex items-center justify-center">
                                  <span className="text-[10.5px] font-semibold font-mono text-[var(--ink)] tabular-nums">
                                    {ring.pct >= 99.5
                                      ? "100%"
                                      : `${ring.pct.toFixed(ring.pct < 10 ? 1 : 0)}%`}
                                  </span>
                                </div>
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-[11.5px] font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent-ink)] transition-colors">
                                  {ring.shortLabel}
                                </div>
                                <div className="text-[10px] text-[var(--ink-muted)] mt-0.5 truncate">
                                  {ring.subLabel}
                                </div>
                                <div className="text-[10px] font-mono text-[var(--ink-secondary)] mt-0.5 truncate">
                                  {ring.resetLabel === "Full"
                                    ? "Full quota"
                                    : `Resets ${ring.resetLabel}`}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* ROW 2: Activity Timeline (Bars / Smooth Curve) + Token Ring & 24-Hour Equalizer */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Activity Timeline */}
                <div className="lg:col-span-8 p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] flex flex-col gap-3">
                  <div className="space-y-1.5">
                    {/* Row 1: Title + controls only (never affected by hover text width) */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h2 className="text-[13.5px] font-semibold text-[var(--ink)] shrink-0">
                        Activity Timeline
                      </h2>

                      <div className="flex items-center gap-2 shrink-0">
                        {/* Bars vs Smooth Curve switch */}
                        <div
                          role="group"
                          aria-label="Chart style"
                          className="inline-flex items-center p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] h-7"
                        >
                          {(
                            [
                              { id: "bars", label: "Bars" },
                              { id: "curve", label: "Curve" },
                            ] as const
                          ).map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => setChartStyle(s.id)}
                              aria-pressed={chartStyle === s.id}
                              className={`h-full px-2 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors ${
                                chartStyle === s.id
                                  ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                              }`}
                            >
                              {s.label}
                            </button>
                          ))}
                        </div>

                        {/* Metric switcher */}
                        <div
                          role="group"
                          aria-label="Chart metric"
                          className="inline-flex items-center p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] h-7"
                        >
                          {(
                            [
                              { id: "tokens", label: "Tokens" },
                              { id: "turns", label: "Turns" },
                              { id: "tools", label: "Tools" },
                              { id: "value", label: "Value" },
                            ] as const
                          ).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setChartMetric(m.id)}
                              aria-pressed={chartMetric === m.id}
                              className={`h-full px-2 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors ${
                                chartMetric === m.id
                                  ? "bg-[var(--bg-surface)] text-[var(--ink)] shadow-xs"
                                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Row 2: Dedicated full-width fixed-height hover readout (guaranteed 0px shift) */}
                    <div className="h-5 flex items-center gap-3 overflow-hidden whitespace-nowrap text-[11.5px] font-mono tabular-nums">
                      {hoveredBucket ? (
                        <>
                          <span className="text-[var(--ink)] font-semibold shrink-0">
                            {hoveredBucket.label}
                          </span>
                          <span className="text-[var(--ink-secondary)] shrink-0">
                            {formatCompactNumber(hoveredBucket.totalTokens)} tok
                          </span>
                          <span className="text-[var(--success)] shrink-0">
                            {formatCompactNumber(hoveredBucket.cachedReadTokens)} cached
                          </span>
                          <span className="text-[var(--ink-muted)] shrink-0">
                            {hoveredBucket.turns}t / {hoveredBucket.toolCalls} tools
                          </span>
                          <span className="text-[var(--accent-ink)] shrink-0">
                            {formatUsd(hoveredBucket.estValueUsd)}
                          </span>
                        </>
                      ) : (
                        <span className="text-[var(--ink-muted)] font-sans truncate">
                          Hover any point to inspect exact token, turn, and tool counts
                        </span>
                      )}
                    </div>
                  </div>

                  <svg
                    viewBox="0 0 680 212"
                    className="w-full h-[212px] select-none"
                    role="img"
                    aria-label="Usage activity over time"
                    onMouseLeave={() => setHoveredBucketIdx(null)}
                  >
                    <defs>
                      <linearGradient id={`${uid}-grad-cached`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#34D399" stopOpacity="0.96" />
                        <stop offset="100%" stopColor="#059669" stopOpacity="0.72" />
                      </linearGradient>
                      <linearGradient id={`${uid}-grad-input`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#818CF8" stopOpacity="0.96" />
                        <stop offset="100%" stopColor="#4F46E5" stopOpacity="0.78" />
                      </linearGradient>
                      <linearGradient id={`${uid}-grad-output`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FBBF24" stopOpacity="0.96" />
                        <stop offset="100%" stopColor="#D97706" stopOpacity="0.78" />
                      </linearGradient>
                      <linearGradient id={`${uid}-grad-thought`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#C084FC" stopOpacity="0.96" />
                        <stop offset="100%" stopColor="#9333EA" stopOpacity="0.78" />
                      </linearGradient>
                      <linearGradient id={`${uid}-area`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={curveColor} stopOpacity="0.32" />
                        <stop offset="100%" stopColor={curveColor} stopOpacity="0.01" />
                      </linearGradient>
                    </defs>

                    {/* Soft horizontal gridlines */}
                    {yAxisTicks.map(({ frac, y, label }) => (
                      <g key={`${frac}-${label}`}>
                        <line
                          x1="54"
                          x2="672"
                          y1={y}
                          y2={y}
                          stroke="var(--border)"
                          strokeOpacity={frac === 0 ? 0.9 : 0.65}
                          strokeDasharray={frac === 0 ? undefined : "2 4"}
                          strokeWidth="1"
                        />
                        <text
                          x="48"
                          y={y + 3.5}
                          textAnchor="end"
                          fill="var(--ink-muted)"
                          fontSize="10"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {label}
                        </text>
                      </g>
                    ))}

                    {/* Smooth glowing area & curve when Curve style is active */}
                    {chartStyle === "curve" && curvePoints.length > 0 && (
                      <g>
                        <path
                          d={`${buildSmoothCurvePath(curvePoints)} L ${curvePoints[curvePoints.length - 1].x.toFixed(1)} 176 L ${curvePoints[0].x.toFixed(1)} 176 Z`}
                          fill={`url(#${uid}-area)`}
                        />
                        <path
                          d={buildSmoothCurvePath(curvePoints)}
                          fill="none"
                          stroke={curveColor}
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          style={{ filter: `drop-shadow(0 0 6px ${curveColor}66)` }}
                        />
                      </g>
                    )}

                    {/* Per-bucket hit columns, rounded bars / curve markers, and X-axis ticks */}
                    {timeseries.map((bucket, idx) => {
                      const plotW = 614;
                      const slotW = plotW / Math.max(1, timeseries.length);
                      const barW = Math.max(1.5, Math.min(34, slotW * 0.64));
                      const x = 56 + idx * slotW + (slotW - barW) / 2;
                      const isHovered = hoveredBucketIdx === idx;
                      const totalVal = getBucketMetricValue(bucket);
                      const totalH = totalVal > 0 ? Math.max(4, (totalVal / chartMax) * 154) : 0;

                      const rawSegments =
                        chartMetric === "tokens" && totalVal > 0
                          ? [
                              { val: bucket.cachedReadTokens, fill: `url(#${uid}-grad-cached)` },
                              { val: bucket.inputTokens, fill: `url(#${uid}-grad-input)` },
                              { val: bucket.outputTokens, fill: `url(#${uid}-grad-output)` },
                              { val: bucket.thoughtTokens, fill: `url(#${uid}-grad-thought)` },
                            ]
                          : [
                              {
                                val: totalVal,
                                fill:
                                  chartMetric === "tools"
                                    ? `url(#${uid}-grad-output)`
                                    : chartMetric === "value"
                                      ? `url(#${uid}-grad-cached)`
                                      : `url(#${uid}-grad-input)`,
                              },
                            ];

                      const nonZeroSegs =
                        rawSegments.filter((s) => s.val > 0).length > 0
                          ? rawSegments.filter((s) => s.val > 0)
                          : totalVal > 0
                            ? [{ val: totalVal, fill: `url(#${uid}-grad-input)` }]
                            : [];
                      let currentY = 176;
                      const labelStep = Math.max(1, Math.ceil(timeseries.length / 7));
                      const lastIdx = timeseries.length - 1;
                      const showXLabel =
                        idx === 0 ||
                        idx === lastIdx ||
                        (idx % labelStep === 0 && lastIdx - idx >= Math.max(1, Math.ceil(labelStep * 0.55)));
                      const pt = curvePoints[idx];

                      return (
                        <g
                          key={bucket.bucket}
                          onMouseEnter={() => setHoveredBucketIdx(idx)}
                          className="cursor-pointer"
                        >
                          <rect
                            x={56 + idx * slotW}
                            y={14}
                            width={slotW}
                            height={164}
                            fill="var(--bg-subtle-hover)"
                            opacity={isHovered ? 0.55 : 0}
                            rx="6"
                          />

                          {chartStyle === "bars" ? (
                            totalH > 0 ? (
                              nonZeroSegs.map((seg, sIdx) => {
                                const rawH = (seg.val / totalVal) * totalH;
                                const h = Math.max(0.75, Math.min(rawH, Math.max(0, currentY - 16)));
                                currentY -= h;
                                const isTop = sIdx === nonZeroSegs.length - 1;
                                const clampedY = Math.max(16, currentY);
                                return (
                                  <rect
                                    key={sIdx}
                                    x={x}
                                    y={clampedY}
                                    width={barW}
                                    height={h}
                                    fill={seg.fill}
                                    rx={isTop ? Math.min(5, barW / 2) : 0.75}
                                    opacity={hoveredBucketIdx === null || isHovered ? 0.96 : 0.42}
                                  />
                                );
                              })
                            ) : (
                              <rect
                                x={x}
                                y={173.5}
                                width={barW}
                                height={2.5}
                                fill="var(--border-strong)"
                                opacity={0.4}
                                rx={Math.min(1.5, barW / 2)}
                              />
                            )
                          ) : (
                            pt &&
                            (totalVal > 0 || isHovered) && (
                              <g>
                                {isHovered && (
                                  <line
                                    x1={pt.x}
                                    x2={pt.x}
                                    y1={pt.y}
                                    y2={176}
                                    stroke={curveColor}
                                    strokeOpacity="0.35"
                                    strokeDasharray="2 3"
                                  />
                                )}
                                <circle
                                  cx={pt.x}
                                  cy={pt.y}
                                  r={isHovered ? 5.5 : 3.2}
                                  fill={curveColor}
                                  stroke="var(--bg-surface)"
                                  strokeWidth="2"
                                />
                              </g>
                            )
                          )}

                          {showXLabel && (
                            <text
                              x={
                                idx === lastIdx && timeseries.length > 14
                                  ? 672
                                  : idx === 0 && timeseries.length > 14
                                    ? 56
                                    : x + barW / 2
                              }
                              y={198}
                              textAnchor={
                                idx === lastIdx && timeseries.length > 14
                                  ? "end"
                                  : idx === 0 && timeseries.length > 14
                                    ? "start"
                                    : "middle"
                              }
                              fill={isHovered ? "var(--ink)" : "var(--ink-muted)"}
                              fontSize="10"
                              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                            >
                              {bucket.label}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {/* Right: Interactive Token Ring + 24-Hour Capsule Equalizer */}
                <div className="lg:col-span-4 p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] flex flex-col justify-between gap-5">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-[13.5px] font-semibold text-[var(--ink)]">
                        Token Mix
                      </h2>
                      <span
                        title="Share of assistant output tokens spent on reasoning"
                        className="text-[11px] font-mono text-[var(--ink-muted)]"
                      >
                        {overview.reasoningSharePct.toFixed(0)}% reasoning of output
                      </span>
                    </div>

                    <div className="flex items-center gap-3.5">
                      {/* Sculpted SVG Donut with hover focus */}
                      <div className="relative w-[94px] h-[94px] shrink-0">
                        <svg viewBox="0 0 112 112" className="w-full h-full -rotate-90">
                          <circle
                            cx="56"
                            cy="56"
                            r="42"
                            fill="none"
                            stroke="var(--bg-canvas)"
                            strokeWidth="12"
                          />
                          {(() => {
                            const r = 42;
                            const circumference = 2 * Math.PI * r;
                            let offset = 0;
                            return tokenMix.map((seg) => {
                              if (seg.pct <= 0) return null;
                              const rawDash = (seg.pct / 100) * circumference;
                              const gap = tokenMix.filter((t) => t.pct > 0).length > 1 ? 3 : 0;
                              const dash = Math.max(2, rawDash - gap);
                              const isHighlighted = hoveredMixKey === seg.key;
                              const el = (
                                <circle
                                  key={seg.key}
                                  cx="56"
                                  cy="56"
                                  r={r}
                                  fill="none"
                                  stroke={seg.color}
                                  strokeWidth={isHighlighted ? 14 : 11}
                                  strokeLinecap="round"
                                  strokeDasharray={`${dash} ${circumference}`}
                                  strokeDashoffset={-offset}
                                  opacity={hoveredMixKey && !isHighlighted ? 0.35 : 0.96}
                                  onMouseEnter={() => setHoveredMixKey(seg.key)}
                                  onMouseLeave={() => setHoveredMixKey(null)}
                                  className="transition-all cursor-pointer"
                                />
                              );
                              offset += rawDash;
                              return el;
                            });
                          })()}
                        </svg>
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-2">
                          <span className="text-[14px] font-semibold font-mono text-[var(--ink)] leading-tight tabular-nums">
                            {formatCompactNumber(
                              activeMixItem ? activeMixItem.value : overview.totalTokens
                            )}
                          </span>
                          <span className="text-[9.5px] text-[var(--ink-muted)] truncate max-w-[68px] mt-0.5">
                            {activeMixItem ? activeMixItem.label.split(" ")[0] : "total"}
                          </span>
                        </div>
                      </div>

                      <div className="flex-1 min-w-0 space-y-2">
                        {tokenMix.map((seg) => {
                          const highlighted = hoveredMixKey === seg.key;
                          return (
                            <button
                              key={seg.key}
                              type="button"
                              onMouseEnter={() => setHoveredMixKey(seg.key)}
                              onMouseLeave={() => setHoveredMixKey(null)}
                              className={`w-full flex items-center justify-between gap-2 text-[11.5px] cursor-pointer transition-opacity ${
                                hoveredMixKey && !highlighted ? "opacity-45" : "opacity-100"
                              }`}
                            >
                              <span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--ink-secondary)]">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: seg.color }}
                                />
                                <span className="truncate">
                                  {seg.key === "cached"
                                    ? "Cached"
                                    : seg.key === "input"
                                      ? "Input"
                                      : seg.label}
                                </span>
                              </span>
                              <span className="font-mono text-[11px] text-[var(--ink)] tabular-nums shrink-0">
                                {seg.pct.toFixed(1)}%
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* 24-Hour Capsule Equalizer */}
                  <div className="pt-4 border-t border-[var(--border)] space-y-2.5">
                    <div className="h-5 flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="font-medium text-[var(--ink)] flex items-center gap-1.5 shrink-0">
                        <Clock className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                        <span>24-Hour Rhythm</span>
                      </span>
                      <span className="font-mono text-[10.5px] text-[var(--ink-secondary)] truncate whitespace-nowrap tabular-nums">
                        {hoveredHourPoint
                          ? `${hoveredHourPoint.label} · ${hoveredHourPoint.turns}t · ${formatCompactNumber(hoveredHourPoint.totalTokens)}`
                          : overview.peakHourLocal !== null
                            ? `Peak ${String(overview.peakHourLocal).padStart(2, "0")}:00`
                            : "Local time"}
                      </span>
                    </div>
                    <div
                      className="h-14 flex items-end gap-[4px]"
                      onMouseLeave={() => setHoveredHour(null)}
                    >
                      {data.hourlyProfile.map((h) => {
                        const score = h.totalTokens + h.turns * 1000;
                        const pct = score > 0 ? Math.max(14, (score / hourlyMax) * 100) : 8;
                        const isPeak = overview.peakHourLocal === h.hour && score > 0;
                        const isHov = hoveredHour === h.hour;
                        return (
                          <div
                            key={h.hour}
                            onMouseEnter={() => setHoveredHour(h.hour)}
                            className="flex-1 h-full flex items-end cursor-pointer"
                          >
                            <div
                              className="w-full rounded-full transition-all"
                              style={{
                                height: `${pct}%`,
                                background:
                                  isPeak || isHov
                                    ? "linear-gradient(180deg, #818CF8 0%, #6366F1 100%)"
                                    : score > 0
                                      ? "rgba(99, 102, 241, 0.45)"
                                      : "var(--border-strong)",
                                opacity: score > 0 || isHov ? 1 : 0.4,
                                boxShadow:
                                  isPeak || isHov
                                    ? "0 0 8px rgba(99, 102, 241, 0.45)"
                                    : undefined,
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between text-[9.5px] font-mono text-[var(--ink-muted)]">
                      <span>00:00</span>
                      <span>06:00</span>
                      <span>12:00</span>
                      <span>18:00</span>
                      <span>23:00</span>
                    </div>
                  </div>
                </div>
              </section>

              {/* ROW 3: Models & Providers + Tool Execution (clean hairline-divided rows) */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Models & Providers */}
                <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] flex flex-col justify-between gap-4">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[13.5px] font-semibold text-[var(--ink)]">
                        Models & Providers
                      </h2>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--ink-muted)]">
                        {data.byProvider.map((p) => (
                          <span key={p.providerId}>
                            {p.providerId === "codex" ? "Codex" : "AGY"} {p.sharePct.toFixed(0)}%
                          </span>
                        ))}
                      </div>
                    </div>

                    {data.byModel.length === 0 ? (
                      <div className="py-10 text-center text-[12px] text-[var(--ink-muted)]">
                        No model turns recorded in this timeframe yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--border)]/60">
                        {(showAllModels ? data.byModel : data.byModel.slice(0, 6)).map((m) => {
                          const isCodex = m.providerId === "codex";
                          return (
                            <div key={`${m.providerId}:${m.model}`} className="py-3 first:pt-0 last:pb-0 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      isCodex ? "bg-[#10B981]" : "bg-[#6366F1]"
                                    }`}
                                  />
                                  <span className="text-[13px] font-medium text-[var(--ink)] truncate">
                                    {humanizeModelName(m.model, modelLabelMap)}
                                  </span>
                                  <span className="text-[10px] font-mono text-[var(--ink-muted)]">
                                    {isCodex ? "Codex" : "AGY"}
                                  </span>
                                </div>
                                <div className="flex items-baseline gap-2.5 font-mono shrink-0">
                                  <span className="text-[12.5px] font-semibold text-[var(--ink)] tabular-nums">
                                    {formatCompactNumber(m.totalTokens)}
                                  </span>
                                  <span className="text-[11px] text-[var(--ink-muted)] tabular-nums">
                                    {formatUsd(m.estValueUsd)}
                                  </span>
                                </div>
                              </div>
                              <div className="h-1 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${Math.max(3, m.sharePct)}%`,
                                    background: isCodex
                                      ? "linear-gradient(90deg, #10B981, #34D399)"
                                      : "linear-gradient(90deg, #6366F1, #818CF8)",
                                  }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--ink-muted)]">
                                <span>
                                  {m.turns} {m.turns === 1 ? "turn" : "turns"} in {m.threads}{" "}
                                  {m.threads === 1 ? "thread" : "threads"}
                                </span>
                                <span>
                                  {m.cacheHitRatePct.toFixed(0)}% cache / {m.sharePct.toFixed(1)}% share
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {data.byModel.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setShowAllModels((v) => !v)}
                        className="text-[11px] text-[var(--accent-ink)] hover:underline cursor-pointer"
                      >
                        {showAllModels
                          ? "Show top 6 models"
                          : `Show all ${data.byModel.length} models`}
                      </button>
                    )}
                  </div>
                </div>

                {/* Tool Execution & Reliability */}
                <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] flex flex-col justify-between gap-4">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[13.5px] font-semibold text-[var(--ink)]">
                        Tool Execution
                      </h2>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--success)]">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>
                          {overview.totalToolCalls > 0
                            ? `${overview.toolSuccessRatePct.toFixed(1)}% reliable`
                            : "No tool runs"}
                        </span>
                      </span>
                    </div>

                    <div className="space-y-3">
                      {data.byToolCategory.map((cat) => {
                        const color = TOOL_CATEGORY_COLORS[cat.category];
                        return (
                          <div key={cat.category} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[12.5px]">
                              <span className="inline-flex items-center gap-2 text-[var(--ink)] min-w-0">
                                {toolCategoryIcon(cat.category)}
                                <span className="truncate">{cat.label}</span>
                              </span>
                              <div className="flex items-center gap-2 font-mono text-[11px] shrink-0">
                                <span className="text-[var(--ink)] font-semibold tabular-nums">
                                  {cat.count.toLocaleString()}
                                </span>
                                {cat.failed > 0 && (
                                  <span className="text-[var(--warning)]">{cat.failed} err</span>
                                )}
                                <span className="text-[var(--ink-muted)] w-8 text-right">
                                  {cat.sharePct.toFixed(0)}%
                                </span>
                              </div>
                            </div>
                            <div className="h-1.5 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${cat.count > 0 ? Math.max(3, cat.sharePct) : 0}%`,
                                  backgroundColor: color,
                                  opacity: 0.88,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Clean quiet health footer */}
                  <div className="pt-3.5 border-t border-[var(--border)] flex items-center justify-between gap-3 flex-wrap text-[11px] font-mono text-[var(--ink-muted)]">
                    <span>
                      Completion{" "}
                      <strong className="text-[var(--success)] font-semibold">
                        {overview.assistantTurns > 0
                          ? `${overview.completionSuccessRatePct.toFixed(0)}%`
                          : "N/A"}
                      </strong>
                    </span>
                    <span>
                      Stopped <strong className="text-[var(--ink)]">{overview.cancelledTurns}</strong>
                    </span>
                    <span>
                      Errors{" "}
                      <strong
                        className={
                          overview.errorTurns > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"
                        }
                      >
                        {overview.errorTurns}
                      </strong>
                    </span>
                  </div>
                </div>
              </section>

              {/* ROW 4: Expert Squad Intelligence + Projects & Local Footprint */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Expert Team & Forum */}
                <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] flex flex-col justify-between gap-4">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[13.5px] font-semibold text-[var(--ink)]">
                        Expert Squad & Forum
                      </h2>
                      <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                        {overview.expertConsultations} briefs ({overview.avgConsultationMs}ms avg)
                      </span>
                    </div>

                    {data.byExpert.length === 0 ? (
                      <div className="py-10 text-center text-[12px] text-[var(--ink-muted)]">
                        No expert consultations recorded in this timeframe yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--border)]/60">
                        {(showAllExperts ? data.byExpert : data.byExpert.slice(0, 6)).map((ex) => {
                          const liveMeta = expertMetaBySlug.get(ex.slug);
                          const accent = liveMeta?.color ?? ex.color;
                          const totalHits = ex.consultations + (ex.subagentRuns ?? 0);
                          const activityPct = Math.round(
                            ((totalHits + ex.forumPosts) / maxExpertActivity) * 100
                          );
                          return (
                            <div
                              key={ex.slug}
                              className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <ExpertCharacter
                                  slug={ex.slug}
                                  color={accent}
                                  avatar={liveMeta?.avatar}
                                  category={liveMeta?.category}
                                  role={ex.role}
                                  size={28}
                                  framed
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[12.5px] font-medium text-[var(--ink)] truncate">
                                      {ex.name}
                                    </span>
                                    <div className="flex items-center gap-2.5 text-[11px] font-mono shrink-0">
                                      <span className="text-[var(--ink)] font-semibold">
                                        {totalHits}x
                                      </span>
                                      {ex.forumPosts > 0 && (
                                        <span className="inline-flex items-center gap-0.5 text-[var(--accent-ink)]">
                                          <MessagesSquare className="w-3 h-3" />
                                          {ex.forumPosts}
                                        </span>
                                      )}
                                      <span className="text-[var(--ink-muted)] w-12 text-right">
                                        {ex.avgDurationMs > 0
                                          ? `${ex.avgDurationMs}ms`
                                          : (ex.subagentRuns ?? 0) > 0
                                            ? "Agent"
                                            : "Forum"}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="mt-1.5 h-1 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                                    <div
                                      className="h-full rounded-full"
                                      style={{
                                        width: `${Math.max(6, activityPct)}%`,
                                        backgroundColor: accent,
                                        opacity: 0.85,
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {data.byExpert.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setShowAllExperts((v) => !v)}
                        className="text-[11px] text-[var(--accent-ink)] hover:underline cursor-pointer"
                      >
                        {showAllExperts
                          ? "Show top 6 experts"
                          : `Show all ${data.byExpert.length} experts`}
                      </button>
                    )}
                  </div>

                  <div className="pt-3.5 border-t border-[var(--border)] flex items-center justify-between gap-3 flex-wrap text-[11px] font-mono text-[var(--ink-muted)]">
                    <span>
                      Forum topics <strong className="text-[var(--ink)]">{overview.forumTopics}</strong>
                    </span>
                    <span>
                      Aligned{" "}
                      <strong className="text-[var(--success)]">{overview.forumAlignedTopics}</strong>
                    </span>
                    <span>
                      Posts <strong className="text-[var(--accent-ink)]">{overview.forumPosts}</strong>
                    </span>
                    <span>
                      PM led{" "}
                      <strong className="text-[var(--ink)]">
                        {overview.orchestrationRatePct.toFixed(0)}%
                      </strong>
                    </span>
                  </div>
                </div>

                {/* Projects & Local Footprint */}
                <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] flex flex-col justify-between gap-4">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[13.5px] font-semibold text-[var(--ink)]">
                        Workspaces & Footprint
                      </h2>
                      {projectId ? (
                        <button
                          type="button"
                          onClick={() => setProjectId("")}
                          className="text-[11px] text-[var(--accent-ink)] hover:underline cursor-pointer"
                        >
                          Show all workspaces
                        </button>
                      ) : (
                        <span className="text-[11px] text-[var(--ink-muted)]">
                          Click a workspace to filter
                        </span>
                      )}
                    </div>

                    {data.byProject.length === 0 ? (
                      <div className="py-8 text-center text-[12px] text-[var(--ink-muted)]">
                        No workspaces match the current filter.
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--border)]/60">
                        {(showAllProjects ? data.byProject : data.byProject.slice(0, 5)).map((proj) => {
                          const selected = projectId === proj.projectId;
                          return (
                            <button
                              key={proj.projectId}
                              type="button"
                              onClick={() => setProjectId(selected ? "" : proj.projectId)}
                              className={`w-full text-left py-3 first:pt-0 last:pb-0 px-2 -mx-2 rounded-lg cursor-pointer transition-colors space-y-1.5 ${
                                selected ? "bg-[var(--accent-soft)]/50" : "hover:bg-[var(--bg-subtle)]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-[13px] font-medium text-[var(--ink)] truncate">
                                    {proj.name}
                                  </span>
                                  {proj.archived && (
                                    <span className="px-1.5 py-0.25 rounded text-[9.5px] bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                                      Archived
                                    </span>
                                  )}
                                </div>
                                <span className="text-[12.5px] font-semibold font-mono text-[var(--ink)] tabular-nums shrink-0">
                                  {formatCompactNumber(proj.totalTokens)} tok
                                </span>
                              </div>
                              <div className="h-1 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${proj.totalTokens > 0 ? Math.max(3, proj.sharePct) : 0}%`,
                                    background: "linear-gradient(90deg, #6366F1, #38BDF8)",
                                  }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--ink-muted)]">
                                <span>
                                  {proj.turns} turns / {proj.toolCalls} tools
                                  {proj.uatVideos > 0 ? ` / ${proj.uatVideos} UAT` : ""}
                                </span>
                                <span>{formatRelativeTime(proj.lastActiveAt)}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {data.byProject.length > 5 && (
                      <button
                        type="button"
                        onClick={() => setShowAllProjects((v) => !v)}
                        className="text-[11px] text-[var(--accent-ink)] hover:underline cursor-pointer"
                      >
                        {showAllProjects
                          ? "Show top 5 workspaces"
                          : `Show all ${data.byProject.length} workspaces`}
                      </button>
                    )}
                  </div>

                  {/* Clean hairline local storage footer */}
                  <div className="pt-3.5 border-t border-[var(--border)] grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                    <div className="space-y-0.5">
                      <div className="text-[var(--ink-muted)] flex items-center gap-1">
                        <Database className="w-3 h-3" />
                        <span>SQLite</span>
                      </div>
                      <div className="font-mono font-semibold text-[var(--ink)]">
                        {formatBytes(data.storage.dbBytes)}
                      </div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[var(--ink-muted)] flex items-center gap-1">
                        <HardDrive className="w-3 h-3" />
                        <span>Uploads</span>
                      </div>
                      <div className="font-mono font-semibold text-[var(--ink)]">
                        {formatBytes(data.storage.uploadsBytes)}
                      </div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[var(--ink-muted)] flex items-center gap-1">
                        <Film className="w-3 h-3 text-[var(--warning)]" />
                        <span>UAT Media</span>
                      </div>
                      <div className="font-mono font-semibold text-[var(--ink)]">
                        {overview.uatVideosCount}
                        {overview.uatTotalDurationSec > 0
                          ? ` (${formatDurationSec(overview.uatTotalDurationSec)})`
                          : ""}
                      </div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[var(--ink-muted)] flex items-center gap-1">
                        <Layers className="w-3 h-3 text-[var(--success)]" />
                        <span>KB Chunks</span>
                      </div>
                      <div className="font-mono font-semibold text-[var(--ink)]">
                        {data.storage.expertChunksCount}
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* ROW 5: Heaviest Threads Leaderboard */}
              <section className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[13.5px] font-semibold text-[var(--ink)]">
                      Heaviest Threads
                    </h2>
                    <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      Select an active thread to jump straight back in, or click an archived thread to preview its transcript
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                    {overview.activeThreadsCount} active / {overview.archivedCount} archived
                  </span>
                </div>

                {data.topThreads.length === 0 ? (
                  <div className="py-8 text-center text-[12px] text-[var(--ink-muted)]">
                    No threads with usage data in this period yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-[10px] uppercase tracking-[0.07em] text-[var(--ink-muted)] font-mono">
                          <th className="py-2 pr-3 font-medium">Thread</th>
                          <th className="py-2 px-2 font-medium">Workspace</th>
                          <th className="py-2 px-2 font-medium">Model</th>
                          <th className="py-2 px-2 font-medium text-right">Turns</th>
                          <th className="py-2 px-2 font-medium text-right">Tools</th>
                          <th className="py-2 px-2 font-medium text-right">Cache</th>
                          <th className="py-2 px-2 font-medium text-right">Tokens</th>
                          <th className="py-2 pl-2 font-medium text-right">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]/50 text-[12px]">
                        {data.topThreads.map((t) => {
                          const relPct = Math.max(4, Math.round((t.totalTokens / maxThreadTokens) * 100));
                          const canOpen = !t.archived || Boolean(onOpenArchivedThread);
                          const openRow = () => {
                            if (!t.archived) {
                              onOpenThread(t.projectId, t.threadId);
                            } else if (onOpenArchivedThread) {
                              onOpenArchivedThread(t.threadId);
                            }
                          };
                          return (
                            <tr
                              key={t.threadId}
                              tabIndex={canOpen ? 0 : undefined}
                              role={canOpen ? "button" : undefined}
                              title={t.archived && onOpenArchivedThread ? "Preview archived transcript" : undefined}
                              onClick={openRow}
                              onKeyDown={(e) => {
                                if (canOpen && (e.key === "Enter" || e.key === " ")) {
                                  e.preventDefault();
                                  openRow();
                                }
                              }}
                              className={`group transition-colors focus-visible:outline-none focus-visible:bg-[var(--bg-subtle)] ${
                                t.archived
                                  ? canOpen
                                    ? "opacity-80 hover:opacity-100 hover:bg-[var(--bg-subtle)] cursor-pointer"
                                    : "opacity-70"
                                  : "hover:bg-[var(--bg-subtle)] cursor-pointer"
                              }`}
                            >
                              <td className="py-3 pr-3 max-w-[290px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-medium text-[var(--ink)] group-hover:text-[var(--accent-ink)] truncate transition-colors">
                                    {t.title}
                                  </span>
                                  {t.isMuted && (
                                    <VolumeX
                                      aria-label="Muted thread"
                                      className="w-3 h-3 text-[var(--warning)] shrink-0"
                                    />
                                  )}
                                  {t.archived && (
                                    <span className="px-1.5 py-0.25 rounded text-[9.5px] bg-[var(--bg-subtle)] text-[var(--ink-muted)] shrink-0">
                                      Archived
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-2 text-[var(--ink-secondary)] whitespace-nowrap">
                                {t.projectName}
                              </td>
                              <td className="py-3 px-2 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-secondary)]">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      t.providerId === "codex" ? "bg-[#10B981]" : "bg-[#6366F1]"
                                    }`}
                                  />
                                  <span className="truncate max-w-[130px]">
                                    {humanizeModelName(t.model, modelLabelMap)}
                                  </span>
                                </span>
                              </td>
                              <td className="py-3 px-2 text-right font-mono text-[var(--ink-secondary)] tabular-nums">
                                {t.turns}
                              </td>
                              <td className="py-3 px-2 text-right font-mono text-[var(--ink-secondary)] tabular-nums">
                                {t.toolCalls}
                              </td>
                              <td className="py-3 px-2 text-right font-mono text-[var(--success)] tabular-nums">
                                {t.cacheHitRatePct.toFixed(0)}%
                              </td>
                              <td className="py-3 px-2 text-right whitespace-nowrap">
                                <div className="inline-flex flex-col items-end gap-1">
                                  <span className="font-mono font-semibold text-[var(--ink)] tabular-nums">
                                    {formatCompactNumber(t.totalTokens)}
                                  </span>
                                  <span className="w-16 h-1 rounded-full bg-[var(--bg-canvas)] overflow-hidden block">
                                    <span
                                      className="block h-full rounded-full bg-[var(--accent)]"
                                      style={{ width: `${relPct}%` }}
                                    />
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 pl-2 text-right font-mono text-[var(--ink-muted)] tabular-nums">
                                {formatUsd(t.estValueUsd)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </main>
  );
};
