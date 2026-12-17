/**
 * The QR the simulator shows for phone pairing, drawn in the picker's dot
 * style. It encodes https://partylayer.xyz/kit-demo#simulated-pairing, so a
 * phone that scans the picture lands on this page, never on a wallet.
 * Generated once with the qrcode package at error correction Q, the level the
 * picker uses:
 * QRCode.create(url, { errorCorrectionLevel: 'Q' }).modules, one string per row.
 */
export const SIMULATED_PAIRING_URL = 'https://partylayer.xyz/kit-demo#simulated-pairing';

const ROWS = [
  '1111111000000101011100101011001111111',
  '1000001000110100110100100100001000001',
  '1011101011010100010111110000101011101',
  '1011101001101001000010010110101011101',
  '1011101011001011111111111111001011101',
  '1000001010101010101100101110101000001',
  '1111111010101010101010101010101111111',
  '0000000001010010010101011010000000000',
  '0100101010000100110111101111010110100',
  '0111010100110110101011011000101110000',
  '0001011110100010101111010110110111000',
  '0111100110111000010011011010010100100',
  '0000101111011011010111100001011100110',
  '1010010011000001001101110001110010110',
  '1000111111001010111000010111001111100',
  '1110110010000100000110100011011000100',
  '0000001000010010110100101000111101101',
  '0011110100010101010111000111110110100',
  '0110101000010101100111100001011010100',
  '1110010010100010111011001011100000100',
  '1011111011100100011111111001011000101',
  '0010010011101111011100010001000011110',
  '1110011011110000000011011111101000000',
  '0110100110110111010111111100111101100',
  '0000101001001100010101100101110100100',
  '1100000100000001001000010110001010100',
  '0001111000011011101111111001010010100',
  '0010110000100011011001110001101110100',
  '1111111001010010010011110000111110111',
  '0000000010000010000110010011100011000',
  '1111111000001100110111111100101011100',
  '1000001000011101001011010010100010110',
  '1011101010010110000110000000111111110',
  '1011101001110000110100101111001001010',
  '1011101001011000010101111010001100110',
  '1000001010100001101111010000011110110',
  '1111111001100110000011101001001111111',
];

/**
 * The QR as SVG markup in the picker's style: round dots, rounded eyes and a
 * clear centre for the wallet logo (the same drawing as the kit's QR view).
 */
export function simulatedPairingQrSvg(color: string): string {
  const n = ROWS.length;
  const quiet = 2;
  const finder = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const lo = Math.floor(n * 0.38);
  const hi = n - lo;
  let dots = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (ROWS[r][c] !== '1' || finder(r, c) || (r >= lo && r < hi && c >= lo && c < hi)) continue;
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
