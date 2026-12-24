'use client';
import { useState, type ReactNode } from 'react';
import { signOut } from '@/app/actions';
import { unanswered } from './attempt';
import { Toast } from './Toast';

/** Signing out needs an answer. Without one the console stays open, and someone about to walk away has to know. */
export function SignOutForm({ children, className }: { children: ReactNode; className?: string }) {
  const [error, setError] = useState('');
  const leave = () => signOut().catch((err) => setError(`You may still be signed in. ${unanswered(err)}`));
  return (
    <>
      {/* Cleared before the action starts, so that a second failure is said again. */}
      <form action={leave} onSubmit={() => setError('')} className={className}>{children}</form>
      {error ? <Toast text={error} onDone={() => setError('')} /> : null}
    </>
  );
}
