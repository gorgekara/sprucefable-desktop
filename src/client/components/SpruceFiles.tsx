import { ModalHeader } from "./ModalHeader";
import { useState, useEffect, useRef } from "react";
import { FileText, Download, X } from "lucide-react";
import type { SpruceFile } from "@shared/spruce";

function size(bytes: number) {
  return bytes < 1048576
    ? Math.ceil(bytes / 1024) + " KB"
    : (bytes / 1048576).toFixed(1) + " MB";
}
export function StagedFile({
  file,
  remove,
  disabled,
}: {
  file: File;
  remove: () => void;
  disabled: boolean;
}) {
  const [src, set] = useState("");
  useEffect(() => {
    if (!/\.(png|jpe?g|webp|gif)$/i.test(file.name)) return;
    const url = URL.createObjectURL(file);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className="spruce-file">
      {src ? <img alt={file.name} src={src} /> : <FileText size={20} />}
      <div className="min-w-0 flex-1">
        <div className="truncate" title={file.name}>
          {file.name}
        </div>
        <div className="muted">{size(file.size)}</div>
      </div>
      <button
        disabled={disabled}
        aria-label={"Remove " + file.name}
        onClick={remove}
      >
        <X size={16} />
      </button>
    </div>
  );
}
export function SentFile({ file, room }: { file: SpruceFile; room: string }) {
  const url =
    "/api/spruce/files/" + file.id + "?room=" + encodeURIComponent(room);
  const dialog = useRef<HTMLDialogElement>(null);
  const image = file.mime.startsWith("image/");
  return (
    <div className="spruce-file">
      {image ? (
        <>
          <button
            className="!p-0"
            aria-label={"Preview " + file.name}
            onClick={() => dialog.current?.showModal()}
          >
            <img loading="lazy" src={url} alt={file.name} />
          </button>
          <dialog ref={dialog} className="studio-modal spruce-preview" aria-label={file.name}>
            <ModalHeader title={file.name} onClose={() => dialog.current?.close()} closeLabel="Close preview" />
            <img loading="lazy" src={url} alt={file.name} />
          </dialog>
        </>
      ) : (
        <FileText size={20} />
      )}
      <a
        href={url + "&download=1"}
        download={file.name}
        aria-label={"Download " + file.name}
        className="flex items-center gap-2 min-w-0 flex-1 hover:underline"
      >
        <div className="min-w-0 flex-1">
          <div className="truncate" title={file.name}>
            {file.name}
          </div>
          <div className="muted">
            {size(file.size)} {file.note}
          </div>
        </div>
        <Download size={16} />
      </a>
    </div>
  );
}
