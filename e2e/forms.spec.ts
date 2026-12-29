import { test, expect, type Page } from '@playwright/test';
import { signIn, weeklyEvents } from './helpers';

/** Every server action is a POST to the page it is on. */
const cutOff = (page: Page) => page.route('**/*', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()));

test('a refused form keeps what was typed', async ({ page }) => {
  await signIn(page, 'editor');
  const limit = page.getByRole('button', { name: /^(Edit|Set) limit$/ });
  await limit.click();
  const sheet = page.getByRole('dialog', { name: 'ElevenLabs credit limit' });
  await sheet.getByLabel('Credits per month').fill('2.500.000');
  await sheet.getByLabel('Starts over on day of the month').fill('17');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('alert')).toContainText('Enter a whole number of credits');
  await expect(sheet.getByLabel('Credits per month')).toHaveValue('2.500.000');
  await expect(sheet.getByLabel('Starts over on day of the month')).toHaveValue('17');

  // Left like that, it opens with what is in force the next time.
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await limit.click();
  await expect(sheet.getByLabel('Credits per month')).not.toHaveValue('2.500.000');
  await expect(sheet.getByRole('alert')).toHaveCount(0);

  // Put right, it closes.
  await sheet.getByLabel('Credits per month').fill('2,500,000');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toHaveCount(0);
  await limit.click();
  await expect(sheet.getByLabel('Credits per month')).toHaveValue('2500000');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
});

test('without a connection a form says so, and the page and the text stay', async ({ page }) => {
  await signIn(page, 'editor');
  await page.goto('/discover?show=events');
  await cutOff(page);
  await weeklyEvents(page).getByRole('button', { name: /^Hide / }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Hide event' });
  await sheet.getByLabel('Reason').fill('The bar stopped doing this');
  await sheet.getByRole('button', { name: 'Hide event' }).click();
  await expect(sheet.getByRole('alert')).toContainText('The server didn’t answer');
  await expect(sheet.getByLabel('Reason')).toHaveValue('The bar stopped doing this');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.event-row').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Overview' }).first()).toBeVisible();
});

test('an answer that comes after its sheet was closed is still shown', async ({ page }) => {
  await signIn(page, 'editor');
  let refuse = () => {};
  const refused = new Promise<void>((done) => (refuse = done));
  await page.route('**/users/*', async (route) => (route.request().method() === 'POST' ? refused.then(() => route.abort()) : route.fallback()));
  const reset = page.getByRole('button', { name: 'Reset free trial' });
  // The first person without a subscription who has used any of their free days.
  for (let i = 0; i < 12; i++) {
    await page.goto('/users');
    await page.locator('a.list-row').filter({ hasNotText: /Plus|Pro/ }).nth(i).click();
    await expect(reset).toBeVisible();
    if (await reset.isEnabled()) break;
  }
  await reset.click();
  const sheet = page.getByRole('dialog', { name: 'Reset free trial' });
  await sheet.getByRole('button', { name: 'Reset trial' }).click();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toHaveCount(0);
  refuse();
  const message = page.getByText('The server didn’t answer');
  await expect(message).toBeVisible();
  await reset.click();
  await expect(message).toHaveCount(0);
});

test('what went wrong with an event leaves room for the event’s name', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await signIn(page, 'editor');
  await page.goto('/discover?show=events');
  let refuse = () => {};
  const refused = new Promise<void>((done) => (refuse = done));
  await page.route('**/*', async (route) => (route.request().method() === 'POST' ? refused.then(() => route.abort()) : route.fallback()));
  await weeklyEvents(page).getByRole('button', { name: /^Hide / }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Hide event' });
  await sheet.getByRole('button', { name: 'Hide event' }).click();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  refuse();
  const row = page.locator('.event-row').filter({ has: page.getByRole('alert') });
  await expect(row).toHaveCount(1);
  for (const width of [768, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const title = row.locator('.event-main strong');
    expect(await title.evaluate((el) => [el.clientWidth > 0, el.scrollWidth - el.clientWidth]), `at ${width}`).toEqual([true, 0]);
  }
});

test.describe('before the page’s scripts are there', () => {
  test.use({ javaScriptEnabled: false });

  test('signing out already works', async ({ page }) => {
    await signIn(page, 'viewer');
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/users');
    await expect(page).toHaveURL(/\/login$/);
  });
});

test('without a connection nobody is signed out, and the console says so', async ({ page }) => {
  await signIn(page, 'viewer');
  await cutOff(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.toast')).toContainText('You may still be signed in');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await page.unroute('**/*');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('a role that wasn’t saved stays picked, so the next try sends it again', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/admins');
  const row = page.locator('.group-row').filter({ hasText: 'WG-Console-Viewers' });
  const role = row.getByLabel('Role');
  await expect(role).toHaveValue('viewer');
  await cutOff(page);
  await role.selectOption('editor');
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByRole('alert')).toContainText('The server didn’t answer');
  await expect(role).toHaveValue('editor');
  await page.unroute('**/*');
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByRole('status')).toContainText('WG-Console-Viewers now grants editor');
  await role.selectOption('viewer');
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByRole('status')).toContainText('WG-Console-Viewers now grants viewer');
  await expect(role).toHaveValue('viewer');
});

test('a sheet stays open for a double click and a slip of the mouse, and closes on a click beside it', async ({ page }) => {
  await signIn(page, 'editor');
  await page.goto('/discover?show=events');
  await page.getByRole('button', { name: /^Hide / }).first().dblclick({ delay: 20 });
  const sheet = page.getByRole('dialog', { name: 'Hide event' });
  await expect(sheet).toBeVisible();
  const reason = sheet.getByLabel('Reason');
  await reason.fill('Selected with the mouse');
  const box = (await reason.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 90, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(sheet).toBeVisible();
  await expect(reason).toHaveValue('Selected with the mouse');
  await page.waitForTimeout(500);
  await page.mouse.click(5, 5);
  await expect(sheet).toHaveCount(0);
});

test('a new SCIM token can’t be clicked away before it is copied', async ({ page }) => {
  const name = `Double click ${Date.now()}`; // the tokens of earlier runs stay in the list
  await signIn(page, 'owner');
  await page.goto('/settings');
  await cutOff(page);
  await page.getByPlaceholder('Token name').fill(name);
  await page.getByRole('button', { name: 'New SCIM token' }).click();
  await expect(page.getByText('The server didn’t answer')).toBeVisible();
  await expect(page.getByPlaceholder('Token name')).toHaveValue(name);
  await page.unroute('**/*');
  await page.getByRole('button', { name: 'New SCIM token' }).dblclick({ delay: 20 });
  const sheet = page.getByRole('dialog', { name: 'New SCIM token' });
  await expect(sheet).toContainText('scim_');
  await page.waitForTimeout(600);
  await page.mouse.click(5, 5);
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toHaveCount(0);
  const row = page.locator('.list-row').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Revoke' }).click();
  await expect(row.getByRole('button', { name: 'Revoke' })).toHaveCount(0);
});

test('a filter that arrives late doesn’t take back what was typed since', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/users');
  await page.waitForLoadState('networkidle');
  await page.route('**/users?*', async (route) => {
    await new Promise((done) => setTimeout(done, 600));
    await route.fallback();
  });
  const users = page.getByLabel('Search users');
  await users.fill('nobody');
  await users.press('Enter');
  await users.pressSequentially('-here');
  await expect(page.getByText('No users match.')).toBeVisible();
  await page.waitForTimeout(100);
  expect(await users.inputValue()).toBe('nobody-here');
  await users.press('Enter');
  await expect(page).toHaveURL(/q=nobody-here/);

  // Emptied again is typed too, although it looks like the field from before the search.
  await page.goto('/users');
  await users.fill('nobody');
  await users.press('Enter');
  await users.fill('');
  await expect(page.getByText('No users match.')).toBeVisible();
  await page.waitForTimeout(100);
  expect(await users.inputValue()).toBe('');
});

test('the filter fields show the filter in force', async ({ page }) => {
  await signIn(page, 'owner');
  await page.getByRole('link', { name: 'Users' }).first().click();
  const users = page.getByLabel('Search users');
  await users.fill('nobody');
  await users.press('Enter');
  await expect(page.getByText('No users match.')).toBeVisible();
  await expect(users).toBeFocused();
  await page.goBack();
  await expect(page.locator('a.list-row').first()).toBeVisible();
  await expect(users).toHaveValue('');
  // One so long that the server cuts it.
  await users.fill('nobody'.repeat(20));
  await users.press('Enter');
  await expect(page.getByText('No users match.')).toBeVisible();
  await page.goBack();
  await expect(page.locator('a.list-row').first()).toBeVisible();
  await expect(users).toHaveValue('');

  await page.getByRole('link', { name: 'Audit' }).first().click();
  const kind = page.getByLabel('Action type');
  await kind.selectOption('scim.');
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page).toHaveURL(/action=scim\./);
  await page.goBack();
  await expect(page).toHaveURL(/\/audit$/);
  await expect(kind).toHaveValue('');
});
