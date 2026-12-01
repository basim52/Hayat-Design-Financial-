/**
 * EAN-13 barcodes for the consignment section (فواتير التصريف).
 * Pure functions only, so they run in the browser and in node tests.
 *
 * Layout: 628 (Saudi GS1 prefix) + 100 (Hayat Design block) + 6-digit serial + check digit.
 * The serial is 100000 + seq, so seq 1 -> 6281001000013 (check digit computed).
 */

export const BARCODE_PREFIX = '628100';
export const SERIAL_BASE = 100000;
export const MAX_SEQ = 899999;

export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new Error('EAN-13 body must be 12 digits');
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = first12.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? d : d * 3;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  return ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/** Barcode for the n-th product added to the section (n starts at 1). */
export function barcodeForSeq(seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) throw new Error('Barcode sequence out of range');
  const body = BARCODE_PREFIX + String(SERIAL_BASE + seq).padStart(6, '0');
  return body + ean13CheckDigit(body);
}

export function seqFromBarcode(code: string): number | null {
  if (!isValidEan13(code) || !code.startsWith(BARCODE_PREFIX)) return null;
  const seq = Number(code.slice(6, 12)) - SERIAL_BASE;
  return seq >= 1 && seq <= MAX_SEQ ? seq : null;
}

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map(p => p.split('').map(b => (b === '1' ? '0' : '1')).join(''));
const G = R.map(p => p.split('').reverse().join(''));
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** 95 modules ('1' = bar) for a valid EAN-13 code. */
export function ean13Modules(code: string): string {
  if (!isValidEan13(code)) throw new Error('Invalid EAN-13 code');
  const digits = code.split('').map(Number);
  const parity = PARITY[digits[0]];
  let out = '101';
  for (let i = 1; i <= 6; i++) out += (parity[i - 1] === 'L' ? L : G)[digits[i]];
  out += '01010';
  for (let i = 7; i <= 12; i++) out += R[digits[i]];
  return out + '101';
}

/** Reverse of ean13Modules, used by tests to prove the bars encode the digits. */
export function decodeEan13Modules(modules: string): string | null {
  if (!/^[01]{95}$/.test(modules)) return null;
  if (modules.slice(0, 3) !== '101' || modules.slice(45, 50) !== '01010' || modules.slice(92) !== '101') return null;
  let parity = '';
  let left = '';
  for (let i = 0; i < 6; i++) {
    const chunk = modules.slice(3 + i * 7, 10 + i * 7);
    const l = L.indexOf(chunk);
    const g = G.indexOf(chunk);
    if (l >= 0) { left += l; parity += 'L'; } else if (g >= 0) { left += g; parity += 'G'; } else return null;
  }
  let right = '';
  for (let i = 0; i < 6; i++) {
    const r = R.indexOf(modules.slice(50 + i * 7, 57 + i * 7));
    if (r < 0) return null;
    right += r;
  }
  const first = PARITY.indexOf(parity);
  if (first < 0) return null;
  const code = `${first}${left}${right}`;
  return isValidEan13(code) ? code : null;
}

/** Self-contained SVG (left-to-right) with quiet zones, guard bars and the digits under the bars. */
export function ean13Svg(code: string, opts: { moduleWidth?: number; height?: number; showText?: boolean } = {}): string {
  const mw = opts.moduleWidth ?? 2;
  const h = opts.height ?? 60;
  const showText = opts.showText ?? true;
  const modules = ean13Modules(code);
  const quietL = 11;
  const quietR = 7;
  const width = (quietL + 95 + quietR) * mw;
  const textH = showText ? Math.round(mw * 9) : 0;
  const totalH = h + textH;
  const isGuard = (i: number) => i < 3 || (i >= 45 && i < 50) || i >= 92;
  let rects = '';
  let i = 0;
  while (i < 95) {
    if (modules[i] === '1') {
      let j = i;
      while (j < 95 && modules[j] === '1' && isGuard(j) === isGuard(i)) j++;
      const barH = isGuard(i) && showText ? h + textH * 0.55 : h;
      rects += `<rect x="${(quietL + i) * mw}" y="0" width="${(j - i) * mw}" height="${barH}"/>`;
      i = j;
    } else i++;
  }
  let text = '';
  if (showText) {
    const fs = mw * 8;
    const y = h + textH * 0.95;
    const t = (x: number, s: string, anchor = 'middle') =>
      `<text x="${x}" y="${y}" font-size="${fs}" text-anchor="${anchor}" font-family="monospace">${s}</text>`;
    text = t((quietL - 1.5) * mw, code[0], 'end') + t((quietL + 3 + 21) * mw, code.slice(1, 7)) + t((quietL + 50 + 21) * mw, code.slice(7));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalH}" viewBox="0 0 ${width} ${totalH}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}${text}</g></svg>`;
}

export function ean13DataUrl(code: string, opts?: Parameters<typeof ean13Svg>[1]): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ean13Svg(code, opts));
}

/* ------------------------- Imported (legacy) barcodes -------------------------
 * Products imported from older invoices keep their printed barcode even when it is not a valid
 * EAN-13 (wrong check digit). Those are drawn as CODE128, which encodes any digits as-is.
 */

/** First 12 digits of a 13-digit code: two codes sharing it would read alike on many scanners. */
export function barcodeBody(code: string): string {
  return /^\d{13}$/.test(code) ? code.slice(0, 12) : code;
}

export type Symbology = 'ean13' | 'code128';
export const symbologyFor = (code: string): Symbology => (isValidEan13(code) ? 'ean13' : 'code128');

// Bar/space widths for CODE128 values 0..106 (106 = stop, 7 elements).
const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112').split(' ');

/** CODE128 symbol values (start, data, checksum, stop). Digits use code set C; an odd trailing digit switches to B. */
export function code128Values(text: string): number[] {
  if (!text || !/^[\x20-\x7E]+$/.test(text)) throw new Error('CODE128: printable ASCII only');
  const vals: number[] = [];
  if (/^\d+$/.test(text) && text.length >= 2) {
    vals.push(105);
    const even = text.length - (text.length % 2);
    for (let i = 0; i < even; i += 2) vals.push(Number(text.slice(i, i + 2)));
    if (even < text.length) vals.push(100, text.charCodeAt(even) - 32);
  } else {
    vals.push(104);
    for (const ch of text) vals.push(ch.charCodeAt(0) - 32);
  }
  const check = vals.reduce((s, v, i) => s + v * (i === 0 ? 1 : i), 0) % 103;
  return [...vals, check, 106];
}

/** Module string ('1' = bar) for CODE128. */
export function code128Modules(text: string): string {
  return code128Values(text).map(v => C128[v].split('').map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join('')).join('');
}

export function code128Svg(text: string, opts: { moduleWidth?: number; height?: number; showText?: boolean } = {}): string {
  const mw = opts.moduleWidth ?? 2;
  const h = opts.height ?? 60;
  const showText = opts.showText ?? true;
  const modules = code128Modules(text);
  const quiet = 10;
  const width = (quiet * 2 + modules.length) * mw;
  const textH = showText ? Math.round(mw * 9) : 0;
  let rects = '';
  for (let i = 0; i < modules.length;) {
    if (modules[i] === '1') { let j = i; while (j < modules.length && modules[j] === '1') j++; rects += `<rect x="${(quiet + i) * mw}" y="0" width="${(j - i) * mw}" height="${h}"/>`; i = j; } else i++;
  }
  const label = showText ? `<text x="${width / 2}" y="${h + textH * 0.95}" font-size="${mw * 8}" text-anchor="middle" font-family="monospace">${text.replace(/[<&>]/g, '')}</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h + textH}" viewBox="0 0 ${width} ${h + textH}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}${label}</g></svg>`;
}

/** EAN-13 when the code is a valid EAN-13, CODE128 otherwise (imported barcodes keep their digits). */
export function barcodeSvg(code: string, opts?: Parameters<typeof ean13Svg>[1]): string {
  return symbologyFor(code) === 'ean13' ? ean13Svg(code, opts) : code128Svg(code, opts);
}

export function barcodeDataUrl(code: string, opts?: Parameters<typeof ean13Svg>[1]): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(barcodeSvg(code, opts));
}

/** Next counter value whose auto barcode does not share its 12-digit body with any existing code. */
export function nextFreeSeq(from: number, existing: Iterable<string>): number {
  const bodies = new Set([...existing].map(barcodeBody));
  let seq = from;
  while (bodies.has(barcodeBody(barcodeForSeq(seq)))) seq++;
  return seq;
}
