'use client';
import { useFormStatus } from 'react-dom';
import type { ReactNode } from 'react';
import { IconRefresh } from './Icons';

export function SubmitButton({ children, className = 'btn', disabled, label }: { children: ReactNode; className?: string; disabled?: boolean; /** For a button whose words don't say enough on their own. */ label?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending || disabled} aria-label={label}>
      {pending ? <IconRefresh className="spin" /> : null}
      {children}
    </button>
  );
}
