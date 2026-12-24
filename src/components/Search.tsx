'use client';
import { useLayoutEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { IconSearch } from './Icons';
import { Toast } from './Toast';
import type { FinderPage, FinderProps } from './Finder';

const load = () => import('./Finder');
const OPEN = 'wga:search';
const openSearch = () => window.dispatchEvent(new Event(OPEN));
const warm = () => void load().catch(() => {}); // if it can't be had, SearchHost says so when search is opened

const nothing = () => () => {};
const isMac = () => /Mac|iP(hone|ad|od)/.test(navigator.platform);

export function SearchButton() {
  const mac = useSyncExternalStore(nothing, isMac, () => true);
  return (
    <button type="button" className="search-button" onClick={openSearch} onPointerEnter={warm} onFocus={warm} aria-keyshortcuts="Meta+K Control+K">
      <IconSearch />
      Search
      <kbd>{mac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  );
}

export const SearchTab = () => (
  <button type="button" className="tab-search glass" onClick={openSearch} onPointerEnter={warm} aria-label="Search">
    <IconSearch />
  </button>
);

/** Opens the search panel from anywhere: ⌘K, Ctrl K, "/", or one of the buttons above. */
export function SearchHost({ pages }: { pages: FinderPage[] }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  // The panel itself, once its code is here. Not next/dynamic: that goes through Suspense, which holds back
  // what it reveals for 300 ms, and the first letters typed after ⌘K were lost.
  const [Panel, setPanel] = useState<ComponentType<FinderProps> | null>(null);

  // Not useEffect: that runs a moment after the page is on screen, and a key pressed in between would be lost.
  useLayoutEffect(() => {
    const get = () => load().then((m) => setPanel(() => m.Finder));
    const show = () => {
      setOpen(true);
      setFailed(false);
      get().catch(() => {
        setOpen(false);
        setFailed(true);
      });
    };
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]');
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey)) {
        e.preventDefault();
        show();
      }
    };
    // Fetched once the page has nothing better to do, so the panel is there at the first key.
    const early = () => void get().catch(() => {});
    const idle = 'requestIdleCallback' in window ? requestIdleCallback(early, { timeout: 4000 }) : null;
    const later = idle === null ? setTimeout(early, 1500) : undefined; // Safari
    window.addEventListener(OPEN, show);
    window.addEventListener('keydown', onKey);
    return () => {
      if (idle !== null) cancelIdleCallback(idle);
      clearTimeout(later);
      window.removeEventListener(OPEN, show);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <>
      {open && Panel ? <Panel pages={pages} onClose={() => setOpen(false)} /> : null}
      {failed ? <Toast text="Search couldn’t be loaded. Check your connection and try again." onDone={() => setFailed(false)} /> : null}
    </>
  );
}
