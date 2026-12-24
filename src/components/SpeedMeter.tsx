'use client';
import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { pagePattern } from '@/lib/pages';
import { startClock, stopClock } from './navigation-clock';

type Timing = { page: string; kind: 'load' | 'navigate'; ms: number };
const queue: Timing[] = [];

function send() {
  if (!queue.length) return;
  navigator.sendBeacon('/api/timings', new Blob([JSON.stringify(queue.splice(0))], { type: 'application/json' }));
}

function record(kind: Timing['kind'], ms: number | null) {
  const page = pagePattern(window.location.pathname);
  // A page opened in a background tab is drawn whenever someone gets to it, which says nothing about speed.
  if (page && ms !== null && document.visibilityState === 'visible' && queue.push({ page, kind, ms }) >= 20) send();
}

/**
 * Times this console from the inside: how long after opening it something is drawn, and how long after a
 * click the next page is. The results are on the Performance screen. A page's pattern and a time is all
 * that is sent, so it never says who looked at whom.
 */
export function SpeedMeter() {
  const at = `${usePathname()}?${useSearchParams()}`;
  const last = useRef(at);

  useEffect(() => {
    const painted = new PerformanceObserver((list) => {
      const first = list.getEntriesByName('first-contentful-paint')[0];
      if (first) {
        record('load', first.startTime);
        painted.disconnect();
      }
    });
    painted.observe({ type: 'paint', buffered: true });

    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || link.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      // Only for another page of the console. A download, or a link to a row on this page, never gets to the end.
      const here = window.location;
      if (link.origin === here.origin && pagePattern(link.pathname) && link.pathname + link.search !== here.pathname + here.search) startClock(e.timeStamp);
    };
    const onSubmit = (e: Event) => (e.target as HTMLFormElement).method === 'get' && startClock(e.timeStamp); // a search
    const onBack = () => void stopClock(); // not what was clicked, if that hasn't come yet
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    window.addEventListener('popstate', onBack);
    const onHide = () => document.visibilityState === 'hidden' && send();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', send);
    const timer = setInterval(send, 20_000);
    return () => {
      painted.disconnect();
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      window.removeEventListener('popstate', onBack);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', send);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (last.current === at) return;
    last.current = at;
    // The new page is in the document now. It is on screen after the next frame.
    let after = 0;
    const frame = requestAnimationFrame(() => {
      after = requestAnimationFrame((t) => record('navigate', stopClock(t)));
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(after);
    };
  }, [at]);
  return null;
}
