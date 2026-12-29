// Steps in the app for the demo dataset: what made-up new people tap during their free days, one after the other.
// It plays the app's screens (world-tour-guide docs/funnels.md), so a step only follows one that leads to it.
//
// Everyone who joined lately has a journey that fits their account: as many free days, signed up or not, with Plus or
// without. As in real life, nothing says which one is whose.
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Plan } from '../src/lib/settings';
import { insertJourneys, JOURNEY_DAYS, type ApiJourney, type ApiStep } from '../src/lib/worldguide';
import { helpers, rng } from './usage-gen';

const DAY = 86_400;
const RELEASE = '2.3';

/** An account of the demo, as far as its journey goes by it. */
export interface Newcomer {
  uid: string;
  /** Days ago. */
  joined: number;
  usedDays: string[];
  plan: Plan;
  guest: boolean;
}

/** Guests who came, looked around and mostly never needed more than a guide that was there already. More and more of them. */
export function makeGuests(now: number): Newcomer[] {
  const { rand, int, pick } = helpers(rng(20261229));
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.split('');
  return Array.from({ length: 100 }, () => {
    const joined = Math.floor(Math.pow(rand(), 1.5) * (JOURNEY_DAYS - 2));
    const days = Math.min(joined + 1, rand() < 0.4 ? 0 : rand() < 0.55 ? 1 : int(2, 5));
    return {
      uid: Array.from({ length: 28 }, () => pick(letters)).join(''), joined, plan: 'free', guest: true,
      usedDays: Array.from({ length: days }, (_, d) => new Date(now - (joined - d) * DAY * 1000).toISOString().slice(0, 10)),
    };
  });
}

type Rand = ReturnType<typeof helpers>;
const INTERESTS = ['sightseeing', 'food', 'drinks', 'coffee', 'outdoors', 'museums', 'activities', 'nightlife', 'shopping'];

/** Someone with the app in their hand. */
class Visitor {
  steps: ApiStep[] = [];
  private at = 0;
  private visit = 1;
  private day = 0;
  private used = 0;
  private screens: string[] = ['setup_welcome'];
  private favorites = 0;
  private lists = 0;
  signedUp = false;
  hasPlus = false;
  hasWalkMode = false;
  /** How much they like it: longer visits, and more of what the app can do. */
  constructor(private r: Rand, readonly keen: number) {}

  private chance = (p: number) => this.r.rand() < p;
  /** Takes a step after some seconds. Most waits are short, a few are long. */
  private step(name: string, wait: [number, number] = [2, 9], detail: string | number | null = null, screen: string | null = this.screens.at(-1)!) {
    this.at += Math.round(this.r.between(...wait) * (this.chance(0.08) ? this.r.between(2, 6) : 1));
    this.steps.push({ n: this.steps.length + 1, at: this.at, visit: this.visit, day: this.day, used: this.used, screen, step: name, detail: detail === null ? null : String(detail) });
  }
  private tab(name: string) {
    if (this.screens[0] === name && this.screens.length === 1) return;
    this.step('tab.tapped', [2, 8], name);
    this.screens = [name];
  }
  private open(screen: string) { this.screens.push(screen); }
  private close() {
    if (this.screens.length < 2) return;
    this.step('screen.closed', [2, 10]);
    this.screens.pop();
  }

  /** Someone who had the app already comes straight to the map. */
  start() {
    this.screens = ['map'];
    this.step('app.opened', [0, 0]);
    this.places();
  }

  /** The first pages. False when they gave up there. */
  setup(): boolean {
    this.step('app.opened', [0, 0]);
    this.step('setup.started', [3, 18]);
    if (this.chance(0.03)) return false;
    this.screens = ['setup_location'];
    this.step('setup.location_continued', [3, 9]);
    this.step('setup.location_answered', [2, 6], this.chance(0.83) ? 'allowed' : 'denied');
    if (this.chance(0.04)) return false;
    this.screens = ['setup_interests'];
    const changes = this.chance(0.6) ? this.r.int(1, 4) : 0;
    for (let i = 0; i < changes; i++) this.step(this.chance(0.75) ? 'interests.added' : 'interests.removed', [1, 4], this.r.pick(INTERESTS));
    this.step('setup.interests_continued', [3, 9], 4 + (changes % 4));
    if (this.chance(0.03)) return false;
    this.screens = ['setup_walk'];
    this.hasWalkMode = this.chance(0.1 + this.keen * 0.15);
    this.step('setup.finished', [4, 14], this.hasWalkMode ? 'walk_mode' : 'not_now');
    this.screens = ['map'];
    if (this.hasWalkMode) this.walkMode();
    this.places();
    return true;
  }

  private places() {
    if (this.chance(0.03)) return this.step('map.nothing_here', [1, 4]);
    if (this.chance(0.02)) { this.step('map.places_failed', [4, 9]); this.step('map.retried', [2, 6]); }
    this.step('map.places_shown', [1, 4]);
  }

  /** Comes back some days later, or an hour. */
  comeBack(day: number) {
    this.step('app.left', [2, 20]);
    const sameDay = day === this.day;
    this.day = day;
    this.visit += 1;
    this.at = Math.max(this.at + 1900, sameDay ? 0 : Math.round(day * DAY + this.r.between(-0.12, 0.2) * DAY));
    this.screens = ['map'];
    this.step('app.opened', [0, 0]);
    if (this.chance(0.7)) this.places();
  }
  leave() { this.step('app.left', [2, 30]); }

  private place(from: string, isFreeDay: boolean) {
    this.step('place.opened', [2, 8], from);
    this.open('place');
    if (isFreeDay) {
      this.used += 1;
      this.step('trial.day_started', [1, 3], this.used);
    }
    if (this.chance(0.02)) {
      this.step('place.guide_failed', [6, 20], this.r.pick(['offline', 'unavailable']));
      if (this.chance(0.4)) return this.close();
      this.step('place.retried', [2, 6]);
    }
    this.step('place.guide_shown', [0.4, 7]);
    if (this.chance(0.35)) this.step('place.photo_swiped', [2, 9]);
    if (this.chance(0.42 + this.keen * 0.3)) this.listen();
    if (this.chance(0.3)) this.step('place.more_tapped', [5, 25]);
    if (this.chance(0.34)) this.step('place.read_to_end', [20, 90]);
    if (this.chance(0.12 + this.keen * 0.35)) this.favorite();
    if (this.chance(0.03 + this.keen * 0.14)) this.addToList();
    if (this.chance(0.05)) this.step('place.shared', [3, 12]);
    if (this.chance(0.06)) { this.step('place.events_searched', [3, 12]); this.step('place.events_answered', [6, 25], this.chance(0.4) ? 'found' : 'nothing'); }
    this.maybe(0.05, ['place.looked_around'], ['place.map_tapped'], ['place.heat_explained'], ['source.opened']);
    if (this.chance(0.13)) return this.directions();
    this.close();
  }

  private favorite() {
    this.favorites += 1;
    this.step('favorite.added', [2, 12]);
    if (this.chance(0.06)) { this.favorites -= 1; this.step('favorite.removed', [2, 9]); }
  }

  /** Takes each of these steps once in a while. */
  private maybe(p: number, ...steps: [name: string, detail?: string | number][]) {
    for (const [name, detail] of steps) if (this.chance(p)) this.step(name, [3, 12], detail);
  }

  private listen() {
    this.step(this.chance(0.9) ? 'listen.tapped' : 'listen.autoplayed', [2, 10]);
    if (this.chance(0.03)) return this.step('listen.failed', [6, 14], 'offline');
    this.step('listen.heard', [0.5, 3]);
    this.maybe(0.1, ['listen.speed_changed', this.r.pick([125, 150])], ['listen.player_opened'], ['listen.skipped_back'], ['listen.skipped_forward'], ['listen.scrubbed']);
    for (const quarter of [25, 50, 75, 100]) {
      if (this.chance(quarter === 25 ? 0.24 : 0.14)) {
        this.step(this.chance(0.5) ? 'listen.paused' : 'listen.stopped', [6, 40]);
        if (this.steps.at(-1)!.step === 'listen.stopped' || this.chance(0.7)) return;
        this.step('listen.resumed', [5, 90]);
      }
      if (quarter < 100) this.step('listen.reached', [38, 58], quarter);
      else this.step('listen.finished', [38, 58]);
    }
  }

  private directions() {
    this.step('route.asked', [2, 9]);
    this.open('directions');
    if (this.chance(0.25)) return this.close();
    this.step('route.picked', [2, 8], this.r.pick(['walk', 'walk', 'walk', 'transit', 'drive']));
    this.screens = ['map'];
    if (this.chance(0.12)) this.step('route.changed', [4, 20], 'transit');
    if (this.chance(0.45)) return this.step('route.maps_opened', [3, 15]);
    this.step('route.ended', [30, 600]);
  }

  private addToList() {
    this.step('list.picker_opened', [2, 8]);
    this.open('list_picker');
    if (!this.lists && this.chance(0.3)) return this.close();
    if (!this.lists || this.chance(0.2)) { this.step('list.created', [6, 18]); this.lists += 1; }
    this.step('list.place_added', [0, 1]);
    this.close();
  }

  private map(isFreeDay: boolean) {
    this.tab('map');
    if (this.chance(0.5)) {
      this.step('map.moved', [2, 9]);
      if (this.chance(0.12)) this.step('map.area_searched', [2, 8]);
    }
    if (this.chance(0.2)) this.step('map.filter_on', [2, 9], this.r.pick(INTERESTS));
    this.maybe(0.07, ['map.look_changed', 'satellite'], ['map.located'], ['map.filter_off', this.r.pick(INTERESTS)], ['map.hot_tapped']);
    this.step('map.pin_tapped', [2, 12]);
    while (this.chance(0.35)) { this.step('map.card_closed', [2, 7]); this.step('map.pin_tapped', [2, 9]); }
    if (!isFreeDay && this.chance(0.08)) this.listen(); // the card has a button for it
    if (this.chance(isFreeDay ? 0.95 : 0.7)) this.place('card', isFreeDay);
    else this.step('map.card_closed', [2, 7]);
  }

  private discover(isFreeDay: boolean) {
    this.tab('discover');
    if (this.chance(0.18)) {
      this.step('city.opened', [2, 9]);
      this.open('city_picker');
      const typed = this.chance(0.5);
      if (typed) this.step('city.typed', [2, 7]);
      this.step(typed ? 'city.suggestion_picked' : 'city.popular_picked', [2, 8]);
      this.screens.pop();
    }
    this.maybe(0.06, ['discover.refreshed'], ['discover.news_opened']);
    if (this.chance(0.2)) {
      if (this.chance(0.4)) { this.step('discover.events_opened', [2, 10]); this.maybe(0.4, ['event.kind_picked', this.r.pick(['live_music', 'trivia', 'comedy', 'market'])]); }
      this.step('event.opened', [2, 12]);
      this.open('event');
      if (this.chance(0.3)) { this.step('event.calendar_tapped', [3, 12]); if (this.chance(0.7)) this.step('event.calendar_saved', [4, 14]); }
      this.close();
    }
    if (this.chance(0.12)) this.step('discover.more_tapped', [3, 14], this.r.pick(INTERESTS));
    if (this.chance(0.3)) { this.step('discover.interest_opened', [2, 10], this.r.pick(INTERESTS)); this.open('interest'); }
    else if (this.chance(0.25)) { this.step('discover.hot_opened', [2, 10]); this.open('hot_places'); }
    if (isFreeDay || this.chance(0.7)) this.place(this.screens.at(-1) === 'hot_places' ? 'hot' : 'interest', isFreeDay);
  }

  private search(isFreeDay: boolean) {
    this.tab('search');
    if (!isFreeDay && this.chance(0.12)) return;
    this.step('search.typed', [2, 7]);
    if (this.chance(0.5)) {
      this.step('search.suggestion_picked', [2, 8]);
      if (!isFreeDay && this.chance(0.15)) { this.step('search.city_picked', [1, 2]); this.screens = ['discover']; return; }
      return this.place('suggestion', isFreeDay);
    }
    this.step('search.submitted', [2, 8]);
    if (!isFreeDay && this.chance(0.12)) return this.step('search.nothing_found', [1, 3]);
    this.step('search.found', [1, 3], this.r.int(1, 20));
    if (isFreeDay || this.chance(0.75)) this.place('result', isFreeDay);
  }

  /** From Discover, or from a list, which asks for a plan with its places by itself. */
  private planner(withList = false) {
    if (!withList) this.tab('discover');
    this.step('plan.opened', withList ? [0, 0] : [3, 12]);
    this.open('planner');
    if (!withList) {
      if (this.chance(0.22)) return this.close();
      const typed = this.chance(0.5);
      this.step(typed ? 'plan.typed' : 'plan.starter_picked', [3, 14], typed ? null : this.r.int(1, 5));
    }
    this.step('plan.asked', withList ? [0, 1] : [1, 20]);
    if (this.chance(0.06)) { this.step('plan.failed', [8, 30], 'offline'); this.step('plan.retried', [2, 9]); }
    this.step('plan.answered', [6, 28]);
    this.maybe(0.1, ['plan.restarted'], ['plan.shared']);
    if (this.chance(0.55)) this.place('plan', false);
    if (!withList && this.chance(0.35)) { this.step('plan.saved', [4, 20]); this.step('list.created', [0, 0]); this.step('list.place_added', [0, 0]); this.lists += 1; }
    this.close();
  }

  private saved() {
    this.tab('saved');
    if (!this.favorites && !this.lists) {
      if (this.chance(0.4)) { this.step('list.find_places_tapped', [2, 8]); this.screens = ['discover']; }
      return;
    }
    const own = this.lists > 0 && this.chance(0.5);
    this.step('list.opened', [2, 7], own || !this.favorites ? 'own' : 'favorites');
    this.open('list');
    this.maybe(0.07, ['list.visited'], ['list.places_moved'], ['list.place_removed'], ...(own ? [['list.renamed'] as [string]] : []));
    if (this.chance(0.07)) { this.step('list.plan_tapped', [3, 12]); this.planner(true); }
    else if (this.chance(0.55)) this.place('list', false);
    else if (this.chance(0.3)) this.step('list.map_tapped', [2, 8]);
    this.close();
  }

  private walkMode() {
    const atOnce = this.chance(0.1); // with Siri, or from its button's menu
    if (!atOnce) { this.step('walk.opened', [1, 9]); this.open('walk_mode'); }
    if (!atOnce && this.chance(0.14)) this.step('walk.refused', [2, 8], this.r.pick(['notifications_off', 'location_approximate']));
    else {
      if (!atOnce) this.maybe(0.2, ['walk.distance_changed', this.r.pick(['near', 'far'])], ['walk.frequency_changed', this.r.pick(['few', 'many'])], ['walk.source_off', 'hot'], ['walk.example_sent'],
        ['walk.quiet_on'], ['walk.auto_off_changed', this.r.pick(['h1', 'h4', 'never'])], ['walk.kinds_opened'], ['walk.kind_off', this.r.pick(INTERESTS)]);
      this.step('walk.on', [2, 9]);
      this.screens = ['map'];
      if (this.chance(0.55)) {
        this.step('walk.alerted', [200, 2000], null, null);
        if (this.chance(0.45)) this.step('walk.alert_tapped', [3, 40], this.r.pick(['guide', 'guide', 'directions']), null);
        this.maybe(0.15, ['walk.off'], ['walk.paused'], ['walk.muted']);
      }
      return;
    }
    this.close();
  }

  private settings(signUp: boolean) {
    this.tab('map');
    this.step('settings.opened', [2, 9]);
    this.open('settings');
    if (signUp || this.chance(0.35)) {
      const email = this.chance(0.35);
      if (email) {
        this.step('account.email_opened', [2, 9]);
        if (signUp || this.chance(0.4)) { this.step('account.typed', [2, 9]); }
        if (signUp) { this.step('account.email_submitted', [12, 40]); if (this.chance(0.2)) { this.step('account.failed', [1, 3]); this.step('account.email_submitted', [8, 30]); } }
      } else {
        this.step('account.apple_tapped', [2, 9]);
        if (!signUp) this.step('account.apple_cancelled', [3, 12]);
      }
      if (signUp) { this.step('account.signed_up', email ? [1, 3] : [6, 20], email ? 'email' : 'apple'); this.signedUp = true; }
    } else this.maybe(0.15, ['legal.opened', 'privacy'], ['legal.opened', 'terms'], ['settings.autoplay_on'], ['interests.opened'], ['recent.cleared']);
    if (this.used && this.chance(0.25)) this.tokens();
    this.close();
  }

  private plus(gets: Plan) {
    this.step('plus.shown', [1, 6]);
    this.open('plus');
    this.step('plus.prices_shown', [0.5, 2]);
    if (gets !== 'free' || this.chance(0.18)) {
      const isPro = gets === 'pro' || (gets === 'free' && this.chance(0.25)); // World Guide Plus is picked already
      if (isPro) this.step('plus.plan_picked', [3, 15], 'pro');
      this.step('plus.subscribe_tapped', [6, 40], isPro ? 'pro' : 'plus');
      this.step(gets === 'free' ? 'plus.cancelled' : 'plus.subscribed', [5, 20]);
      this.hasPlus ||= gets !== 'free';
    }
    this.close();
  }

  private tokens() {
    this.step('tokens.opened', [2, 10]);
    this.open('tokens');
    if (this.chance(0.3)) {
      this.step('tokens.pack_tapped', [4, 25], this.r.pick([200, 500, 1200]));
      this.step(this.chance(0.3) ? 'tokens.pack_bought' : 'tokens.pack_cancelled', [5, 20]);
    }
    this.close();
  }

  /** What they do before they leave again. A free day begins with the first guide. */
  lookAround(o: { isFreeDay: boolean; signUp?: boolean; subscribe?: Plan; isOver?: boolean }) {
    if (o.isOver) { this.step('trial.used_up', [0, 1]); this.step('map.pin_tapped', [2, 12]); this.plus(o.subscribe ?? 'free'); return; }
    const first = this.r.rand();
    if (o.isFreeDay) {
      if (first < 0.62) this.map(true);
      else if (first < 0.84) this.discover(true);
      else this.search(true);
    }
    const more = Math.round(this.r.between(0, 3) + this.keen * 4);
    for (let i = 0; i < more; i++) {
      const what = this.r.rand();
      if (!this.used) { if (what < 0.6) this.browse(); else if (what < 0.75) this.settings(false); else this.tab(this.r.pick(['discover', 'saved', 'search'])); }
      else if (what < 0.42) this.map(false);
      else if (what < 0.6) this.discover(false);
      else if (what < 0.76) this.search(false);
      else if (what < 0.86) this.saved();
      else if (what < 0.91) this.settings(false);
      else if (what < 0.96) this.planner();
      else if (!this.hasWalkMode) { this.hasWalkMode = true; this.walkMode(); }
    }
    if (o.signUp) this.settings(true);
    if (o.subscribe) this.plus(o.subscribe);
  }

  /** Looks at the map without opening anything. */
  private browse() {
    this.tab('map');
    this.step('map.moved', [2, 12]);
    if (this.chance(0.5)) { this.step('map.pin_tapped', [2, 12]); this.step('map.card_closed', [2, 9]); }
  }
}

/** `payAfterwards`: subscribes once the free days are over, not before. `hadIt`: without the first pages. */
function journeyOf(who: Newcomer, r: Rand, { payAfterwards = false, hadIt = false } = {}): ApiStep[] {
  const pays = who.plan !== 'free';
  const days = Math.min(who.joined + 1, payAfterwards ? 5 : pays ? r.int(2, 5) : who.usedDays.length);
  const v = new Visitor(r, Math.min(1, r.rand() * 0.5 + days * 0.1));
  if (hadIt) v.start();
  else if (!v.setup()) { v.leave(); return v.steps; }
  if (!days) { v.lookAround({ isFreeDay: false }); v.leave(); return v.steps; }

  // On which day of the free ones they sign up, if they do.
  const signUpOn = who.guest ? 0 : r.int(1, Math.max(1, Math.min(days, 3)));
  let day = 0;
  for (let used = 1; used <= days; used++) {
    if (used > 1) {
      // Free days needn't follow each other, and those that are left have to fit until today.
      const room = who.joined - day - (days - used);
      day += Math.max(1, Math.min(room, Math.ceil(Math.pow(r.rand(), 2) * 6)));
      v.comeBack(day);
    }
    v.lookAround({ isFreeDay: true, signUp: used === signUpOn, subscribe: pays && !payAfterwards && used === days ? who.plan : undefined });
    if (r.rand() < 0.25) { v.comeBack(day); v.lookAround({ isFreeDay: false }); }
  }
  if (days === 5 && who.joined > day && (payAfterwards || (!pays && r.rand() < 0.75))) {
    v.comeBack(day + r.int(1, Math.min(4, who.joined - day)));
    v.lookAround({ isFreeDay: false, isOver: true, subscribe: payAfterwards ? who.plan : 'free' });
  }
  v.leave();
  return v.steps;
}

/** A journey for everyone who joined in the time they're kept for, and some that aren't anybody's first look at the app. */
export async function seedJourneys(db: Pool | PoolClient, people: Newcomer[], now: number): Promise<number> {
  const r = helpers(rng(20261230));
  const day = (ago: number) => new Date(now - ago * DAY * 1000).toISOString().slice(0, 10);
  const report = (steps: ApiStep[], ago: number, began: string): ApiJourney =>
    ({ id: randomUUID(), occurredAt: new Date(now).toISOString(), journey: randomUUID(), began, startedOn: day(ago), release: RELEASE, steps });
  // Every other subscriber waited for the end of their free days, if they have had the time for it.
  let subscribers = 0;
  const waits = (p: Newcomer) => p.plan !== 'free' && p.joined >= 10 && subscribers++ % 2 === 0;
  const came = people.filter((p) => p.joined < JOURNEY_DAYS - 1).map((p) => report(upTo(journeyOf(p, r, { payAfterwards: waits(p) }), p.joined, now), p.joined, 'new'));
  const again = Array.from({ length: 14 }, (_, i) => {
    const [joined, began] = [r.int(0, 60), ['back', 'update', 'signed_out'][i % 3]!];
    return report(upTo(journeyOf({ uid: '', joined, usedDays: ['', ''], plan: 'free', guest: true }, r, { hadIt: began !== 'back' }), joined, now), joined, began);
  });
  return insertJourneys(db, [...came, ...again]);
}

/** Nothing happens after today. */
const upTo = (steps: ApiStep[], joined: number, now: number) => {
  const left = joined * DAY + Math.round((now % (DAY * 1000)) / 1000);
  return steps.filter((s) => s.at <= left);
};
