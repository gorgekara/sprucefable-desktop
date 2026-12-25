import { useEffect, useRef, useState } from "react";
import type { RestoreHistoryEntry, RestorePreview, RestoreSelection } from "@shared/types";
import { api } from "../lib/api";

export interface RestoreRequest {
  threadId: string;
  messageId?: string;
  checkpointRef?: string;
  rewind?: boolean;
  choose?: (selection?: RestoreSelection) => void;
}

export function RestoreDialog({
  request,
  onClose,
  onUndo,
}: {
  request: RestoreRequest;
  onClose: (selection?: RestoreSelection) => void;
  onUndo: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [checkpointRef, setCheckpointRef] = useState(request.checkpointRef);
  const [history, setHistory] = useState<RestoreHistoryEntry[]>();
  const [preview, setPreview] = useState<RestorePreview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const { threadId, messageId, rewind } = request;
  const showHistory = !messageId && !checkpointRef;

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError("");
    setPreview(undefined);
    setSelected([]);
    const load = async () => {
      if (showHistory) {
        const rows = await api.restoreHistory(threadId);
        if (!cancelled) setHistory(rows);
      } else {
        const result = await api.previewRestore(threadId, { messageId, checkpointRef });
        if (!cancelled) setPreview(result);
      }
    };
    void load().catch((err) => {
      if (!cancelled) setError(err.message);
    });
    return () => {
      cancelled = true;
    };
  }, [threadId, messageId, checkpointRef, showHistory, retry]);

  async function apply() {
    if (!preview || !selected.length || busy) return;
    const selection = { previewToken: preview.previewToken, paths: selected };
    if (request.choose) return onClose(selection);
    if (!checkpointRef) return;
    setBusy(true);
    try {
      await api.restoreGitCheckpointDirect(threadId, checkpointRef, selection);
      onUndo();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="restore-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto w-[min(540px,90vw)] rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--ink)] p-5 shadow-xl backdrop:bg-black/35"
    >
      <div className="flex flex-col gap-3 text-[13px] max-h-[75vh]">
        <h2 className="text-base font-semibold" id="restore-title">
          {showHistory
            ? "Restore history"
            : checkpointRef
              ? "Undo a file restore"
              : "Choose files to restore"}
        </h2>
        {error ? (
          <div role="alert" className="break-words">
            {error === "API route not found." ? (
              <p className="mb-2">
                This server doesn’t support file restores. Wait for active tasks to finish, then restart
                the local server. In the Mac app, choose View → Restart Local Server.
              </p>
            ) : (
              <span>{error} </span>
            )}
            <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>
              Retry
            </button>
          </div>
        ) : showHistory && history ? (
          <div className="overflow-y-auto divide-y divide-[var(--border)]">
            {!history.length && <p>No file restores recorded for this thread on the current branch.</p>}
            {history.map((item) => (
              <button
                key={item.checkpointRef}
                type="button"
                onClick={() => setCheckpointRef(item.checkpointRef)}
                className="block text-left w-full p-2 rounded-lg hover:bg-[var(--bg-subtle-hover)]"
              >
                <span className="font-medium">
                  {new Date(item.createdAt).toLocaleString()} · Preview undo
                </span>
                <span className="block text-xs text-[var(--ink-secondary)] break-all">
                  {item.paths.join(", ")}
                </span>
              </button>
            ))}
          </div>
        ) : preview ? (
          <>
            <p className="break-all font-mono text-xs text-[var(--ink-secondary)]">
              {preview.checkout} · {preview.revision.slice(0, 8)}
            </p>
            <p>
              Review all differences, including your own edits. Only checked files will change. Staging stays
              intact. A backup will be saved in Restore history.
            </p>
            {rewind && (
              <p className="font-medium">
                Rewinding will also remove this prompt and later messages from the conversation.
              </p>
            )}
            <div className="overflow-y-auto divide-y divide-[var(--border)]">
              {!preview.files.length && <p>No file differences to restore.</p>}
              {preview.files.map((file) => (
                <div key={file.path} className="py-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selected.includes(file.path)}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSelected((list) =>
                          checked ? [...list, file.path] : list.filter((p) => p !== file.path)
                        );
                      }}
                    />
                    <span className="flex-1 font-mono text-xs break-all whitespace-pre-wrap">
                      {file.path}
                    </span>
                    {file.staged && <span className="text-xs text-[var(--ink-secondary)]">Staged</span>}
                    <strong className="capitalize text-xs">{file.action}</strong>
                  </label>
                  {file.diff && (
                    <details className="mt-1 ml-5 text-xs">
                      <summary className="cursor-pointer text-[var(--ink-secondary)]">
                        Compare current and restored file
                      </summary>
                      <pre className="mt-2 p-2 rounded-lg bg-[var(--bg-subtle)] overflow-auto max-h-48">
                        {file.diff}
                      </pre>
                    </details>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
          <p role="status">Reading checkout…</p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            className="px-3 py-2 rounded-lg hover:bg-[var(--bg-subtle-hover)]"
            onClick={() => onClose()}
          >
            Cancel
          </button>
          {preview && !error && (
            <button
              type="button"
              className="px-3 py-2 rounded-lg bg-[var(--accent)] text-[var(--on-accent)] disabled:opacity-50"
              disabled={busy || !selected.length || selected.length > 100}
              onClick={() => void apply()}
            >
              {busy
                ? "Restoring…"
                : selected.length > 100
                  ? "Select up to 100 files"
                  : `Restore ${selected.length} ${selected.length === 1 ? "file" : "files"}${rewind ? " & rewind" : ""}`}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
