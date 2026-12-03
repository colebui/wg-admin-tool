import Link from 'next/link';
import { ViewTransition, type CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { topUsers, parseRange, RANGES } from '@/lib/spend';
import { usd, num, ago } from '@/lib/format';
import { Segmented } from '@/components/Segmented';
import { Sensitive } from '@/components/Sensitive';
import { Avatar } from '@/components/Avatar';
import { IconSearch, IconChevron } from '@/components/Icons';

export const metadata = { title: 'App users' };

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ range?: string; q?: string; sort?: string }> }) {
  const session = await requirePagePermission('appusers:read', '/users');
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const days = RANGES[range];
  const sort = sp.sort === 'recent' ? 'recent' : 'cost';
  // While masked, searching by name or email would let someone confirm who uses the app, so search matches uids only.
  const q = sp.q?.trim().slice(0, 100) || undefined;
  const users = await topUsers(days, { q, idOnly: session.privacy, limit: 200, sort });
  const qs = (patch: Record<string, string>) => new URLSearchParams({ range, sort, ...(q ? { q } : {}), ...patch }).toString();

  return (
    <>
      <div className="page-head enter">
        <div>
          <h1 className="large-title">App users</h1>
          <p className="subhead">Everyone using World Guide, with what their activity costs. Open a user to see spend per model and per call.</p>
        </div>
        <Segmented label="Date range" value={range} options={Object.keys(RANGES).map((k) => ({ value: k, label: k.replace('d', ' days'), href: `/users?${qs({ range: k })}` }))} />
      </div>

      <div className="row wrap enter" style={{ marginBottom: 14, '--i': 1 } as CSSProperties}>
        <form className="search" role="search">
          <IconSearch />
          <input className="input" name="q" defaultValue={q} placeholder={session.privacy ? 'Search by uid (privacy mode)' : 'Search name, email or uid'} aria-label="Search users" />
          <input type="hidden" name="range" value={range} />
          <input type="hidden" name="sort" value={sort} />
        </form>
        <span className="spacer" />
        <Segmented label="Sort" value={sort} options={[{ value: 'cost', label: 'Top spend', href: `/users?${qs({ sort: 'cost' })}` }, { value: 'recent', label: 'Recent', href: `/users?${qs({ sort: 'recent' })}` }]} />
      </div>

      <div className="list enter" style={{ '--i': 2 } as CSSProperties}>
        {users.map((u) => {
          const overBudget = u.monthly_budget_usd !== null && u.month_cost > u.monthly_budget_usd;
          return (
            <Link key={u.uid} href={`/users/${encodeURIComponent(u.uid)}`} className="list-row indent">
              <ViewTransition name={`avatar-${u.uid}`}>
                <Avatar id={u.uid} name={session.privacy ? session.mask(u.display_name, 'name') : u.display_name} anonymous={u.is_anonymous} />
              </ViewTransition>
              <div className="list-main">
                <strong>{u.is_anonymous ? 'Guest user' : <Sensitive value={u.display_name} kind="name" privacy={session.privacy} />}</strong>
                <span className="footnote">
                  <Sensitive value={u.email ?? u.uid} kind={u.email ? 'email' : 'id'} privacy={session.privacy} /> · {num(u.guides)} guides · active {ago(u.last_at)}
                </span>
              </div>
              {overBudget ? <span className="badge bad">Over budget</span> : null}
              {u.plan === 'subscriber' ? <span className="badge sub">Plus</span> : null}
              <span className="list-value num" style={{ minWidth: 84, color: 'var(--text)', fontWeight: 600 }}>{usd(u.cost)}</span>
              <IconChevron className="chev" />
            </Link>
          );
        })}
        {users.length === 0 ? <div className="empty"><IconSearch /><span>No users match.</span></div> : null}
      </div>
      <p className="list-footer">{users.length} users · spend over the last {days} days</p>
    </>
  );
}
