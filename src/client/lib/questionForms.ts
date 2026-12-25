import type { ToolCallRecord } from "@shared/types";

export interface ParsedQuestionOption {
  label: string;
  description?: string;
  recommended: boolean;
}

export interface ParsedQuestionItem {
  id: string;
  question: string;
  multiSelect: boolean;
  allowCustom: boolean;
  options: ParsedQuestionOption[];
}

export interface ParsedQuestionForm {
  id: string;
  title: string;
  source: "markdown" | "tool_call";
  sourceToolCallId?: string;
  questions: ParsedQuestionItem[];
}

export interface ExtractedQuestionFormsResult {
  cleanedContent: string;
  forms: ParsedQuestionForm[];
  hasPendingFormBlock: boolean;
  consumedToolCallIds: Set<string>;
}

const RECOMMENDED_PREFIX_RX = /^\s*\(?\s*recommended\s*\)?[\s:,-]+/i;
const RECOMMENDED_SUFFIX_RX = /\s*\(\s*recommended\s*\)\s*$/i;

function normalizeOption(raw: unknown): ParsedQuestionOption | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const isRec = RECOMMENDED_PREFIX_RX.test(trimmed) || RECOMMENDED_SUFFIX_RX.test(trimmed);
    const label = trimmed
      .replace(RECOMMENDED_PREFIX_RX, "")
      .replace(RECOMMENDED_SUFFIX_RX, "")
      .trim();
    if (!label) return null;
    return { label, recommended: isRec };
  }

  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const rawLabel =
      typeof obj.label === "string"
        ? obj.label
        : typeof obj.title === "string"
          ? obj.title
          : typeof obj.text === "string"
            ? obj.text
            : "";
    const trimmed = rawLabel.trim();
    if (!trimmed) return null;
    const hasRecText =
      RECOMMENDED_PREFIX_RX.test(trimmed) || RECOMMENDED_SUFFIX_RX.test(trimmed);
    const label = trimmed
      .replace(RECOMMENDED_PREFIX_RX, "")
      .replace(RECOMMENDED_SUFFIX_RX, "")
      .trim();
    if (!label) return null;
    const description =
      typeof obj.description === "string" && obj.description.trim()
        ? obj.description.trim()
        : undefined;
    const recommended = Boolean(obj.recommended || obj.is_recommended || hasRecText);
    return { label, description, recommended };
  }

  return null;
}

function normalizeQuestionItem(raw: unknown, idx: number): ParsedQuestionItem | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const question =
    typeof obj.question === "string"
      ? obj.question.trim()
      : typeof obj.prompt === "string"
        ? obj.prompt.trim()
        : "";
  if (!question) return null;

  const rawOptions = Array.isArray(obj.options) ? obj.options : [];
  const options: ParsedQuestionOption[] = [];
  for (const opt of rawOptions) {
    const normalized = normalizeOption(opt);
    if (normalized) options.push(normalized);
  }

  const allowCustom = obj.allowCustom !== false && obj.allow_custom !== false;
  if (options.length === 0 && !allowCustom) return null;

  // Ensure recommended options sort first while preserving relative order
  const sortedOptions = [
    ...options.filter((o) => o.recommended),
    ...options.filter((o) => !o.recommended),
  ];

  const id =
    typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `q-${idx + 1}`;
  const multiSelect = Boolean(obj.multiSelect || obj.is_multi_select || obj.multi_select);

  return {
    id,
    question,
    multiSelect,
    allowCustom,
    options: sortedOptions,
  };
}

function parseFormJsonPayload(
  rawJson: string,
  formId: string,
  source: "markdown" | "tool_call",
  sourceToolCallId?: string
): ParsedQuestionForm | null {
  try {
    const cleanedJson = rawJson.trim().replace(/,\s*([}\]])/g, "$1");
    const parsed = JSON.parse(cleanedJson) as unknown;
    let title = "Questions & options";
    let rawQuestions: unknown[] = [];

    if (Array.isArray(parsed)) {
      rawQuestions = parsed;
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.title === "string" && obj.title.trim()) {
        title = obj.title.trim();
      }
      if (Array.isArray(obj.questions)) {
        rawQuestions = obj.questions;
      } else if (typeof obj.question === "string") {
        rawQuestions = [obj];
      }
    }

    const questions: ParsedQuestionItem[] = [];
    for (let i = 0; i < rawQuestions.length; i++) {
      const q = normalizeQuestionItem(rawQuestions[i], i);
      if (q) questions.push(q);
    }
    if (questions.length === 0) return null;

    return {
      id: formId,
      title,
      source,
      sourceToolCallId,
      questions,
    };
  } catch {
    return null;
  }
}

export function extractQuestionForms(
  content: string,
  toolCalls: ToolCallRecord[] = [],
  isStreaming = false
): ExtractedQuestionFormsResult {
  const forms: ParsedQuestionForm[] = [];
  const consumedToolCallIds = new Set<string>();
  let hasPendingFormBlock = false;
  let cleaned = content || "";

  // 1. Parse closed ```bldy-questions ... ``` fenced blocks
  const closedFenceRx = /```(?:bldy-questions|questions-form)\s*\r?\n([\s\S]*?)```/gi;
  let formIdx = 0;
  cleaned = cleaned.replace(closedFenceRx, (fullMatch, body: string) => {
    const parsed = parseFormJsonPayload(body.trim(), `md-form-${formIdx}`, "markdown");
    if (parsed) {
      forms.push(parsed);
      formIdx++;
      return "";
    }
    return fullMatch;
  });

  // 2. While streaming, hide an unclosed ```bldy-questions fence cleanly so raw JSON does not flash
  if (isStreaming) {
    const unclosedRx = /```(?:bldy-questions|questions-form)\b[\s\S]*$/i;
    if (unclosedRx.test(cleaned)) {
      hasPendingFormBlock = true;
      cleaned = cleaned.replace(unclosedRx, "");
    }
  }

  // 3. Fallback: convert Antigravity ACP `ask_question` tool calls into interactive forms
  for (const tc of toolCalls) {
    const isAskTool =
      tc.name === "ask_question" || /^run\s+ask_question$/i.test(tc.title.trim());
    if (!isAskTool) continue;
    if (!tc.rawInput || typeof tc.rawInput !== "object") continue;

    // If the assistant already emitted a structured bldy-questions block, hide the redundant raw ask_question bar
    if (forms.length > 0) {
      consumedToolCallIds.add(tc.toolCallId);
      continue;
    }

    const parsed = parseFormJsonPayload(
      JSON.stringify(tc.rawInput),
      `tc-form-${tc.toolCallId}`,
      "tool_call",
      tc.toolCallId
    );
    if (parsed) {
      forms.push(parsed);
      consumedToolCallIds.add(tc.toolCallId);
    }
  }

  return {
    cleanedContent: cleaned.replace(/\n{3,}/g, "\n\n").trim(),
    forms,
    hasPendingFormBlock,
    consumedToolCallIds,
  };
}
