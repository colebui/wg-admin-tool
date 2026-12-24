'use client';
import { startTransition, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { reachable } from '@/components/KeepFresh';
import { Trouble } from '@/components/Trouble';

const drawn = new WeakSet<object>();

/** One page failed. The sidebar and search around it still work. */
export default function PageError({ error, reset, retry }: { error: object; reset: () => void; retry: () => void }) {
  // The browser keeps a failed page like any other. Someone who comes back to it wants the page and not the same
  // failure from memory, so the server is asked again. (Decided while drawing: in development React runs an effect
  // twice, and it would ask forever.)
  const [kept] = useState(() => drawn.has(error));
  useEffect(() => {
    drawn.add(error);
    if (!kept) return;
    const left = new AbortController();
    void reachable(left.signal).then((yes) => yes && retry());
    return () => left.abort();
  }, []);

  // Next.js takes this away for another path, but not for another date range or filter on the same one. In a
  // transition, or everything around it would stand still until that page is here.
  const params = useSearchParams().toString();
  const failed = useRef(params);
  useEffect(() => {
    if (params !== failed.current) startTransition(reset);
  }, [params]);

  return <section className="auth-card trouble"><Trouble error={error} /></section>;
}

/** Drawn by the layout, so that this file comes with it. Next.js would load it last, and the first page wait for it. */
export const ErrorReady = () => null;
