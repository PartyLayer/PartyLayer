/**
 * Display form of a Canton party id.
 *
 * A party id is `hint::fingerprint`. The hint is chosen by whoever created the
 * party, so it can claim any name; the fingerprint is the part that identifies
 * the party. A display form therefore never shows the hint without fingerprint
 * characters next to it.
 *
 * The fingerprint is normally a sha256 multihash: `1220` followed by 64 hex
 * characters. The `1220` prefix is the same for every party, so the short form
 * skips it and spends its head characters on bytes that tell parties apart.
 */

export interface FormatPartyIdOptions {
  /** Hint characters kept before an ellipsis. Default 14. */
  hintMax?: number;
  /** Fingerprint characters kept at the start (after a `1220` prefix). Default 4. */
  head?: number;
  /** Fingerprint characters kept at the end. Default 4. */
  tail?: number;
}

export interface FormattedPartyId {
  /** The full id, for copy actions and `title`. */
  full: string;
  /** The hint as written (empty when the id has no `::`). */
  hint: string;
  /** The hint, ellipsised at `hintMax`. */
  hintShort: string;
  /** The fingerprint as written (or the whole id when it has no `::`). */
  fingerprint: string;
  /** The fingerprint's short form, `abcd…wxyz`, without the `1220` prefix. */
  fingerprintShort: string;
  /** The last fingerprint characters, spelled out with spaces for screen readers. */
  tailSpoken: string;
  /** `hint::abcd…wxyz`, or a middle truncation for an id without `::`. */
  short: string;
  /** English screen-reader text: "alice, ID ending w x y z". */
  a11y: string;
}

const ELLIPSIS = '\u2026';
const MULTIHASH_SHA256 = '1220';

function middle(value: string, head: number, tail: number): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}${ELLIPSIS}${value.slice(-tail)}`;
}

/** Split and shorten a Canton party id for display. Pure; never throws. */
export function formatPartyId(id: string, options: FormatPartyIdOptions = {}): FormattedPartyId {
  const { hintMax = 14, head = 4, tail = 4 } = options;
  const full = String(id);
  const split = full.indexOf('::');
  if (split < 0) {
    // Not a Canton party id (a fixture or a custom identity): the established
    // middle truncation, six characters each side.
    const short = full.length <= 15 ? full : `${full.slice(0, 6)}...${full.slice(-6)}`;
    const tailSpoken = full.slice(-tail).split('').join(' ');
    return { full, hint: '', hintShort: '', fingerprint: full, fingerprintShort: short, tailSpoken, short, a11y: `ID ending ${tailSpoken}` };
  }
  const hint = full.slice(0, split);
  const fingerprint = full.slice(split + 2);
  const body = fingerprint.startsWith(MULTIHASH_SHA256) && fingerprint.length > MULTIHASH_SHA256.length + head + tail
    ? fingerprint.slice(MULTIHASH_SHA256.length)
    : fingerprint;
  const fingerprintShort = middle(body, head, tail);
  const hintShort = hint.length > hintMax ? `${hint.slice(0, hintMax)}${ELLIPSIS}` : hint;
  const tailSpoken = body.slice(-tail).split('').join(' ');
  return {
    full,
    hint,
    hintShort,
    fingerprint,
    fingerprintShort,
    tailSpoken,
    short: `${hintShort}::${fingerprintShort}`,
    a11y: hint ? `${hint}, ID ending ${tailSpoken}` : `ID ending ${tailSpoken}`,
  };
}
