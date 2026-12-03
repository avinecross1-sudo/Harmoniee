// Outputs for Photoshop actions (M3): the swatch group, the palette card drawn
// on the canvas, and the CMYK print check. Pure functions; the panel turns
// them into Photoshop calls.
import { Lab, RGB, deltaEOK, rgbToOklab } from './convert';
import { lchToDisplayRgb } from './gamut';
import { RULES } from './harmony';
import { colorName } from './palette-export';
import { Role, Scheme } from './scheme';

// ---- Swatch group ----------------------------------------------------------------

const ruleLabel = (scheme: Scheme) => RULES.find((r) => r.id === scheme.rule)?.label ?? scheme.rule;
const shareText = (r: Role) => (r.share ? ` ${Math.round(r.share * 100)}%` : '');

/** Group name, e.g. "Harmoniee · Split complementary · light ochre". */
export function swatchGroupName(scheme: Scheme): string {
  const dominant = scheme.roles.find((r) => r.id === 'dominant') ?? scheme.roles[0];
  return `Harmoniee · ${ruleLabel(scheme)} · ${colorName(dominant.lch)}`;
}

/** Swatch names inside the group, e.g. "Dominant 60% #C2B15B". */
export function swatchList(scheme: Scheme): { name: string; rgb: RGB }[] {
  return scheme.roles.map((r) => ({ name: `${r.label}${shareText(r)} ${r.hex}`, rgb: r.rgb }));
}

/** A name that is safe as a file name on Windows and macOS. */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
  return (cleaned || 'Harmoniee').slice(0, 100);
}

/**
 * Photoshop .aco swatch file (version 1 followed by version 2 with names).
 * Photoshop 2020 and later import a .aco as a swatch group named after the file;
 * older versions and other programs read it as a flat list.
 */
export function encodeAco(list: { name: string; rgb: RGB }[]): Uint8Array {
  const words: number[] = [];
  const u16 = (v: number) => words.push(v & 0xffff);
  const color = ({ r, g, b }: RGB) => {
    u16(0); // RGB color space
    [r, g, b].forEach((v) => u16(Math.round(Math.min(255, Math.max(0, v))) * 257));
    u16(0);
  };
  u16(1); u16(list.length);
  list.forEach((s) => color(s.rgb));
  u16(2); u16(list.length);
  for (const s of list) {
    color(s.rgb);
    const name = s.name.slice(0, 200);
    // UTF-16BE, length counts the terminating zero, written as 32 bits.
    u16(0); u16(name.length + 1);
    for (let i = 0; i < name.length; i++) u16(name.charCodeAt(i));
    u16(0);
  }
  const bytes = new Uint8Array(words.length * 2);
  words.forEach((w, i) => { bytes[i * 2] = w >> 8; bytes[i * 2 + 1] = w & 0xff; });
  return bytes;
}

/** Reads a .aco back (version 2 if present). Used by tests and future import. */
export function decodeAco(bytes: Uint8Array): { name: string; rgb: RGB }[] {
  let p = 0;
  const u16 = () => { const v = (bytes[p] << 8) | bytes[p + 1]; p += 2; return v; };
  const readSection = (withNames: boolean) => {
    const version = u16(), count = u16();
    const out: { name: string; rgb: RGB }[] = [];
    for (let i = 0; i < count; i++) {
      const space = u16();
      const w = u16(), x = u16(), y = u16(); u16();
      let name = '';
      if (withNames) {
        const len = (u16() << 16) | u16();
        for (let k = 0; k < len; k++) { const c = u16(); if (c) name += String.fromCharCode(c); }
      }
      if (space === 0) out.push({ name, rgb: { r: Math.round(w / 257), g: Math.round(x / 257), b: Math.round(y / 257) } });
    }
    return { version, out };
  };
  const v1 = readSection(false);
  if (p >= bytes.length) return v1.out;
  return readSection(true).out;
}

// ---- Palette card ------------------------------------------------------------------

export type CardStyle = 'strip' | 'grid' | 'bars';

export const CARD_STYLES: { id: CardStyle; label: string; hint: string }[] = [
  { id: 'strip', label: 'Strip', hint: 'Five equal swatches in a row, labeled underneath' },
  { id: 'grid', label: 'Grid', hint: 'A large dominant swatch with the other four beside it' },
  { id: 'bars', label: '60/30/10', hint: 'Bars sized by share, with a value strip under them' },
];

export interface CardRect { x: number; y: number; w: number; h: number; rgb: RGB; hex: string; role?: string }
export interface CardLabel { x: number; y: number; text: string; size: number; rgb: RGB }
export interface PaletteCard {
  /** The whole card, background included, in document pixels. */
  x: number; y: number; w: number; h: number;
  /** Background first, then role colors, in drawing order. */
  rects: CardRect[];
  /** Top-left of each line of text, with the pixel height of its letters. */
  labels: CardLabel[];
}

const CARD_BG: RGB = { r: 244, g: 242, b: 238 };
const INK: RGB = { r: 34, g: 34, b: 34 };
const WHITE: RGB = { r: 255, g: 255, b: 255 };
const hexRgb = (rgb: RGB) => '#' + [rgb.r, rgb.g, rgb.b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
/** Rough width of a label whose letters are `size` px tall. */
const textWidth = (text: string, size: number) => text.length * size * 0.7;
/** Text color that reads on a role color. */
const inkOn = (r: Role) => (r.lch.l > 0.62 ? INK : WHITE);

/**
 * Lays out a palette card for a document of docW × docH pixels: about 40% of
 * the document's width (at least 240 px where it fits), in the top-left corner
 * with a small margin. Everything is whole pixels and inside the document.
 */
export function paletteCard(scheme: Scheme, style: CardStyle, docW: number, docH: number): PaletteCard {
  const W = Math.max(1, Math.floor(docW)), H = Math.max(1, Math.floor(docH));
  const margin = Math.max(4, Math.round(Math.min(W, H) * 0.03));
  const room = (n: number) => Math.max(1, n - margin * 2);
  const aspect = style === 'grid' ? 0.72 : style === 'bars' ? 0.5 : 0.42;
  let w = Math.min(room(W), Math.max(240, Math.round(W * 0.4)));
  let h = Math.round(w * aspect);
  if (h > room(H)) { h = room(H); w = Math.min(room(W), Math.round(h / aspect)); }
  w = Math.max(1, w); h = Math.max(1, h);
  const x0 = Math.min(margin, Math.max(0, W - w)), y0 = Math.min(margin, Math.max(0, H - h));

  const pad = Math.max(2, Math.round(w * 0.04));
  const title = Math.max(6, Math.round(w * 0.035));
  const small = Math.max(5, Math.round(w * 0.026));
  const rects: CardRect[] = [{ x: x0, y: y0, w, h, rgb: CARD_BG, hex: hexRgb(CARD_BG) }];
  const labels: CardLabel[] = [{ x: x0 + pad, y: y0 + pad, text: `Harmoniee · ${ruleLabel(scheme)}`, size: title, rgb: INK }];

  // Content area under the title.
  const cx = x0 + pad, cy = y0 + pad + Math.round(title * 1.8);
  const cw = Math.max(1, w - pad * 2), ch = Math.max(1, y0 + h - pad - cy);
  const roles = scheme.roles;
  const add = (r: Role, x: number, y: number, rw: number, rh: number) =>
    rects.push({ x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(rw)), h: Math.max(1, Math.round(rh)), rgb: r.rgb, hex: r.hex, role: r.id });
  const gap = Math.max(1, Math.round(w * 0.012));

  if (style === 'strip') {
    const n = roles.length;
    const sw = (cw - gap * (n - 1)) / n;
    const sh = Math.max(1, ch - Math.round(small * 3));
    roles.forEach((r, i) => {
      const x = cx + i * (sw + gap);
      add(r, x, cy, sw, sh);
      labels.push({ x: Math.round(x), y: Math.round(cy + sh + small * 0.5), text: r.label, size: small, rgb: INK });
      labels.push({ x: Math.round(x), y: Math.round(cy + sh + small * 1.8), text: r.hex, size: small, rgb: INK });
    });
  } else if (style === 'grid') {
    // Dominant takes the left half; the other four make a 2 × 2 grid.
    const half = (cw - gap) / 2, cell = (half - gap) / 2, rowH = (ch - gap) / 2;
    const cellLabels = (r: Role, x: number, y: number) => {
      const lines = [r.label, r.hex, ...(r.share ? [`${Math.round(r.share * 100)}%`] : [])];
      lines.forEach((text, k) =>
        labels.push({ x: Math.round(x + small * 0.6), y: Math.round(y + small * (0.6 + k * 1.3)), text, size: small, rgb: inkOn(r) }));
    };
    const [first, ...rest] = roles;
    add(first, cx, cy, half, ch);
    cellLabels(first, cx, cy);
    rest.slice(0, 4).forEach((r, i) => {
      const x = cx + half + gap + (i % 2) * (cell + gap);
      const y = cy + Math.floor(i / 2) * (rowH + gap);
      add(r, x, y, cell, rowH);
      cellLabels(r, x, y);
    });
  } else {
    // 60/30/10 bar with labels under it, nuance and shadow as chips, then a value strip.
    const labelRow = Math.round(small * 3.2);
    const barH = ch * 0.5 - labelRow, chipH = ch * 0.2, valueH = Math.max(1, ch * 0.1);
    const shared = roles.filter((r) => r.share);
    const total = shared.reduce((s, r) => s + (r.share ?? 0), 0) || 1;
    let x = cx;
    shared.forEach((r, i) => {
      const rw = i === shared.length - 1 ? cx + cw - x : cw * ((r.share ?? 0) / total);
      add(r, x, cy, rw, barH);
      const text = `${r.label}${shareText(r)}`;
      // A narrow bar (the accent) puts its label on a second line, right-aligned to the card edge.
      const fits = textWidth(text, small) <= rw;
      const lx = fits ? x : Math.max(cx, cx + cw - textWidth(text, small));
      labels.push({ x: Math.round(lx), y: Math.round(cy + barH + small * (fits ? 0.5 : 1.8)), text, size: small, rgb: INK });
      x += rw;
    });
    const extras = roles.filter((r) => !r.share);
    const chipY = cy + barH + labelRow + gap * 2;
    extras.forEach((r, i) => {
      const xx = cx + i * (cw / 2);
      add(r, xx, chipY, chipH, chipH);
      labels.push({ x: Math.round(xx + chipH + gap * 2), y: Math.round(chipY + chipH / 2 - small / 2), text: `${r.label} ${r.hex}`, size: small, rgb: INK });
    });
    // Value strip: each role's lightness as gray, in bar order.
    const vy = cy + ch - valueH;
    const vw = cw / roles.length;
    roles.forEach((r, i) => {
      const rgb = lchToDisplayRgb({ l: r.lch.l, c: 0, h: 0 });
      rects.push({ x: Math.round(cx + i * vw), y: Math.round(vy), w: Math.max(1, Math.round(vw)), h: Math.max(1, Math.round(valueH)), rgb, hex: hexRgb(rgb), role: `${r.id}-value` });
    });
  }

  // Keep every rectangle inside the card (rounding can push one a pixel over).
  for (const r of rects) {
    r.x = Math.max(x0, Math.min(r.x, x0 + w - 1));
    r.y = Math.max(y0, Math.min(r.y, y0 + h - 1));
    r.w = Math.max(1, Math.min(r.w, x0 + w - r.x));
    r.h = Math.max(1, Math.min(r.h, y0 + h - r.y));
  }
  return { x: x0, y: y0, w, h, rects, labels };
}

// ---- CMYK print check --------------------------------------------------------------

/** OKLab distance from which a color counts as shifting in print (about a just-visible step × 2). */
export const PRINT_SHIFT_LIMIT = 0.04;

/**
 * Compares a color with its round trip through the document's CMYK profile
 * (Photoshop does the conversion). Returns the OKLab distance and whether it
 * is large enough to warn about.
 */
export function printShift(screen: RGB, printed: RGB): { delta: number; shifts: boolean } {
  const delta = deltaEOK(rgbToOklab(screen), rgbToOklab(printed) as Lab);
  return { delta, shifts: delta > PRINT_SHIFT_LIMIT };
}
