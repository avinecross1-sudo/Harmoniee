import { LCH, RGB, clampRgb, oklabToLinear, oklchToOklab, oklchToRgb } from './convert';

const EPS = 1e-6;

/** True if the OKLCH color fits inside sRGB. */
export function inGamut(lch: LCH): boolean {
  const lin = oklabToLinear(oklchToOklab(lch));
  return lin.every((v) => v >= -EPS && v <= 1 + EPS);
}

/** Largest chroma that stays inside sRGB at this lightness and hue. */
export function maxChroma(l: number, h: number): number {
  if (l <= 0 || l >= 1) return 0;
  let lo = 0, hi = 0.4;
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
  return { l, c: Math.min(c, maxChroma(l, lch.h)), h: lch.h };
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
