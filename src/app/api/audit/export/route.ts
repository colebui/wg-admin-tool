import { NextResponse, type NextRequest } from 'next/server';
import { getSession, auditAs } from '@/lib/session';
import { listAudit, type AuditFilter } from '@/lib/audit';
import { mask, maskJson } from '@/lib/mask';

const csv = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  // Quote everything, and neutralise spreadsheet formula injection (=, +, -, @ at the start).
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  if (!session.can('audit:read')) {
    await auditAs(session, { action: 'access.denied', outcome: 'denied', targetType: 'permission', targetId: 'audit:read', details: { where: 'audit.export' } });
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const sp = req.nextUrl.searchParams;
  const filter: AuditFilter = {
    q: sp.get('q') ?? undefined,
    action: sp.get('action') ?? undefined,
    outcome: (sp.get('outcome') as AuditFilter['outcome']) || undefined,
    limit: 1000,
  };
  const rows = await listAudit(filter);
  const p = session.privacy;
  const m = (v: string | null, k: Parameters<typeof mask>[1]) => (p ? mask(v, k) : v ?? '');
  const header = ['id', 'occurred_at', 'actor_type', 'actor', 'action', 'outcome', 'target_type', 'target', 'ip', 'details', 'hash'];
  const lines = rows.map((r) =>
    [r.id, r.occurred_at.toISOString(), r.actor_type, m(r.actor_name, 'name'), r.action, r.outcome, r.target_type,
      m(r.target_name, r.target_type === 'admin' ? 'email' : 'name') || m(r.target_id, 'id'), m(r.ip, 'ip'), maskJson(r.details, p), r.hash]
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
