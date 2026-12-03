'use client';
import { useEffect, useRef, type ReactNode } from 'react';

/** Modal sheet on <dialog>: slides up on phones, scales in on desktop. Escape and backdrop click close it. */
export function Sheet({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={label}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? <div className="sheet-body">{children}</div> : null}
    </dialog>
  );
}
