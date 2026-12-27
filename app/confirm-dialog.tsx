import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

type ConfirmDialogProps = {
  title: string;
  confirmLabel: string;
  pendingLabel?: string;
  cancelLabel?: string;
  confirmDisabled?: boolean;
  // Resolves to the text to show when the action failed. The dialog closes when there is none.
  onConfirm: () => Promise<string | void> | void;
  onClose: () => void;
  children: ReactNode;
};

// Render it only while the question is open. Closing returns the focus to the button that asked.
export function ConfirmDialog({
  title, confirmLabel, pendingLabel = confirmLabel, cancelLabel = "キャンセル", confirmDisabled = false,
  onConfirm, onClose, children,
}: ConfirmDialogProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const requestPending = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  async function confirm() {
    if (requestPending.current) return;
    requestPending.current = true;
    setPending(true);
    setError("");
    const failure = await onConfirm();
    requestPending.current = false;
    setPending(false);
    if (failure) setError(failure);
    else dialog.current?.close();
  }

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      onCancel={(event) => { if (requestPending.current) event.preventDefault(); }}
      onClose={onClose}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      <div className="confirm-text" id={`${id}-text`}>{children}</div>
      {error && <p className="draft-error" role="alert">{error}</p>}
      <div className="draft-actions">
        <button className="write-link draft-save" type="button" disabled={pending} onClick={() => dialog.current?.close()}>
          {cancelLabel}
        </button>
        <button className="write-link" type="button" disabled={pending || confirmDisabled} onClick={confirm}>
          {pending ? pendingLabel : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
