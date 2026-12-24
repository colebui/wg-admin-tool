'use client';
// What a tab remembers of the console after leaving a page, and how it lets go of it.
import { useEffect, useLayoutEffect } from 'react';

export const hide = () => void (document.documentElement.style.visibility = 'hidden');

/** Nothing this tab shows or remembers stays: it goes blank and asks for its page again. */
export function startOver() {
  hide();
  // Going back calls off a load that is under way, and the tab would stay blank.
  window.addEventListener('popstate', () => window.location.reload());
  window.location.reload();
}

let shown = false; // for as long as this document lives

/** In the console's layout: from here on, this tab's memory holds pages of the console. */
export function ConsoleShown() {
  useEffect(() => {
    shown = true;
  }, []);
  return null;
}

/**
 * On the sign-in page. Someone who got here from inside the console has signed out, or their session had
 * ended, and Back would still show its pages from memory. Loading the page for real lets go of them.
 */
export function ForgetConsole() {
  useLayoutEffect(() => {
    if (shown) startOver();
  }, []);
  return null;
}
