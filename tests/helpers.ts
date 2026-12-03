import { migrate } from '../scripts/migrate';
import { createToken } from '@/lib/tokens';

export async function resetDb() {
  await migrate({ reset: true, log: () => {} });
}

export async function scimClient() {
  const { token } = await createToken('scim', 'Test Entra', null);
  const call = async (method: string, path: string, body?: unknown, auth = token) => {
    const { handleScim } = await import('@/lib/scim/handler');
    const url = new URL(`https://admin.example.test/scim/v2${path}`);
    const req = new Request(url, {
      method,
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/scim+json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const segments = url.pathname.replace('/scim/v2/', '').split('/').filter(Boolean).map(decodeURIComponent);
    const res = await handleScim(req, segments);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  return { token, call };
}
