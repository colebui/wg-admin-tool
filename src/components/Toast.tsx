'use client';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { IconWarning } from './Icons';

/**
 * Says that a control in the bars didn't work, where there is no form to say it in. Goes away by itself. It is
 * drawn outside the bars: their glass (backdrop-filter) would hold it inside.
 */
export function Toast({ text, onDone }: { text: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 8000);
    return () => clearTimeout(t);
  }, [text]);
  return createPortal(<div className="notice bad pop toast" role="alert"><IconWarning /><span>{text}</span></div>, document.body);
}
