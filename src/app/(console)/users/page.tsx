import Link from 'next/link';
import { ViewTransition, type CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { topUsers, parseRange, rangeOptions, RANGES } from '@/lib/spend';
import { tokenState } from '@/lib/token-use';
import { usd, num, ago } from '@/lib/format';
import { typed } from '@/lib/text';
import { FilterForm } from '@/components/FilterForm';
import { Segmented } from '@/components/Segmented';
import { PageHead } from '@/components/PageHead';
import { PersonAvatar, PersonContact, PersonName } from '@/components/Person';
import { TokenBadge, TokenMeter } from '@/components/Tokens';
import { IconSearch, IconChevron } from '@/components/Icons';

export const metadata = { title: 'App users' };

/** The list stops here. More than anyone scrolls through, and there is a search. */
const MOST = 200;

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ range?: string; q?: string; sort?: string }> }) {
  const session = await requirePagePermission('appusers:read', '/users');
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const days = RANGES[range];
  const sort = sp.sort === 'recent' ? 'recent' : 'cost';
  // While masked, searching by name or email would let someone confirm who uses the app, so search matches uids only.
  const q = typed(sp.q, 100);
  const list = () => topUsers(days, { q, idOnly: session.privacy, limit: MOST + 1, sort });
  const users = q ? await list() : await session.cached(`users:${days}:${sort}`, list);
  const qs = (patch: Record<string, string>) => new URLSearchParams({ range, sort, ...(q ? { q } : {}), ...patch }).toString();

  return (
    <>
      <PageHead title="App users" about="Everyone using World Guide, with what their activity costs. Open a user to see spend per model and per call.">
        <Segmented label="Date range" value={range} options={rangeOptions((k) => `/users?${qs({ range: k })}`)} />
      </PageHead>

      <div className="row wrap enter" style={{ marginBottom: 14, '--i': 1 } as CSSProperties}>
        <FilterForm applied={{ q: q ?? '' }} action="/users" className="search" role="search" prefetch={false}>
          <IconSearch />
          <input className="input" name="q" defaultValue={q} placeholder={session.privacy ? 'Search by uid (privacy mode)' : 'Search name, email or uid'} aria-label="Search users" />
          <input type="hidden" name="range" value={range} />
          <input type="hidden" name="sort" value={sort} />
        </FilterForm>
        <span className="spacer" />
        <Segmented label="Sort" value={sort} options={[{ value: 'cost', label: 'Top spend', href: `/users?${qs({ sort: 'cost' })}` }, { value: 'recent', label: 'Recent', href: `/users?${qs({ sort: 'recent' })}` }]} />
      </div>

      <div className="list enter" style={{ '--i': 2 } as CSSProperties}>
        {users.slice(0, MOST).map((u) => {
          const use = u.token_limit !== null && { used: u.tokens ?? 0, limit: u.token_limit, reachedAt: u.token_reached_at };
          return (
            // Not prefetched: opening a user is recorded in the audit log.
            <Link key={u.uid} href={`/users/${encodeURIComponent(u.uid)}`} prefetch={false} className="list-row indent">
              <ViewTransition name={`avatar-${u.uid}`} share="auto" default="none"><PersonAvatar user={u} session={session} /></ViewTransition>
              <div className="list-main">
                <strong><PersonName user={u} session={session} /></strong>
                <span className="footnote"><PersonContact user={u} session={session} /> · {num(u.guides)} guides · {u.last_at ? `active ${ago(u.last_at)}` : `not active in the last ${days} days`}</span>
              </div>
              {use && tokenState(use) !== 'fine' ? <span className="row-badges"><TokenBadge {...use} /></span> : null}
              {u.plan === 'subscriber' ? <span className="badge sub hide-phone">Plus</span> : null}
              {use ? <span className="token-use small hide-phone"><TokenMeter {...use} /></span> : null}
              <span className="list-value num amount">{usd(u.cost)}</span>
              <IconChevron className="chev" />
            </Link>
          );
        })}
        {users.length === 0 ? <div className="empty"><IconSearch /><span>No users match.</span></div> : null}
      </div>
      <p className="list-footer">{users.length > MOST ? `First ${MOST}` : users.length} users · spend over the last {days} days{users.some((u) => u.token_limit !== null) ? <span className="hide-phone">. The bar is how much of this month’s tokens they used.</span> : null}</p>
    </>
  );
}
