// Captures README screenshots from a running console (npm run build && npm start, demo data seeded).
// Usage: BASE_URL=http://localhost:3000 npm run screenshots [-- --scheme dark] [-- --out docs/screenshots]
import './env';
import { chromium, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]! : fallback;
};
const scheme = arg('scheme', 'dark') as 'dark' | 'light';
const out = arg('out', 'docs/screenshots');
const scale = Number(arg('scale', '2'));

async function signIn(page: Page, role: 'owner' | 'editor' | 'viewer') {
  await page.goto(`${BASE}/login`);
  await page.locator(`button[name="role"][value="${role}"]`).click();
  await page.waitForURL(`${BASE}/`, { waitUntil: 'commit' });
  await page.locator('.stat-value').first().waitFor();
}

async function shot(page: Page, path: string, name: string, prepare?: (p: Page) => Promise<void>) {
  await page.goto(`${BASE}${path}`);
  await page.waitForLoadState('load');
  if (prepare) await prepare(page);
  await page.waitForTimeout(1200); // let entrance animations settle
  await page.screenshot({ path: `${out}/${name}-${scheme}.png`, fullPage: false });
  console.log(`saved ${out}/${name}-${scheme}.png`);
}

async function main() {
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: scale, colorScheme: scheme });
  const page = await ctx.newPage();
  await shot(page, '/login', 'login');
  await signIn(page, 'owner');
  await shot(page, '/', 'overview', async (p) => {
    // The whole plot is one target, so the day follows from where the pointer is.
    const plot = p.locator('.chart svg .col-hit').first();
    const { width, height } = (await plot.boundingBox())!;
    await plot.hover({ position: { x: width * 0.8, y: height * 0.5 } });
  });
  await shot(page, '/discover', 'discover');
  await shot(page, '/connections', 'connections');
  await shot(page, '/users', 'users');
  await page.goto(`${BASE}/users`);
  const first = await page.locator('a.list-row').first().getAttribute('href');
  await shot(page, first!, 'user-detail');
  await shot(page, '/funnels', 'funnels');
  await page.goto(`${BASE}/funnels`);
  // Someone who came back.
  const visitor = await page.locator('a.visitor-row').filter({ hasText: /in \d+ days/ }).first().getAttribute('href');
  await shot(page, visitor!, 'visitor');
  await shot(page, '/tokens', 'tokens');
  await shot(page, '/risk', 'risk');
  await shot(page, '/guides', 'guides');
  await shot(page, '/admins', 'admins', async (p) => {
    await p.locator('details.admin-row').nth(3).locator('summary').click();
  });
  await shot(page, '/audit', 'audit', async (p) => {
    await p.locator('details.admin-row').first().locator('summary').click();
  });
  await shot(page, '/settings', 'settings');
  await shot(page, '/performance', 'performance');
  await page.goto(`${BASE}/performance`);
  // One that Claude wrote.
  const trace = await page.locator('a.cell-link[href^="/performance/"]').filter({ has: page.getByText('New', { exact: true }) }).first().getAttribute('href');
  await shot(page, trace!, 'trace', async (p) => {
    await p.locator('details.wf-row summary', { hasText: 'chat claude-sonnet-5-6' }).first().click();
    // Show the timeline from its first row, with the GenAI span open below.
    await p.evaluate(() => {
      const card = [...document.querySelectorAll('h2')].find((h) => h.textContent === 'Timeline')?.closest('section');
      if (card) window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 70);
    });
  });
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: scheme, isMobile: true, hasTouch: true });
  const mp = await phone.newPage();
  await signIn(mp, 'viewer');
  await shot(mp, '/', 'mobile-overview');
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
