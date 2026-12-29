import { first } from './text';

const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd4 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 4, maximumFractionDigits: 4 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('en-US');

/** $1,284.10 normally; $0.0312 for sub-dollar per-call amounts. */
export const usd = (n: number, precise = false) => (precise && Math.abs(n) < 1 ? usd4 : usd2).format(n);
export const usdCompact = (n: number) => (Math.abs(n) >= 10_000 ? `$${compact.format(n)}` : usd2.format(n));
export const num = (n: number) => whole.format(n);
export const numCompact = (n: number) => (Math.abs(n) >= 10_000 ? compact.format(n) : whole.format(n));

export function pctChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return (current - previous) / previous;
}
/** "12.4%", and "3,026x" for a period that started from next to nothing. */
export const changeBy = (change: number) => (change >= 10 ? `${num(Math.round(change + 1))}x` : `${Math.abs(change * 100).toFixed(1)}%`);

const dt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const d = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const dateTime = (v: Date | string | null | undefined) => (v ? `${dt.format(new Date(v))} UTC` : '—');
export const date = (v: Date | string | null | undefined) => (v ? d.format(new Date(v)) : '—');

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
export function ago(v: Date | string | null | undefined): string {
  if (!v) return 'never';
  const s = (new Date(v).getTime() - Date.now()) / 1000;
  const abs = Math.abs(s);
  if (abs < 60) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), 'day');
  return date(v);
}

export function initials(name: string | null | undefined) {
  if (!name) return '?';
  const parts = name.replace(/\*/g, '').split(/[\s@._-]+/).filter(Boolean);
  return (first(parts[0] ?? '') + first(parts[1] ?? '')).toUpperCase() || '?';
}

/** Stable pair of gradient colours from any id. */
export function avatarHues(id: string): [string, string] {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return [`hsl(${hue} 70% 66%)`, `hsl(${(hue + 40) % 360} 62% 46%)`];
}

/** 420 ms, 9.8 s, 1 m 12 s. Durations from traces are in milliseconds. */
export function duration(msValue: number | null | undefined): string {
  if (msValue === null || msValue === undefined || !Number.isFinite(msValue)) return '—';
  if (msValue < 1) return '<1 ms';
  if (msValue < 1000) return `${Math.round(msValue)} ms`;
  if (msValue < 60_000) return `${(msValue / 1000).toFixed(msValue < 10_000 ? 2 : 1)} s`;
  const s = Math.round(msValue / 1000);
  return `${Math.floor(s / 60)} m ${s % 60} s`;
}

/** 8 s, 2 m 10 s, 3 h 5 m, 2.1 days. For how long people take, in seconds. */
export function timeSpan(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const pair = (big: number, unit: string, small: number, smaller: string) => `${big} ${unit}${small ? ` ${small} ${smaller}` : ''}`;
  if (s < 3600) return pair(Math.floor(s / 60), 'm', s % 60, 's');
  const m = Math.round(s / 60);
  if (m < 1440) return pair(Math.floor(m / 60), 'h', m % 60, 'm');
  const d = Math.round(m / 144) / 10;
  return d === 1 ? '1 day' : `${d < 10 ? d : Math.round(d)} days`;
}

export const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`;

/** The part of an address after `prefix` in its #hash, or null. Broken encoding is left as it is: it matches nothing. */
export function hashTarget(prefix: string, hash = window.location.hash): string | null {
  if (!hash.startsWith(`#${prefix}`)) return null;
  const rest = hash.slice(prefix.length + 1);
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}
