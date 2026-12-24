'use client';
import { useEffect, useLayoutEffect } from 'react';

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
    if (!shown) return;
    document.documentElement.style.visibility = 'hidden';
    window.location.reload();
  }, []);
  return null;
}
