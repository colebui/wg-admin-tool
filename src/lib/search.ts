// The search panel (⌘K): app users, places, events, requests and admins from one box, each only for
// people who may open the page it leads to. Results are masked here, like everywhere else.
import { query } from './db';
import type { Session } from './session';
import { clock, heatOf, isRun, nextDate, NOT_EXPIRED, occurs, shows } from './discover';
import { isGuest, nameless } from './people';
import { PLAN_LABEL, type Plan } from './settings';
import { containing, typed } from './text';
import type { Recurrence } from './worldguide';

export interface SearchHit {
  id: string;
  title: string;
  detail: string;
  href: string;
}
export interface SearchGroup {
  title: string;
  icon: 'users' | 'flame' | 'calendar' | 'pulse' | 'shield';
  hits: SearchHit[];
}

const LIMIT = 6;

export async function search(session: Session, input: string): Promise<SearchGroup[]> {
  const q = typed(input, 100) ?? '';
  if (q.length < 2) return [];
  const like = containing(q);
  const p = session.privacy;
  const groups: Promise<SearchGroup | null>[] = [];

  if (session.can('appusers:read')) {
    groups.push(
      // While masked, a search by name or email would let someone confirm who uses the app: uids only.
      query<{ uid: string; email: string | null; display_name: string | null; is_anonymous: boolean; auth_deleted: boolean; plan: Plan }>(
        `select uid, email, display_name, is_anonymous, auth_deleted, plan from app_users
          where uid ilike $1 ${p ? '' : 'or email ilike $1 or display_name ilike $1'}
          order by last_sign_in_at desc nulls last limit ${LIMIT}`,
        [like],
      ).then((rows) => ({
        title: 'App users', icon: 'users',
        hits: rows.map((u) => ({
          id: u.uid, href: `/users/${encodeURIComponent(u.uid)}`, title: isGuest(u) ? nameless(u) : session.mask(u.display_name, 'name'),
          detail: `${session.mask(u.email ?? u.uid, u.email ? 'email' : 'id')}${u.plan === 'free' ? '' : ` · ${PLAN_LABEL[u.plan]}`}`,
        })),
      })),
    );
  }
  if (session.can('discover:read')) {
    groups.push(
      query<{ id: string; name: string; city: string | null; score: number; level: string | null }>(
        `select id, name, city, score, level from hot_places where (name ilike $1 or city ilike $1) and ${NOT_EXPIRED} order by score desc limit ${LIMIT}`, [like],
      ).then((rows) => ({
        title: 'Trending places', icon: 'flame',
        hits: rows.map((h) => ({ id: h.id, href: `/discover#place-${encodeURIComponent(h.id)}`, title: h.name, detail: [h.city, heatOf(h.score, h.level)?.label ?? 'not shown'].filter(Boolean).join(' · ') })),
      })),
      query<{ id: string; title: string; place_id: string | null; place_name: string; city: string | null; recurrence: Recurrence; time_zone: string | null; hidden: boolean }>(
        // Karaoke every night is seven events and one result, so this reads more than it shows.
        `select id, title, place_id, place_name, city, recurrence, time_zone, hidden from local_events
          where (title ilike $1 or place_name ilike $1 or city ilike $1 or replace(category, '_', ' ') ilike $1) and ${NOT_EXPIRED} order by title, place_name limit ${LIMIT * 14}`, [like],
      ).then((rows) => ({
        title: 'Events', icon: 'calendar',
        // One that is over stays in the backend for a while. The page doesn't list it, so neither does this.
        hits: shows(rows.filter((e) => nextDate(e))).slice(0, LIMIT).map((show) => {
          const e = show.reduce((next, other) => (nextDate(other)! < nextDate(next)! ? other : next));
          return {
            id: e.id, href: `/discover?show=events#event-${encodeURIComponent(e.id)}`, title: e.title,
            detail: [`${e.place_name}${e.city ? `, ${e.city}` : ''}`, occurs(e, undefined, show), isRun(e.recurrence) ? null : clock(e.recurrence.startTime), e.hidden ? 'hidden' : null].filter(Boolean).join(' · '),
          };
        }),
      })),
    );
  }
  if (session.can('traces:read') && /^[0-9a-f]{6,32}$/i.test(q)) {
    groups.push(
      query<{ trace_id: string; name: string; occurred_at: Date }>(
        `select trace_id, name, occurred_at from traces where trace_id like $1 order by occurred_at desc limit ${LIMIT}`, [`${q.toLowerCase()}%`],
      ).then((rows) => ({
        title: 'Requests', icon: 'pulse',
        hits: rows.map((t) => ({ id: t.trace_id, href: `/performance/${t.trace_id}`, title: t.name, detail: t.trace_id })),
      })),
    );
  }
  if (session.can('admins:read') && !p) {
    groups.push(
      query<{ id: string; display_name: string | null; user_name: string; title: string | null }>(
        `select id, display_name, user_name, title from admins where display_name ilike $1 or user_name ilike $1 order by active desc, user_name limit ${LIMIT}`, [like],
      ).then((rows) => ({
        title: 'Admins', icon: 'shield',
        hits: rows.map((a) => ({ id: a.id, href: '/admins', title: a.display_name ?? a.user_name, detail: [a.user_name, a.title].filter(Boolean).join(' · ') })),
      })),
    );
  }
  return (await Promise.all(groups)).filter((g): g is SearchGroup => Boolean(g?.hits.length));
}
