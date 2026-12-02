// Reading and writing colors as text: Hex, RGB, HSL and OKLCH.
// Accepts what artists paste from other tools: CSS functions (with commas or
// spaces), readout labels like "OKLCH 0.76 0.11 98°", or bare numbers.
import { HSL, LCH, RGB, hexToRgb, hslToRgb, normalizeLch, rgbToHex, rgbToHsl, rgbToOklch } from './convert';
import { lchToDisplayRgb, toGamut } from './gamut';

export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'oklch';

export interface ParsedColor {
  /** Which notation the text was in. */
  format: ColorFormat;
  /** The color as typed, in OKLCH. Not gamut mapped: OKLCH input can be outside sRGB. */
  lch: LCH;
  /** False when the typed OKLCH color is outside sRGB and will be mapped in. */
  inGamut: boolean;
}

const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
/** A number with an optional unit: %, deg or the degree sign. */
const PART = new RegExp(String.raw`^(${NUM})(%|deg|°)?$`, 'i');

interface Part { value: number; unit: '' | '%' | 'deg' }

function splitParts(body: string): Part[] | null {
  // Commas, slashes and whitespace all separate values ("194, 177, 91", "0.7 0.1 98").
  const tokens = body.split(/[\s,/]+/).filter(Boolean);
  const parts: Part[] = [];
  for (const t of tokens) {
    const m = PART.exec(t);
    if (!m) return null;
    const unit = m[2] ? (m[2] === '%' ? '%' : 'deg') : '';
    parts.push({ value: Number(m[1]), unit });
  }
  return parts;
}

function parseRgb(p: Part[]): RGB | null {
  if (p.length !== 3 || p.some((x) => x.unit === 'deg')) return null;
  const v = p.map((x) => (x.unit === '%' ? (x.value / 100) * 255 : x.value));
  if (v.some((x) => x < 0 || x > 255)) return null;
  return { r: v[0], g: v[1], b: v[2] };
}

function parseHsl(p: Part[]): RGB | null {
  if (p.length !== 3 || p[1].unit === 'deg' || p[2].unit === 'deg' || p[0].unit === '%') return null;
  const hsl: HSL = { h: p[0].value, s: p[1].value, l: p[2].value };
  if (hsl.s < 0 || hsl.s > 100 || hsl.l < 0 || hsl.l > 100) return null;
  return hslToRgb(hsl);
}

function parseOklch(p: Part[]): LCH | null {
  if (p.length !== 3 || p[0].unit === 'deg' || p[1].unit === 'deg' || p[2].unit === '%') return null;
  // L as 0..1, or as a percentage ("76%", or a bare 76 which can only mean percent).
  let l = p[0].value;
  if (p[0].unit === '%' || l > 1) l /= 100;
  // CSS allows chroma as a percentage of 0.4.
  const c = p[1].unit === '%' ? (p[1].value / 100) * 0.4 : p[1].value;
  if (l < 0 || l > 1 || c < 0 || c > 0.5) return null;
  return normalizeLch({ l, c, h: p[2].value });
}

const fromRgb = (format: ColorFormat, rgb: RGB | null): ParsedColor | null =>
  rgb ? { format, lch: normalizeLch(rgbToOklch(rgb)), inGamut: true } : null;

/**
 * Parses a typed color. Returns null if the text isn't a color.
 *
 * Accepted: `#C2B15B`, `C2B15B`, `#CB5`; `rgb(194, 177, 91)`, `RGB 194 177 91`,
 * `194 177 91`; `hsl(50, 46%, 56%)`, `HSL 50 46 56`; `oklch(0.76 0.11 98)`,
 * `oklch(76% 0.11 98deg)`, `OKLCH 0.76 0.11 98°`. Alpha (a 4th value) is not.
 */
export function parseColor(text: string): ParsedColor | null {
  const s = text.trim();
  if (!s) return null;

  const hex = hexToRgb(s);
  if (hex && /^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s)) return fromRgb('hex', hex);

  // "name(...)" or "NAME ..." or bare numbers.
  const m = /^(rgba?|hsla?|oklch)?\s*\(?\s*([^()]*?)\s*\)?$/i.exec(s);
  if (!m) return null;
  const name = (m[1] ?? '').toLowerCase();
  const parts = splitParts(m[2]);
  if (!parts) return null;

  if (name.startsWith('rgb') || name === '') return fromRgb('rgb', parseRgb(parts));
  if (name.startsWith('hsl')) return fromRgb('hsl', parseHsl(parts));
  const lch = parseOklch(parts);
  if (!lch) return null;
  const mapped = toGamut(lch);
  return { format: 'oklch', lch, inGamut: mapped.c >= lch.c - 1e-9 };
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

/**
 * Formats a color for display or copying. The color is gamut mapped first, so
 * every format describes the same on-screen color.
 */
export function formatColor(lch: LCH, format: ColorFormat): string {
  const mapped = toGamut(normalizeLch(lch));
  const rgb = lchToDisplayRgb(mapped);
  switch (format) {
    case 'hex':
      return rgbToHex(rgb);
    case 'rgb':
      return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
    case 'hsl': {
      const hsl = rgbToHsl(rgb);
      // One decimal where it matters, so the text maps back to the same 8-bit color.
      return `hsl(${round(hsl.h, 1) % 360}, ${round(hsl.s, 1)}%, ${round(hsl.l, 1)}%)`;
    }
    case 'oklch': {
      // Four decimals: three is not enough to land back on the same 8-bit color.
      const h = mapped.c < 1e-4 ? 0 : round(mapped.h, 2) % 360;
      return `oklch(${round(mapped.l, 4)} ${round(mapped.c, 4)} ${h})`;
    }
  }
}
