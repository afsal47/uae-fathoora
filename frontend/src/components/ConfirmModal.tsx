import { useEffect, useRef } from 'react';
import Modal from './Modal';

export type ConfirmTone = 'primary' | 'danger';

export default function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const confirmRef = useRef(onConfirm);
  const busyRef = useRef(busy);
  confirmRef.current = onConfirm;
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || busyRef.current) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      // Don't steal Enter from textareas / contenteditable.
      if (tag === 'textarea' || target?.isContentEditable) return;
      event.preventDefault();
      void confirmRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <Modal
      open={open}
      title={title}
      onClose={busy ? () => undefined : onCancel}
      size="md"
      elevated
      tone={tone === 'danger' ? 'danger' : 'default'}
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onCancel}
            disabled={busy}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => void onConfirm()}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="modal-confirm-copy">
        {description ?? 'Are you sure you want to continue?'}
      </p>
    </Modal>
  );
}
