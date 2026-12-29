// The console's pages, for timing them. No server imports: the browser uses this too.

export const PAGES = ['/', '/users', '/users/[uid]', '/discover', '/performance', '/performance/[traceId]', '/funnels', '/funnels/[id]', '/tokens', '/risk', '/guides', '/connections', '/admins', '/audit', '/settings'] as const;
export type Page = (typeof PAGES)[number];

/** The page's pattern, so a timing never says whose page was open. Null for anything that isn't a console page. */
export function pagePattern(pathname: string): Page | null {
  const pattern = pathname.replace(/^\/users\/[^/]+$/, '/users/[uid]').replace(/^\/performance\/[^/]+$/, '/performance/[traceId]').replace(/^\/funnels\/[^/]+$/, '/funnels/[id]');
  return (PAGES as readonly string[]).includes(pattern) ? (pattern as Page) : null;
}
