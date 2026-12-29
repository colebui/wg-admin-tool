import { expect, type Page } from '@playwright/test';

export async function signIn(page: Page, role: 'owner' | 'editor' | 'viewer') {
  await page.goto('/login');
  await page.locator(`button[name="role"][value="${role}"]`).click();
  await page.waitForURL('/', { waitUntil: 'commit' });
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
}

/** For what ends on the sign-in page: it loads anew to let go of the console's pages. Waits until it has. */
export async function untilReloaded(page: Page, act: () => Promise<void>) {
  await page.evaluate(() => Object.assign(window, { stillHere: true }));
  await act();
  await expect.poll(() => page.evaluate(() => !('stillHere' in window) && document.readyState === 'complete').catch(() => false), 'loaded anew').toBe(true);
}

/** Events on one day a week. Hiding one of a show with several days asks which of them. */
export const weeklyEvents = (page: Page) => page.locator('.event-row').filter({ has: page.locator('.event-main .footnote', { hasText: /· Every [A-Z]\w+$/ }) });

/** Any full email address (local part not ending in ***) in the served HTML is a leak. */
export const UNMASKED_EMAIL = /[A-Za-z0-9._%+-]*[A-Za-z0-9]@[A-Za-z0-9-]+\.[A-Za-z.]+/;

/** Every page of the console, without the ones that need an id. */
export const PAGES = ['/', '/discover', '/discover?show=events', '/discover?show=alerts', '/performance', '/performance?show=errors', '/funnels', '/funnels?who=before', '/tokens', '/risk', '/guides', '/users', '/connections', '/admins', '/settings'];

/** Collects what a browser complains about, a blocked script or style included. */
export function complaints(page: Page) {
  const list: string[] = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && list.push(`${new URL(page.url()).pathname}: ${m.text()}`));
  page.on('pageerror', (e) => list.push(`${new URL(page.url()).pathname}: ${e}`));
  return list;
}
