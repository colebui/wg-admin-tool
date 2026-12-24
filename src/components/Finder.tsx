'use client';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { SearchGroup } from '@/lib/search';
import { startClock } from './navigation-clock';
import { useBackdrop } from './Sheet';
import { IconCalendar, IconFlame, IconPulse, IconSearch, IconShield, IconUsers, IconWarning } from './Icons';

export interface FinderPage {
  href: string;
  label: string;
  icon: ReactNode;
  /** Other words people might type for it. */
  words?: string;
}
export interface FinderProps {
  pages: FinderPage[];
  onClose: () => void;
}

const ICON = { users: <IconUsers />, flame: <IconFlame />, calendar: <IconCalendar />, pulse: <IconPulse />, shield: <IconShield /> };

interface Row {
  /** One of its own for every row. Two of them can lead to the same page. */
  key: string;
  href: string;
  title: string;
  detail?: string;
  icon: ReactNode;
}

/** The search panel: pages at once, then people, places, events and requests from /api/search as you type. */
export function Finder({ pages, onClose }: FinderProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const backdrop = useBackdrop(true, onClose);
  const router = useRouter();
  const [q, setQ] = useState('');
  // The row picked with the arrows or the pointer, by its key: results that come in later may go above it.
  const [active, setActive] = useState<string | null>(null);
  const [found, setFound] = useState<{ for: string; groups: SearchGroup[]; error?: boolean }>({ for: '', groups: [] });
  const text = q.trim();
  // Return was pressed for these words before their answer was here. The first result opens when it comes.
  const waiting = useRef<string | null>(null);

  const go = (href: string) => {
    const here = window.location;
    const to = new URL(href, here.href);
    const open = to.pathname + to.search === here.pathname + here.search;
    if (open && to.hash) {
      // router.push changes the address without a hashchange, so the list on this page wouldn't notice.
      if (to.hash !== here.hash) window.history.pushState(null, '', href);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else {
      if (!open) startClock(); // nothing new is drawn for a page that is open
      router.push(href);
    }
    onClose();
  };

  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    if (text.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        // In the body, not in the address: what people search for (names, emails) shouldn't end up in access logs.
        const res = await fetch('/api/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q: text }), signal: ctl.signal });
        if (!res.ok) throw new Error(String(res.status));
        const { groups } = (await res.json()) as { groups: SearchGroup[] };
        setFound({ for: text, groups });
        const first = groups[0]?.hits[0];
        if (waiting.current === text && first) go(first.href);
      } catch {
        if (!ctl.signal.aborted) setFound({ for: text, groups: [], error: true });
      }
    }, 90);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [text]);

  const words = text.toLowerCase();
  const goTo: Row[] = pages
    .filter((p) => !words || `${p.label} ${p.words ?? ''}`.toLowerCase().includes(words))
    .map((p) => ({ key: `${p.href} ${p.label}`, href: p.href, title: p.label, icon: p.icon }));
  // Earlier results stay until the next ones are here, so the list doesn't blink while typing.
  const groups = [
    { title: 'Go to', rows: goTo },
    ...(text.length < 2 ? [] : found.groups.map((g) => ({ title: g.title, rows: g.hits.map((h): Row => ({ key: `${g.title}-${h.id}`, href: h.href, title: h.title, detail: h.detail, icon: ICON[g.icon] })) }))),
  ].filter((g) => g.rows.length);
  const rows = groups.flatMap((g) => g.rows);
  const picked = rows.findIndex((r) => r.key === active);
  const at = Math.max(picked, 0);
  const settled = text.length < 2 || found.for === text;
  const failed = settled && text.length >= 2 && found.error;

  useEffect(() => {
    dialog.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) setActive(rows[(at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]!.key);
    } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      const row = rows[at];
      // Pages are looked up on the spot. Everything else may still be the answer to the words before these,
      // and is only what someone wants if they picked it.
      if (row && (settled || picked >= 0 || goTo.includes(row))) go(row.href);
      else if (!settled) waiting.current = text;
    }
  };

  let i = -1;
  return (
    <dialog ref={dialog} className="finder glass" aria-label="Search" onClose={onClose} {...backdrop} onKeyDown={onKeyDown}>
      <div className="finder-field">
        <IconSearch />
        <input
          autoFocus
          aria-label="Search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(null);
            waiting.current = null;
          }}
          placeholder="Users, places, events, pages"
          type="search"
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls="finder-list"
          aria-activedescendant={rows[at] ? `finder-${at}` : undefined}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={100}
        />
        <button type="button" className="btn plain small finder-cancel" onClick={onClose}>Cancel</button>
      </div>
      <div className="finder-list" id="finder-list" role="listbox" aria-label="Results">
        {groups.map((g) => (
          <div key={g.title} role="group" aria-label={g.title}>
            <div className="finder-group" aria-hidden>{g.title}</div>
            {g.rows.map((r) => {
              const n = ++i;
              return (
                <Link
                  key={r.key} id={`finder-${n}`} href={r.href} prefetch={false} role="option" aria-selected={n === at} tabIndex={-1}
                  className="finder-hit" data-active={n === at} onPointerMove={() => n !== at && setActive(r.key)}
                  onNavigate={(e) => {
                    e.preventDefault();
                    go(r.href);
                  }}
                >
                  <span className="tile">{r.icon}</span>
                  <span className="list-main">
                    <strong>{r.title}</strong>
                    {r.detail ? <span className="footnote clip" style={{ display: 'block' }}>{r.detail}</span> : null}
                  </span>
                </Link>
              );
            })}
          </div>
        ))}
        {failed ? <p className="notice bad" role="status"><IconWarning /> Search didn’t answer. Try again in a moment.</p>
          : rows.length === 0 && settled ? <p className="empty" role="status">Nothing matches “{text}”.</p> : null}
      </div>
    </dialog>
  );
}
