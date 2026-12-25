'use client';
import { useFormStatus } from 'react-dom';
import type { ReactNode } from 'react';
import { IconRefresh } from './Icons';

interface Props {
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  /** For a button whose words don't say enough on their own. */
  label?: string;
  /** For a form with several of them: what is sent along with this one. */
  name?: string;
  value?: string;
}

export function SubmitButton({ children, className = 'btn', disabled, label, name, value }: Props) {
  const { pending, data } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending || disabled} aria-label={label} name={name} value={value}>
      {pending && (!name || data.get(name) === value) ? <IconRefresh className="spin" /> : null}
      {children}
    </button>
  );
}
