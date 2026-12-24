'use client';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { SearchGroup } from '@/lib/search';
import { startClock } from './navigation-clock';
import { IconCalendar, IconFlame, IconPulse, IconSearch, IconShield, IconUsers } from './Icons';

export interface FinderPage {
  href: string;
  label: string;
  icon: ReactNode;
  /** Other words people might type for it. */
  words?: string;
}

const ICON = { users: <IconUsers />, flame: <IconFlame />, calendar: <IconCalendar />, pulse: <IconPulse />, shield: <IconShield /> };

interface Row {
  key: string;
  href: string;
  title: string;
  detail?: string;
  icon: ReactNode;
}

/** The search panel: pages at once, then people, places, events and requests from /api/search as you type. */
export function Finder({ pages, onClose }: { pages: FinderPage[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<{ for: string; groups: SearchGroup[]; error?: boolean }>({ for: '', groups: [] });
  const text = q.trim();

  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    if (text.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        // In the body, not in the address: what people search for (names, emails) shouldn't end up in access logs.
        const res = await fetch('/api/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q: text }), signal: ctl.signal });
        if (!res.ok) throw new Error(String(res.status));
        setFound({ for: text, groups: ((await res.json()) as { groups: SearchGroup[] }).groups });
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
    .map((p) => ({ key: p.href, href: p.href, title: p.label, icon: p.icon }));
  // Earlier results stay until the next ones are here, so the list doesn't blink while typing.
  const groups = [
    { title: 'Go to', rows: goTo },
    ...(text.length < 2 ? [] : found.groups.map((g) => ({ title: g.title, rows: g.hits.map((h): Row => ({ key: `${g.title}-${h.id}`, href: h.href, title: h.title, detail: h.detail, icon: ICON[g.icon] })) }))),
  ].filter((g) => g.rows.length);
  const rows = groups.flatMap((g) => g.rows);
  const at = Math.min(active, rows.length - 1);
  const settled = text.length < 2 || found.for === text;

  useEffect(() => {
    dialog.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter' && rows[at]) {
      e.preventDefault();
      startClock();
      router.push(rows[at].href);
      onClose();
    }
  };

  let i = -1;
  return (
    <dialog ref={dialog} className="finder glass" aria-label="Search" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()} onKeyDown={onKeyDown}>
      <div className="finder-field">
        <IconSearch />
        <input
          autoFocus
          aria-label="Search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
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
                  className="finder-hit" data-active={n === at} onPointerMove={() => n !== at && setActive(n)} onNavigate={onClose}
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
        {rows.length === 0 && settled ? (
          <p className="empty" role="status">{found.error ? 'Search didn’t answer. Try again in a moment.' : `Nothing matches “${text}”.`}</p>
        ) : null}
      </div>
    </dialog>
  );
}
