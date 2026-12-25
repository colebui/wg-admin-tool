// Names and chart colors for the paid services World Guide calls. No server imports: client charts use
// this too. The backend can add providers at any time, so every lookup has a readable fallback.

/** The four providers with their own chart color, in fixed series order (docs/UI-GUIDE.md §2). */
export const PROVIDERS = ['openai', 'elevenlabs', 'google', 'anthropic'] as const;
export type Provider = (typeof PROVIDERS)[number];

export const SPEND_SERIES = [
  { key: 'openai', label: 'OpenAI', color: 'var(--series-1)' },
  { key: 'elevenlabs', label: 'ElevenLabs', color: 'var(--series-2)' },
  { key: 'google', label: 'Google Maps', color: 'var(--series-3)' },
  { key: 'anthropic', label: 'Anthropic', color: 'var(--series-4)' },
  // Any provider beyond the four. A fifth hue would be hard to tell apart, so they share a neutral.
  { key: 'other', label: 'Other', color: 'var(--series-other)' },
] as const;
export type SpendSeriesKey = (typeof SPEND_SERIES)[number]['key'];

/** "event_discovery" -> "Event discovery", for names we have no label for yet. */
export const readable = (s: string) => {
  const words = s.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : s;
};

const known = (provider: string) => SPEND_SERIES.find((s) => s.key === provider && s.key !== 'other');
export const providerLabel = (provider: string) => known(provider)?.label ?? readable(provider);
export const providerColor = (provider: string) => known(provider)?.color ?? 'var(--series-other)';

const OPERATION_LABEL: Record<string, string> = {
  place_content: 'Guide text',
  tts: 'Narration',
  place_details: 'Place lookup',
  itinerary_chat: 'Trip planner',
  map_pins: 'Map pins',
  popular_places: 'Popular places',
  place_search: 'Search',
  transit_route: 'Transit directions',
  walk_nearby: 'Walk mode places',
  event_discovery: 'Finding events',
  trend_discovery: 'Finding trends',
  place_match: 'Matching places',
};
export const operationLabel = (operation: string) => OPERATION_LABEL[operation] ?? readable(operation);

/** What the backend does in the background when someone opens an area (functions/src/trending). */
const JOB_LABEL: Record<string, string> = {
  area: 'See what’s in an area',
  sights: 'Count Wikipedia readers',
  articles: 'Search the press',
  publishers: 'Count publishers',
  karaoke: 'Search for karaoke',
  trivia: 'Search for quiz nights',
  nights: 'Search for other weekly nights',
  events: 'Search for events',
  venue_events: 'Look up one place’s events',
};
export const jobLabel = (job: string) => JOB_LABEL[job] ?? readable(job);

/** What a call is billed by, in words: "2.1K in / 900 out tokens", "2,400 characters" or "1 request". */
export function billedBy(
  u: { input_tokens: number; output_tokens: number; characters: number; requests: number },
  fmt: (n: number) => string,
): string {
  if (u.input_tokens || u.output_tokens) return `${fmt(u.input_tokens)} in / ${fmt(u.output_tokens)} out tokens`;
  if (u.characters) return `${fmt(u.characters)} characters`;
  return `${fmt(u.requests)} request${u.requests === 1 ? '' : 's'}`;
}

/**
 * Uids that are not people: "deleted" (account removed, rows kept for totals) and "system" (work done
 * in the background, such as finding events). They count toward spend but never as users.
 */
export const NOT_PEOPLE = ['deleted', 'system'] as const;
