'use client';

/** Light by default, dark on request: the same storage key, event and
 *  attribute as the landing page and the docs, so a choice follows the reader. */
import { useSyncExternalStore } from 'react';
import styles from './wallets.module.css';

const KEY = 'partylayer:landing-theme';

const read = () => document.documentElement.getAttribute('data-lp-theme') === 'dark';

function subscribe(onChange: () => void) {
  window.addEventListener(KEY, onChange);
  return () => window.removeEventListener(KEY, onChange);
}

function apply(dark: boolean) {
  if (dark) document.documentElement.setAttribute('data-lp-theme', 'dark');
  else document.documentElement.removeAttribute('data-lp-theme');
  try { window.localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch { /* private mode: lasts this visit */ }
  window.dispatchEvent(new Event(KEY));
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, read, () => false);
  return (
    <button type="button" className={styles.iconButton} onClick={() => apply(!dark)} aria-label={`Switch to ${dark ? 'light' : 'dark'} theme`}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {dark
          ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>
          : <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z" />}
      </svg>
    </button>
  );
}
