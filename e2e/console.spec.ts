import { test, expect } from '@playwright/test';
import { PAGES, signIn, UNMASKED_EMAIL, untilReloaded } from './helpers';

test('viewer is read-only and always masked', async ({ page }) => {
  await signIn(page, 'viewer');
  await expect(page.getByRole('switch', { name: 'Privacy mode' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Audit' })).toHaveCount(0);

  for (const path of PAGES) {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(200);
    expect(await res.text(), `unmasked email on ${path}`).not.toMatch(UNMASKED_EMAIL);
  }

  await page.goto('/audit');
  await expect(page).toHaveURL(/\/forbidden\?need=audit%3Aread/);
  await expect(page.getByRole('heading', { name: 'You don’t have access' })).toBeVisible();

  await page.goto('/users');
  await page.locator('a.list-row').first().click();
  await expect(page.getByText('Editors can change how many they get.')).toBeVisible();

  await page.goto('/discover?show=events');
  await expect(page.locator('.event-row').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Hide / })).toHaveCount(0);
});

test('editor can unmask, which is audited, and change how many tokens someone gets', async ({ page }) => {
  await signIn(page, 'editor');
  const privacy = page.getByRole('switch', { name: 'Privacy mode' });
  await privacy.click();
  await expect(privacy).toHaveAttribute('aria-checked', 'false');
  await expect(privacy).toBeEnabled(); // it moves at once, and can be pressed again when the server has answered
  await page.goto('/users');
  await expect(page.locator('a.list-row').filter({ hasText: /@(mail|post|inbox|letters|home)\.example/ }).first()).toBeVisible();

  await page.locator('a.list-row').first().click();
  const sheet = page.getByRole('dialog', { name: 'Tokens a month' });
  const give = async (tokens: string) => {
    await page.getByRole('button', { name: 'Change tokens a month' }).click();
    await sheet.getByLabel('Tokens a month').fill(tokens);
    await sheet.getByLabel('Reason').fill('Tests the app for us');
    await sheet.getByRole('button', { name: 'Save' }).click();
  };
  await give('3,500');
  await expect(page.getByText('3,500 tokens a month from now on')).toBeVisible();
  await expect(page.getByText(/^[\d,]+ of 3,500 used\. New ones come on /)).toBeVisible();
  const usual = (await page.getByText(/, others get [\d,]+ a month\.$/).innerText()).match(/get ([\d,]+) a/)![1]!;
  await give(usual);
  await expect(page.getByText(`Back to the usual ${usual} tokens a month`)).toBeVisible();
  await page.goto('/audit?action=appuser.limit');
  await expect(page.locator('details.admin-row').first()).toContainText('appuser.limit.update');

  await page.goto('/audit?action=privacy.&q=jordan'); // the editor. privacy.spec.ts does the same as the owner, perhaps right now
  await expect(page.locator('details.admin-row').first()).toContainText('privacy.disable');
  // Turn it back on for the next run.
  await privacy.click();
  await expect(privacy).toHaveAttribute('aria-checked', 'true');
});

test('turning privacy mode on makes the browser forget the pages it had kept', async ({ page }) => {
  await signIn(page, 'editor');
  const privacy = page.getByRole('switch', { name: 'Privacy mode' });
  const users = page.getByRole('link', { name: 'Users' }).first();
  const row = page.locator('a.list-row').filter({ hasText: /@(mail|post|inbox|letters|home)\.example/ }).first();
  await privacy.click();
  await expect(privacy).toHaveAttribute('aria-checked', 'false');
  await expect(privacy).toBeEnabled();
  await users.click();
  await expect(row).toBeVisible();
  await page.getByRole('link', { name: 'Overview' }).first().click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  // Fetched again by reaching for the link, while still unmasked.
  await page.mouse.move(700, 700);
  await users.hover();
  await page.waitForLoadState('networkidle');

  await privacy.click();
  await expect(privacy).toHaveAttribute('aria-checked', 'true');
  await expect(privacy).toBeEnabled();
  await users.click();
  await expect(page.getByRole('heading', { name: 'App users' })).toBeVisible();
  await expect(page.locator('a.list-row').first()).toContainText('***');
  expect(await page.content()).not.toMatch(UNMASKED_EMAIL);
});

test('after signing out, nothing is left to go back to', async ({ page }) => {
  await signIn(page, 'owner');
  await page.getByRole('link', { name: 'Users' }).first().click();
  await expect(page.locator('a.list-row').first()).toBeVisible();
  await untilReloaded(page, () => page.getByRole('button', { name: 'Sign out' }).click());
  await expect(page).toHaveURL(/\/login$/);
  for (let i = 0; i < 2; i++) {
    await page.goBack();
    await expect(page.locator('button[name="role"][value="owner"]')).toBeVisible();
    await expect(page.locator('a.list-row, .stat-value')).toHaveCount(0);
  }
  expect((await page.request.post('/api/search', { data: { q: 'maya' } })).status()).toBe(401);
});

test('performance screen shows traces, and a trace opens as a waterfall', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.getByRole('link', { name: 'Performance' }).first().click();
  await expect(page.getByRole('heading', { name: 'Performance' })).toBeVisible();
  await expect(page.getByText('By step')).toBeVisible();
  await expect(page.getByRole('img', { name: /latency/ })).toBeVisible();
  // Guides whose text was written ahead have their own numbers, and no Claude span.
  await expect(page.getByText(/^saved .+ · written ahead .+/)).toBeVisible();
  await page.locator('a.cell-link[href^="/performance/"]').filter({ has: page.getByText('New', { exact: true }) }).first().click();
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  const html = await page.content();
  expect(html, 'unmasked email on a trace').not.toMatch(UNMASKED_EMAIL);
  // Open the Claude span: its GenAI attributes are listed.
  await page.locator('details.wf-row summary', { hasText: 'chat claude-sonnet-5-6' }).click();
  await expect(page.locator('.kv dt', { hasText: 'gen_ai.usage.output_tokens' }).first()).toBeVisible();
});

test('owner sees the permission matrix and can verify the audit chain', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/admins');
  await expect(page.getByRole('cell', { name: /Create and revoke SCIM tokens/ })).toBeVisible();
  await page.goto('/audit');
  await page.getByRole('button', { name: 'Verify integrity' }).click();
  await expect(page.getByText(/All \d+ entries verified/)).toBeVisible();
  // World Guide's own log is next to it.
  await page.getByRole('link', { name: 'World Guide', exact: true }).click();
  await expect(page.locator('details.admin-row').filter({ hasText: 'event.hide' }).first()).toBeVisible();
});

test('opening a request is written down, but not whose it was', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/performance');
  await page.locator('a.cell-link[href^="/performance/"]').first().click();
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  await page.goto('/audit?action=trace.');
  const entry = page.locator('details.admin-row').first();
  await entry.locator('summary').click();
  await expect(entry).toContainText('"masked": true');
  await expect(entry).not.toContainText('uid');
});

test('changing a role names nobody while privacy mode is on', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/admins');
  const row = page.locator('details.admin-row').filter({ hasText: 'Marketing' });
  await row.locator('summary').click();
  for (const [role, message] of [['viewer', 'The role is now viewer'], ['none', 'No access anymore']] as const) {
    await row.locator('select[name="role"]').selectOption(role);
    await row.getByRole('button', { name: 'Apply' }).click();
    await expect(row.getByText(message)).toBeVisible();
    // The menu shows the new role, so pressing Apply again changes nothing.
    await expect(row.locator('select[name="role"]')).toHaveValue(role);
    await row.getByRole('button', { name: 'Apply' }).dblclick();
    await expect(row.getByText(message)).toBeVisible();
    await expect(row.locator('select[name="role"]')).toHaveValue(role);
  }
  expect(await page.content()).not.toMatch(/Quinn|Harper/);
});
