import { notFound } from 'next/navigation';
import type { CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { journey, TRIAL, trialStages, type JourneyStep } from '@/lib/funnels';
import { detailLabel, screenLabel, stepLabel } from '@/lib/journey-steps';
import { date, num, timeSpan } from '@/lib/format';
import { FastLink } from '@/components/FastLink';
import { IconBack } from '@/components/Icons';

export const metadata = { title: 'One visitor' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;

const BEGAN: Record<string, string> = {
  new: 'Opened the app for the first time',
  back: 'Had the app before and installed it again',
  update: 'Had the app before it took note of steps',
  signed_out: 'Began again after signing out',
};

/** Seconds since the visit began, like 1:05 or 1:02:10. */
function clock(seconds: number): string {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

function Visit({ steps, before, n }: { steps: JourneyStep[]; before: JourneyStep | undefined; n: number }) {
  const [first, last] = [steps[0]!, steps.at(-1)!];
  return (
    <section className="card section enter" style={i(n)}>
      <div className="card-head">
        <h2 className="title-3">Visit {first.visit}{first.day || before ? `, day ${first.day + 1}` : ''}</h2>
        <span className="footnote num">{before ? `${timeSpan(first.at - before.at)} after the last · ` : ''}{timeSpan(last.at - first.at)} · {num(steps.length)} steps</span>
      </div>
      <ol className="timeline">
        {steps.map((s, k) => {
          // The screen only when it changes, so the eye finds where someone went.
          const moved = k === 0 || steps[k - 1]!.screen !== s.screen;
          return (
            <li key={s.n}>
              <span className="caption num">{clock(s.at - first.at)}</span>
              <span>{stepLabel(s.step)}{s.detail ? <span className="muted">, {detailLabel(s.step, s.detail)}</span> : null}</span>
              <span className="caption">{moved ? screenLabel(s.screen) : ''}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export default async function VisitorPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission('appusers:read', '/funnels/[id]');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [found, reached] = await session.cached(`journey:${id}`, () => Promise.all([journey(id), trialStages([id])]));
  if (!found?.steps.length) notFound();

  const visits = Object.values(Object.groupBy(found.steps, (s) => s.visit)) as JourneyStep[][];
  const inApp = visits.reduce((sum, v) => sum + v.at(-1)!.at - v[0]!.at, 0);
  const used = Math.max(0, ...found.steps.map((s) => s.used ?? 0));
  const last = found.steps.at(-1)!;
  // Whoever had the app already doesn't start at its first page.
  const stage = reached[id] ? TRIAL.stages[reached[id]! - 1]!.label : found.steps[0]!.screen?.startsWith('setup') ? 'The first page' : null;

  return (
    <>
      <FastLink href={found.began === 'new' ? '/funnels' : '/funnels?who=before'} className="btn plain enter" style={{ marginLeft: -8, marginBottom: 8 }}><IconBack width={14} height={14} /> Funnels</FastLink>

      <section className="card enter">
        <h1 className="title-2">Visitor {id.slice(0, 4).toUpperCase()}</h1>
        <p className="caption" style={{ marginTop: 4 }}>
          {BEGAN[found.began] ?? 'Began'} on {date(found.startedOn)}{found.release ? ` · app ${found.release}` : ''} · known by a random number only
        </p>
      </section>

      <section className="grid grid-4 section">
        <div className="card stat enter" style={i(1)}>
          <span className="stat-label">{stage ? 'Got as far as' : 'Last screen'}</span>
          <span className="stat-value" style={{ fontSize: '1.25rem' }}>{stage ?? screenLabel(last.screen)}</span>
        </div>
        <div className="card stat enter" style={i(2)}>
          <span className="stat-label">Free days used</span>
          <span className="stat-value">{num(used)}</span>
        </div>
        <div className="card stat enter" style={i(3)}>
          <span className="stat-label">In the app</span>
          <span className="stat-value">{timeSpan(inApp)}</span>
          <span className="caption num">in {num(visits.length)} {visits.length === 1 ? 'visit' : 'visits'}</span>
        </div>
        <div className="card stat enter" style={i(4)}>
          <span className="stat-label">Between the first and the last step</span>
          <span className="stat-value">{timeSpan(last.at)}</span>
          <span className="caption num">{num(found.total)} steps</span>
        </div>
      </section>

      {visits.map((v, k) => <Visit key={v[0]!.visit} steps={v} before={visits[k - 1]?.at(-1)} n={Math.min(5 + k, 6)} />)}
      {found.total > found.steps.length ? <p className="footnote section">Only the first {num(found.steps.length)} of {num(found.total)} steps are here.</p> : null}
    </>
  );
}
