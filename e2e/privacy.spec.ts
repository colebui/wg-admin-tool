import { test, expect, type Page } from '@playwright/test';
import { signIn, UNMASKED_EMAIL } from './helpers';

// Playwright turns the browser's back/forward cache off, and people's browsers have it on.
test.use({
  launchOptions: {
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  },
});

const privacy = (page: Page) => page.getByRole('switch', { name: 'Privacy mode' });
const names = (page: Page) => page.locator('a.list-row').filter({ hasText: /@(mail|post|inbox|letters|home)\.example/ });
/** What someone could read right now. A page that is hidden has no text. */
const onScreen = (page: Page) => page.evaluate(() => document.body.innerText);

async function turnOff(page: Page) {
  await privacy(page).click();
  await expect(privacy(page)).toHaveAttribute('aria-checked', 'false');
  await expect(privacy(page)).toBeEnabled();
}

test('the switch counts for every tab', async ({ page, context }) => {
  await signIn(page, 'editor');
  const other = await context.newPage();
  await other.goto('/users');
  await expect(privacy(other)).toHaveAttribute('aria-checked', 'true');

  await turnOff(page);
  await expect(privacy(other)).toHaveAttribute('aria-checked', 'false');
  await expect(names(other).first()).toBeVisible();
  // The other tab now also remembers an unmasked page behind the one it shows.
  await other.getByRole('link', { name: 'Connections' }).first().click();
  await expect(other.getByRole('heading', { name: 'Connections' })).toBeVisible();

  await privacy(page).click();
  await expect(privacy(other)).toHaveAttribute('aria-checked', 'true');
  await other.getByRole('link', { name: 'Users' }).first().click();
  await expect(other.locator('a.list-row').first()).toContainText('***');
  expect(await onScreen(other)).not.toMatch(UNMASKED_EMAIL);
  await other.goBack();
  await other.goBack();
  await expect(other.locator('a.list-row').first()).toContainText('***');
  expect(await other.content()).not.toMatch(UNMASKED_EMAIL);
  await expect(privacy(page), 'the tab with the switch stays as it is').toHaveAttribute('aria-checked', 'true');
});

test('Back can’t bring names out of the browser’s memory', async ({ page }) => {
  await signIn(page, 'editor');
  await turnOff(page);
  // Full page loads, as from the address bar. The browser keeps the one that is left whole, and hands it back.
  await page.goto('/users');
  await expect(names(page).first()).toBeVisible();
  await page.evaluate(() => window.addEventListener('pageshow', (e) => sessionStorage.setItem('kept', String(e.persisted))));
  await page.goto('/connections');
  await page.goBack({ waitUntil: 'commit' });
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType('navigation')[0]!.toJSON().type).catch(() => ''), 'asked for again').toBe('reload');
  expect(await page.evaluate(() => sessionStorage.getItem('kept')), 'the browser had kept it').toBe('true');
  await expect(names(page).first()).toBeVisible();

  await page.goto('/audit');
  await privacy(page).click();
  await expect(privacy(page)).toHaveAttribute('aria-checked', 'true');
  await expect(privacy(page)).toBeEnabled();
  await page.goBack({ waitUntil: 'commit' });
  for (let i = 0; i < 10; i++) expect(await onScreen(page).catch(() => '')).not.toMatch(UNMASKED_EMAIL);
  await expect(page).toHaveURL(/\/users$/);
  await expect(page.locator('a.list-row').first()).toContainText('***');
});

test('names are unreadable while the masked page is on its way, and stay on screen if it never comes', async ({ page }) => {
  await signIn(page, 'editor');
  await turnOff(page);
  await page.getByRole('link', { name: 'Users' }).first().click();
  await expect(names(page).first()).toBeVisible();
  const blurred = () => page.locator('.content').evaluate((el) => getComputedStyle(el).filter);

  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route('**/users', async (route) => (route.request().method() === 'POST' ? held.then(() => route.abort()) : route.fallback()));
  await privacy(page).click();
  await expect.poll(blurred).toContain('blur');
  answer();
  await expect(page.locator('.toast')).toContainText('The server didn’t answer');
  await expect(privacy(page)).toHaveAttribute('aria-checked', 'false');
  await expect.poll(blurred).toBe('none');
  await page.unroute('**/users');

  await privacy(page).click();
  await expect(page.locator('a.list-row').first()).toContainText('***');
});

test('a session that ended on the server leaves nothing to go back to', async ({ page, browser }) => {
  await signIn(page, 'editor');
  await page.getByRole('link', { name: 'Users' }).first().click();
  await expect(page.locator('a.list-row').first()).toBeVisible();

  const owner = await (await browser.newContext()).newPage();
  await signIn(owner, 'owner');
  await owner.goto('/admins');
  const jordan = owner.locator('details.admin-row').filter({ hasText: 'Support Lead' });
  await jordan.locator('summary').click();
  await jordan.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(jordan.getByText(/Signed out of \d+ session/)).toBeVisible();

  await page.getByRole('link', { name: 'Settings', exact: true }).first().click();
  await expect(page).toHaveURL(/\/login$/);
  await page.waitForLoadState('networkidle');
  await page.goBack();
  await expect(page.locator('button[name="role"][value="owner"]')).toBeVisible();
  await expect(page.locator('a.list-row')).toHaveCount(0);
});
