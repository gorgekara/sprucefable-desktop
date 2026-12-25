import type {
  LivePlanStep,
  LiveStepStatus,
  LiveTurnPlan,
  MessageAttachment,
  Project,
  ToolCallRecord,
} from "../shared/types.js";
import type { ProviderRegistry } from "./providers/registry.js";
import type { AgentProvider } from "./providers/types.js";

const PLAN_TIMEOUT_MS = 16_000;

function normalizeStepStatus(raw: unknown): LiveStepStatus {
  const s = String(raw ?? "").toLowerCase().trim().replace(/[\s-]+/g, "_");
  if (s === "done" || s === "completed" || s === "complete" || s === "finished") return "done";
  if (s === "in_progress" || s === "inprogress" || s === "running" || s === "active" || s === "working") {
    return "in_progress";
  }
  if (s === "failed" || s === "error") return "failed";
  if (s === "skipped" || s === "cancelled" || s === "canceled") return "skipped";
  return "pending";
}

/**
 * Normalizes raw step/plan entries coming from ACP `plan`, Codex `turn/plan/updated`,
 * or tool inputs (`update_steps`, `TodoWrite`, `update_plan`) into LivePlanStep[].
 */
export function normalizeExternalPlanSteps(rawItems: unknown): LivePlanStep[] {
  if (!Array.isArray(rawItems)) return [];
  const out: LivePlanStep[] = [];
  for (let i = 0; i < rawItems.length && out.length < 10; i++) {
    const entry = rawItems[i];
    if (typeof entry === "string") {
      const title = sanitizeStepTitle(entry);
      if (title) {
        out.push({ id: `step-${i + 1}`, title, status: "pending" });
      }
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const rawTitle = obj.title ?? obj.step ?? obj.content ?? obj.label ?? obj.text ?? obj.task;
    const title = sanitizeStepTitle(typeof rawTitle === "string" ? rawTitle : "");
    if (!title) continue;
    const status = normalizeStepStatus(obj.status ?? obj.state);
    const detail =
      typeof obj.detail === "string" && obj.detail.trim()
        ? obj.detail.trim().slice(0, 120)
        : typeof obj.activeForm === "string" && obj.activeForm.trim()
          ? obj.activeForm.trim().slice(0, 120)
          : null;
    out.push({
      id: typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `step-${i + 1}`,
      title,
      status,
      detail,
    });
  }
  return out;
}

function sanitizeStepTitle(raw: string): string {
  const clean = raw
    .replace(/^[-*•\d.)\]]+\s*/, "")
    .replace(/^\[[ xX]\]\s*/, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\u2014/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/[.]+$/, "")
    .trim();
  if (clean.length < 2) return "";
  return clean.length > 72 ? `${clean.slice(0, 69).trim()}...` : clean;
}

/** Show the actual startup phase until a plan or tool event arrives. */
export function buildInitialTurnPlan(params: {
  threadId: string;
  messageId: string;
  prompt: string;
  attachments?: MessageAttachment[];
  startedAt?: string;
}): LiveTurnPlan {
  const { threadId, messageId } = params;
  const startedAt = params.startedAt ?? new Date().toISOString();
  return {
    threadId,
    messageId,
    steps: [],
    focus: "Preparing response",
    startedAt,
    source: "derived",
    updatedAt: startedAt,
  };
}

function pickFastPlanModel(provider: AgentProvider): string | undefined {
  const cached = provider.getCachedStatus();
  const models = cached?.models ?? [];
  if (provider.id === "antigravity") {
    const fast = models.find((m) => /hydrogen|flash|lite|helium/i.test(`${m.value} ${m.name}`));
    return fast?.value ?? "gemini-4-hydrogen-low";
  }
  if (provider.id === "codex") {
    const fast = models.find((m) => /\b(mini|nano|spark|fast|flash)\b/i.test(`${m.value} ${m.name}`));
    return fast?.value ?? cached?.defaultModel ?? undefined;
  }
  return cached?.defaultModel ?? undefined;
}

function parseAiStepTitles(raw: string): string[] {
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  // Try JSON array or object { steps: [...] }
  const jsonStart = stripped.search(/[\[{]/);
  if (jsonStart >= 0) {
    try {
      const candidate = stripped.slice(jsonStart);
      const parsed = JSON.parse(candidate) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).steps)
          ? ((parsed as Record<string, unknown>).steps as unknown[])
          : null;
      if (arr) {
        const titles = arr
          .map((item) =>
            typeof item === "string"
              ? sanitizeStepTitle(item)
              : item && typeof item === "object"
                ? sanitizeStepTitle(
                    String(
                      (item as Record<string, unknown>).title ??
                        (item as Record<string, unknown>).step ??
                        ""
                    )
                  )
                : ""
          )
          .filter(Boolean);
        if (titles.length >= 2) return titles.slice(0, 5);
      }
    } catch {
      // Fall through to line-based parsing
    }
  }

  // Fallback: bullet / numbered lines
  const lines = stripped
    .split(/\r?\n/)
    .map((l) => sanitizeStepTitle(l))
    .filter((l) => l.length >= 4 && !/^(\{|\[|steps:?)$/i.test(l));
  return lines.slice(0, 5);
}

/**
 * Generates 3 to 5 concise, request-specific todo steps in the background using the fast low-effort model.
 */
export async function generateAiTurnSteps(params: {
  provider: AgentProvider;
  providers: ProviderRegistry;
  project: Project;
  prompt: string;
  attachments?: MessageAttachment[];
  cwd?: string;
  signal?: AbortSignal;
}): Promise<string[] | null> {
  const { provider, project, prompt, attachments = [], cwd, signal } = params;
  const cleanPrompt = (prompt || "").trim();
  if (cleanPrompt.length < 14 && attachments.length === 0) return null;
  if (/\b(?:review|audit|explain|read.only|report|analy[sz]e|do not|don['’]?t|no (?:edits|changes)|without (?:editing|changing))\b/i.test(cleanPrompt)) return null;

  const attachmentNote =
    attachments.length > 0
      ? `\nAttachments: ${attachments.slice(0, 4).map((a) => a.name).join(", ")}`
      : "";

  const planPrompt = [
    "Break the user's software/product request below into 3 to 5 concise, ordered action steps for a live execution checklist.",
    "Rules:",
    "- Return ONLY a JSON array of 3 to 5 short imperative strings (3 to 7 words each), for example:",
    '  ["Inspect the selected page", "Identify accessibility risks", "Summarize findings with examples"]',
    "- Plain human English, no markdown, no code backticks, no numbering prefixes, no em dashes.",
    "- Be specific to what the user actually asked for.",
    "- Do NOT run any tools or read files.",
    "",
    `Project: ${project.name}`,
    `User request: ${cleanPrompt.slice(0, 1200)}${attachmentNote}`,
  ].join("\n");

  try {
    signal?.throwIfAborted();
    const status = provider.getCachedStatus() ?? await provider.getStatus();
    if (!status?.authenticated || signal?.aborted) return null;
    const res = await provider.runHeadlessPrompt({
      projectId: project.id,
      cwd: cwd || project.path,
      prompt: planPrompt,
      model: pickFastPlanModel(provider),
      effort: "low",
      timeoutMs: PLAN_TIMEOUT_MS,
      signal,
    });
    const titles = parseAiStepTitles(res.text);
    if (titles.length >= 2 && !signal?.aborted) return titles;
  } catch {
    // Keep the observed activity. Never send the request to a different provider.
  }

  return null;
}

const EDIT_TOOL_RE =
  /\b(edit|write|patch|create|replace|file_change|filechange|str_replace|apply_patch)\b/i;
const VERIFY_CMD_RE =
  /\b(build|typecheck|tsc|test|vitest|jest|playwright|lint|eslint|check|swiftc|cargo\s+test|pytest|curl|verify)\b/i;
const READ_TOOL_RE = /\b(read|grep|search|find|list|glob|ls|inspect|view|cat|status|diff|log)\b/i;

function shortenFileTarget(raw?: string | null): string {
  if (!raw) return "";
  const cleaned = raw.replace(/\\/g, "/").trim();
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length <= 2) return parts.join("/");
  return parts.slice(-2).join("/");
}

/**
 * Produces a crisp human-readable live focus status string from a tool call.
 */
export function describeToolActivity(tc: ToolCallRecord): string {
  const name = (tc.name ?? "").toLowerCase();
  const title = (tc.title ?? "").trim();
  const loc = tc.locations?.[0] ? shortenFileTarget(tc.locations[0]) : "";
  const rawObj =
    tc.rawInput && typeof tc.rawInput === "object"
      ? (tc.rawInput as Record<string, unknown>)
      : null;
  const cmdStr =
    typeof rawObj?.CommandLine === "string"
      ? rawObj.CommandLine
      : typeof rawObj?.command === "string"
        ? rawObj.command
        : "";
  const pathStr =
    loc ||
    shortenFileTarget(
      typeof rawObj?.Path === "string"
        ? rawObj.Path
        : typeof rawObj?.path === "string"
          ? rawObj.path
          : typeof rawObj?.filePath === "string"
            ? rawObj.filePath
            : ""
    );

  if (tc.kind === "edit" || tc.diffText || EDIT_TOOL_RE.test(name)) {
    return pathStr ? `Editing ${pathStr}` : title || "Editing project files";
  }
  if (tc.kind === "execute" || name.includes("command") || name.includes("bash") || name.includes("shell")) {
    if (VERIFY_CMD_RE.test(`${title} ${cmdStr}`)) {
      return title && title.length <= 54 ? title : "Running build and verification checks";
    }
    const shortCmd = (title || cmdStr).replace(/\s+/g, " ").trim().slice(0, 52);
    return shortCmd ? `Running ${shortCmd}` : "Running workspace command";
  }
  if (READ_TOOL_RE.test(name) || tc.kind === "read" || tc.kind === "search") {
    return pathStr ? `Inspecting ${pathStr}` : title && title.length <= 54 ? title : "Searching codebase";
  }
  if (title) {
    return title.replace(/\s+/g, " ").trim().slice(0, 58);
  }
  return "Executing workspace step";
}

function failedTool(tc: ToolCallRecord): boolean {
  return tc.status === "failed" || (tc.exitCode != null && tc.exitCode !== 0);
}

/** Match the command actually invoked, never a test name in a filename or echo. */
export function checkKind(tc: ToolCallRecord): "assertion" | "test" | "build" | null {
  if (/^(?:browser|playwright)[_.-](?:assert|expect|verify)(?:[_.-]|$)/i.test(tc.name ?? "")) return "assertion";
  if (tc.kind !== "execute" && !/^(run_command|shell|bash|commandExecution)$/i.test(tc.name ?? "")) return null;
  const input = tc.rawInput as { CommandLine?: string; command?: string } | undefined;
  const command = String(input?.CommandLine ?? input?.command ?? tc.title).trim()
    .replace(/^(?:\/bin\/)?(?:ba|z)?sh\s+-l?c\s+['"]?/, "")
    .replace(/^(?:npx|pnpm\s+exec|bunx)\s+/, "")
    .replace(/^\.\/node_modules\/\.bin\//, "");
  if (/[;|\n]|--(?:help|list|version)\b/.test(command)) return null;
  if (/^(?:playwright\s+test|vitest|jest|pytest|node\s+--test|cargo\s+test|go\s+test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|e2e))\b/i.test(command)) return "test";
  if (/^(?:tsc|eslint|swiftc|cargo\s+(?:build|check)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build|lint|typecheck|check))\b/i.test(command)) return "build";
  return null;
}

function activityGroup(tc: ToolCallRecord): { id: string; title: string } {
  if (tc.kind === "edit" || tc.diffText || EDIT_TOOL_RE.test(tc.name ?? "")) {
    return { id: "activity:edit", title: "File edits" };
  }
  if (checkKind(tc)) return { id: "activity:checks", title: "Check commands" };
  if (tc.kind === "execute" || /command|shell|bash/i.test(tc.name ?? "")) {
    return { id: "activity:commands", title: "Workspace commands" };
  }
  if (tc.kind === "read" || tc.kind === "search" || READ_TOOL_RE.test(tc.name ?? "")) {
    return { id: "activity:read", title: "Workspace inspection" };
  }
  return { id: "activity:tools", title: "Tool activity" };
}

/** Preserve ownership on late updates. Never infer success from a later phase. */
export function advancePlanFromToolCalls(
  plan: LiveTurnPlan,
  toolCalls: ToolCallRecord[],
  latestTool?: ToolCallRecord
): LiveTurnPlan {
  const byId = new Map(toolCalls.map(call => [call.toolCallId, call]));
  // A proposal is not a record of work. Replace it with observed activity.
  const hasActivity = toolCalls.length > 0;
  const steps = plan.steps.filter(step =>
    !hasActivity || plan.source !== "ai" || !step.id.startsWith("ai-") || step.status === "skipped"
  ).map(step => ({
    ...step,
    toolCallIds: [...(step.toolCallIds ?? [])],
  }));
  const owned = new Set(steps.flatMap(step => step.toolCallIds));
  for (const tc of toolCalls) {
    if (owned.has(tc.toolCallId)) continue;
    const group = activityGroup(tc);
    const matches = (step: LivePlanStep) => !step.id.startsWith("activity:") && step.status === "in_progress";
    const target = (group.id === "activity:checks"
      ? steps.find(step => step.status === "pending" && VERIFY_CMD_RE.test(step.title)) : undefined)
      ?? steps.find(matches)
      ?? steps.find(step => step.id === group.id);
    if (target) target.toolCallIds.push(tc.toolCallId);
    else steps.push({ ...group, toolCallIds: [tc.toolCallId], status: "in_progress" });
  }
  for (const step of steps) {
    const linked = step.toolCallIds.map(id => byId.get(id)).filter((tc): tc is ToolCallRecord => Boolean(tc));
    if (!linked.length) {
      if (step.status === "done") step.status = "unverified";
      continue;
    }
    if (linked.some(failedTool)) {
      step.status = "failed";
      step.detail = linked.find(failedTool)?.title;
    } else if (step.status !== "skipped" && step.status !== "failed") {
      if (linked.some(tc => tc.status !== "completed")) step.status = "in_progress";
      else if (step.id.startsWith("activity:")) step.status = "done";
      else if (step.status === "done" && VERIFY_CMD_RE.test(step.title) &&
        !linked.some(tc => activityGroup(tc).id === "activity:checks")) step.status = "unverified";
    }
  }
  return {
    ...plan,
    source: hasActivity && plan.source === "ai" ? "derived" : plan.source,
    steps,
    focus: latestTool ? (failedTool(latestTool) ? "Tool failed" : describeToolActivity(latestTool)) : plan.focus,
    updatedAt: new Date().toISOString(),
  };
}

// A renamed or reordered plan must not move failing commands onto unrelated rows.
export function reconcilePlanSteps(previous: LivePlanStep[], incoming: LivePlanStep[]): LivePlanStep[] {
  const steps = incoming.map(step => ({ ...step, toolCallIds: [] as string[] }));
  for (const old of previous) {
    if (!old.toolCallIds?.length && old.status !== "skipped" && old.status !== "failed") continue;
    const target = steps.find(step => step.title === old.title);
    if (target) {
      target.toolCallIds.push(...old.toolCallIds ?? []);
      if (old.status === "failed" || old.status === "skipped") target.status = old.status;
    } else {
      const id = steps.some(step => step.id === old.id) ? `previous:${old.id}` : old.id;
      steps.push({ ...old, id, toolCallIds: old.toolCallIds ?? [] });
    }
  }
  return steps;
}

export function mergeAiStepsIntoPlan(
  current: LiveTurnPlan,
  aiTitles: string[],
  observedToolCalls: ToolCallRecord[]
): LiveTurnPlan {
  if (current.source === "provider" || aiTitles.length < 2 || observedToolCalls.length > 0) return current;
  return {
    ...current,
    source: "ai",
    steps: aiTitles.map((title, idx) => ({ id: `ai-${idx + 1}`, title, status: "pending" })),
    updatedAt: new Date().toISOString(),
  };
}

export function finalizeTurnPlan(
  plan: LiveTurnPlan,
  finalStatus: "done" | "error" | "cancelled"
): LiveTurnPlan {
  const steps: LivePlanStep[] = plan.steps.map(step => {
    if (step.status === "failed" || step.status === "skipped") return step;
    if (step.status === "done" && step.toolCallIds?.length) return step;
    return { ...step, status: finalStatus === "cancelled" ? "skipped" : "unverified" };
  });
  return {
    ...plan,
    steps,
    focus: finalStatus === "cancelled" ? "Cancelled"
      : finalStatus === "error" ? "Stopped due to error"
      : steps.some(step => step.status === "failed") ? "Some steps failed"
      : steps.some(step => step.status === "unverified") ? "Some steps unverified"
      : "Response finished",
    updatedAt: new Date().toISOString(),
  };
}
