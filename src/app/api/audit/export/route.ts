import { NextResponse, type NextRequest } from 'next/server';
import { getSession, auditAs } from '@/lib/session';
import { auditActor, auditHashes, auditTarget, listAudit, type AuditFilter } from '@/lib/audit';
import { mask, maskDetails } from '@/lib/mask';
import { allowRequest } from '@/lib/rate-limit';
import { typed } from '@/lib/text';

const csv = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  // Quote everything, and neutralise spreadsheet formula injection (=, +, -, @ at the start).
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  if (!(await allowRequest('write'))) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  if (!session.can('audit:read')) {
    await auditAs(session, { action: 'access.denied', outcome: 'denied', targetType: 'permission', targetId: 'audit:read', details: { where: 'audit.export' } });
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const sp = req.nextUrl.searchParams;
  const filter: AuditFilter = {
    q: typed(sp.get('q'), 100),
    action: typed(sp.get('action'), 100),
    outcome: (sp.get('outcome') as AuditFilter['outcome']) || undefined,
    limit: 1000,
  };
  const p = session.privacy;
  const rows = await listAudit(filter, p);
  const header = ['id', 'occurred_at', 'actor_type', 'actor', 'action', 'outcome', 'target_type', 'target', 'ip', 'details', 'hash'];
  const lines = rows.map((r) =>
    [r.id, r.occurred_at.toISOString(), r.actor_type, r.actor_name ? auditActor(r, p) : '', r.action, r.outcome, r.target_type,
      auditTarget(r, p), p ? mask(r.ip, 'ip') : r.ip, maskDetails(r.action, r.details, p), auditHashes(r, p).hash]
      .map(csv).join(','),
  );
  await auditAs(session, { action: 'audit.export', details: { rows: rows.length, format: 'csv', masked: p, filter } });
  return new NextResponse([header.join(','), ...lines].join('\n'), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
