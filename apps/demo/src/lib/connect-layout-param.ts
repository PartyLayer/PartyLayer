'use client';

/**
 * The connect UI layout for the demo pages, from `?layout=wide|compact` (the
 * library default, compact, otherwise). Read after mount, so the server render
 * and the first client render agree; the layout only changes the modal and the
 * account panel, which open on interaction.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ConnectLayout } from '@partylayer/react';

export function useConnectLayoutParam(): [ConnectLayout, (layout: ConnectLayout) => void] {
  const [layout, setLayout] = useState<ConnectLayout>('compact');
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('layout');
    if (value === 'wide' || value === 'compact') setLayout(value);
  }, []);
  const choose = useCallback((next: ConnectLayout) => {
    setLayout(next);
    const url = new URL(window.location.href);
    url.searchParams.set('layout', next);
    window.history.replaceState(window.history.state, '', url);
  }, []);
  return [layout, choose];
}
