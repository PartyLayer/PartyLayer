'use client';

/**
 * Light by default, dark on request: the same choice, storage key and
 * attribute as the landing page (apps/demo/src/app/content.tsx), so a reader's
 * theme follows them between the two. THEME_SCRIPT runs before the docs body
 * is parsed, so a saved dark theme paints dark from the first frame.
 */
import { useEffect, useSyncExternalStore } from 'react';
import styles from '../docs.module.css';
import { MoonIcon, SunIcon } from './icons';

const THEME_KEY = 'partylayer:landing-theme';
const THEME_EVENT = 'partylayer:landing-theme';
export const THEME_SCRIPT = `try{if(localStorage.getItem('${THEME_KEY}')==='dark')document.documentElement.setAttribute('data-lp-theme','dark')}catch(e){}`;

type Theme = 'light' | 'dark';

function read(): Theme {
  return document.documentElement.getAttribute('data-lp-theme') === 'dark' ? 'dark' : 'light';
}

function subscribe(onChange: () => void) {
  window.addEventListener(THEME_EVENT, onChange);
  return () => window.removeEventListener(THEME_EVENT, onChange);
}

function apply(theme: Theme) {
  if (theme === 'dark') document.documentElement.setAttribute('data-lp-theme', 'dark');
  else document.documentElement.removeAttribute('data-lp-theme');
  try { window.localStorage.setItem(THEME_KEY, theme); } catch { /* private mode: lasts this visit */ }
  window.dispatchEvent(new Event(THEME_EVENT));
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, read, () => 'light' as Theme);
  // After a client-side arrival from a page that cleared the attribute.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(THEME_KEY) === 'dark' && read() !== 'dark') apply('dark');
    } catch { /* ignore */ }
  }, []);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" className={styles.iconButton} onClick={() => apply(next)} aria-label={`Switch to ${next} theme`}>
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}
