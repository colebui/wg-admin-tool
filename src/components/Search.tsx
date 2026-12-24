'use client';
import dynamic from 'next/dynamic';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { IconSearch } from './Icons';
import type { FinderPage } from './Finder';

const load = () => import('./Finder');
const Finder = dynamic(() => load().then((m) => m.Finder), { ssr: false });
const OPEN = 'wga:search';
const openSearch = () => window.dispatchEvent(new Event(OPEN));
const warm = () => void load();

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
  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]');
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey)) {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener(OPEN, show);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(OPEN, show);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  return open ? <Finder pages={pages} onClose={() => setOpen(false)} /> : null;
}
