import type { ReactNode } from "react";
import { X } from "lucide-react";

type CloseProps = {
  onClose: () => void;
  disabled?: boolean;
  closeLabel?: string;
};

export function ModalClose({ onClose, disabled, closeLabel = "Close" }: CloseProps) {
  return (
    <button type="button" className="modal-close" aria-label={closeLabel}
      disabled={disabled} onClick={onClose}>
      <X size={16} aria-hidden="true" />
    </button>
  );
}

export function ModalHeader({ id, title, children, ...close }: CloseProps & {
  id?: string;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="modal-header">
      <h2 tabIndex={-1} id={id} className="modal-title">{title}</h2>
      {children}
      <ModalClose {...close} />
    </div>
  );
}
