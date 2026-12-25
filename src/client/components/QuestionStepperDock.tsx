import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ListChecks,
  Loader2,
  Send,
  Sparkles,
} from "lucide-react";
import type { ParsedQuestionForm, ParsedQuestionItem } from "../lib/questionForms";

interface FlatQuestionEntry {
  key: string;
  formTitle: string;
  question: ParsedQuestionItem;
}

interface QuestionStepperDockProps {
  forms: ParsedQuestionForm[];
  disabled?: boolean;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onSubmitAnswers: (formattedReply: string) => Promise<boolean>;
}

export const QuestionStepperDock: React.FC<QuestionStepperDockProps> = ({
  forms,
  disabled = false,
  collapsed,
  onCollapsedChange,
  onSubmitAnswers,
}) => {
  const entries = useMemo<FlatQuestionEntry[]>(() => {
    const out: FlatQuestionEntry[] = [];
    for (let fIdx = 0; fIdx < forms.length; fIdx++) {
      const form = forms[fIdx];
      for (let qIdx = 0; qIdx < form.questions.length; qIdx++) {
        const q = form.questions[qIdx];
        out.push({
          key: `${form.id}::${q.id}::${qIdx}`,
          formTitle: form.title,
          question: q,
        });
      }
    }
    return out;
  }, [forms]);

  const [stepIdx, setStepIdx] = useState(0);
  const [selectedByKey, setSelectedByKey] = useState<Record<string, string[]>>(() => {
    const initial: Record<string, string[]> = {};
    for (const entry of entries) {
      const recs = entry.question.options.filter((o) => o.recommended).map((o) => o.label);
      if (recs.length > 0) {
        initial[entry.key] = entry.question.multiSelect ? recs : [recs[0]];
      } else {
        initial[entry.key] = [];
      }
    }
    return initial;
  });
  const [customActiveByKey, setCustomActiveByKey] = useState<Record<string, boolean>>({});
  const [customTextByKey, setCustomTextByKey] = useState<Record<string, string>>({});
  const [touchedByKey, setTouchedByKey] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    };
  }, []);

  if (entries.length === 0) return null;

  const safeStepIdx = Math.min(stepIdx, entries.length - 1);
  const current = entries[safeStepIdx];
  const q = current.question;
  const total = entries.length;
  const isLast = safeStepIdx === total - 1;
  const locked = disabled || submitting;

  const isEntryAnswered = (entry: FlatQuestionEntry): boolean => {
    const chosen = selectedByKey[entry.key] ?? [];
    const customActive = Boolean(customActiveByKey[entry.key]);
    const customVal = (customTextByKey[entry.key] ?? "").trim();
    if (customActive && customVal.length === 0 && chosen.length === 0) return false;
    return chosen.length > 0 || (customActive && customVal.length > 0);
  };

  const answeredCount = entries.filter(isEntryAnswered).length;
  const hasAnyRecommendation = entries.some((e) =>
    e.question.options.some((o) => o.recommended)
  );
  const hasEmptyActiveCustom = entries.some((e) => {
    if (!customActiveByKey[e.key]) return false;
    const customVal = (customTextByKey[e.key] ?? "").trim();
    const chosen = selectedByKey[e.key] ?? [];
    return customVal.length === 0 && chosen.length === 0;
  });
  const canSubmit = !locked && !hasEmptyActiveCustom && answeredCount > 0;

  const selected = selectedByKey[current.key] ?? [];
  const customActive = Boolean(customActiveByKey[current.key]);
  const customVal = customTextByKey[current.key] ?? "";

  const goToStep = (nextIdx: number) => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    setStepIdx(Math.max(0, Math.min(total - 1, nextIdx)));
  };

  const toggleOption = (label: string) => {
    if (locked) return;
    setTouchedByKey((prev) => ({ ...prev, [current.key]: true }));
    setSelectedByKey((prev) => {
      const cur = prev[current.key] ?? [];
      if (q.multiSelect) {
        const exists = cur.includes(label);
        return {
          ...prev,
          [current.key]: exists ? cur.filter((v) => v !== label) : [...cur, label],
        };
      }
      return { ...prev, [current.key]: [label] };
    });
    if (!q.multiSelect) {
      setCustomActiveByKey((prev) => ({ ...prev, [current.key]: false }));
      if (!isLast) {
        if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = setTimeout(() => {
          advanceTimerRef.current = null;
          setStepIdx((idx) => Math.min(total - 1, idx + 1));
        }, 160);
      }
    }
  };

  const activateCustom = () => {
    if (locked) return;
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    setTouchedByKey((prev) => ({ ...prev, [current.key]: true }));
    setCustomActiveByKey((prev) => ({
      ...prev,
      [current.key]: q.multiSelect ? !prev[current.key] : true,
    }));
    if (!q.multiSelect) {
      setSelectedByKey((prev) => ({ ...prev, [current.key]: [] }));
    }
  };

  const buildFormattedReply = (useOnlyRecommended: boolean): string => {
    const lines: string[] = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const item = entry.question;
      let answers: string[] = [];
      if (useOnlyRecommended) {
        const recs = item.options
          .filter((o) => o.recommended)
          .map((o) => `${o.label} (Recommended)`);
        answers =
          recs.length > 0
            ? item.multiSelect
              ? recs
              : [recs[0]]
            : item.options[0]
              ? [item.options[0].label]
              : ["Go with your best recommendation"];
      } else {
        const chosen = (selectedByKey[entry.key] ?? []).map((lbl) => {
          const isRec = item.options.some((o) => o.label === lbl && o.recommended);
          return isRec ? `${lbl} (Recommended)` : lbl;
        });
        const custom = (customTextByKey[entry.key] ?? "").trim();
        if (customActiveByKey[entry.key] && custom) {
          chosen.push(custom);
        }
        if (chosen.length === 0 && !customActiveByKey[entry.key] && !touchedByKey[entry.key]) {
          const fallbackRec = item.options.find((o) => o.recommended);
          if (fallbackRec) {
            chosen.push(`${fallbackRec.label} (Recommended)`);
          }
        }
        answers = chosen;
      }
      if (answers.length > 0) {
        lines.push(`${i + 1}. ${item.question}\nAnswer: ${answers.join("; ")}`);
      }
    }
    return lines.join("\n\n");
  };

  const handleSubmit = async (useOnlyRecommended: boolean) => {
    if (locked) return;
    if (!useOnlyRecommended && !canSubmit) return;
    const reply = buildFormattedReply(useOnlyRecommended);
    if (!reply.trim()) return;
    setSubmitting(true);
    try {
      await onSubmitAnswers(reply);
    } finally {
      setSubmitting(false);
    }
  };

  if (collapsed) {
    return (
      <div
        role="region"
        aria-label={current.formTitle}
        className="mb-2 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] flex items-center justify-between gap-2"
      >
        <button
          type="button"
          onClick={() => onCollapsedChange(false)}
          className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
        >
          <ListChecks className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
          <span className="text-[12.5px] font-medium text-[var(--ink)] truncate group-hover:text-[var(--accent-ink)] transition-colors">
            {current.formTitle}
          </span>
          <span className="text-[11px] font-mono text-[var(--ink-muted)] shrink-0">
            {safeStepIdx + 1}/{total}
          </span>
        </button>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasAnyRecommendation && (
            <button
              type="button"
              disabled={locked}
              onClick={() => void handleSubmit(true)}
              className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-[var(--accent-soft)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] text-[var(--accent-ink)] cursor-pointer disabled:opacity-45 transition-colors"
            >
              <Sparkles className="w-3 h-3" />
              <span>Use recommended</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onCollapsedChange(false)}
            className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-[var(--bg-canvas)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[var(--ink)] cursor-pointer transition-colors"
          >
            <ChevronUp className="w-3 h-3" />
            <span>Answer</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label={current.formTitle}
      className="mb-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-sm overflow-hidden"
    >
      {/* Compact top stepper bar */}
      <div className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--bg-sidebar)]/65 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ListChecks className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
          <span className="text-[12.5px] font-semibold text-[var(--ink)] truncate">
            {current.formTitle}
          </span>
          {total > 1 && (
            <div className="flex items-center gap-1 shrink-0" aria-label={`Question ${safeStepIdx + 1} of ${total}`}>
              <span className="text-[11px] font-mono text-[var(--ink-muted)] mr-0.5">
                {safeStepIdx + 1}/{total}
              </span>
              {entries.map((entry, idx) => {
                const isCurrent = idx === safeStepIdx;
                const answered = isEntryAnswered(entry);
                return (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => goToStep(idx)}
                    title={`Question ${idx + 1}: ${entry.question.question}`}
                    aria-label={`Go to question ${idx + 1}`}
                    aria-current={isCurrent ? "step" : undefined}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      isCurrent
                        ? "w-4 bg-[var(--accent)]"
                        : answered
                          ? "w-1.5 bg-[var(--accent-ink)]/65 hover:bg-[var(--accent)]"
                          : "w-1.5 bg-[var(--border-strong)] hover:bg-[var(--ink-muted)]"
                    }`}
                  />
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hasAnyRecommendation && (
            <button
              type="button"
              disabled={locked}
              onClick={() => void handleSubmit(true)}
              title="Accept all recommended options and continue immediately"
              className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-[var(--accent-soft)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] text-[var(--accent-ink)] cursor-pointer disabled:opacity-45 transition-colors"
            >
              <Sparkles className="w-3 h-3" />
              <span>Use recommended</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onCollapsedChange(true)}
            aria-label="Minimize questions"
            title="Minimize questions to type a custom reply"
            className="w-6 h-6 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-center cursor-pointer transition-colors"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Single focused question */}
      <div className="px-3.5 py-2.5 space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <div className="text-[13px] font-medium text-[var(--ink)] leading-snug">
            {total > 1 && (
              <span className="font-mono text-[11.5px] text-[var(--ink-muted)] mr-1.5">
                {safeStepIdx + 1}.
              </span>
            )}
            {q.question}
          </div>
          <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0">
            {q.multiSelect ? "Select multiple" : "Choose one"}
          </span>
        </div>

        <div className="space-y-1.5 max-h-[248px] overflow-y-auto pr-0.5">
          {q.options.map((opt) => {
            const isChecked = selected.includes(opt.label);
            return (
              <button
                key={opt.label}
                type="button"
                role={q.multiSelect ? "checkbox" : "radio"}
                aria-checked={isChecked}
                disabled={locked}
                onClick={() => toggleOption(opt.label)}
                className={`w-full px-3 py-2 rounded-lg border text-left flex items-start gap-2.5 transition-colors ${
                  locked ? "cursor-default opacity-60" : "cursor-pointer"
                } ${
                  isChecked
                    ? "bg-[var(--accent-soft)]/70 border-[var(--accent-ring)] text-[var(--ink)]"
                    : "bg-[var(--bg-canvas)] border-[var(--border)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink)]"
                }`}
              >
                <span
                  className={`mt-0.5 w-3.5 h-3.5 shrink-0 border flex items-center justify-center transition-colors ${
                    q.multiSelect ? "rounded" : "rounded-full"
                  } ${
                    isChecked
                      ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]"
                      : "border-[var(--border-strong)] bg-transparent"
                  }`}
                >
                  {isChecked &&
                    (q.multiSelect ? (
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    ) : (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--on-accent)]" />
                    ))}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[12.5px] font-medium text-[var(--ink)] leading-snug">
                      {opt.label}
                    </span>
                    {opt.recommended && (
                      <span className="px-1.5 py-0.25 rounded text-[10px] font-medium bg-[var(--success-soft)] text-[var(--success)]">
                        Recommended
                      </span>
                    )}
                  </div>
                  {opt.description && (
                    <div className="text-[11px] text-[var(--ink-muted)] mt-0.5 leading-snug">
                      {opt.description}
                    </div>
                  )}
                </div>
              </button>
            );
          })}

          {q.allowCustom && (
            <div
              className={`rounded-lg border transition-colors ${
                customActive
                  ? "bg-[var(--accent-soft)]/50 border-[var(--accent-ring)]"
                  : "bg-[var(--bg-canvas)] border-[var(--border)]"
              }`}
            >
              <button
                type="button"
                disabled={locked}
                onClick={activateCustom}
                className={`w-full px-3 py-1.5 text-left flex items-center gap-2.5 text-[12px] ${
                  locked ? "cursor-default opacity-60" : "cursor-pointer"
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 shrink-0 border flex items-center justify-center ${
                    q.multiSelect ? "rounded" : "rounded-full"
                  } ${
                    customActive
                      ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]"
                      : "border-[var(--border-strong)] bg-transparent"
                  }`}
                >
                  {customActive &&
                    (q.multiSelect ? (
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    ) : (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--on-accent)]" />
                    ))}
                </span>
                <span className="text-[var(--ink-secondary)]">Other (type custom answer)</span>
              </button>
              {customActive && (
                <div className="px-3 pb-2 pl-9">
                  <input
                    type="text"
                    autoFocus
                    disabled={locked}
                    aria-label={`Custom answer for ${q.question}`}
                    value={customVal}
                    onChange={(e) =>
                      setCustomTextByKey((prev) => ({
                        ...prev,
                        [current.key]: e.target.value,
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        if (!isLast) {
                          if (customVal.trim()) goToStep(safeStepIdx + 1);
                        } else if (canSubmit) {
                          void handleSubmit(false);
                        }
                      }
                    }}
                    placeholder="Type your answer..."
                    className="w-full h-7.5 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[12px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Stepper navigation & submit footer */}
      <div className="px-3.5 py-2 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/40 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {safeStepIdx > 0 && (
            <button
              type="button"
              disabled={locked}
              onClick={() => goToStep(safeStepIdx - 1)}
              className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-40 transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          )}
          <span className="text-[11px] text-[var(--ink-muted)] truncate">
            {total > 1
              ? `${answeredCount} of ${total} ready`
              : hasAnyRecommendation
                ? "Recommended pre-selected"
                : "Select an option"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isLast ? (
            <button
              type="button"
              disabled={locked}
              onClick={() => goToStep(safeStepIdx + 1)}
              className="inline-flex items-center gap-1 h-7 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[11.5px] font-medium cursor-pointer disabled:opacity-45 transition-colors"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleSubmit(false)}
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[11.5px] font-medium cursor-pointer disabled:opacity-45 transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Send className="w-3 h-3" />
              )}
              <span>
                {submitting
                  ? "Sending..."
                  : total > 1
                    ? answeredCount < total
                      ? `Submit ${answeredCount} of ${total} answers`
                      : `Submit ${total} answers`
                    : "Submit answer"}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
