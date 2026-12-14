'use client';

import { useEffect, useRef, type RefObject } from 'react';

/** Current, visible controls: re-query after searches and view transitions. */
function controls(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]')
  ).filter((element) => {
    if (
      element.tabIndex < 0 ||
      element.matches(':disabled') ||
      element.closest('[hidden], [inert], [aria-hidden="true"]')
    )
      return false;
    for (
      let node: HTMLElement | null = element;
      node && node !== panel;
      node = node.parentElement
    ) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  });
}

/**
 * Keep keyboard navigation inside our panel without intercepting vendor overlays.
 *
 * On open, focus goes to `initialFocus()` when it returns an element (the
 * picker's search or first wallet), else the first control. On a later view
 * change, focus moves to the new view's heading (`[data-pl-heading]`) so a
 * screen reader announces where the user is, unless focus has already left
 * the panel for a vendor's own approval surface.
 */
export function useDialogFocus(
  ref: RefObject<HTMLElement>,
  open: boolean,
  view: string,
  onClose: () => void,
  initialFocus?: (panel: HTMLElement) => HTMLElement | null,
): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const initialRef = useRef(initialFocus);
  initialRef.current = initialFocus;
  const viewRef = useRef<string | null>(null);

  useEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (initialRef.current?.(panel) ?? controls(panel)[0] ?? panel).focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      } else if (event.key === 'Tab') {
        const items = controls(panel);
        const first = items[0];
        const last = items[items.length - 1];
        if (!first) {
          event.preventDefault();
          panel.focus();
        } else if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === panel)
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last || document.activeElement === panel)
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    panel.addEventListener('keydown', onKeyDown);
    return () => {
      panel.removeEventListener('keydown', onKeyDown);
      // A vendor may have opened its own approval surface. Do not steal its focus.
      if (
        previous?.isConnected &&
        (panel.contains(document.activeElement) || document.activeElement === document.body)
      ) {
        previous.focus();
      }
    };
  }, [open, ref]);

  useEffect(() => {
    const panel = ref.current;
    if (!open || !panel) { viewRef.current = null; return; }
    const changed = viewRef.current !== null && viewRef.current !== view;
    viewRef.current = view;
    const active = document.activeElement;
    const ours = active === document.body || active === null || panel.contains(active);
    const heading = changed && ours ? panel.querySelector<HTMLElement>('[data-pl-heading]') : null;
    if (heading) heading.focus();
    else if (active === document.body) (controls(panel)[0] ?? panel).focus();
  }, [open, view, ref]);
}
