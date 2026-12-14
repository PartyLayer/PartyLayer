'use client';

/**
 * @partylayer/react v2: useConnect (TanStack Query mutation).
 *
 * Wagmi-shaped: wraps the existing client connect path in `useMutation`. The
 * underlying connect logic is UNCHANGED: `mutationFn` calls
 * `client.connect(options)` (the same method the v1 context hook calls). The
 * QueryClient is supplied by the CONSUMER's `QueryClientProvider` (TanStack
 * Query is a peer dependency); `useMutation` reads it via `useQueryClient`.
 *
 * Returns the TanStack mutation result spread, plus wagmi-style aliases:
 *   - `connect`      === `mutate`      (fire-and-forget; returns void)
 *   - `connectAsync` === `mutateAsync` (returns Promise<Session>; THROWS on error)
 * A new connect, `reset()`, unmount or a client change aborts the pending wallet
 * request (its signal is combined with any `signal` you pass).
 * (Note: this differs from v1's `connect`, which returned `Promise<Session | null>`
 * and swallowed errors into `error` state. See the v1 hook on the main entrypoint
 * for backward compatibility during the migration window.)
 */
import { useCallback, useEffect, useRef } from 'react';
import { useMutation, type UseMutationOptions, type UseMutationResult } from '@tanstack/react-query';
import type { ConnectOptions, Session } from '@partylayer/sdk';
import { usePartyLayer } from './hooks';
import { partyLayerKeys } from './query-keys';
import { connectSuperseding } from './connect-supersede';

/** The mutation variables: optional connect options (e.g. a target walletId). */
export type ConnectVariables = ConnectOptions | undefined;

export interface UseConnectParameters {
  /**
   * Pass-through TanStack `useMutation` options (e.g. `onSuccess`, `onError`,
   * `retry`). `mutationFn` and `mutationKey` are managed by the hook and cannot
   * be overridden.
   * Optimistic updates: `onMutate`/`onError`/`onSettled` pass through here. See
   * docs/react-optimistic-updates.md (and the `optimisticMutationOptions` helper).
   */
  mutation?: Omit<
    UseMutationOptions<Session, Error, ConnectVariables>,
    'mutationFn' | 'mutationKey'
  >;
}

export type UseConnectReturnType = UseMutationResult<Session, Error, ConnectVariables> & {
  /** Connect a wallet (fire-and-forget). Alias of `mutate`. */
  connect: UseMutationResult<Session, Error, ConnectVariables>['mutate'];
  /** Connect a wallet and await the session (throws on error). Alias of `mutateAsync`. */
  connectAsync: UseMutationResult<Session, Error, ConnectVariables>['mutateAsync'];
};

export function useConnect(parameters: UseConnectParameters = {}): UseConnectReturnType {
  const client = usePartyLayer();
  // One wallet request at a time per hook, as in the v1 hook: a new connect,
  // reset(), unmount or a client change aborts the pending one, so a custom
  // picker never leaves an earlier wallet's QR or window waiting.
  const pendingRef = useRef<{ client: typeof client; controller: AbortController; request: Promise<Session> } | null>(null);
  const abortPending = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    pending?.controller.abort();
  }, []);
  useEffect(() => abortPending, [client, abortPending]);

  const mutation = useMutation<Session, Error, ConnectVariables>({
    ...parameters.mutation,
    mutationKey: partyLayerKeys.connect(),
    // The same client.connect the v1 hook makes, with a cancellation signal.
    mutationFn: (options) => {
      const previous = pendingRef.current;
      abortPending();
      const controller = new AbortController();
      const external = options?.signal;
      const onExternalAbort = () => controller.abort();
      if (external?.aborted) controller.abort();
      else external?.addEventListener('abort', onExternalAbort, { once: true });
      const request = connectSuperseding(
        client,
        { ...options, signal: controller.signal },
        previous?.client === client ? previous.request : undefined,
      );
      const pending = { client, controller, request };
      pendingRef.current = pending;
      return request.finally(() => {
        external?.removeEventListener('abort', onExternalAbort);
        if (pendingRef.current === pending) pendingRef.current = null;
      });
    },
  });
  const { reset: resetMutation } = mutation;
  const reset = useCallback(() => {
    abortPending();
    resetMutation();
  }, [abortPending, resetMutation]);

  return {
    ...mutation,
    reset,
    connect: mutation.mutate,
    connectAsync: mutation.mutateAsync,
  };
}
