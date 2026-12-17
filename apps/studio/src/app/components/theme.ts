'use client';

// Light by default, dark on request: the same key, attribute and event as the
// landing and docs on partylayer.xyz (apps/demo/src/app/(docs)/docs/_components/theme.tsx).
// Studio is a different origin, so the stored choice is Studio's own; the
// names match so the two sites read as one product and share one mechanism.
import { useSyncExternalStore } from 'react';
import { THEME_KEY } from './theme-script';

export type Theme = 'light' | 'dark';

const THEME_EVENT = 'partylayer:landing-theme';

function read(): Theme {
  return document.documentElement.getAttribute('data-lp-theme') === 'dark' ? 'dark' : 'light';
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(THEME_EVENT, onChange);
  return () => window.removeEventListener(THEME_EVENT, onChange);
}

export function setTheme(theme: Theme): void {
  if (theme === 'dark') document.documentElement.setAttribute('data-lp-theme', 'dark');
  else document.documentElement.removeAttribute('data-lp-theme');
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* private mode: the choice lasts this visit */
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, read, () => 'light');
}
