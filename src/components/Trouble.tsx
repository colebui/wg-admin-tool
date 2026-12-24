'use client';
import type { ReactNode } from 'react';
import { IconWarning } from './Icons';

/** In place of a page that couldn't be drawn: the server failed, or it couldn't be reached. */
export function Trouble({ error, children }: { error: unknown; children?: ReactNode }) {
  const digest = (error as { digest?: string } | null)?.digest;
  return (
    <>
      <div className="auth-icon bad"><IconWarning /></div>
      <h1 className="title-2">This page didn’t load</h1>
      <p className="subhead" role="alert">The connection dropped, or something went wrong on the server.</p>
      {/* A reload, not Next.js' own retry: it also helps when the console was updated after this page was opened. */}
      <button type="button" className="btn primary large block" onClick={() => window.location.reload()}>Try again</button>
      {children}
      {digest ? <p className="caption mono" title="The server’s log has the details under this number">{digest}</p> : null}
    </>
  );
}
