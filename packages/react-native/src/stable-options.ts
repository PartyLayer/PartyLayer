/**
 * Structural identity for configuration props written inline in JSX (mirrors
 * the react package's helper).
 *
 * `<PartyLayerProvider sessionOptions={{ reconnect }}>` creates a new object on
 * every parent render. Keyed on object identity, that rebuilt the session store
 * each time: status flickered, reconnect timers were lost and `on()`
 * subscriptions went silent. These helpers key such props on what they contain:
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
