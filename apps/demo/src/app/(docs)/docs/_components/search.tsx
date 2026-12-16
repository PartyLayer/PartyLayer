'use client';

/**
 * ⌘K search over every docs page, run in the browser with Orama.
 *
 * The index is built from the page content at build time (/api/docs-search,
 * a static JSON file), so there is no keyword list to maintain. Orama and the
 * index are fetched the first time the dialog opens: a reader who never
 * searches downloads neither.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from '../docs.module.css';
import { SearchIcon } from './icons';
import type { SearchRecord } from '@/src/lib/docs/search-records';

const OPEN_EVENT = 'partylayer:docs-search';

export function openSearch(query = '') {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: query }));
}

type Engine = { search: (term: string) => Promise<SearchRecord[]> };
let enginePromise: Promise<Engine> | null = null;

function loadEngine(): Promise<Engine> {
  enginePromise ??= (async () => {
    const [{ create, insertMultiple, search }, records] = await Promise.all([
      import('@orama/orama'),
      fetch('/api/docs-search').then((r) => r.json() as Promise<SearchRecord[]>),
    ]);
    const db = create({
      schema: { title: 'string', content: 'string', pageTitle: 'string', section: 'string' } as const,
    });
    await insertMultiple(db, records.map((r, i) => ({ ...r, id: String(i) })));
    return {
      async search(term: string) {
        const res = await search(db, {
          term,
          properties: ['title', 'content', 'pageTitle', 'section'],
          boost: { title: 3, pageTitle: 2, section: 1.5 },
          tolerance: 1,
          limit: 24,
        });
        return res.hits.map((h) => h.document as unknown as SearchRecord);
      },
    };
  })().catch((error) => {
    enginePromise = null;
    throw error;
  });
  return enginePromise;
}

function isMac() {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

export function SearchTrigger({ variant = 'header', label = 'Search documentation' }: { variant?: 'header' | 'inline' | 'hero'; label?: string }) {
  const [mod, setMod] = useState('Ctrl K');
  useEffect(() => { if (isMac()) setMod('⌘K'); }, []);
  return (
    <button
      type="button"
      className={`${styles.searchButton}${variant === 'inline' ? ` ${styles.notFoundSearch}` : variant === 'hero' ? ` ${styles.searchHero}` : ''}`}
      onClick={() => openSearch()}
      aria-keyshortcuts="Meta+K Control+K"
    >
      <SearchIcon />
      <span className={styles.searchLabel}>{label}</span>
      <kbd className={styles.kbd} aria-hidden="true">{mod}</kbd>
    </button>
  );
}

function highlight(text: string, term: string) {
  const words = term.trim().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return text;
  const parts = text.split(new RegExp(`(${words.join('|')})`, 'ig'));
  return parts.map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

/** The snippet of a long record that contains the first matching word. */
function excerpt(text: string, term: string) {
  const first = term.trim().split(/\s+/)[0]?.toLowerCase();
  const at = first ? text.toLowerCase().indexOf(first) : -1;
  if (at < 60) return text;
  return `…${text.slice(at - 40)}`;
}

export function SearchDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchRecord[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [active, setActive] = useState(0);

  const open = useCallback((initial = '') => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    setQuery(initial);
    setActive(0);
    dialog.showModal();
    inputRef.current?.focus();
    if (status === 'idle' || status === 'error') {
      setStatus('loading');
      loadEngine().then(() => setStatus('ready'), () => setStatus('error'));
    }
  }, [status]);

  useEffect(() => {
    const onOpen = (e: Event) => open((e as CustomEvent<string>).detail ?? '');
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (dialogRef.current?.open) dialogRef.current.close();
        else open();
      } else if (e.key === '/' && !typing) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (status !== 'ready' || !query.trim()) { setResults([]); return; }
    let live = true;
    loadEngine().then((engine) => engine.search(query)).then((hits) => {
      if (live) { setResults(hits); setActive(0); }
    });
    return () => { live = false; };
  }, [query, status]);

  // Results in page order, grouped under their page.
  const groups = useMemo(() => {
    const map = new Map<string, SearchRecord[]>();
    for (const r of results) {
      const list = map.get(r.pageTitle) ?? [];
      if (list.length < 4) list.push(r);
      map.set(r.pageTitle, list);
    }
    return [...map];
  }, [results]);
  const flat = groups.flatMap(([, list]) => list);

  const go = (record: SearchRecord | undefined, newTab = false) => {
    if (!record) return;
    if (newTab) { window.open(record.url, '_blank', 'noopener'); return; }
    dialogRef.current?.close();
    router.push(record.url);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, flat.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(flat[active], e.metaKey || e.ctrlKey); }
    // A search field clears itself on Escape; here Escape always closes.
    else if (e.key === 'Escape') { e.preventDefault(); dialogRef.current?.close(); }
  };

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  let index = -1;
  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-label="Search documentation"
      onClick={(e) => { if (e.target === dialogRef.current) dialogRef.current?.close(); }}
    >
      <div className={styles.searchField}>
        <SearchIcon />
        <input
          ref={inputRef}
          className={styles.searchInput}
          type="search"
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-controls={listId}
          aria-activedescendant={flat.length ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          placeholder="Search documentation"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          autoComplete="off"
          spellCheck={false}
        />
        <kbd className={styles.kbd}>Esc</kbd>
      </div>
      <ul id={listId} role="listbox" aria-label="Results" className={styles.results}>
        {groups.map(([page, list]) => (
          <li key={page} role="presentation">
            <div className={styles.resultGroup} role="presentation">{page}</div>
            <ul role="presentation" style={{ listStyle: 'none' }}>
              {list.map((r) => {
                index += 1;
                const i = index;
                return (
                  <li key={`${r.url}-${i}`} role="presentation">
                    <a
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      className={styles.result}
                      href={r.url}
                      tabIndex={-1}
                      onMouseMove={() => setActive(i)}
                      onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(r); } }}
                    >
                      <span className={styles.resultKind}>{r.kind === 'page' ? 'Page' : r.section || r.pageTitle}</span>
                      <span className={styles.resultText}>{highlight(r.kind === 'text' ? excerpt(r.content, query) : r.title, query)}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      {query.trim() && status === 'ready' && flat.length === 0 && <p className={styles.empty}>No results for “{query}”.</p>}
      {status === 'loading' && <p className={styles.empty}>Loading the search index…</p>}
      {status === 'error' && <p className={styles.empty}>Search could not load. Check your connection and try again.</p>}
      {!query.trim() && status === 'ready' && <p className={styles.empty}>Search every page, heading and paragraph of the docs.</p>}
      <div className={styles.legend} aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd>Move</span>
        <span><kbd>↵</kbd>Open</span>
        <span><kbd>⌘</kbd><kbd>↵</kbd>New tab</span>
        <span><kbd>Esc</kbd>Close</span>
      </div>
    </dialog>
  );
}
