import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  CornerUpLeft,
  Cpu,
  Loader2,
  X,
  XCircle,
} from "lucide-react";
import { safeCopyText } from "../lib/markdown";

export interface InspectedToolSubagent {
  id: string;
  threadId: string;
  threadTitle: string;
  messageId: string;
  role: string;
  typeName: string | null;
  prompt: string;
  status: "pending" | "running" | "completed" | "failed";
  messageStatus?: "streaming" | "done" | "error" | "cancelled";
  output: string;
}

interface SubagentInspectorPanelProps {
  subagent: InspectedToolSubagent;
  activeThreadRunning?: boolean;
  backLabel?: string;
  onClose: () => void;
  onOpenParentThread?: (threadId: string) => void;
  onSynthesizeToParent?: (subagent: InspectedToolSubagent) => void;
}

export const SubagentInspectorPanel: React.FC<SubagentInspectorPanelProps> = ({
  subagent,
  activeThreadRunning = true,
  backLabel = "Back to Subagents",
  onClose,
  onOpenParentThread,
  onSynthesizeToParent,
}) => {
  const [copiedOutput, setCopiedOutput] = useState(false);

  useEffect(() => {
    setCopiedOutput(false);
  }, [subagent.id]);

  const owningMsgStillStreaming =
    subagent.messageStatus === undefined || subagent.messageStatus === "streaming";
  const isRunning =
    activeThreadRunning &&
    owningMsgStillStreaming &&
    (subagent.status === "running" || subagent.status === "pending");
  const isDone = subagent.status === "completed";
  const isFailed =
    subagent.status === "failed" ||
    ((!activeThreadRunning || !owningMsgStillStreaming) &&
      (subagent.status === "running" || subagent.status === "pending"));

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{backLabel}</span>
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close subagent inspector"
          className="w-6 h-6 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-4">
        {/* Header card */}
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                <h3 className="text-[13.5px] font-semibold text-[var(--ink)] truncate">
                  {subagent.role}
                </h3>
              </div>
              {subagent.typeName && (
                <div className="text-[11px] font-mono text-[var(--ink-muted)] mt-0.5">
                  type: {subagent.typeName}
                </div>
              )}
            </div>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                isRunning
                  ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                  : isDone
                    ? "bg-[var(--success-soft)] text-[var(--success)]"
                    : "bg-[var(--danger-soft)] text-[var(--danger)]"
              }`}
            >
              {isRunning ? (
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
              ) : isDone ? (
                <CheckCircle2 className="w-2.5 h-2.5" />
              ) : (
                <XCircle className="w-2.5 h-2.5" />
              )}
              <span>{isRunning ? "Running" : isDone ? "Done" : "Failed"}</span>
            </span>
          </div>

          {onOpenParentThread && (
            <button
              type="button"
              onClick={() => onOpenParentThread(subagent.threadId)}
              className="text-[11.5px] text-[var(--accent-ink)] hover:underline cursor-pointer text-left truncate block max-w-full"
            >
              From thread: {subagent.threadTitle}
            </button>
          )}
        </div>

        {/* Prompt brief */}
        {subagent.prompt && (
          <div className="space-y-1.5">
            <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              Task brief
            </div>
            <div className="p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[12px] leading-relaxed text-[var(--ink-secondary)] whitespace-pre-wrap break-words max-h-[180px] overflow-y-auto">
              {subagent.prompt}
            </div>
          </div>
        )}

        {/* Output */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              Output
            </span>
            {subagent.output && (
              <div className="flex items-center gap-2.5">
                {isDone && onSynthesizeToParent && (
                  <button
                    type="button"
                    onClick={() => onSynthesizeToParent(subagent)}
                    title="Send subagent findings into parent chat composer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-ink)] hover:underline cursor-pointer"
                  >
                    <CornerUpLeft className="w-3 h-3" />
                    <span>Synthesize</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void safeCopyText(subagent.output).then((ok) => {
                      if (ok) {
                        setCopiedOutput(true);
                        setTimeout(() => setCopiedOutput(false), 1800);
                      }
                    });
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  {copiedOutput ? (
                    <>
                      <Check className="w-3 h-3 text-[var(--success)]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
          {subagent.output ? (
            <pre className="m-0 p-2.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border)] font-mono text-[11px] leading-[1.5] text-[var(--ink-secondary)] whitespace-pre-wrap break-words max-h-[360px] overflow-y-auto">
              {subagent.output}
            </pre>
          ) : (
            <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[12px] text-[var(--ink-muted)]">
              {isRunning
                ? "Subagent is running and will report back once finished."
                : isFailed
                  ? "Subagent failed before returning output."
                  : "No text output was returned."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
