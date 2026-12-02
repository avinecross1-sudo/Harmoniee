// Color conversions between sRGB, OKLab and OKLCH.
// Matrices from Björn Ottosson, "A perceptual color space for image processing"
// https://bottosson.github.io/posts/oklab/

/** sRGB with channels 0..255 (may be fractional or out of range before clamping). */
export interface RGB { r: number; g: number; b: number }
/** OKLab: L 0..1, a and b roughly -0.4..0.4. */
export interface Lab { l: number; a: number; b: number }
/** OKLCH: L 0..1, C 0..~0.37, h in degrees 0..360. */
export interface LCH { l: number; c: number; h: number }
/** HSL: h degrees, s and l 0..100. */
export interface HSL { h: number; s: number; l: number }

/** Wraps a hue into 0..360. Hues already in range come back unchanged (no rounding). */
export const normHue = (h: number): number => (h >= 0 && h < 360 ? h : ((h % 360) + 360) % 360);

const toLinear = (v: number): number => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
};
const fromLinear = (x: number): number => {
  const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return v * 255;
};

export function rgbToOklab({ r, g, b }: RGB): Lab {
  const lr = toLinear(r), lg = toLinear(g), lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** Linear-light sRGB (0..1, unclamped) from OKLab. */
export function oklabToLinear({ l: L, a, b }: Lab): [number, number, number] {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** sRGB 0..255, NOT clamped: values outside 0..255 mean out of gamut. */
export function oklabToRgb(lab: Lab): RGB {
  const [r, g, b] = oklabToLinear(lab);
  return { r: fromLinear(r), g: fromLinear(g), b: fromLinear(b) };
}

export function oklabToOklch({ l, a, b }: Lab): LCH {
  const c = Math.sqrt(a * a + b * b);
  const h = c < 1e-6 ? 0 : normHue((Math.atan2(b, a) * 180) / Math.PI);
  return { l, c, h };
}

export function oklchToOklab({ l, c, h }: LCH): Lab {
  const r = (h * Math.PI) / 180;
  return { l, a: c * Math.cos(r), b: c * Math.sin(r) };
}

export const rgbToOklch = (rgb: RGB): LCH => oklabToOklch(rgbToOklab(rgb));
export const oklchToRgb = (lch: LCH): RGB => oklabToRgb(oklchToOklab(lch));

export const clamp255 = (v: number): number => Math.min(255, Math.max(0, Math.round(v)));
export const clampRgb = ({ r, g, b }: RGB): RGB => ({ r: clamp255(r), g: clamp255(g), b: clamp255(b) });

export function rgbToHex(rgb: RGB): string {
  const { r, g, b } = clampRgb(rgb);
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Parses #RGB, #RRGGBB (with or without #). Returns null if invalid. */
export function hexToRgb(hex: string): RGB | null {
  let s = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.split('').map((ch) => ch + ch).join('');
  if (!/^[0-9a-f]{6}$/i.test(s)) return null;
  const n = parseInt(s, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHsl(rgb: RGB): HSL {
  const { r, g, b } = clampRgb(rgb);
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === R) h = ((G - B) / d) % 6;
  else if (max === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  return { h: normHue(h * 60), s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }: HSL): RGB {
  const S = s / 100, L = l / 100;
  const c = (1 - Math.abs(2 * L - 1)) * S;
  const hp = normHue(h) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = L - c / 2;
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

/** Euclidean distance in OKLab (deltaE OK). 0.02 is about one just-noticeable difference. */
export function deltaEOK(x: Lab, y: Lab): number {
  return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
}

const finite = (v: number, fallback: number): number => (Number.isFinite(v) ? v : fallback);

/**
 * Makes any OKLCH value safe to use: non-finite parts fall back to 0, L is
 * clamped to 0..1, chroma to 0 or more, and hue wraps into 0..360. Use it at
 * the edges (stored state, typed input) so NaN never reaches the math.
 */
export function normalizeLch(lch: Partial<LCH> | null | undefined): LCH {
  const l = Math.min(1, Math.max(0, finite(Number(lch?.l), 0)));
  const c = Math.max(0, finite(Number(lch?.c), 0));
  const h = normHue(finite(Number(lch?.h), 0));
  return { l, c, h };
}
