import { LCH, Lab, oklabToOklch, oklchToOklab } from './convert';
import { maxChroma, relativeChroma, toGamut } from './gamut';

function mix(from: LCH, to: Lab, t: number): LCH {
  const a = oklchToOklab(from);
  const m: Lab = { l: a.l + (to.l - a.l) * t, a: a.a + (to.a - a.a) * t, b: a.b + (to.b - a.b) * t };
  const out = oklabToOklch(m);
  // keep the original hue once chroma gets tiny, so swatches don't jump hue
  return toGamut({ ...out, h: out.c < 1e-4 ? from.h : out.h });
}

/** Base first, then mixing toward white in OKLab. `steps` colors in all. */
export function tints(base: LCH, steps = 11): LCH[] {
  return Array.from({ length: steps }, (_, i) => mix(base, { l: 1, a: 0, b: 0 }, (i / (steps - 1)) * 0.95));
}

/** Base first, then mixing toward black in OKLab. */
export function shades(base: LCH, steps = 11): LCH[] {
  return Array.from({ length: steps }, (_, i) => mix(base, { l: 0, a: 0, b: 0 }, (i / (steps - 1)) * 0.95));
}

/** Base first, then chroma reduced toward gray at the same lightness. */
export function tones(base: LCH, steps = 11): LCH[] {
  return Array.from({ length: steps }, (_, i) => toGamut({ ...base, c: base.c * (1 - i / (steps - 1)) }));
}

export const SCALE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
export const SCALE_L = [0.97, 0.94, 0.89, 0.83, 0.75, 0.66, 0.57, 0.48, 0.39, 0.29, 0.18];

export interface ScaleResult {
  colors: LCH[];
  /** Index of the step the base snapped to. */
  baseIndex: number;
}

/**
 * 11-step 50..950 scale. Lightness follows fixed targets; chroma follows a bell
 * curve peaking around 500..600, scaled by the base's relative chroma. The base
 * replaces its nearest step exactly.
 */
export function scale(base: LCH): ScaleResult {
  const rel = relativeChroma(base);
  let baseIndex = 0;
  SCALE_L.forEach((l, i) => {
    if (Math.abs(l - base.l) < Math.abs(SCALE_L[baseIndex] - base.l)) baseIndex = i;
  });
  const colors = SCALE_L.map((l, i) => {
    if (i === baseIndex) return toGamut(base);
    const bell = Math.max(0.15, 1 - Math.pow((i - 5.5) / 6, 2));
    return toGamut({ l, c: rel * bell * maxChroma(l, base.h), h: base.h });
  });
  return { colors, baseIndex };
}
