import { test, expect } from '@playwright/test';
import { complaints, PAGES, signIn } from './helpers';

test('Discover says why a place is trending, and filters by city', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.getByRole('link', { name: 'Discover' }).first().click();
  const places = page.locator('details.hot');
  await expect(places.first()).toBeVisible();
  await places.first().locator('summary').click();
  await expect(places.first().getByText('Why', { exact: true })).toBeVisible();

  const city = page.getByRole('group', { name: 'Filter places' }).getByRole('button').nth(1);
  const count = Number(await city.locator('span').textContent());
  await city.click();
  await expect(city).toHaveAttribute('aria-pressed', 'true');
  await expect(places).toHaveCount(count);
});

test('an editor takes an event out of the app and brings it back, both on the record', async ({ page }) => {
  await signIn(page, 'editor');
  await page.goto('/discover?show=events');
  const hide = page.getByRole('button', { name: /^Hide / }).first();
  const title = (await hide.getAttribute('aria-label'))!.replace('Hide ', '');
  await hide.click();
  await page.getByLabel('Reason').fill('The bar stopped doing this');
  await page.getByRole('button', { name: 'Hide event' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /^Hidden / }).click();
  await page.getByRole('button', { name: `Bring back ${title}` }).first().click();
  await expect(page.getByRole('button', { name: `Bring back ${title}` })).toHaveCount(0);

  await page.goto('/audit?action=event.');
  const [back, hidden] = [page.locator('details.admin-row').nth(0), page.locator('details.admin-row').nth(1)];
  await expect(back).toContainText('event.unhide');
  await expect(hidden).toContainText('event.hide');
  await hidden.locator('summary').click();
  await expect(hidden).toContainText('The bar stopped doing this');

  // World Guide's own log has it too, with the event's name.
  await page.goto('/audit?log=app&action=event.');
  await expect(page.locator('details.admin-row').nth(0)).toContainText(`event.unhide · ${title}`);
  await expect(page.locator('details.admin-row').nth(1)).toContainText(`event.hide · ${title}`);
});

test('search finds a place from the keyboard and opens it', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.keyboard.press('Control+k');
  const box = page.getByRole('combobox', { name: 'Search' });
  await expect(box).toBeFocused();
  await box.fill('karaoke');
  await expect(page.getByRole('option', { name: /Thursday karaoke/ })).toBeVisible();
  await box.press('Enter');
  await expect(page).toHaveURL(/\/discover#place-/);
  await expect(page.locator('details.hot[open]')).toContainText('Karaoke');

  // A viewer always sees masked data, so searching for a person by email finds nobody.
  await page.keyboard.press('/');
  await box.fill('mail.example');
  await expect(page.getByText('Nothing matches “mail.example”.')).toBeVisible();
});

test('every chart is also a table, and can be read with the keyboard', async ({ page }) => {
  await signIn(page, 'viewer');
  const chart = page.getByRole('img', { name: /^Daily spend/ });
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.tooltip')).toContainText('Total');
  await page.getByRole('button', { name: 'Table' }).first().click();
  await expect(page.locator('.chart-table tbody tr')).toHaveCount(30);
});

test('Connections lists what World Guide talks to, and names no key', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.goto('/connections');
  for (const name of ['Cloud Firestore', 'Anthropic (Claude)', 'ElevenLabs', 'Google Places', 'Microsoft Entra ID sign-in']) await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  expect(await page.content()).not.toMatch(/sk-[A-Za-z0-9]|AIza[A-Za-z0-9_-]{10}|postgres(ql)?:\/\//);
});

test('an address that leads nowhere says so', async ({ page }) => {
  await signIn(page, 'owner');
  for (const [path, status] of [['/users/nobody-has-this-id', 404], ['/users/%25E0%25A4', 404], ['/performance/not-a-trace', 404], ['/nowhere', 404]] as const) {
    expect((await page.request.get(path)).status(), path).toBe(status);
  }
  expect((await page.request.get('/users/%E0%A4%A')).status(), 'broken encoding').toBeLessThan(500);
});

test('no page breaks its own security policy or logs an error', async ({ page }) => {
  const list = complaints(page);
  await signIn(page, 'owner');
  for (const path of [...PAGES, '/audit', '/audit?log=app']) {
    await page.goto(path);
    await expect(page.locator('main h1').first()).toBeVisible();
  }
  for (const list of ['/users', '/performance']) {
    await page.goto(list);
    await page.locator(`a[href^="${list}/"]`).first().click();
    await expect(page.locator('main h1, main h2').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  expect(list).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('no page is wider than the screen', async ({ page }) => {
    await signIn(page, 'owner');
    const cdp = await page.context().newCDPSession(page);
    const user = await page.request.get('/users').then(async (r) => (await r.text()).match(/href="(\/users\/[^"?]+)"/)![1]!);
    const trace = await page.request.get('/performance').then(async (r) => (await r.text()).match(/href="(\/performance\/[0-9a-f]{32})"/)![1]!);
    for (const path of [...PAGES, '/audit', '/audit?log=app', user, trace]) {
      await page.goto(path);
      await expect(page.locator('main h1').first()).toBeVisible();
      expect((await cdp.send('Page.getLayoutMetrics')).cssContentSize.width, path).toBe(390);
    }
  });

  test('the tab bar and search reach everything', async ({ page }) => {
    await signIn(page, 'owner');
    await page.locator('nav.tabbar, .tabbar').getByRole('link', { name: 'Discover' }).tap();
    await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible();
    await page.getByRole('button', { name: 'Search' }).tap();
    await page.getByRole('option', { name: 'Connections' }).tap();
    await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
  });
});
