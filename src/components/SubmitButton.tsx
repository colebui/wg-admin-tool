'use client';
import { useFormStatus } from 'react-dom';
import type { ReactNode } from 'react';
import { IconRefresh } from './Icons';

export function SubmitButton({ children, className = 'btn', disabled }: { children: ReactNode; className?: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending || disabled}>
      {pending ? <IconRefresh className="spin" /> : null}
      {children}
    </button>
  );
}
