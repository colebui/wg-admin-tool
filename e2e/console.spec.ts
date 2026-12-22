import { test, expect, type Page } from '@playwright/test';

async function signIn(page: Page, role: 'owner' | 'editor' | 'viewer') {
  await page.goto('/login');
  await page.locator(`button[name="role"][value="${role}"]`).click();
  await page.waitForURL('/', { waitUntil: 'commit' });
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
}

// Any full email address (local part not ending in ***) in the served HTML is a leak.
const UNMASKED_EMAIL = /[A-Za-z0-9._%+-]*[A-Za-z0-9]@[A-Za-z0-9-]+\.[A-Za-z.]+/;

test('viewer is read-only and always masked', async ({ page }) => {
  await signIn(page, 'viewer');
  await expect(page.getByRole('switch', { name: 'Privacy mode' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Audit' })).toHaveCount(0);

  for (const path of ['/', '/users', '/admins', '/settings', '/performance', '/performance?show=errors']) {
    const res = await page.request.get(path);
    expect(await res.text(), `unmasked email on ${path}`).not.toMatch(UNMASKED_EMAIL);
  }

  await page.goto('/audit');
  await expect(page).toHaveURL(/\/forbidden\?need=audit%3Aread/);
  await expect(page.getByRole('heading', { name: 'You don’t have access' })).toBeVisible();

  await page.goto('/users');
  await page.locator('a.list-row').first().click();
  await expect(page.getByText('Editors can set a monthly budget alert.')).toBeVisible();
});

test('editor can unmask, which is audited, and set a budget', async ({ page }) => {
  await signIn(page, 'editor');
  await page.getByRole('switch', { name: 'Privacy mode' }).click();
  await expect(page.getByRole('switch', { name: 'Privacy mode' })).toHaveAttribute('aria-checked', 'false');
  await page.goto('/users');
  await expect(page.locator('a.list-row').filter({ hasText: /@(gmail|icloud|outlook|proton|yahoo)/ }).first()).toBeVisible();

  await page.locator('a.list-row').first().click();
  await page.getByLabel('Monthly budget alert (USD)').fill('12.5');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Monthly budget set to $12.50')).toBeVisible();

  await page.goto('/audit?action=privacy.');
  await expect(page.locator('details.admin-row').first()).toContainText('privacy.disable');
  // Turn it back on for the next run.
  await page.getByRole('switch', { name: 'Privacy mode' }).click();
  await expect(page.getByRole('switch', { name: 'Privacy mode' })).toHaveAttribute('aria-checked', 'true');
});

test('performance screen shows traces, and a trace opens as a waterfall', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.getByRole('link', { name: 'Performance' }).first().click();
  await expect(page.getByRole('heading', { name: 'Performance' })).toBeVisible();
  await expect(page.getByText('By step')).toBeVisible();
  await expect(page.getByRole('img', { name: /latency/ })).toBeVisible();
  await page.locator('a.cell-link[href^="/performance/"]').first().click();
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
});
