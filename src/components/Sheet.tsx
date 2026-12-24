'use client';
import { useEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

/**
 * Closes a dialog on a click beside it. Not when the press began inside (selecting text and letting go
 * outside), and not in the first half second: that is the second half of a double click on the button that
 * opened it.
 */
export function useBackdrop(open: boolean, onClose: () => void) {
  const openedAt = useRef(0);
  const beganOutside = useRef(false);
  useEffect(() => {
    if (open) openedAt.current = performance.now();
  }, [open]);
  return {
    onPointerDown: (e: PointerEvent<HTMLDialogElement>) => {
      beganOutside.current = e.target === e.currentTarget && performance.now() - openedAt.current > 500;
    },
    onClick: (e: MouseEvent<HTMLDialogElement>) => {
      if (e.target === e.currentTarget && beganOutside.current) onClose();
    },
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label: string;
  /** For something that is shown only once: a click beside the sheet doesn't close it. */
  keepOpen?: boolean;
}

/** Modal sheet on <dialog>: slides up on phones, scales in on desktop. Escape or a click beside it closes it. */
export function Sheet({ open, onClose, children, label, keepOpen }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdrop = useBackdrop(open, onClose);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-label={label} onClose={onClose} {...(keepOpen ? {} : backdrop)}>
      {open ? <div className="sheet-body">{children}</div> : null}
    </dialog>
  );
}
