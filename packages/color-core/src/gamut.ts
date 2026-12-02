import { LCH, RGB, clampRgb, oklabToLinear, oklchToOklab, oklchToRgb } from './convert';

// A color counts as in gamut when every channel rounds into 0..255, that is,
// lies within half an 8-bit step of the sRGB cube. Text like "oklch(0.2 0.1 264)"
// for a color on the cube's edge is always a hair outside after rounding; this
// keeps such colors as they are instead of desaturating them.
// The limits are those half steps, in linear light.
const LIN_MIN = -0.5 / 255 / 12.92;
const LIN_MAX = Math.pow((255.5 / 255 + 0.055) / 1.055, 2.4);

/** True if the OKLCH color fits inside sRGB (within half an 8-bit step). */
export function inGamut(lch: LCH): boolean {
  const lin = oklabToLinear(oklchToOklab(lch));
  return lin.every((v) => v >= LIN_MIN && v <= LIN_MAX);
}

const chromaCache = new Map<number, number>();
const CACHE_LIMIT = 20000;

/**
 * Largest chroma that stays inside sRGB at this lightness and hue. Always in
 * gamut; within about 0.003 of the true edge.
 * Memoized on L (to 0.0005) and h (to 0.05 degrees) because the UI calls it
 * hundreds of times per redraw.
 */
export function maxChroma(l: number, h: number): number {
  if (l <= 0 || l >= 1) return 0;
  const key = Math.round(l * 2000) * 10000 + Math.round((((h % 360) + 360) % 360) * 20);
  const hit = chromaCache.get(key);
  // A cached value comes from a nearby L and h. Where the gamut edge is steep
  // (very dark colors) it can be slightly outside for this exact color, so
  // check it with one conversion and search again if needed.
  if (hit !== undefined && inGamut({ l, c: hit, h })) return hit;
  const value = searchMaxChroma(l, h);
  if (chromaCache.size >= CACHE_LIMIT) chromaCache.clear();
  chromaCache.set(key, value);
  return value;
}

/**
 * Binary search for an in-gamut chroma at or below `hi`. `lo` only ever moves
 * to chromas that tested in gamut, so the result is always in gamut.
 */
function searchMaxChroma(l: number, h: number, hi = 0.4): number {
  let lo = 0;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut({ l, c: mid, h })) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Brings a color into sRGB by lowering chroma at fixed L and h (binary search),
 * the same idea as the CSS Color 4 gamut-mapping method. L is clamped to 0..1.
 */
export function toGamut(lch: LCH): LCH {
  const l = Math.min(1, Math.max(0, lch.l));
  const c = Math.max(0, lch.c);
  const fixed = { l, c, h: lch.h };
  if (inGamut(fixed)) return fixed;
  const quick = { l, c: Math.min(c, maxChroma(l, lch.h)), h: lch.h };
  if (inGamut(quick)) return quick;
  // The sRGB edge is not always a single cut along chroma: near saturated blue,
  // a color can be in gamut while a slightly less saturated one is not. Search
  // below the requested chroma so the answer is always in gamut.
  return { l, c: searchMaxChroma(l, lch.h, c), h: lch.h };
}

/** OKLCH to a clamped, in-gamut 0..255 sRGB color. */
export function lchToDisplayRgb(lch: LCH): RGB {
  return clampRgb(oklchToRgb(toGamut(lch)));
}

/** Chroma as a fraction (0..1) of the max chroma available at its L and h. */
export function relativeChroma(lch: LCH): number {
  const max = maxChroma(lch.l, lch.h);
  return max <= 0 ? 0 : Math.min(1, lch.c / max);
}
