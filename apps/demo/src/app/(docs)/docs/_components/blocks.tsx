/** Server-rendered MDX blocks: Callout, Steps, Cards, headings and links. */
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import styles from '../docs.module.css';
import { InfoIcon, LinkIcon, TipIcon, WarningIcon } from './icons';

type CalloutType = 'note' | 'tip' | 'warning';
const CALLOUT = {
  note: { Icon: InfoIcon, label: 'Note' },
  tip: { Icon: TipIcon, label: 'Tip' },
  warning: { Icon: WarningIcon, label: 'Warning' },
} as const;

export function Callout({ type = 'note', title, children }: { type?: CalloutType; title?: string; children: ReactNode }) {
  const { Icon, label } = CALLOUT[type] ?? CALLOUT.note;
  return (
    <div className={styles.callout} data-type={type} role="note" aria-label={title ?? label}>
      <p className={styles.calloutTitle}><Icon />{title ?? label}</p>
      <div className={styles.calloutBody}>{children}</div>
    </div>
  );
}

export function Steps({ children }: { children: ReactNode }) {
  return <ol className={styles.steps}>{children}</ol>;
}

export function Step({ children }: { children: ReactNode }) {
  return <li className={styles.step}>{children}</li>;
}

/** A list whose items lead with a bold term, laid out as term and description rows. */
export function Pairs({ children }: { children: ReactNode }) {
  return <div className={styles.pairs}>{children}</div>;
}

export function Cards({ children }: { children: ReactNode }) {
  return <div className={styles.cards}>{children}</div>;
}

export function Card({ title, href, children }: { title: string; href: string; children?: ReactNode }) {
  return (
    <Link href={href} className={styles.card} prefetch={false}>
      <span className={styles.cardTitle}>{title}</span>
      {children && <span className={styles.cardText}>{children}</span>}
    </Link>
  );
}

/** h2/h3 with a "link to this section" control revealed on hover and focus. */
export function heading(Tag: 'h2' | 'h3' | 'h4') {
  return function Heading({ id, children, ...rest }: ComponentProps<'h2'>) {
    return (
      <Tag id={id} {...rest}>
        {children}
        {id && (
          <>
            {'⁠'}
            <a href={`#${id}`} className={styles.anchor} aria-label="Link to this section" data-docs-chrome="">
              <LinkIcon />
            </a>
          </>
        )}
      </Tag>
    );
  };
}

/** Internal links use the Next router; external ones open in a new tab, as before. */
export function DocLink({ href = '', children, className, ...rest }: ComponentProps<'a'>) {
  const cls = className ? `${styles.link} ${className}` : styles.link;
  if (/^https?:\/\//.test(href)) {
    return <a href={href} target="_blank" rel="noopener noreferrer" className={cls} {...rest}>{children}</a>;
  }
  if (href.startsWith('#')) return <a href={href} className={cls} {...rest}>{children}</a>;
  return <Link href={href} prefetch={false} className={cls} {...rest}>{children}</Link>;
}

export function Table(props: ComponentProps<'table'>) {
  // A wide table scrolls sideways inside this wrapper on narrow screens.
  // tabIndex lets a keyboard user focus and scroll it (WCAG 2.1.1, axe
  // scrollable-region-focusable), the same as code blocks.
  return <div className={styles.tableWrap} tabIndex={0}><table {...props} /></div>;
}
