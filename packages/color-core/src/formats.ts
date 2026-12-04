// Standalone app exports (M6): palette files for programs other than Photoshop.
// .aco and .ase live in photoshop-out.ts and library.ts; this adds GIMP/Krita
// .gpl, Procreate .swatches, CSS custom properties and a plain JSON palette.
import { RGB, rgbToHex } from './convert';
import { Scheme } from './scheme';
import { encodeAco, swatchGroupName, swatchList } from './photoshop-out';

export type ExportFormat = 'aco' | 'ase' | 'gpl' | 'swatches' | 'json' | 'css' | 'png';

export const EXPORT_FORMATS: { id: ExportFormat; label: string; ext: string; hint: string }[] = [
  { id: 'aco', label: '.aco', ext: 'aco', hint: 'Photoshop swatches, any version including CS6' },
  { id: 'ase', label: '.ase', ext: 'ase', hint: 'Illustrator, InDesign, Photoshop, Affinity' },
  { id: 'gpl', label: '.gpl', ext: 'gpl', hint: 'Krita, GIMP, Inkscape, Aseprite' },
  { id: 'swatches', label: '.swatches', ext: 'swatches', hint: 'Procreate' },
  { id: 'png', label: 'PNG card', ext: 'png', hint: 'Palette card picture to drop into any program' },
  { id: 'css', label: 'CSS', ext: 'css', hint: 'CSS custom properties' },
  { id: 'json', label: 'JSON', ext: 'json', hint: 'Colors with roles, names and OKLCH values' },
];

/** GIMP palette, read by Krita, GIMP, Inkscape, Aseprite and MyPaint. */
export function encodeGpl(name: string, list: { name: string; rgb: RGB }[]): string {
  const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
  const lines = ['GIMP Palette', `Name: ${clean(name)}`, 'Columns: 5', '#'];
  for (const { name: n, rgb } of list) {
    const v = [rgb.r, rgb.g, rgb.b].map((x) => String(Math.round(x)).padStart(3, ' '));
    lines.push(`${v.join(' ')}\t${clean(n)}`);
  }
  return lines.join('\n') + '\n';
}

/** Reads a .gpl back (used by tests and import). Bad lines are skipped. */
export function decodeGpl(text: string): { name: string; colors: { name: string; rgb: RGB }[] } {
  const lines = text.split(/\r?\n/);
  if (!/^GIMP Palette/.test(lines[0] ?? '')) return { name: '', colors: [] };
  let name = '';
  const colors: { name: string; rgb: RGB }[] = [];
  for (const line of lines.slice(1)) {
    const m = /^Name:\s*(.*)$/.exec(line);
    if (m) { name = m[1].trim(); continue; }
    const c = /^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*(.*)$/.exec(line);
    if (c) colors.push({ rgb: { r: +c[1], g: +c[2], b: +c[3] }, name: c[4].trim() });
  }
  return { name, colors };
}

// ---- Procreate .swatches: a zip holding Swatches.json ----------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

/** A zip archive with stored (uncompressed) entries. Enough for small palette files. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  // 1980-01-01 00:00 in DOS format, so the output is the same on every run.
  const time = 0, date = (0 << 9) | (1 << 5) | 1;
  for (const f of files) {
    const name = utf8(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, time, true);
    cen.setUint16(14, date, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, f.data.length, true);
    cen.setUint32(24, f.data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cenSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

/** Reads the entries of a stored zip (what zipStore writes). */
export function unzipStore(data: Uint8Array): { name: string; data: Uint8Array }[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: { name: string; data: Uint8Array }[] = [];
  let o = 0;
  while (o + 30 <= data.length && view.getUint32(o, true) === 0x04034b50) {
    const size = view.getUint32(o + 18, true);
    const nameLen = view.getUint16(o + 26, true), extra = view.getUint16(o + 28, true);
    const name = new TextDecoder().decode(data.subarray(o + 30, o + 30 + nameLen));
    const start = o + 30 + nameLen + extra;
    out.push({ name, data: data.subarray(start, start + size) });
    o = start + size;
  }
  return out;
}

/** RGB to hue, saturation, brightness, each 0..1 (what Procreate stores). */
export function rgbToHsb({ r, g, b }: RGB): { h: number; s: number; v: number } {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h /= 6;
    if (h < 0) h += 1;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

/** Procreate palette: a zip with Swatches.json (one palette, up to 30 colors). */
export function encodeProcreate(name: string, list: { name: string; rgb: RGB }[]): Uint8Array {
  const swatches = list.slice(0, 30).map(({ rgb }) => {
    const { h, s, v } = rgbToHsb(rgb);
    return { hue: h, saturation: s, brightness: v, alpha: 1, colorSpace: 0 };
  });
  const json = JSON.stringify([{ name, swatches }]);
  return zipStore([{ name: 'Swatches.json', data: utf8(json) }]);
}

// ---- CSS and JSON ----------------------------------------------------------------------

/** The roles as CSS custom properties, with OKLCH values as a comment. */
export function paletteCss(scheme: Scheme): string {
  const lines = [`/* ${swatchGroupName(scheme)} */`, ':root {'];
  for (const r of scheme.roles) {
    const { l, c, h } = r.lch;
    lines.push(`  --harmoniee-${r.id}: ${r.hex}; /* oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)}) */`);
  }
  lines.push('}');
  return lines.join('\n') + '\n';
}

/** Bytes (or text) of the current scheme in one export format. PNG is drawn by the app. */
export function exportScheme(scheme: Scheme, format: Exclude<ExportFormat, 'png' | 'ase' | 'json'>): Uint8Array | string {
  const name = swatchGroupName(scheme);
  const list = swatchList(scheme);
  switch (format) {
    case 'gpl': return encodeGpl(name, list);
    case 'swatches': return encodeProcreate(name, list);
    case 'css': return paletteCss(scheme);
    case 'aco': return encodeAco(list);
  }
}

/** Hex of each role, e.g. for the clipboard. */
export const schemeHexList = (scheme: Scheme): string[] => scheme.roles.map((r) => rgbToHex(r.rgb));
