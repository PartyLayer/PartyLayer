import type { Session, SignedMessage, SignMessageParams } from '@partylayer/core';
import { toSignature, TransportError } from '@partylayer/core';

/** Normalize the CIP-0103 signature response into PartyLayer's public result. */
export function normalizeSignedMessage(
  response: unknown,
  session: Session,
  params: SignMessageParams,
): SignedMessage {
  const signature = typeof response === 'string'
    ? response : (response as { signature?: unknown } | null)?.signature;
  if (typeof signature !== 'string' || signature.trim().length === 0) {
    throw new TransportError('The wallet returned an invalid message signature');
  }
  const reportedParty = response && typeof response === 'object'
    ? (response as { partyId?: unknown }).partyId : undefined;
  if (reportedParty !== undefined && reportedParty !== session.partyId) {
    throw new TransportError('The wallet account changed while signing; reconnect before retrying');
  }
  const reportedMessage = response && typeof response === 'object'
    ? (response as { message?: unknown }).message : undefined;
  // A wallet asked for a base64 message (Console's signMessageBase64) may echo
  // the encoded form: that is the same message.
  if (reportedMessage !== undefined && reportedMessage !== params.message && reportedMessage !== base64Utf8(params.message)) {
    throw new TransportError('Wallet signed an unexpected message');
  }
  return {
    signature: toSignature(signature),
    partyId: session.partyId,
    message: params.message,
    nonce: params.nonce,
    domain: params.domain,
  };
}

/** The base64 encoding of a string's UTF-8 bytes, or undefined where unavailable. */
function base64Utf8(value: string): string | undefined {
  try {
    const bytes = new TextEncoder().encode(value);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return typeof btoa === 'function' ? btoa(binary) : undefined;
  } catch {
    return undefined;
  }
}
