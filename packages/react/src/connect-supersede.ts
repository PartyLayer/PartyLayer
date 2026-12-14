/**
 * Superseding a pending wallet connect from a custom picker.
 *
 * Aborting the pending attempt does not release the client at once: a wallet
 * opened through the native owner stays "busy" until its aborted call settles,
 * and a connect started in the same tick is refused with "Another wallet
 * connection is still in progress" (`details.busy`). The user clicked wallet B
 * to replace wallet A, so that refusal would leave neither connected. When the
 * refusal follows an attempt this hook just aborted, wait for that attempt to
 * settle and ask once more. The first call still runs inside the click, so a
 * client that is not busy opens a popup wallet within the user gesture.
 */
import type { ConnectOptions, PartyLayerClient, Session } from '@partylayer/sdk';

/** The client's refusal of a connect while another one still holds the wallet. */
export function isBusyRefusal(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const details = (error as { details?: unknown }).details;
  return !!details && typeof details === 'object' && (details as { busy?: unknown }).busy === true;
}

export function connectSuperseding(
  client: PartyLayerClient,
  options: ConnectOptions,
  superseded: Promise<unknown> | undefined,
): Promise<Session> {
  let request: Promise<Session>;
  try {
    request = client.connect(options);
  } catch (err) {
    request = Promise.reject(err);
  }
  if (!superseded) return request;
  return request.catch(async (error: unknown) => {
    if (!isBusyRefusal(error) || options.signal?.aborted) throw error;
    await superseded.then(() => undefined, () => undefined);
    if (options.signal?.aborted) throw error;
    return client.connect(options);
  });
}
