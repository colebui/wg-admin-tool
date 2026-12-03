import { IconCheck, IconWarning } from './Icons';

/** OK / Failed / Limit badge for a trace. 401/402/429 are the free tier working, not failures. */
export function TraceStatus({ status, code }: { status: 'ok' | 'error'; code: number | null }) {
  if (status === 'error') return <span className="badge bad"><IconWarning /> Failed{code && code !== 200 ? ` ${code}` : ''}</span>;
  if (code === 402 || code === 429) return <span className="badge warn"><IconWarning /> Limit {code}</span>;
  if (code === 401) return <span className="badge warn"><IconWarning /> No sign-in</span>;
  return <span className="badge good"><IconCheck /> OK</span>;
}
