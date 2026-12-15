'use client';

/**
 * "On this page": sticky beside the article from 1280px, a disclosure bar
 * under the header below that. One heading is current: the last one whose top
 * has passed 30% of the viewport, the way the surveyed docs read. A 2px thumb
 * slides along the rail to it; colour, not weight, marks it, so nothing
 * shifts.
 *
 * Fumadocs' own TOC hooks (fumadocs-core/toc) need React 19.2's
 * useEffectEvent, which the React bundled with Next 15.5 does not export, so
 * this small scroll-spy replaces them. The items still come from Fumadocs.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import styles from '../docs.module.css';
import { ChevronRightIcon } from './icons';

export interface TocEntry {
  title: ReactNode;
  url: string;
  depth: number;
}

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

function useActiveHeading(items: TocEntry[]): string | undefined {
  const [active, setActive] = useState<string | undefined>(items[0]?.url);
  useEffect(() => {
    if (!items.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = window.innerHeight * 0.3;
      let current = items[0].url;
      for (const item of items) {
        const el = document.getElementById(decodeURIComponent(item.url.slice(1)));
        if (el && el.getBoundingClientRect().top <= line) current = item.url;
      }
      // At the bottom of the page the last heading may never cross the line.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) current = items[items.length - 1].url;
      setActive(current);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('hashchange', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('hashchange', schedule);
    };
  }, [items]);
  return active;
}

function TocList({ items, active, withThumb }: { items: TocEntry[]; active?: string; withThumb?: boolean }) {
  const listRef = useRef<HTMLUListElement>(null);
  const [thumb, setThumb] = useState<{ top: number; height: number } | null>(null);

  useIsoLayoutEffect(() => {
    if (!withThumb) return;
    const link = listRef.current?.querySelector<HTMLElement>('[aria-current="location"]');
    if (link) setThumb({ top: link.offsetTop, height: link.offsetHeight });
  }, [active, withThumb]);

  return (
    <ul ref={listRef} className={styles.tocList}>
      {withThumb && thumb && (
        <li aria-hidden="true" className={styles.tocThumb} style={{ transform: `translateY(${thumb.top}px)`, height: thumb.height, top: 0 }} />
      )}
      {items.map((item) => (
        <li key={item.url}>
          <a
            href={item.url}
            className={styles.tocLink}
            data-depth={item.depth}
            aria-current={item.url === active ? 'location' : undefined}
          >
            {item.title}
          </a>
        </li>
      ))}
    </ul>
  );
}

export function Toc({ items, children }: { items: TocEntry[]; children?: ReactNode }) {
  const active = useActiveHeading(items);
  return (
    <aside className={styles.toc} aria-label="On this page" data-docs-chrome="">
      {children}
      {items.length > 0 && (
        <div>
          <p className={styles.tocLabel}>On this page</p>
          <TocList items={items} active={active} withThumb />
        </div>
      )}
    </aside>
  );
}

export function TocBar({ items }: { items: TocEntry[] }) {
  const active = useActiveHeading(items);
  const ref = useRef<HTMLDetailsElement>(null);
  const current = items.find((i) => i.url === active);
  if (!items.length) return null;
  return (
    <details ref={ref} className={styles.tocBar} data-docs-chrome="" onClick={(e) => { if ((e.target as HTMLElement).closest('a')) ref.current?.removeAttribute('open'); }}>
      <summary>
        <ChevronRightIcon />
        <span>On this page</span>
        {current && (
          <>
            <span className={styles.tocSep} aria-hidden="true">/</span>
            <span className={styles.tocCurrent} aria-hidden="true">{current.title}</span>
          </>
        )}
      </summary>
      <nav aria-label="On this page">
        <TocList items={items} active={active} />
      </nav>
    </details>
  );
}
