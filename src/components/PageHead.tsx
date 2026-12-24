import type { ReactNode } from 'react';

/** Large title, one sentence under it, and the page's own controls on the right. */
export function PageHead({ title, about, children }: { title: string; about?: string; children?: ReactNode }) {
  return (
    <div className="page-head enter">
      <div>
        <h1 className="large-title">{title}</h1>
        {about ? <p className="subhead">{about}</p> : null}
      </div>
      {children}
    </div>
  );
}
