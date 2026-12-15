'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import styles from './DemoNetworkSelector.module.css';

const networks = {
  devnet: { name: 'Devnet', description: 'Build and experiment' },
  testnet: { name: 'Testnet', description: 'Validate before release' },
  mainnet: { name: 'Mainnet', description: 'Production network' },
} as const;

export type DemoNetwork = keyof typeof networks;
const networkOrder: DemoNetwork[] = ['devnet', 'testnet', 'mainnet'];

function isDemoNetwork(value: string | null): value is DemoNetwork {
  return value !== null && Object.hasOwn(networks, value);
}

// Restores the reader's place after the reload a network change performs.
const switchMarker = 'partylayer-demo:network-switch';

export function useDemoNetwork() {
  const [network, setNetwork] = useState<DemoNetwork>('devnet');

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('network');
    if (isDemoNetwork(requested)) setNetwork(requested);
  }, []);

  // A network change loads the page again instead of swapping the client in
  // place: some wallet SDKs (Loop) bind to one Canton network per page, so an
  // in-page switch would leave them unusable until a reload anyway.
  function onChange(next: DemoNetwork) {
    if (next === network) return;
    const url = new URL(window.location.href);
    url.searchParams.set('network', next);
    window.location.assign(url.toString());
  }

  return { network, networkLabel: networks[network].name, onChange };
}

export type DemoNetworkControl = ReturnType<typeof useDemoNetwork>;

export function DemoNetworkSelector({
  network,
  networkLabel,
  onChange,
  dark = false,
  variant = 'field',
}: DemoNetworkControl & {
  dark?: boolean;
  /** 'field' (default): a labelled form control. 'pill': a compact header
   *  control that shows the network name only; the label stays for screen
   *  readers, so the accessible name and description do not change. */
  variant?: 'field' | 'pill';
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const valueId = `${id}-value`;
  const listId = `${id}-list`;
  const trigger = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null;
  const theme = dark ? 'dark' : 'light';
  const selected = networkOrder.indexOf(network);

  // After a network change reloads the page, put this control back where the
  // reader left it on screen, with focus on it.
  useEffect(() => {
    let saved: { path?: unknown; top?: unknown } | null = null;
    try {
      saved = JSON.parse(window.sessionStorage.getItem(switchMarker) ?? 'null');
    } catch { return; }
    if (!saved || saved.path !== window.location.pathname) return;
    const top = saved.top;
    let frame = 0;
    const restore = () => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          const button = trigger.current;
          if (!button) return;
          // Consumed only once applied, so a development StrictMode effect
          // replay still finds it.
          try { window.sessionStorage.removeItem(switchMarker); } catch { /* ignore */ }
          if (typeof top === 'number') {
            window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: 'instant' });
          }
          button.focus({ preventScroll: true });
        });
      });
    };
    if (document.readyState === 'complete') restore();
    else window.addEventListener('load', restore, { once: true });
    return () => {
      window.removeEventListener('load', restore);
      cancelAnimationFrame(frame);
    };
  }, []);

  useLayoutEffect(() => {
    if (!open || !trigger.current || !list.current) return;
    const button = trigger.current;
    const popup = list.current;

    function place() {
      const anchor = button.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const edge = 12;
      const gap = 8;
      const below = clientHeight - anchor.bottom - edge - gap;
      const above = anchor.top - edge - gap;
      const opensUp = below < popup.scrollHeight && above > below;
      if (anchor.bottom <= 0 || anchor.top >= clientHeight) {
        setActive(null);
        return;
      }
      const available = Math.max(0, opensUp ? above : below);
      const left = Math.max(edge, Math.min(anchor.left, clientWidth - popup.offsetWidth - edge));
      const top = opensUp
        ? anchor.top - gap - Math.min(popup.scrollHeight, available)
        : anchor.bottom + gap;
      popup.style.left = `${left}px`;
      popup.style.top = `${top}px`;
      popup.style.maxHeight = `${available}px`;
    }

    function dismissOutside(event: PointerEvent) {
      const target = event.target as Node;
      if (!button.contains(target) && !popup.contains(target)) setActive(null);
    }

    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismissOutside);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismissOutside);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (active === null || !list.current) return;
    const popup = list.current;
    const option = popup.children[active] as HTMLElement;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < popup.scrollTop) popup.scrollTop = top;
    if (bottom > popup.scrollTop + popup.clientHeight) popup.scrollTop = bottom - popup.clientHeight;
  }, [active]);

  function choose(index: number) {
    trigger.current?.focus({ preventScroll: true });
    setActive(null);
    if (networkOrder[index] !== network && trigger.current) {
      try {
        window.sessionStorage.setItem(switchMarker, JSON.stringify({
          path: window.location.pathname, top: trigger.current.getBoundingClientRect().top,
        }));
      } catch { /* storage unavailable: the page still loads on the new network */ }
    }
    onChange(networkOrder[index]);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive(active === null ? selected : Math.max(0, Math.min(networkOrder.length - 1, active + step)));
        break;
      }
      case 'Home':
      case 'End':
        event.preventDefault();
        setActive(event.key === 'Home' ? 0 : networkOrder.length - 1);
        break;
      case 'Enter':
      case ' ':
        if (active === null) break;
        event.preventDefault();
        choose(active);
        break;
      case 'Escape':
        if (!open) break;
        event.preventDefault();
        event.stopPropagation();
        setActive(null);
        break;
      case 'Tab':
        setActive(null);
        break;
      default: {
        if (event.altKey || event.ctrlKey || event.metaKey || event.key.length !== 1) break;
        const firstLetter = event.key.toLowerCase();
        const match = networkOrder.findIndex((key) => key.startsWith(firstLetter));
        if (match === -1) break;
        event.preventDefault();
        setActive(match);
      }
    }
  }

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className={styles.trigger}
        data-theme={theme}
        data-variant={variant}
        role="combobox"
        aria-labelledby={labelId}
        aria-describedby={valueId}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={active === null ? undefined : `${id}-${networkOrder[active]}`}
        onKeyDown={navigate}
        onBlur={() => setActive(null)}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setActive(open ? null : selected);
        }}
      >
        <span className={styles.triggerText}>
          <span id={labelId} className={styles.label}>Canton network</span>
          <span id={valueId} className={styles.value}>{networkLabel}</span>
        </span>
        <span className={styles.chevron} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div ref={list} id={listId} role="listbox" aria-labelledby={labelId} data-theme={theme} className={styles.list}>
          {networkOrder.map((key, index) => {
            const itemId = `${id}-${key}`;
            return (
              <div
                key={key}
                id={itemId}
                role="option"
                aria-selected={key === network}
                data-active={index === active || undefined}
                className={styles.option}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
              >
                <span className={styles.optionText}>
                  <span className={styles.optionName}>{networks[key].name}</span>
                  <span className={styles.description}>{networks[key].description}</span>
                </span>
                {key === network && <span className={styles.check} aria-hidden="true" />}
              </div>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}
