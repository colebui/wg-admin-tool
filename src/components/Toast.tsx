'use client';
import { useEffect } from 'react';
import { IconWarning } from './Icons';

/** Says that a control in the bars didn't work, where there is no form to say it in. Goes away by itself. */
export function Toast({ text, onDone }: { text: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 8000);
    return () => clearTimeout(t);
  }, [text]);
  return <div className="notice bad pop toast" role="alert"><IconWarning /><span>{text}</span></div>;
}
