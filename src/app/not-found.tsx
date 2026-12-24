import Link from 'next/link';
import { connection } from 'next/server';

export default async function NotFound() {
  await connection(); // drawn per request, so its scripts carry the request's nonce (src/proxy.ts)
  return (
    <main className="auth">
      <div className="auth-card">
        <h1 className="title-2">Not found</h1>
        <p className="subhead">That page or record doesn’t exist.</p>
        <Link className="btn large block" href="/">Back to overview</Link>
      </div>
    </main>
  );
}
