'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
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

export function useDemoNetwork() {
  const [network, setNetwork] = useState<DemoNetwork>('devnet');
  const restoreFocus = useRef(false);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('network');
    if (isDemoNetwork(requested)) setNetwork(requested);
  }, []);

  // The demo remounts the wallet kit on a network change so the new client
  // starts with fresh wallet and session state. Preserve focus across that remount.
  const triggerRef = useCallback((trigger: HTMLButtonElement | null) => {
    if (trigger && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        if (document.activeElement === trigger) trigger.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      });
    }
  }, []);

  function onChange(next: DemoNetwork) {
    if (next === network) return;
    restoreFocus.current = true;
    setNetwork(next);
    const url = new URL(window.location.href);
    url.searchParams.set('network', next);
    window.history.replaceState(window.history.state, '', url);
  }

  return { network, networkLabel: networks[network].name, onChange, triggerRef };
}

export type DemoNetworkControl = ReturnType<typeof useDemoNetwork>;

export function DemoNetworkSelector({
  network,
  networkLabel,
  onChange,
  triggerRef,
  dark = false,
}: DemoNetworkControl & { dark?: boolean }) {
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
  const setTrigger = useCallback((button: HTMLButtonElement | null) => {
    trigger.current = button;
    triggerRef(button);
  }, [triggerRef]);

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

    // A focused trigger can shift out of view when the demo remounts.
    const anchor = button.getBoundingClientRect();
    if (anchor.top < 0 || anchor.bottom > document.documentElement.clientHeight) {
      button.scrollIntoView({ block: 'nearest', behavior: 'instant' });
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
        ref={setTrigger}
        className={styles.trigger}
        data-theme={theme}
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
