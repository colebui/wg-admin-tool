import { test, expect, type Page } from '@playwright/test';
import { Client } from 'pg';
import '../scripts/env';
import { ADMINS, FIRST, LAST } from '../scripts/demo-people';
import { PAGES, signIn, UNMASKED_EMAIL } from './helpers';

// Privacy mode as a whole: whatever an owner can open or download, looked through for anyone's name, address or
// id. The demo has texts in it that name people and places, the way real ones do (scripts/seed.ts, scripts/trace-gen.ts).

const NAME = new RegExp(`\\b(?:${[...FIRST, ...LAST, ...ADMINS.flatMap((a) => a.name)].join('|')})\\b`);
const IP = /203\.0\.113\.\d/; // everyone in the demo has one of these
/** Wikipedia's article about the place someone was at. */
const ARTICLE = /\/page\/[\w-]+\/(?!\*{3}|\{title\})\S+/;
/** An app user's id, a place's, and Microsoft's. The address of a page can hold one (docs/SECURITY.md), its text can't. */
const ID = /(?:\b|%[\dA-F]{2})(?:[A-Za-z\d]{28}\b|ChIJ[\w-]{10,}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})/i;
/** What all accounts of one person have in common. Only the audit log has other things that look like it, its hashes. */
const PERSON = /\b[\da-f]{64}\b/;

function namesNobody(text: string, where: string) {
  for (const pattern of [NAME, UNMASKED_EMAIL, IP, ARTICLE]) expect(text.match(pattern)?.[0], `in the source of ${where}`).toBeUndefined();
}

/** Unfolds the entries of a log, which are only drawn then. Again, if the page wasn't listening yet. */
const unfold = (page: Page) => expect.poll(() => page.evaluate(() => {
  const empty = [...document.querySelectorAll('details')].filter((d) => !d.lastElementChild!.textContent);
  for (const d of empty) for (const open of [false, true]) d.open = open;
  return empty.length;
}), 'entries without anything in them').toBe(0);

/** Every text and label on the page, also in what is folded up. */
const readable = (page: Page) => page.evaluate(() => {
  const found: string[] = [document.title];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode;
    if (node instanceof Element) found.push(...['title', 'aria-label', 'aria-description', 'alt', 'placeholder'].map((name) => node.getAttribute(name) ?? ''));
    else if (!node.parentElement?.closest('script, style')) found.push(node.textContent ?? '');
  }
  return found.filter((t) => t.trim()).join('\n');
});

/** Opens a page, looks through it, and returns what it says. */
async function look(page: Page, path: string) {
  const res = await page.goto(path);
  expect(res!.status(), path).toBe(200);
  const source = await res!.text();
  namesNobody(source, path);
  if (!path.startsWith('/audit')) expect(source.match(PERSON)?.[0], `a person in the source of ${path}`).toBeUndefined();
  await unfold(page);
  const text = await readable(page);
  expect(text.match(ID)?.[0], `an id on ${path}`).toBeUndefined();
  return text;
}

test('privacy mode names nobody on any page, whatever the texts from elsewhere say', async ({ page }) => {
  await signIn(page, 'owner');
  for (const path of [...PAGES, ...['7d', '30d', '90d'].map((range) => `/?range=${range}`)]) await look(page, path);

  await look(page, '/users');
  const people = await page.locator('a.list-row[href^="/users/"]').evaluateAll((rows) => rows.map((a) => a.getAttribute('href')!));
  expect(people.length).toBeGreaterThan(20);
  for (const href of [people[0]!, people[Math.floor(people.length / 2)]!, people.at(-1)!]) await look(page, href);
  // Whoever looks like a bot, and whoever has more than one account.
  for (const what of ['Needs a decision', 'accounts made with the same Apple Account']) {
    await page.goto('/risk');
    await look(page, (await page.locator('a.token-row').filter({ hasText: what }).first().getAttribute('href'))!);
  }

  // Someone who tried the app: a random number, and what they did, which says nothing about where or who.
  await page.goto('/funnels');
  const visitor = await look(page, (await page.locator('a.visitor-row').first().getAttribute('href'))!);
  expect(visitor).toMatch(/^Visitor\s+[\dA-F]{4}$/m);

  // The database's words about a request, on the list of what fails most and in the request itself.
  expect(await look(page, '/performance?range=30d')).toMatch(/No document to update: \S+\/documents\/users\/\*{3}/);
  const failure = await page.locator('a[href^="/performance/"]').filter({ hasText: 'No document to update' }).getAttribute('href');
  const slowest = await page.locator('a.cell-link[href^="/performance/"]').evaluateAll((links) => links.map((a) => a.getAttribute('href')!));
  expect(await look(page, failure!)).toMatch(/exception\.message=\S+ NOT_FOUND: No document to update: \S+\/documents\/users\/\*{3}/);
  // The slowest requests are the old release's. It asked Wikipedia for an article by its title, unless Wikipedia was
  // what made them slow.
  let steps = '';
  for (const href of slowest) if ((steps = await look(page, href)).includes('/page/summary/')) break;
  expect(steps).toContain('/page/summary/***');
});

test('privacy mode names nobody in the error of a background job or of the sync', async ({ page }) => {
  // The demo has neither: it never asks the backend, and its jobs are well.
  test.skip(!process.env.DATABASE_URL, 'needs the database of the console it looks at');
  const error = `5 NOT_FOUND: No document to update: databases/(default)/documents/users/${'aB3d'.repeat(7)}`;
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(`insert into job_runs (id, job, occurred_at, duration_ms, ok, error) values ('e2e-failed', 'sights', now(), 1, false, $1)`, [error]);
    await db.query(`insert into sync_state (stream, last_run_at, last_ok_at, last_error) values ('users', now(), now(), $1)`, [error]);
    await signIn(page, 'owner');
    for (const path of ['/', '/settings']) expect(await look(page, path), path).toContain('documents/users/***aB3d');
  } finally {
    await db.query(`delete from job_runs where id = 'e2e-failed'`);
    await db.query(`delete from sync_state where stream = 'users' and last_error = $1`, [error]);
    await db.end();
  }
});

test('privacy mode names nobody in the logs, the export and the search', async ({ page }) => {
  await signIn(page, 'owner');
  for (const path of ['/audit', '/audit?action=scim.', '/audit?log=app']) await look(page, path);
  const log = await look(page, '/audit?outcome=failure'); // where other tests' entries can't push these off the page

  const file = await page.request.get('/api/audit/export');
  expect(file.status()).toBe(200);
  const csv = await file.text();
  namesNobody(csv, 'the export');
  expect(csv.match(ID)?.[0], 'an id in the export').toBeUndefined();
  for (const text of [log, csv]) {
    expect(text, 'the backend’s refusal').toMatch(/POST \/users\/\*{3}\w{0,4}\/reset-trial failed/);
    expect(text, 'Microsoft’s refusal').toMatch(/AADSTS50105.*\('\*{3}\w{4}'\).*'qu\*{3}@\*{3}\.example'/);
  }

  for (const q of ['maya', 'quinn', 'example', '203.0', 'a1', 'guide']) {
    const res = await page.request.post('/api/search', { data: { q } });
    expect(res.status(), q).toBe(200);
    namesNobody(await res.text(), `a search for ${q}`);
    const { groups } = (await res.json()) as { groups: { hits: { title: string; detail: string }[] }[] };
    for (const hit of groups.flatMap((g) => g.hits)) expect(`${hit.title}\n${hit.detail}`, `an id in a search for ${q}`).not.toMatch(ID);
  }
});
