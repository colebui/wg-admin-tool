import 'server-only';
// Dashboard query results, kept in this server's memory until the data changes.
//
// The database counts every change to the tables the dashboards read (data_version, migration 006), in
// the same transaction as the change. Reading a session also reads that count, so every request knows
// whether the results in memory are still right: there is no expiry time to tune and nothing to clear
// by hand. Several servers can each keep their own copy, because they all check the same count.

const LIMIT = 400;

interface Entry {
  version: string;
  value: Promise<unknown>;
}

const globalForCache = globalThis as unknown as { __wgaCache?: Map<string, Entry> };
const entries = () => (globalForCache.__wgaCache ??= new Map());

/**
 * Runs `load` once per `key` and data version. The hour is part of the version, because "the last 30
 * days" moves even when nothing is added. Results are shared between requests: treat them as read-only.
 */
export function cachedFor(dataVersion: number, now = Date.now()) {
  const version = `${dataVersion}:${Math.floor(now / 3_600_000)}`;
  return function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const map = entries();
    const hit = map.get(key);
    if (hit?.version === version) return hit.value as Promise<T>;
    const value = load();
    map.delete(key); // so a refreshed entry counts as the newest one
    map.set(key, { version, value });
    if (map.size > LIMIT) map.delete(map.keys().next().value!);
    // Never remember a failure.
    value.catch(() => {
      if (map.get(key)?.value === value) map.delete(key);
    });
    return value;
  };
}

export type Cached = ReturnType<typeof cachedFor>;
