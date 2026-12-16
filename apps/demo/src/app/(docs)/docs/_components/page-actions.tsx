'use client';

/**
 * Copy page as Markdown, and a menu to open the page in ChatGPT or Claude or
 * read its Markdown. Everything points at the page's real /docs/<slug>.md
 * URL, the same text agents get with `Accept: text/markdown`.
 */
import { useEffect, useId, useRef, useState } from 'react';
import styles from '../docs.module.css';
import { CheckIcon, ChevronDownIcon, CopyIcon, ExternalIcon, MarkdownIcon } from './icons';

export function PageActions({ markdownUrl }: { markdownUrl: string }) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const absolute = `https://partylayer.xyz${markdownUrl}`;
  const prompt = encodeURIComponent(`Read ${absolute} so I can ask questions about it.`);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); wrap.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const copy = async () => {
    try {
      const text = await fetch(markdownUrl).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.text(); });
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch { /* offline or clipboard blocked */ }
  };

  return (
    <div ref={wrap} className={styles.actions} data-docs-chrome="">
      <button type="button" className={styles.actionButton} onClick={copy} aria-live="polite">
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? 'Copied' : 'Copy page'}
      </button>
      <button
        type="button"
        className={styles.actionMore}
        aria-label="More page actions"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronDownIcon />
      </button>
      {open && (
        <ul id={menuId} role="menu" className={styles.menu} aria-label="Page actions">
          <li role="none">
            <a role="menuitem" className={styles.menuItem} href={markdownUrl} target="_blank" rel="noopener">
              <MarkdownIcon />
              <span>View as Markdown<span className={styles.menuHint}>The page as plain text for agents</span></span>
            </a>
          </li>
          <li role="none">
            <a role="menuitem" className={styles.menuItem} href={`https://chatgpt.com/?hints=search&q=${prompt}`} target="_blank" rel="noopener noreferrer">
              <ExternalIcon />
              <span>Open in ChatGPT<span className={styles.menuHint}>Ask questions about this page</span></span>
            </a>
          </li>
          <li role="none">
            <a role="menuitem" className={styles.menuItem} href={`https://claude.ai/new?q=${prompt}`} target="_blank" rel="noopener noreferrer">
              <ExternalIcon />
              <span>Open in Claude<span className={styles.menuHint}>Ask questions about this page</span></span>
            </a>
          </li>
        </ul>
      )}
    </div>
  );
}
