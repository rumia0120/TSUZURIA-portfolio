import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

type ConfirmDialogProps = {
  title: string;
  confirmLabel: string;
  pendingLabel?: string;
  cancelLabel?: string;
  confirmDisabled?: boolean;
  // For actions that take something away.
  danger?: boolean;
  // Resolves to the text to show when the action failed. The dialog closes when there is none.
  onConfirm: () => Promise<string | void> | void;
  onClose: () => void;
  children: ReactNode;
};

// Render it only while the question is open. Closing returns the focus to the button that asked.
export function ConfirmDialog({
  title, confirmLabel, pendingLabel = confirmLabel, cancelLabel = "キャンセル", confirmDisabled = false, danger = false,
  onConfirm, onClose, children,
}: ConfirmDialogProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const requestPending = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    // The browser goes to the first button, which on a small screen can be far below the question.
    dialog.current.scrollTo(0, 0);
  }, []);

  // The browser reports a closed dialog only when it next draws the page. A quick second press must not get lost until then.
  function close() {
    dialog.current?.close();
    onClose();
  }

  async function confirm() {
    if (requestPending.current) return;
    requestPending.current = true;
    setPending(true);
    setError("");
    const failure = await onConfirm();
    requestPending.current = false;
    setPending(false);
    if (failure) setError(failure);
    else close();
  }

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      // Some browsers close on the second Esc or back gesture, whatever onCancel says.
      closedby={pending ? "none" : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!requestPending.current) close();
      }}
      onClose={onClose}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      <div className="confirm-text" id={`${id}-text`}>{children}</div>
      {error && <p className="draft-error" role="alert">{error}</p>}
      <div className="draft-actions">
        <button className="write-link draft-save" type="button" disabled={pending} onClick={close}>
          {cancelLabel}
        </button>
        <button className={`write-link${danger ? " is-danger" : ""}`} type="button" disabled={confirmDisabled} aria-disabled={pending || undefined} onClick={confirm}>
          {pending ? pendingLabel : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
