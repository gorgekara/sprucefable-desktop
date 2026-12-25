import { useState, useRef, useEffect } from "react";
import { ChevronDown } from "lucide-react";
import { ModalHeader } from "./ModalHeader";
import type { SpruceExpert, SpruceModels } from "@shared/spruce";
import type { ProviderStatus } from "@shared/types";
import { ExpertCharacter } from "./ExpertCharacter";

export function modelName(providers: ProviderStatus[], key?: string) {
  if (!key) return "Automatic";
  const provider = providers.find((p) => key.startsWith(p.providerId + "/"));
  return (
    provider?.models.find((m) => provider.providerId + "/" + m.value === key)
      ?.name ?? key
  );
}

export function SpruceModelsDialog({
  initial,
  providers,
  experts,
  priority,
  busy,
  error,
  close,
  save,
}: {
  initial: SpruceModels;
  providers: ProviderStatus[];
  experts: SpruceExpert[];
  priority: string[];
  busy: boolean;
  error: string;
  close: () => void;
  save: (models: SpruceModels) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [models, set] = useState<SpruceModels>(() =>
    Object.fromEntries(
      Object.entries(initial).filter(
        ([key]) => key === "$default" || experts.some((e) => e.slug === key),
      ),
    ),
  );
  const [query, search] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const available = providers.filter((p) => p.authenticated && p.models.length);
  const count = Object.keys(models).filter((k) => k !== "$default").length;
  function picker(key: string, label: string) {
    const value = models[key] ?? "";
    const known = available.some((p) =>
      p.models.some((m) => p.providerId + "/" + m.value === value),
    );
    return (
      <div className="spruce-picker">
        <select
          aria-label={label}
          disabled={busy}
          value={value}
          onChange={(e) => {
            const next = { ...models };
            if (e.target.value) next[key] = e.target.value;
            else delete next[key];
            set(next);
          }}
        >
          <option value="">
            {key === "$default"
              ? "Automatic · app provider"
              : "Default · " + modelName(providers, models.$default)}
          </option>
          {value && !known && (
            <option disabled value={value}>
              Unavailable · {value}
            </option>
          )}
          {available.map((p) => (
            <optgroup key={p.providerId} label={p.providerName}>
              {p.models.map((m) => (
                <option key={m.value} value={p.providerId + "/" + m.value}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <ChevronDown size={14} />
      </div>
    );
  }
  const filtered = experts
    .filter((e) =>
      (e.name + " " + e.slug)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(priority.includes(b.slug)) - Number(priority.includes(a.slug)),
    );
  return (
    <dialog
      className="studio-modal spruce-models"
      aria-labelledby="spruce-models-title"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <ModalHeader
        id="spruce-models-title"
        title="Expert models"
        onClose={close}
        disabled={busy}
      />
      <p className="muted">
        Changes apply to future replies in Spruce DMs and channels.
      </p>
      <div className="spruce-model-row my-2">
        <strong>Default model</strong>
        {picker("$default", "Default model")}
      </div>
      {!available.length && (
        <p role="status">Connect a provider in Settings to choose a model.</p>
      )}
      <div className="flex justify-between items-center mb-2">
        <span className="muted">
          {count} individual {count === 1 ? "override" : "overrides"}
        </span>
        <button
          disabled={busy || !count}
          className="accent"
          onClick={() =>
            set(models.$default ? { $default: models.$default } : {})
          }
        >
          Use default for everyone
        </button>
      </div>
      <input
        type="search"
        aria-label="Find an expert"
        placeholder="Find an expert"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="overflow-y-auto max-h-[42vh]">
        {filtered.map((e) => (
          <div className="spruce-model-row" key={e.slug}>
            <div className="flex gap-2 items-center min-w-0">
              <ExpertCharacter
                slug={e.slug}
                avatar={e.avatar}
                color={e.color}
                size={26}
              />
              <span className="truncate" title={e.name}>
                {e.name}
              </span>
            </div>
            {picker(e.slug, "Model for " + e.name)}
          </div>
        ))}
        {!filtered.length && <p className="muted p-3">No matching experts</p>}
      </div>
      {error && (
        <p className="mt-2" role="alert">
          {error}
        </p>
      )}
      <footer className="modal-footer justify-end">
        <button className="modal-button" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          disabled={busy}
          className="modal-button primary"
          onClick={() => save(models)}
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
      </footer>
    </dialog>
  );
}
