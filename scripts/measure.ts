// How fast the console is: what the server needs per page, what a page weighs, and how long a click takes.
// Usage: npm run measure [-- --base http://localhost:3000] [-- --n 30] [-- --clicks 6] [-- --out file.json]
//
// Needs a built console with demo sign-in (npm run build && npm start). Run it with nothing else going on,
// and run both sides on the same machine and database when comparing two versions. It knows both the
// current pages and those from before Discover and Connections existed, so it can measure an old checkout.
import './env';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]! : fallback;
};
const BASE = arg('base', process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const N = Number(arg('n', '30'));
const CLICKS = Number(arg('clicks', '6'));
/** From reaching a link to pressing it. People take longer than this. */
const REACH_MS = 100;

const at = (xs: number[], p: number) => xs.toSorted((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;
const round = (n: number) => Math.round(n * 10) / 10;
const pattern = (path: string) => path.replace(/^\/users\/.+/, '/users/[uid]').replace(/^\/performance\/.+/, '/performance/[traceId]');
const newContext = (b: Browser, from?: BrowserContext) => (from ? from.storageState() : Promise.resolve(undefined)).then((storageState) => b.newContext({ viewport: { width: 1440, height: 900 }, storageState }));

/** Request to last byte, compressed, as a browser would ask. */
async function serverTime(path: string, cookie: string) {
  const ms: number[] = [];
  let kb = 0;
  for (let i = -3; i < N; i++) {
    const start = performance.now();
    const res = await fetch(BASE + path, { headers: { cookie, 'accept-encoding': 'gzip' }, redirect: 'manual' });
    kb = (await res.arrayBuffer()).byteLength / 1024;
    if (res.status !== 200) throw new Error(`${path} answered ${res.status}`);
    if (i >= 0) ms.push(performance.now() - start); // the first three only warm things up
  }
  return { server_p50: round(at(ms, 0.5)), server_p95: round(at(ms, 0.95)), html_kb: Math.round(kb) };
}

/** Everything a first visit downloads, and when something is first drawn. */
async function firstVisit(browser: Browser, ctx: BrowserContext, path: string) {
  const fresh = await newContext(browser, ctx);
  const page = await fresh.newPage();
  const cdp = await fresh.newCDPSession(page);
  await cdp.send('Network.enable');
  let bytes = 0;
  cdp.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength));
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
  const drawn = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0);
  await fresh.close();
  return { first_visit_kb: Math.round(bytes / 1024), first_drawn: Math.round(drawn) };
}

/** From the click to the frame after the next page's title is in the document. */
async function click(page: Page, href: string, reach: number) {
  const link = page.locator(`a[href="${href}"]:visible`).first();
  await link.scrollIntoViewIfNeeded();
  const box = (await link.boundingBox())!;
  const done = page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const before = document.querySelector('main h1')?.textContent;
        let start = 0;
        document.addEventListener('click', (e) => (start = e.timeStamp), { capture: true, once: true });
        new MutationObserver((_, me) => {
          const now = document.querySelector('main h1')?.textContent;
          if (!start || !now || now === before) return;
          me.disconnect();
          requestAnimationFrame(() => resolve(performance.now() - start));
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
        setTimeout(() => reject(new Error(`no new page after 10 seconds, ${start ? 'clicked' : 'not clicked'}`)), 10_000);
      }),
  );
  await page.mouse.move(box.x + Math.min(20, box.width / 2), box.y + box.height / 2);
  if (reach) await page.waitForTimeout(reach);
  await page.mouse.down();
  await page.mouse.up();
  return done;
}

async function measure(browser: Browser) {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.locator('button[name="role"][value="owner"]').click();
  await page.waitForURL(`${BASE}/`);
  await page.locator('.stat-value').first().waitFor();
  const cookie = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  const first = async (list: string) => {
    await page.goto(BASE + list);
    return (await page.locator(`main a[href^="${list}/"]`).first().getAttribute('href'))!;
  };
  const [user, trace] = [await first('/users'), await first('/performance')];
  const nav = await page.locator('aside a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
  const from = new Map([...nav.filter((h) => h !== '/').map((h) => [h, '/'] as const), ['/', '/users'], [user, '/users'], [trace, '/performance']]);

  const report: Record<string, Record<string, number>> = {};
  for (const path of from.keys()) report[pattern(path)] = await serverTime(path, cookie);
  for (const path of from.keys()) Object.assign(report[pattern(path)]!, await firstVisit(browser, ctx, path));
  for (const [path, start] of from) {
    const first: number[] = [];
    const again: number[] = [];
    try {
      for (let i = 0; i < CLICKS; i++) {
        await page.goto(BASE + start, { waitUntil: 'networkidle' });
        first.push(await click(page, path, REACH_MS));
        // There and back again. Now the browser may still have the page, and what is left is drawing it.
        if (i >= 3 || !nav.includes(path)) continue;
        await page.waitForTimeout(300);
        await click(page, start, REACH_MS);
        await page.waitForTimeout(300);
        again.push(await click(page, path, REACH_MS));
      }
    } catch (err) {
      throw new Error(`${start} to ${path}: ${(err as Error).message}`);
    }
    Object.assign(report[pattern(path)]!, { click_p50: Math.round(at(first, 0.5)), click_p95: Math.round(at(first, 0.95)), ...(again.length ? { again_p50: Math.round(at(again, 0.5)) } : {}) });
  }
  console.table(report);
  const out = arg('out', '');
  if (out) await writeFile(out, `${JSON.stringify({ at: new Date().toISOString(), requests: N, clicks: CLICKS, reach_ms: REACH_MS, pages: report }, null, 2)}\n`);
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  await measure(browser);
} finally {
  await browser.close();
}
