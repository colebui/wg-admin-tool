import { test, expect, type Page } from '@playwright/test';
import { complaints, PAGES, signIn, weeklyEvents } from './helpers';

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
  const hide = weeklyEvents(page).getByRole('button', { name: /^Hide / }).first();
  const title = (await hide.getAttribute('aria-label'))!.replace('Hide ', '');
  const takeOut = async () => {
    await page.getByRole('button', { name: `Hide ${title}` }).first().click();
    await page.getByLabel('Reason').fill('The bar stopped doing this');
    await page.getByRole('button', { name: 'Hide event' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  const bringBack = page.getByRole('button', { name: /^Bring back / });
  await takeOut();
  await page.getByRole('button', { name: /^Hidden / }).click();
  for (let n = await bringBack.count(); n > 0; n--) {
    await expect(bringBack).toHaveCount(n);
    await bringBack.first().click();
  }
  // With the last one back the list shows all of them again, and still does when the next one is hidden.
  await expect(bringBack).toHaveCount(0);
  const events = await page.locator('.event-row').count();
  await takeOut();
  await expect(bringBack).toHaveCount(1);
  await expect(page.locator('.event-row')).toHaveCount(events);
  await bringBack.click();
  await expect(bringBack).toHaveCount(0);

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

test('a show that is on every night can be hidden for one day or for all, and comes back in one go', async ({ page }) => {
  await signIn(page, 'editor');
  await page.goto('/discover?show=events');
  const nights = page.locator('.event-row').filter({ hasText: 'Bedtime stories for grown-ups' });
  const hidden = nights.filter({ hasText: 'Hidden' });
  const sheet = page.getByRole('dialog');
  await expect(nights).toHaveCount(7);
  await expect(nights.first()).toContainText('Every day');
  await nights.first().getByRole('button', { name: /^Hide / }).click();
  await sheet.getByRole('button', { name: /^Only [A-Z]\w+days$/ }).click();
  await expect(hidden).toHaveCount(1);
  // Six days in a row are left, whichever that was.
  await expect(nights.nth(1)).toContainText(/[A-Z]\w+day to [A-Z]\w+day/);
  await nights.nth(1).getByRole('button', { name: /^Hide / }).click();
  await sheet.getByRole('button', { name: 'All 6 days' }).click();
  await expect(hidden).toHaveCount(7);
  await nights.first().getByRole('button', { name: /^Bring back / }).click();
  await sheet.getByRole('button', { name: 'All 7 days' }).click();
  await expect(hidden).toHaveCount(0);
  await expect(nights.last()).toContainText('Every day');
});

test('what went wrong with bringing an event back opens nothing later on', async ({ page, context }) => {
  await signIn(page, 'editor');
  await page.goto('/discover?show=events');
  const titles = await weeklyEvents(page).getByRole('button', { name: /^Hide / }).evaluateAll((all) => [...new Set(all.map((b) => b.getAttribute('aria-label')!.replace('Hide ', '')))]);
  const [first, second] = [titles[0]!, titles[1]!];
  const button = (on: Page, what: 'Hide' | 'Bring back', title: string) => on.getByRole('button', { name: `${what} ${title}`, exact: true }).first();
  const takeOut = async (title: string) => {
    await button(page, 'Hide', title).click();
    await page.getByRole('button', { name: 'Hide event' }).click();
    await expect(button(page, 'Bring back', title)).toBeVisible();
  };
  await takeOut(first);
  await page.route('**/*', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()));
  await button(page, 'Bring back', first).click();
  await expect(page.getByText('The server didn’t answer')).toBeVisible();
  await page.unroute('**/*');

  // It comes back another way, and this page finds out with the next thing that is done here.
  const other = await context.newPage();
  await other.goto('/discover?show=events');
  await button(other, 'Bring back', first).click();
  await expect(button(other, 'Bring back', first)).toHaveCount(0);
  await takeOut(second);
  await expect(button(page, 'Hide', first)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('The server didn’t answer')).toHaveCount(0);
  await button(page, 'Bring back', second).click();
  await expect(button(page, 'Bring back', second)).toHaveCount(0);
});

test('the arrow keys go through every row of search, down and up', async ({ page }) => {
  await signIn(page, 'owner');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option').first()).toBeVisible();
  const rows = await page.getByRole('option').allTextContents();
  const picked = page.locator('.finder-hit[data-active="true"]');
  for (const key of ['ArrowDown', 'ArrowUp']) {
    const seen: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      seen.push((await picked.textContent())!);
      await page.keyboard.press(key);
    }
    expect(seen, key).toEqual(key === 'ArrowDown' ? rows : [rows[0], ...rows.slice(1).reverse()]);
  }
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

test('nothing typed into search is lost, and Return opens what the words on screen find', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.goto('/connections');
  await page.waitForLoadState('networkidle');
  // No pause between the shortcut and the first letter, on a page where search was never open.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('glasshouse');
  const box = page.getByRole('combobox', { name: 'Search' });
  await expect(box).toHaveValue('glasshouse');
  await page.keyboard.press('Escape');

  // On a slow connection, the results of the first two letters are still listed when Return is pressed.
  await page.route('**/api/search', async (route) => {
    await new Promise((done) => setTimeout(done, 300));
    await route.fallback();
  });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('ra');
  await expect(page.getByRole('option').filter({ hasNotText: 'Trending places' }).first()).toBeVisible();
  const before = await page.getByRole('option').first().textContent();
  await page.keyboard.type('men');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/discover#place-/);
  await expect(page.locator('details.hot[open]')).toContainText('Ramen');
  expect(before).not.toContain('Ramen');

  // A row picked with the arrows is the one that opens, also while newer results are on their way.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('kar');
  await expect(page.getByRole('option').nth(2)).toBeVisible();
  await page.keyboard.type('aoke');
  await page.keyboard.press('ArrowDown');
  const picked = await page.locator('.finder-hit[data-active="true"]').getAttribute('href');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => location.pathname + location.search + location.hash)).toBe(picked);

  await page.route('**/api/search', (route) => route.abort());
  await page.keyboard.press('Control+k');
  await page.keyboard.type('events');
  await expect(page.getByText('Search didn’t answer.')).toBeVisible();
  await expect(page.getByRole('option', { name: 'Events at places' })).toBeVisible();
});

test('search opens a place or an event on the page that is already open', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.goto('/discover');
  await page.waitForLoadState('networkidle');
  const open = page.locator('details.hot[open]');
  for (const place of ['Ninth Lantern', 'Glasshouse']) {
    await page.keyboard.press('Control+k');
    await page.keyboard.type(place);
    await expect(page.getByRole('option', { name: new RegExp(place) }).first()).toBeVisible();
    if (place === 'Glasshouse') await page.getByRole('option', { name: new RegExp(place) }).first().click();
    else await page.keyboard.press('Enter');
    await expect(open).toHaveCount(1);
    await expect(open).toContainText(place);
  }
  await page.goBack();
  await expect(open).toContainText('Ninth Lantern');

  await page.goto('/discover?show=events');
  await page.waitForLoadState('networkidle');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('karaoke');
  await page.getByRole('option', { name: /Thursday karaoke.*Thursday/ }).first().click();
  await expect(page.locator('.event-row[data-target="true"]')).toContainText('karaoke');
});

test('a page someone comes back to after a minute is asked for again', async ({ page }) => {
  await page.clock.install();
  await signIn(page, 'viewer');
  await page.goto('/users');
  const asked: string[] = [];
  page.on('request', (r) => new URL(r.url()).pathname === '/users' && asked.push(r.url()));
  const leaveAndReturn = async () => {
    await page.getByRole('link', { name: 'Connections' }).first().click();
    await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'App users' })).toBeVisible();
    await page.waitForLoadState('networkidle');
  };
  await leaveAndReturn();
  expect(asked).toHaveLength(0);
  await page.clock.fastForward('01:30');
  await leaveAndReturn();
  await expect.poll(() => asked.length).toBe(1);
  await leaveAndReturn(); // the new copy is young again
  expect(asked).toHaveLength(1);
});

test('without an answer from the server, a page someone comes back to stays as it is', async ({ page, context }) => {
  await page.clock.install();
  await signIn(page, 'viewer');
  await page.goto('/users');
  await page.getByRole('link', { name: 'Connections' }).first().click();
  await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
  await page.clock.fastForward('01:30');
  const stays = async (answer: Promise<unknown>) => {
    await page.goBack();
    await answer;
    await page.waitForTimeout(300); // Next.js would be on its way to the browser's error page by now
    await expect(page.getByRole('heading', { name: 'App users' })).toBeVisible();
    await expect(page.locator('a.list-row').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Overview' }).first()).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
  };
  await context.setOffline(true);
  await stays(page.waitForEvent('requestfailed'));
  await context.setOffline(false);
  await page.route('**/*', (route) => route.fulfill({ status: 502, body: 'Bad Gateway' })); // the server is starting again behind its proxy
  await stays(page.waitForResponse((r) => r.status() === 502));
  await page.unroute('**/*');

  const renewed = page.waitForResponse((r) => new URL(r.url()).pathname === '/users');
  await page.goBack();
  expect((await renewed).status()).toBe(200);
});

test('a page that is renewed keeps the city and the place someone has picked', async ({ page }) => {
  await page.clock.install();
  await signIn(page, 'viewer');
  await page.locator('a[href^="/discover#place-"]').first().click();
  const places = page.locator('details.hot');
  const open = page.locator('details.hot[open]');
  await expect(open).toHaveCount(1);
  const linked = await open.getAttribute('id');
  await page.getByRole('link', { name: 'Settings', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.clock.fastForward('01:30');

  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route((url) => url.pathname === '/discover', (route) => held.then(() => route.fallback()));
  await page.goBack();
  const city = page.getByRole('group', { name: 'Filter places' }).getByRole('button').nth(1);
  await city.click();
  await places.locator(`xpath=self::*[@id!="${linked}"]`).first().locator('summary').click();
  const picked = await open.getAttribute('id');
  expect(picked).not.toBe(linked);
  const renewed = page.waitForResponse((r) => new URL(r.url()).pathname === '/discover');
  answer();
  await (await renewed).finished();
  await page.waitForTimeout(300);
  await expect(city).toHaveAttribute('aria-pressed', 'true');
  await expect(open).toHaveCount(1);
  await expect(open).toHaveAttribute('id', picked!);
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

test('Tokens says who used how much and has how much left, what people get, and what each thing takes', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.getByRole('link', { name: 'Tokens', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Tokens', exact: true })).toBeVisible();
  const card = (name: string) => page.locator('.card').filter({ has: page.getByRole('heading', { name }) }).locator('.prices > div');
  await expect(card('What people get')).toHaveText([/^To start with.*250$/, /^No plan.*50$/, /^World Guide Plus.*\$4\.99.*400$/, /^World Guide Pro.*\$9\.99.*800$/, /^Pack of 200 .*200$/, /^Pack of 500 .*500$/, /^Pack of 1,200 .*1,200$/]);
  await expect(card('What each thing takes')).toHaveCount(11);
  await expect(card('What each thing takes').first()).toContainText(/^New guide.*17$/);
  await expect(page.locator('a.token-row').first()).toContainText(/used · [\d,]+ (extra )?left/);
  // The month before is over, so there is always enough in it.
  await page.getByRole('navigation', { name: 'Month' }).getByRole('link').nth(-2).click();
  await expect(page).toHaveURL(/\/tokens\?month=\d{4}-\d\d$/);
  await expect(page.getByText('and were refused something new')).toBeVisible();
  // What the figures say is what the table adds up to, and the line below it if some calls cost more than usual.
  const [figures, together] = [page.getByLabel('Key figures'), page.locator('.answers tfoot td')];
  const number = (text = '0') => Number(text.match(/^[\d,]+/)![0].replaceAll(',', ''));
  const beyond = number((await page.getByText(/^[\d,]+ more tokens? /).allInnerTexts())[0]);
  await expect(figures).toContainText(`Tokens used${(number(await together.nth(3).innerText()) + beyond).toLocaleString('en-US')}`);
  for (const n of [4, 5]) await expect(figures).toContainText(await together.nth(n).innerText());
  const people = page.locator('a.token-row:visible');
  await expect(people).toHaveCount(12);
  await expect(people.first()).not.toContainText('left'); // what they have left now says nothing about that month
  await page.getByText(/^Show all \d+$/).click();
  expect(await people.count()).toBeGreaterThan(30);
  await people.first().click();
  await expect(page.getByRole('heading', { name: 'Tokens left' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New and saved answers' })).toBeVisible();
});

test('Risk says who looks like a bot and why, and a person’s page adds it up', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.getByRole('link', { name: 'Risk', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Risk', exact: true })).toBeVisible();
  const accounts = page.locator('a.token-row:visible');
  await expect(accounts).toHaveCount(8);
  // One for each thing a score can lead to, the highest first, and the figures count them.
  await expect(accounts.first()).toContainText(/new guides within an hour.*Needs a decision/);
  await expect(accounts.nth(1)).toContainText('Block');
  await expect(accounts.nth(2)).toContainText('Check');
  for (const n of [2, 3, 4]) await expect(page.getByLabel('Key figures').locator('.stat').nth(n - 1)).toContainText(/\D1\D.*In the last four weeks: [1-9]/);
  await expect(page.getByText('Signed in with Apple').last()).toBeVisible();

  const score = Number((await accounts.first().locator('.token-use strong').innerText()).trim());
  await accounts.first().click();
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Risk score' }) });
  await expect(card).toContainText(`${score} of 100`);
  await expect(card).toContainText('Nothing happens to them because of it.');
  const points = await card.locator('.prices').first().locator('dd').allInnerTexts();
  expect(points.reduce((sum, p) => sum + Number(p.replace('−', '-')), 0)).toBe(score);
});

test('the accounts of one person lead to each other, and have the same tokens', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.goto('/risk');
  const theirs = page.locator('a.token-row').filter({ hasText: '3 accounts made with the same Apple Account' });
  await expect(theirs).toHaveCount(3);
  const pages = await theirs.evaluateAll((rows) => rows.map((a) => a.getAttribute('href')!));
  const left: string[] = [];
  for (const path of pages) {
    await page.goto(path);
    const others = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Same person' }) }).getByRole('link');
    expect(await others.evaluateAll((links) => links.map((a) => a.getAttribute('href')!)), path).toEqual(expect.arrayContaining(pages.filter((p) => p !== path)));
    const tokens = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Tokens left' }) });
    await expect(tokens).toContainText('All of their accounts share these.');
    left.push(await tokens.locator('.stat-value').innerText());
  }
  expect(new Set(left).size, `the same number for each: ${left}`).toBe(1);
});

test('Funnels says how far new people get, where they stop, and what one of them did, step by step', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.getByRole('link', { name: 'Funnels' }).first().click();
  await expect(page.getByRole('heading', { name: 'Funnels' })).toBeVisible();
  const card = (name: string) => page.locator('.card').filter({ has: page.getByRole('heading', { name, exact: true }) });

  // Nobody gets further than those at the stage before, and the first one has everybody.
  const counts = (await card('Through the free trial').locator('.hbar-top .num strong').allInnerTexts()).map(Number);
  expect(counts).toHaveLength(12);
  expect(counts).toEqual(counts.toSorted((a, b) => b - a));
  await expect(page.getByLabel('Key figures').locator('.stat').first()).toContainText(`New people${counts[0]}`);
  await expect(card('Through the free trial')).toContainText(/\d+ people stopped along the way\. The biggest loss is after “/);
  // What Cole asked about: do they sign up, search, make favorites and lists, and when?
  for (const what of ['Signed up', 'Searched for a place', 'Added a favorite', 'Created a list']) {
    await expect(card('What people try, and when').locator('li').filter({ hasText: what })).toContainText(/\d+ \d+%after [\d.]+ /);
  }
  await expect(page.locator('.funnel-cards .card')).toHaveCount(15);

  // More days, more people.
  await page.getByRole('link', { name: '90 days' }).click();
  await expect(page).toHaveURL(/range=90d/);
  await expect.poll(async () => Number(await card('Through the free trial').locator('.hbar-top .num strong').first().innerText())).toBeGreaterThan(counts[0]!);

  // Every button, also those that nobody has tapped.
  const lists = page.locator('details.admin-row').filter({ hasText: 'Favorites and lists' });
  await lists.locator('summary').click();
  await expect(lists.getByRole('row', { name: /^Created a list/ })).toBeVisible();
  await expect(lists).toContainText('Nobody did this in that time:');

  await page.locator('a.visitor-row').nth(3).click();
  await expect(page.getByRole('heading', { name: /^Visitor [\dA-F]{4}$/ })).toBeVisible();
  await expect(page.locator('.timeline li').first()).toContainText(/0:00\s*Opened the app/);
  await page.getByRole('link', { name: 'Funnels' }).last().click();
  await expect(page.getByRole('heading', { name: 'Funnels' })).toBeVisible();

  // Testers had the app before. They have a page of their own, on which nobody is on a trial.
  await page.getByRole('link', { name: 'Had it before' }).click();
  await expect(page).toHaveURL(/who=before/);
  await expect(page.getByLabel('Key figures').locator('.stat').first()).toContainText(/Had it before\d+and \d+ new in that time/);
  await expect(card('Through the free trial')).toHaveCount(0);
  await expect(page.locator('.funnel-cards .card')).toHaveCount(15);
  await page.getByRole('link', { name: '90 days' }).click();
  await expect(page).toHaveURL(/range=90d&who=before/);
  await page.locator('a.visitor-row').filter({ hasText: 'Used it before' }).first().click();
  await expect(page.getByText(/^Had the app before it took note of steps on /)).toBeVisible();
  await page.getByRole('link', { name: 'Funnels' }).last().click();
  await expect(page).toHaveURL(/who=before/);
});

test('Manual guides says how many were made in batches and one by one, where, and what they cost', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.getByRole('link', { name: 'Manual guides' }).first().click();
  await expect(page.getByRole('heading', { name: 'Manual guides' })).toBeVisible();
  await expect(page.getByLabel('Key figures')).toContainText('260 in batches · 5 one by one');
  const batch = page.locator('details.admin-row').filter({ hasText: 'First cities' });
  await expect(batch.locator('summary')).toContainText('236 guides in 15 cities');
  await batch.locator('summary').click();
  await expect(batch.getByText('Written, but not used')).toBeVisible();
  await expect(batch.locator('.names')).toContainText(/^Lisbon 31/);
  // The cities of all batches together.
  await expect(page.locator('.hbars.columns > div')).toHaveCount(15);
  await expect(page.locator('.hbars.columns > div').first()).toContainText(/Lisbon Portugal\s*34/);
});

test('Connections lists what World Guide talks to, and names no key', async ({ page }) => {
  await signIn(page, 'viewer');
  await page.goto('/connections');
  for (const name of ['Cloud Firestore', 'Anthropic (Claude)', 'ElevenLabs', 'Google Places', 'Microsoft Entra ID sign-in']) await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  expect(await page.content()).not.toMatch(/sk-[A-Za-z0-9]|AIza[A-Za-z0-9_-]{10}|postgres(ql)?:\/\//);
});

test('an address that leads nowhere says so', async ({ page }) => {
  await signIn(page, 'owner');
  for (const [path, status] of [['/users/nobody-has-this-id', 404], ['/users/%25E0%25A4', 404], ['/performance/not-a-trace', 404], ['/funnels/nobody', 404], ['/funnels/00000000-0000-4000-8000-000000000000', 404], ['/nowhere', 404]] as const) {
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
  for (const list of ['/users', '/performance', '/funnels']) {
    await page.goto(list);
    await page.locator(`a[href^="${list}/"]`).first().click();
    await expect(page.locator('main h1, main h2').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  expect(list).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('no page is wider than a small screen, and nothing is cut off by its card', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, 'owner');
    const cdp = await page.context().newCDPSession(page);
    const user = await page.request.get('/users').then(async (r) => (await r.text()).match(/href="(\/users\/[^"?]+)"/)![1]!);
    const trace = await page.request.get('/performance').then(async (r) => (await r.text()).match(/href="(\/performance\/[0-9a-f]{32})"/)![1]!);
    const visitor = await page.request.get('/funnels').then(async (r) => (await r.text()).match(/href="(\/funnels\/[0-9a-f-]{36})"/)![1]!);
    for (const path of [...PAGES, '/audit', '/audit?log=app', user, trace, visitor]) {
      await page.goto(path);
      await expect(page.locator('main h1').first()).toBeVisible();
      expect((await cdp.send('Page.getLayoutMetrics')).cssContentSize.width, path).toBe(360);
      // A list hides what sticks out of it, so the page doesn't get wider by that.
      const cutOff = await page.evaluate(() => [...document.querySelectorAll('.card, .list')].flatMap((box) => {
        const edge = box.getBoundingClientRect().right;
        return [...box.querySelectorAll('.btn, .badge, strong, .footnote, .caption, dt, dd')]
          .filter((el) => !el.closest('dialog, .table-wrap') && el.getClientRects().length && el.getBoundingClientRect().right > edge + 0.5)
          .map((el) => el.textContent);
      }));
      expect(cutOff, path).toEqual([]);
    }
  });

  test('a tap on a chart shows the numbers of that day, inside the chart, until the next tap elsewhere', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, 'viewer');
    const chart = page.getByRole('img', { name: /^Daily spend/ });
    await chart.scrollIntoViewIfNeeded();
    const box = (await chart.boundingBox())!;
    const tooltip = page.locator('.tooltip');
    for (const at of [0.2, 0.5, 0.55, 0.95]) {
      await page.touchscreen.tap(box.x + box.width * at, box.y + 60);
      await expect(tooltip).toBeVisible();
      const t = (await tooltip.boundingBox())!;
      expect(t.x, `left edge at ${at}`).toBeGreaterThanOrEqual(box.x - 1);
      expect(t.x + t.width, `right edge at ${at}`).toBeLessThanOrEqual(box.x + box.width + 1);
    }
    await page.getByRole('heading', { name: 'Daily spend' }).tap();
    await expect(tooltip).toHaveCount(0);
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
