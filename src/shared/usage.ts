import type { TurnUsage } from "./types.js";

export interface NormalizedTurnUsage {
  /** Uncached input tokens (excludes cached read tokens). */
  uncachedInputTokens: number;
  /** Prompt-cached input tokens read at discounted rate. */
  cachedReadTokens: number;
  /** Total prompt input tokens (uncached + cached). */
  totalInputTokens: number;
  /** Non-thought completion output tokens. */
  visibleOutputTokens: number;
  /** Reasoning / thinking tokens. */
  thoughtTokens: number;
  /** Total output tokens (visible + thought). */
  totalOutputTokens: number;
  /** Combined billable/context token count without double-counting overlaps. */
  totalTokens: number;
  /** Cache hit ratio across total prompt input (0..100). */
  cacheHitRatePct: number;
}

export interface ModelPricingRates {
  inputPerM: number;
  cachedInputPerM: number;
  outputPerM: number;
}

/**
 * Returns whether a provider/model reports cachedReadTokens as a SUBSET of inputTokens
 * (OpenAI/Codex convention) rather than disjoint from inputTokens (Anthropic/Gemini convention).
 */
export function isOverlappingCachedProvider(
  providerId?: string | null,
  model?: string | null
): boolean {
  if (providerId === "codex") return true;
  if (providerId === "antigravity") {
    const m = (model ?? "").toLowerCase();
    // OpenAI / Codex / Astra models routed via any provider follow OpenAI cached-subset semantics
    return /\b(?:gpt-|codex|astra|o[134](?:-|$))/.test(m);
  }
  const m = (model ?? "").toLowerCase();
  return /\b(?:gpt-|codex|astra|o[134](?:-|$))/.test(m);
}

/**
 * Normalizes raw provider TokenUsage into consistent disjoint components
 * so analytics, context meters, and /cost never double-count cached or reasoning tokens.
 */
export function normalizeTurnUsage(
  raw: TurnUsage | null | undefined,
  providerId?: string | null,
  model?: string | null
): NormalizedTurnUsage {
  if (!raw) {
    return {
      uncachedInputTokens: 0,
      cachedReadTokens: 0,
      totalInputTokens: 0,
      visibleOutputTokens: 0,
      thoughtTokens: 0,
      totalOutputTokens: 0,
      totalTokens: 0,
      cacheHitRatePct: 0,
    };
  }

  const rawInput = Math.max(0, Number(raw.inputTokens) || 0);
  const rawCached = Math.max(0, Number(raw.cachedReadTokens) || 0);
  const rawOutput = Math.max(0, Number(raw.outputTokens) || 0);
  const rawThought = Math.max(0, Number(raw.thoughtTokens) || 0);
  const rawTotal = Math.max(0, Number(raw.totalTokens) || 0);

  const overlappingCached =
    isOverlappingCachedProvider(providerId, model) ||
    (rawTotal > 0 &&
      rawCached > 0 &&
      rawCached <= rawInput &&
      rawThought <= rawOutput &&
      rawInput + rawOutput === rawTotal);

  let uncachedInputTokens: number;
  let cachedReadTokens: number;
  let visibleOutputTokens: number;
  let thoughtTokens: number;

  if (overlappingCached) {
    // OpenAI/Codex: inputTokens already includes cachedReadTokens; outputTokens already includes thoughtTokens.
    cachedReadTokens = Math.min(rawCached, rawInput);
    uncachedInputTokens = Math.max(0, rawInput - cachedReadTokens);
    thoughtTokens = rawThought;
    visibleOutputTokens = Math.max(0, rawOutput - Math.min(rawThought, rawOutput));
  } else {
    // Gemini / Anthropic / Antigravity: inputTokens is uncached; cachedReadTokens and thoughtTokens are disjoint.
    uncachedInputTokens = rawInput;
    cachedReadTokens = rawCached;
    visibleOutputTokens = rawOutput;
    thoughtTokens = rawThought;
  }

  const totalInputTokens = uncachedInputTokens + cachedReadTokens;
  const totalOutputTokens = visibleOutputTokens + thoughtTokens;
  const computedTotal = totalInputTokens + totalOutputTokens;
  const totalTokens = computedTotal > 0 ? Math.max(computedTotal, rawTotal) : rawTotal;
  const cacheHitRatePct =
    totalInputTokens > 0
      ? Math.min(100, Math.round((cachedReadTokens / totalInputTokens) * 1000) / 10)
      : 0;

  return {
    uncachedInputTokens,
    cachedReadTokens,
    totalInputTokens,
    visibleOutputTokens,
    thoughtTokens,
    totalOutputTokens,
    totalTokens,
    cacheHitRatePct,
  };
}

/**
 * Returns the nominal context window limit (in tokens) for a given model name.
 */
export function getModelContextLimit(model?: string | null): number {
  const m = (model ?? "").toLowerCase();
  if (!m) return 200_000;
  // Explicit 1M markers or Gemini / Neon / Carbon / Hydrogen / Helium
  if (/\[1m\]|\b1m\b|gemini|neon|carbon|helium|hydrogen|pro-1\.5/.test(m)) {
    return 1_000_000;
  }
  // OpenAI GPT-5 / GPT-6 / Astra / Codex
  if (/gpt-5|gpt-6|astra|codex/.test(m)) {
    return 272_000;
  }
  // OpenAI o3 / o4 reasoning models
  if (/\bo[34](?:-|$)/.test(m)) {
    return 200_000;
  }
  // OpenAI GPT-4o / 4-turbo family
  if (/gpt-4o|gpt-4-turbo/.test(m)) {
    return 128_000;
  }
  // Claude 3.5 / 3.7 / 4.x and other 200k models
  return 200_000;
}

/**
 * Reference public API pricing (USD per 1M tokens) for estimating subscription value and /cost.
 */
export function getModelPricingRates(
  model?: string | null,
  providerId?: string | null
): ModelPricingRates {
  const m = (model ?? "").toLowerCase();

  // Claude models
  if (m.includes("opus")) {
    if (/4[.-](?:[5-9]|[1-9]\d)|5[.-]\d/.test(m)) {
      return { inputPerM: 5, cachedInputPerM: 0.5, outputPerM: 25 };
    }
    return { inputPerM: 15, cachedInputPerM: 1.5, outputPerM: 75 };
  }
  if (m.includes("sonnet")) {
    return { inputPerM: 3, cachedInputPerM: 0.3, outputPerM: 15 };
  }
  if (m.includes("haiku")) {
    return { inputPerM: 1, cachedInputPerM: 0.1, outputPerM: 5 };
  }

  // OpenAI reasoning minis
  if (/o[134]-mini/.test(m)) {
    return { inputPerM: 1.1, cachedInputPerM: 0.55, outputPerM: 4.4 };
  }
  if (/\bo1\b/.test(m)) {
    return { inputPerM: 15, cachedInputPerM: 7.5, outputPerM: 60 };
  }
  if (/\bo[34]\b/.test(m)) {
    return { inputPerM: 2, cachedInputPerM: 0.5, outputPerM: 8 };
  }

  // OpenAI / Codex / GPT / Astra
  if (m.includes("gpt-4o-mini")) {
    return { inputPerM: 0.15, cachedInputPerM: 0.075, outputPerM: 0.6 };
  }
  if (m.includes("gpt-4o")) {
    return { inputPerM: 2.5, cachedInputPerM: 1.25, outputPerM: 10 };
  }
  if (m.includes("mini") && (m.includes("gpt") || m.includes("codex") || providerId === "codex")) {
    return { inputPerM: 0.25, cachedInputPerM: 0.025, outputPerM: 2 };
  }
  if (m.includes("gpt") || m.includes("codex") || m.includes("astra") || providerId === "codex") {
    return { inputPerM: 2.5, cachedInputPerM: 0.25, outputPerM: 15 };
  }

  // Gemini / Antigravity tiers
  if (m.includes("flash") || m.includes("lite") || m.includes("hydrogen")) {
    return { inputPerM: 0.3, cachedInputPerM: 0.03, outputPerM: 1.5 };
  }
  if (m.includes("neon") || m.includes("carbon") || m.includes("pro") || m.includes("helium") || m.includes("gemini")) {
    return { inputPerM: 1.25, cachedInputPerM: 0.125, outputPerM: 10 };
  }

  return { inputPerM: 1.25, cachedInputPerM: 0.125, outputPerM: 10 };
}

export function estimateTurnCostUsd(
  raw: TurnUsage | null | undefined,
  model?: string | null,
  providerId?: string | null
): number {
  const norm = normalizeTurnUsage(raw, providerId, model);
  if (norm.totalTokens === 0) return 0;
  const rates = getModelPricingRates(model, providerId);
  return (
    (norm.uncachedInputTokens / 1_000_000) * rates.inputPerM +
    (norm.cachedReadTokens / 1_000_000) * rates.cachedInputPerM +
    (norm.totalOutputTokens / 1_000_000) * rates.outputPerM
  );
}
