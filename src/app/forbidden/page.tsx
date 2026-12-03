import Link from 'next/link';
import { PERMISSIONS, type Permission } from '@/lib/rbac';
import { IconLock } from '@/components/Icons';

export const metadata = { title: 'No access' };

export default async function Forbidden({ searchParams }: { searchParams: Promise<{ need?: string }> }) {
  const { need } = await searchParams;
  const perm = need && need in PERMISSIONS ? PERMISSIONS[need as Permission] : null;
  return (
    <main className="auth">
      <div className="auth-card enter">
        <div className="auth-icon" style={{ background: 'linear-gradient(145deg,#ff9f8a,#d70015)' }}><IconLock /></div>
        <h1 className="title-2">You don’t have access</h1>
        <p className="subhead">
          {perm ? <>This page needs the <strong>{perm.label.toLowerCase()}</strong> permission ({perm.minRole} or above).</> : 'Your role doesn’t include this page.'}{' '}
          The attempt was recorded in the audit log.
        </p>
        <Link className="btn large block" href="/">Back to overview</Link>
      </div>
    </main>
  );
}
