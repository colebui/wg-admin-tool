// Text on its way to Postgres, which refuses two things a JavaScript string can hold: the NUL character,
// and half of an emoji, which cutting to a length can leave behind. One of them in one row fails the
// whole write, and in a sync that means every row after it as well.

/** The same text without what Postgres can't store. */
export const storable = (s: string) => s.replaceAll('\0', '').toWellFormed();

/** A JSON value with every text in it storable, names of fields included. */
export function storableJson<T>(value: T): T {
  if (typeof value === 'string') return storable(value) as T;
  if (Array.isArray(value)) return value.map(storableJson) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [storable(k), storableJson(v)])) as T;
  }
  return value;
}

/** Shortens a text without leaving half an emoji at the end. */
export const cut = (s: string, max: number) => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');

/** The first characters of a text, each one whole. Half an emoji on a page makes the browser throw the page away. */
export const first = (s: string, n = 1) => [...s].slice(0, n).join('');

/** A LIKE pattern for texts that hold these words. "%" and "_" mean themselves in a search box. */
export const containing = (words: string) => `%${words.replace(/[\\%_]/g, '\\$&')}%`;

/** What someone typed into a one-line field, ready to store and to send on. Undefined when there is nothing in it. */
export const typed = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' ? cut(storable(v).replace(/\p{Cc}+/gu, ' ').trim(), max).trim() || undefined : undefined;
