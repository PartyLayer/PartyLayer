'use client';

import { useEffect, useRef, useState } from 'react';
import styles from '../docs.module.css';
import { CheckIcon, CopyIcon } from './icons';

/**
 * Copies the code of the window it sits in, read from the DOM, so the code is
 * not sent twice (once as HTML, once as a prop). Always visible, a 28px
 * target, and "Copied" is announced to screen readers.
 */
export function CopyButton({ floating, withLabel }: { floating?: boolean; withLabel?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    const pre = ref.current?.closest('figure')?.querySelector('pre');
    if (!pre) return;
    const text = [...pre.querySelectorAll('.line')].map((l) => l.textContent ?? '').join('\n') || pre.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch { /* clipboard blocked: leave the button as it was */ }
  };

  return (
    <button
      ref={ref}
      type="button"
      data-docs-chrome=""
      className={`${styles.copy}${floating ? ` ${styles.copyFloat}` : ''}${withLabel ? ` ${styles.copyWide}` : ''}`}
      data-copied={copied}
      aria-label={copied ? 'Copied' : 'Copy code'}
      onClick={copy}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      {withLabel ? <span className={styles.copyLabel} aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
        : <span className={styles.srOnly} aria-live="polite">{copied ? 'Copied' : ''}</span>}
    </button>
  );
}
