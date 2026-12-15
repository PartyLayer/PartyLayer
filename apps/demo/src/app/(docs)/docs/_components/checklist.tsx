'use client';

/**
 * <Checklist><Check>…</Check></Checklist>: a verification list the reader can
 * tick off while testing. The ticks live only in the page (nothing is stored
 * or sent). Server HTML is a plain ordered list of labelled checkboxes.
 */
import { Children, createContext, isValidElement, useCallback, useContext, useId, useMemo, useState, type ReactNode } from 'react';
import styles from '../docs.module.css';
import { CheckIcon } from './icons';

const Ctx = createContext<{ toggle: (key: string, on: boolean) => void } | null>(null);

export function Checklist({ children }: { children: ReactNode }) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const toggle = useCallback((key: string, on: boolean) => {
    setChecked((prev) => { const next = new Set(prev); if (on) next.add(key); else next.delete(key); return next; });
  }, []);
  const value = useMemo(() => ({ toggle }), [toggle]);
  const total = Children.toArray(children).filter(isValidElement).length;
  return (
    <Ctx.Provider value={value}>
      <div className={styles.checklist}>
        <div className={styles.clHead} data-docs-chrome="">
          <span className={styles.monoLabel}>Checklist</span>
          <output aria-live="polite">{checked.size} of {total} checked</output>
        </div>
        <ol>{children}</ol>
      </div>
    </Ctx.Provider>
  );
}

export function Check({ children }: { children: ReactNode }) {
  const ctx = useContext(Ctx);
  const id = useId();
  return (
    <li>
      <input type="checkbox" id={id} onChange={(e) => ctx?.toggle(id, e.target.checked)} />
      <label htmlFor={id}>
        <span className={styles.clBox} aria-hidden="true"><CheckIcon /></span>
        <span className={styles.clText}>{children}</span>
      </label>
    </li>
  );
}
