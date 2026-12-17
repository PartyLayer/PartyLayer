// The SDK's published CommonJS entry, read from the npm tarball through
// Studio's own /npm route (same origin, so it works on localhost too), with
// its subpath imports resolved for Sandpack (scenarios/sandbox.ts).
import { PACKAGE_VERSIONS } from '../scenarios/versions';
import { resolveSdkImports } from '../scenarios/sandbox';

const ENTRY = 'package/dist/index.js';

/** Reads one file out of an uncompressed tar archive (ustar: 512-byte blocks). */
function readTarFile(tar: Uint8Array, wanted: string): string | null {
  const decoder = new TextDecoder();
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    const name = decoder.decode(header.subarray(0, 100)).replace(/\0.*$/s, '');
    if (!name) return null;
    const prefix = decoder.decode(header.subarray(345, 500)).replace(/\0.*$/s, '');
    const size = parseInt(decoder.decode(header.subarray(124, 136)).replace(/\0.*$/s, '').trim() || '0', 8);
    const full = prefix ? `${prefix}/${name}` : name;
    const start = offset + 512;
    if (full === wanted) return decoder.decode(tar.subarray(start, start + size));
    offset = start + Math.ceil(size / 512) * 512;
  }
  return null;
}

let pending: Promise<string | null> | null = null;

/** The rewritten entry, or null when it cannot be read (the sandbox then runs without it). */
export function loadSdkEntry(): Promise<string | null> {
  if (pending) return pending;
  pending = (async () => {
    try {
      const version = PACKAGE_VERSIONS['@partylayer/sdk'];
      if (typeof DecompressionStream === 'undefined' || !version) return null;
      const response = await fetch(`/npm/@partylayer/sdk/-/sdk-${version}.tgz`);
      if (!response.ok || !response.body) return null;
      const tar = new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      const source = readTarFile(tar, ENTRY);
      return source ? resolveSdkImports(source) : null;
    } catch {
      return null;
    }
  })();
  return pending;
}
