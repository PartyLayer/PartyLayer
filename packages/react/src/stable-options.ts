/**
 * Structural identity for configuration props written inline in JSX.
 *
 * `<PartyLayerKit walletConnect={walletConnect({ projectId })}>` creates a new object on every
 * parent render. Keyed on object identity, that rebuilt (and destroyed) the
 * client or the session store each time, aborting an open wallet approval and
 * dropping the session. These helpers key such props on what they contain:
 * plain data by value, callbacks by presence (the live object forwards each call
 * to the latest prop), and any other object (a storage adapter, a class
 * instance) by identity.
 */

const identities = new WeakMap<object, number>();
let nextIdentity = 0;

function identity(value: object): string {
  let id = identities.get(value);
  if (id === undefined) {
    id = ++nextIdentity;
    identities.set(value, id);
  }
  return `#${id}`;
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalize(value: unknown, depth: number): unknown {
  if (value === undefined) return '∅';
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  if (typeof value === 'function') return 'ƒ';
  if (depth > 8) return identity(value);
  if (Array.isArray(value)) return value.map((item) => normalize(item, depth + 1));
  if (!isPlainObject(value)) return identity(value);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    out[key] = normalize((value as Record<string, unknown>)[key], depth + 1);
  }
  return out;
}

/** A key that changes only when the options' data (or a non-plain member's identity) changes. */
export function optionsKey(value: unknown): string {
  return JSON.stringify(normalize(value, 0));
}

/**
 * A key for an adapter list: an adapter instance or factory by its wallet or
 * provider id, a class by identity. A list rebuilt inline with the same wallets
 * keeps the same key; adding, removing or reordering wallets changes it.
 */
export function adapterListKey(list: readonly unknown[] | undefined): string {
  if (!list) return '∅';
  return list.map((item) => {
    if (item && typeof item === 'object') {
      const walletId = (item as { walletId?: unknown }).walletId;
      if (walletId !== undefined) {
        // A remote wallet's saved URL is part of what it reaches (configKey).
        const configKey = (item as { configKey?: unknown }).configKey;
        return typeof configKey === 'string' ? `w:${String(walletId)}@${configKey}` : `w:${String(walletId)}`;
      }
      const providerId = (item as { providerId?: unknown }).providerId;
      if (providerId !== undefined) return `p:${String(providerId)}`;
      return identity(item);
    }
    if (typeof item === 'function') return identity(item);
    return String(item);
  }).join('|');
}

function readPath(root: unknown, path: readonly string[]): unknown {
  let current = root;
  for (const key of path) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/**
 * Copy plain options, replacing every callback with one that calls the
 * callback at the same path on the LATEST options. A store or client built
 * once from these options still reaches the handler from the current render.
 */
export function withLatestCallbacks<T>(value: T, latest: () => unknown, path: readonly string[] = []): T {
  if (typeof value === 'function') {
    return ((...args: unknown[]) => {
      const fn = readPath(latest(), path);
      return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown)(...args) : undefined;
    }) as unknown as T;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    out[key] = withLatestCallbacks((value as Record<string, unknown>)[key], latest, [...path, key]);
  }
  return out as T;
}
