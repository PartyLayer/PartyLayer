'use client';

/**
 * The docs navigation: an icon rail of product areas and the page panel of
 * the selected area. Below 1024px both live in a drawer behind the menu
 * button.
 *
 * The rail is a vertical tablist. Arrow keys (and Home and End) move between
 * areas and show each area's pages without leaving the current page. Tab moves
 * on into the panel. Every area's links are in the server HTML; the panels of
 * areas not shown carry `hidden`. The area holding the current page keeps a
 * marker on the rail's edge while another area is being browsed.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import type { NavArea } from '@/src/lib/docs/nav';
import styles from '../docs.module.css';
import { AREA_ICONS, CloseIcon, MenuIcon } from './icons';

/* ─── Drawer state, shared by the menu button and the nav ─────────────────── */

let drawerOpen = false;
const listeners = new Set<() => void>();
function setDrawer(value: boolean) {
  drawerOpen = value;
  document.documentElement.toggleAttribute('data-docs-drawer', value);
  listeners.forEach((l) => l());
}
function useDrawer() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => drawerOpen,
    () => false,
  );
}

export function MenuButton() {
  const open = useDrawer();
  return (
    <button
      type="button"
      className={`${styles.iconButton} ${styles.menuButton}`}
      aria-label="Toggle documentation navigation"
      aria-expanded={open}
      aria-controls="docs-nav"
      onClick={() => setDrawer(!open)}
    >
      {open ? <CloseIcon /> : <MenuIcon />}
    </button>
  );
}

/* ─── Nav ─────────────────────────────────────────────────────────────────── */

function areaOfPath(areas: NavArea[], pathname: string) {
  return areas.find((a) => a.groups.some((g) => g.items.some((i) => i.url === pathname)))?.key;
}

export function DocsNav({ areas, footer }: { areas: NavArea[]; footer?: ReactNode }) {
  const pathname = usePathname();
  const open = useDrawer();
  const id = useId();
  const currentArea = areaOfPath(areas, pathname) ?? areas[0]?.key;
  const [selected, setSelected] = useState(currentArea);
  const navRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });

  // A navigation brings the panel back to the current page's area and closes the drawer.
  useEffect(() => {
    setSelected(areaOfPath(areas, pathname) ?? areas[0]?.key);
    setDrawer(false);
  }, [pathname, areas]);

  // Keep the current page in view inside the panel's own scroll.
  useEffect(() => {
    const box = scrollRef.current;
    const current = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !current || current.closest('[hidden]')) return;
    const top = current.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    if (top < box.scrollTop || top + current.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = top - box.clientHeight / 3;
    }
  }, [pathname, selected]);

  // Fade the panel's edges only where there is more to scroll.
  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    const update = () => setEdges({ top: box.scrollTop > 2, bottom: box.scrollTop + box.clientHeight < box.scrollHeight - 2 });
    update();
    box.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(box);
    return () => { box.removeEventListener('scroll', update); ro.disconnect(); };
  }, [selected]);

  // The drawer: Escape closes it and focus starts on the selected area.
  useEffect(() => {
    if (!open) return;
    navRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const onRailKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const keys = areas.map((a) => a.key);
    const at = keys.indexOf(selected ?? '');
    const next =
      e.key === 'ArrowDown' || e.key === 'ArrowRight' ? keys[(at + 1) % keys.length]
      : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? keys[(at - 1 + keys.length) % keys.length]
      : e.key === 'Home' ? keys[0]
      : e.key === 'End' ? keys[keys.length - 1]
      : undefined;
    if (!next) return;
    e.preventDefault();
    setSelected(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };

  return (
    <>
      <nav id="docs-nav" ref={navRef} className={styles.nav} data-open={open} aria-label="Documentation" data-docs-chrome="">
        <div className={styles.rail} role="tablist" aria-orientation="vertical" aria-label="Product areas">
          {areas.map((area) => {
            const Icon = AREA_ICONS[area.key as keyof typeof AREA_ICONS];
            const isSelected = area.key === selected;
            return (
              <button
                key={area.key}
                id={`${id}-tab-${area.key}`}
                type="button"
                role="tab"
                className={styles.railTab}
                aria-selected={isSelected}
                aria-controls={`${id}-panel-${area.key}`}
                data-current={area.key === currentArea || undefined}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setSelected(area.key)}
                onKeyDown={onRailKey}
              >
                <span className={styles.railIcon}>{Icon ? <Icon /> : null}</span>
                <span className={styles.railLabel}>{area.short}</span>
              </button>
            );
          })}
        </div>
        <div className={styles.panel}>
          <div ref={scrollRef} className={styles.panelScroll} data-fade-top={edges.top} data-fade-bottom={edges.bottom}>
            {areas.map((area) => (
              <section
                key={area.key}
                id={`${id}-panel-${area.key}`}
                role="tabpanel"
                aria-labelledby={`${id}-tab-${area.key}`}
                hidden={area.key !== selected}
                className={styles.panelArea}
              >
                <p className={styles.panelHead}>{area.label}</p>
                {area.groups.map((group, gi) => (
                  <div key={group.label ?? gi} className={styles.navGroup}>
                    {group.label && <p className={styles.navLabel} id={`${id}-${area.key}-g${gi}`}>{group.label}</p>}
                    <ul className={styles.navList} aria-labelledby={group.label ? `${id}-${area.key}-g${gi}` : undefined}>
                      {group.items.map((item) => (
                        <li key={item.url}>
                          <Link
                            href={item.url}
                            prefetch={false}
                            className={styles.navLink}
                            aria-current={pathname === item.url ? 'page' : undefined}
                          >
                            {item.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            ))}
          </div>
          {footer && <div className={styles.panelFoot}>{footer}</div>}
        </div>
      </nav>
      {open && <button type="button" className={styles.scrim} aria-label="Close navigation" tabIndex={-1} onClick={() => setDrawer(false)} />}
    </>
  );
}
