import { LCH, normHue, normalizeLch } from './convert';
import { maxChroma, relativeChroma, toGamut } from './gamut';

export type HarmonyRule =
  | 'monochrome'
  | 'analogous'
  | 'accented'
  | 'complementary'
  | 'split'
  | 'triadic'
  | 'tetradic'
  | 'square';

export interface RuleInfo {
  id: HarmonyRule;
  label: string;
  /** Whether the spread slider changes this rule. */
  usesSpread: boolean;
  defaultSpread: number;
  /** Spread limits in degrees (dragging a handle on the wheel stays inside them). */
  minSpread: number;
  maxSpread: number;
}

const fixed = { usesSpread: false, defaultSpread: 0, minSpread: 0, maxSpread: 0 };

export const RULES: RuleInfo[] = [
  { id: 'monochrome', label: 'Monochrome', ...fixed },
  { id: 'analogous', label: 'Analogous', usesSpread: true, defaultSpread: 30, minSpread: 5, maxSpread: 90 },
  { id: 'accented', label: 'Accented analogous', usesSpread: true, defaultSpread: 30, minSpread: 5, maxSpread: 90 },
  { id: 'complementary', label: 'Complementary', ...fixed },
  { id: 'split', label: 'Split complementary', usesSpread: true, defaultSpread: 30, minSpread: 5, maxSpread: 90 },
  { id: 'triadic', label: 'Triadic', ...fixed },
  { id: 'tetradic', label: 'Tetradic (rectangle)', usesSpread: true, defaultSpread: 60, minSpread: 5, maxSpread: 90 },
  { id: 'square', label: 'Square', ...fixed },
];

/**
 * Each hue as `a + k * spread` degrees from the base: [a, k]. The base [0, 0]
 * is always first. Accented analogous is analogous plus the complement as the
 * accent: base, -s, 180, +s.
 */
export function offsetTerms(rule: HarmonyRule): [number, number][] {
  switch (rule) {
    case 'monochrome': return [[0, 0]];
    case 'analogous': return [[0, 0], [0, -1], [0, 1]];
    case 'accented': return [[0, 0], [0, -1], [180, 0], [0, 1]];
    case 'complementary': return [[0, 0], [180, 0]];
    case 'split': return [[0, 0], [180, -1], [180, 1]];
    case 'triadic': return [[0, 0], [120, 0], [240, 0]];
    case 'tetradic': return [[0, 0], [0, 1], [180, 0], [180, 1]];
    case 'square': return [[0, 0], [90, 0], [180, 0], [270, 0]];
  }
}

/** Hue offsets in degrees from the base hue. The base (0) is always first. */
export function hueOffsets(rule: HarmonyRule, spread: number): number[] {
  // `+ 0` turns -0 into 0 for rules where k is -1 and spread is 0.
  return offsetTerms(rule).map(([a, k]) => a + k * spread + 0);
}

/**
 * Dragging a partner handle on the wheel. A handle that depends on spread
 * changes the spread (the base stays put); a handle at a fixed offset (the
 * complement, triadic and square partners) turns the whole scheme instead.
 * Returns the new base hue and spread.
 */
export function dragPartner(
  rule: HarmonyRule, baseHue: number, spread: number, index: number, pointerHue: number,
): { baseHue: number; spread: number } {
  const terms = offsetTerms(rule);
  const info = RULES.find((r) => r.id === rule);
  if (!info || index <= 0 || index >= terms.length || !Number.isFinite(pointerHue)) return { baseHue, spread };
  const [a, k] = terms[index];
  if (k === 0) return { baseHue: normHue(pointerHue - a), spread };
  // Signed angle from the handle's zero-spread position to the pointer.
  const d = k * (((pointerHue - (baseHue + a)) % 360 + 540) % 360 - 180);
  const next = Math.round(Math.min(info.maxSpread, Math.max(info.minSpread, d)));
  return { baseHue, spread: next };
}

/**
 * Harmony hues as OKLCH colors at the base's lightness, keeping the base's
 * relative chroma so partners are as vivid (relative to what their hue allows)
 * as the base, without leaving sRGB.
 */
export function harmonyColors(input: LCH, rule: HarmonyRule, spread: number): LCH[] {
  const base = toGamut(normalizeLch(input));
  const rel = relativeChroma(base);
  return hueOffsets(rule, spread).map((off, i) => {
    if (i === 0) return base;
    const h = normHue(base.h + off);
    return toGamut({ l: base.l, c: rel * maxChroma(base.l, h), h });
  });
}
