// When the click that is being waited for happened. Set by links (SpeedMeter listens for clicks) and by
// anything that navigates without a click, such as pressing Return in the search panel.
let startedAt: number | null = null;

export const startClock = (at = performance.now()) => {
  startedAt = at;
};

/** Milliseconds since the last start, once. Null when nobody asked for the page (a refresh, going back). */
export function stopClock(now = performance.now()): number | null {
  const ms = startedAt === null ? null : now - startedAt;
  startedAt = null;
  return ms;
}
