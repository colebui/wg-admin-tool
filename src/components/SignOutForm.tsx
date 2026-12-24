'use client';
import { useState, useTransition, type ReactNode } from 'react';
import { signOut } from '@/app/actions';
import { unanswered } from './attempt';
import { Toast } from './Toast';

/**
 * Signing out needs an answer. Without one the console stays open, and someone about to walk away has to know. The
 * form has the server's own action, so it also works while the page's scripts are on their way, or never come.
 */
export function SignOutForm({ children, className }: { children: ReactNode; className?: string }) {
  const [error, setError] = useState('');
  const [, start] = useTransition();
  const leave = () => signOut().catch((err) => setError(`You may still be signed in. ${unanswered(err)}`));
  return (
    <>
      <form
        action={signOut} className={className}
        onSubmit={(e) => {
          e.preventDefault();
          setError(''); // first, so that a second failure is said again
          start(leave);
        }}
      >
        {children}
      </form>
      {error ? <Toast text={error} onDone={() => setError('')} /> : null}
    </>
  );
}
