/** Internal: the connect modal's own QR drawing (not part of the public API). */

/**
 * A QR code drawn as round dots with rounded finder eyes, and a clear centre
 * where the wallet's logo sits. Error correction 'Q' (25%) keeps it readable
 * with the centre cleared (about 5% of the modules). Marked `data-pl-qr`.
 */
export function dotQrSvg(modules: { size: number; data: ArrayLike<number | boolean> }, color: string): string {
  const n = modules.size;
  const quiet = 2;
  const finder = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const lo = Math.floor(n * 0.38);
  const hi = n - lo;
  let dots = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!modules.data[r * n + c] || finder(r, c) || (r >= lo && r < hi && c >= lo && c < hi)) continue;
      dots += `M${c + quiet + 0.08} ${r + quiet + 0.5}a.42 .42 0 1 0 .84 0a.42 .42 0 1 0-.84 0`;
    }
  }
  const eye = (x: number, y: number) =>
    `<rect x="${x + 0.5}" y="${y + 0.5}" width="6" height="6" rx="2" fill="none" stroke="${color}"/>` +
    `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="1" fill="${color}"/>`;
  const size = n + quiet * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" data-pl-qr="1" viewBox="0 0 ${size} ${size}"><path fill="${color}" d="${dots}"/>` +
    `${eye(quiet, quiet)}${eye(quiet + n - 7, quiet)}${eye(quiet, quiet + n - 7)}</svg>`;
}
