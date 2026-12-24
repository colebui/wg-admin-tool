'use client';
// Keeps pages that the browser has kept (next.config.ts) from getting old. In a file of its own: the layout needs
// ConsoleMemory.tsx too, and if a page's script didn't arrive, the sidebar would go with it.
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

const KEEP_MS = 60_000;
const NEW_DATA = 'wga:new-data';
/** When each drawing of a page was first on screen. By the clock on the wall: performance.now() stops while a computer sleeps. */
const firstShown = new Map<string, number>();

/**
 * Whether the server answers, and its database. To be asked before a page that can be read is replaced: when the
 * new one doesn't come, Next.js leaves the console, and what is left is the browser's error page. An ended session
 * (401) is an answer, and the way to the sign-in page. The empty list of page times stores nothing.
 */
export const reachable = (signal: AbortSignal): Promise<boolean> =>
  fetch('/api/timings', { method: 'POST', body: '[]', signal }).then((r) => r.status < 500, () => false);

/** A sync has ended, so every copy counts as old. The open page is renewed now, any other when it comes up again. */
export function newData() {
  for (const id of firstShown.keys()) firstShown.set(id, -Infinity);
  window.dispatchEvent(new Event(NEW_DATA));
}

/**
 * `id` is new every time the server draws the page, so an id that comes up again is a copy. Next.js counts its age
 * from the last visit and doesn't look at it at all for Back, so it could stay for hours. Here a copy is shown right
 * away too, and renewed once it is over a minute old. That makes the browser forget every other copy. (Going to the
 * same address again with router.replace wouldn't, but it can hand back the very copy that is to be renewed.)
 */
export function KeepFresh({ id }: { id: string }) {
  const router = useRouter();
  useEffect(() => {
    const left = new AbortController();
    const first = firstShown.get(id);
    if (first === undefined) firstShown.set(id, Date.now());
    else if (Date.now() - first > KEEP_MS) void reachable(left.signal).then((yes) => yes && router.refresh());
    window.addEventListener(NEW_DATA, () => router.refresh(), { signal: left.signal });
    return () => left.abort();
  }, [id]);
  return null;
}
