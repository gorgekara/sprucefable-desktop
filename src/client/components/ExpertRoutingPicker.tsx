import React, { useEffect, useState } from "react";
import { Users } from "lucide-react";
import type { ConsultationDepth } from "@shared/types";
import { api } from "../lib/api";
import { CustomSelect } from "./CustomSelect";

const modes = [
  { value: "off", label: "Solo", description: "Use the model alone unless you tag an expert." },
  { value: "auto_fast", label: "Auto", description: "Use relevant local playbooks for this message." },
  {
    value: "deep_panel",
    label: "Deep panel",
    shortLabel: "Deep",
    description: "Ask the model to delegate. This uses additional model requests.",
  },
];

type PreviewProps = { projectId: string; prompt: string; depth: ConsultationDepth };

// The select mounts its footer only while open. Typing a draft does not
// transmit it or trigger any matching requests.
function ExpertPreview({ projectId, prompt, depth }: PreviewProps) {
  const [matches, setMatches] = useState<Awaited<ReturnType<typeof api.previewExperts>> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setMatches(null);
    setFailed(false);
    if (!prompt) return;
    const controller = new AbortController();
    api.previewExperts(projectId, prompt, depth, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setMatches(result);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      }
    );
    return () => controller.abort();
  }, [projectId, prompt, depth]);

  return (
    <div
      role="status"
      className="space-y-1 text-[11.5px] text-[var(--ink-secondary)] max-w-[295px] max-h-28 overflow-y-auto"
    >
      <strong className="text-[var(--ink)]">
        Local preview · {modes.find((m) => m.value === depth)?.label}
      </strong>
      {!prompt ? (
        <p>Type a message to preview expert matches.</p>
      ) : failed ? (
        <p>Preview unavailable. Reopen this menu to retry.</p>
      ) : !matches ? (
        <p>Checking local playbooks…</p>
      ) : matches.length ? (
        matches.map((match) => (
          <p key={match.slug}>
            <span className="font-medium">{match.name}</span> · {match.reason}
          </p>
        ))
      ) : (
        <p>No matching specialists.</p>
      )}
      {depth === "deep_panel" && <p>The manager chooses the final team after you send.</p>}
      {prompt.startsWith("/") && <p>Matches may change when the command expands.</p>}
    </div>
  );
}

export function ExpertRoutingPicker({
  projectId,
  prompt,
  depth,
  onChange,
}: PreviewProps & {
  onChange: (depth: ConsultationDepth) => void;
}) {
  return (
    <CustomSelect
      compact
      placement="up"
      ariaLabel="Expert routing and preview"
      icon={<Users className="size-3" />}
      prefix="Experts"
      value={depth}
      options={modes}
      minMenuWidth={280}
      onChange={(value) => onChange(value as ConsultationDepth)}
      footer={<ExpertPreview projectId={projectId} prompt={prompt} depth={depth} />}
    />
  );
}
