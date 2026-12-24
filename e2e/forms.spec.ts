import { test, expect, type Page } from '@playwright/test';
import { signIn } from './helpers';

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

  // Put right, it closes, and the next time it opens with what is in force.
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
  await page.getByRole('button', { name: /^Hide / }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Hide event' });
  await sheet.getByLabel('Reason').fill('The bar stopped doing this');
  await sheet.getByRole('button', { name: 'Hide event' }).click();
  await expect(sheet.getByRole('alert')).toContainText('The server didn’t answer');
  await expect(sheet.getByLabel('Reason')).toHaveValue('The bar stopped doing this');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.event-row').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Overview' }).first()).toBeVisible();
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
  await signIn(page, 'owner');
  await page.goto('/settings');
  await page.getByPlaceholder('Token name').fill('Double click');
  await page.getByRole('button', { name: 'New SCIM token' }).dblclick({ delay: 20 });
  const sheet = page.getByRole('dialog', { name: 'New SCIM token' });
  await expect(sheet).toContainText('scim_');
  await page.waitForTimeout(600);
  await page.mouse.click(5, 5);
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.list-row').filter({ hasText: 'Double click' })).toHaveCount(1);
  await page.locator('.list-row').filter({ hasText: 'Double click' }).getByRole('button', { name: 'Revoke' }).click();
  await expect(page.locator('.list-row').filter({ hasText: 'Double click' }).getByRole('button', { name: 'Revoke' })).toHaveCount(0);
});

test('the filter fields show the filter in force', async ({ page }) => {
  await signIn(page, 'owner');
  await page.getByRole('link', { name: 'Users' }).first().click();
  const users = page.getByLabel('Search users');
  await users.fill('zzz');
  await users.press('Enter');
  await expect(page.getByText('No users match.')).toBeVisible();
  await expect(users).toBeFocused();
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
