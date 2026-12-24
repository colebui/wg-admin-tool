'use client';
import Link, { useLinkStatus } from 'next/link';
import { useState, type ComponentProps } from 'react';

/**
 * A link that fetches its page as soon as someone reaches for it (pointer, finger or keyboard focus), so
 * the click itself has nothing left to wait for.
 *
 * Don't use it for a page that writes an audit entry when it opens (one user, one trace). Pointing at a
 * name would then be recorded as looking at it.
 */
export function FastLink(props: Omit<ComponentProps<typeof Link>, 'prefetch' | 'onPointerEnter' | 'onFocus'>) {
  const [near, setNear] = useState(false);
  const reach = () => setNear(true);
  return <Link {...props} prefetch={near} onPointerEnter={reach} onFocus={reach} />;
}

/** Turns beside a link whose page takes long enough to notice. Goes inside the link. */
export function LinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="link-pending" aria-hidden /> : null;
}
