import React, { useEffect, useRef, useState } from "react";

function DialogProgress({ failed, retry, close }: {
  failed: boolean;
  retry: () => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    // Avoid flashing a loading screen for a cached module.
    const timer = setTimeout(() => dialog.showModal?.(), failed ? 0 : 150);
    return () => {
      clearTimeout(timer);
      dialog.close?.();
    };
  }, [failed]);
  return (
    <dialog ref={ref} className="studio-modal" aria-labelledby="dialog-progress" onCancel={close}>
      <div className="flex items-center gap-4">
        <span id="dialog-progress" role={failed ? "alert" : "status"}>
          {failed ? "Couldn’t load this dialog." : "Loading dialog…"}
        </span>
        {failed && <button type="button" className="modal-button primary" onClick={retry}>Retry</button>}
        <button type="button" className="modal-button" onClick={close}>{failed ? "Close" : "Cancel"}</button>
      </div>
    </dialog>
  );
}

// Load on first use and keep the editor mounted after it closes so it still
// receives open=false, can clean up active work and retains its local state.
export function deferDialog<Props extends { open: boolean; onClose: () => void }>(
  load: () => Promise<React.ComponentType<Props>>,
) {
  return function DeferredDialog(props: Props) {
    const [Dialog, setDialog] = useState<React.ComponentType<Props>>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
      if (!props.open || Dialog) return;
      let cancelled = false;
      setFailed(false);
      void load().then(
        component => { if (!cancelled) setDialog(() => component); },
        () => { if (!cancelled) setFailed(true); },
      );
      return () => { cancelled = true; };
    }, [props.open, Dialog, attempt]);

    if (Dialog) return <Dialog {...props} />;
    if (!props.open) return null;
    return <DialogProgress failed={failed} retry={() => setAttempt(n => n + 1)} close={props.onClose} />;
  };
}
