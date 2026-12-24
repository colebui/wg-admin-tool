import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { KeepFresh } from './ConsoleMemory';

/**
 * Large title, one sentence under it, and the page's own controls on the right. Not for a page that writes an
 * audit entry when it opens: renewing an old copy would write another.
 */
export function PageHead({ title, about, children }: { title: string; about?: string; children?: ReactNode }) {
  return (
    <div className="page-head enter">
      <KeepFresh id={randomUUID()} />
      <div>
        <h1 className="large-title">{title}</h1>
        {about ? <p className="subhead">{about}</p> : null}
      </div>
      {children}
    </div>
  );
}
