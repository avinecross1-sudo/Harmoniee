import { LCH, normHue, normalizeLch } from './convert';
import { maxChroma, relativeChroma, toGamut } from './gamut';

export type HarmonyRule =
  | 'monochrome'
  | 'analogous'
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
}

export const RULES: RuleInfo[] = [
  { id: 'monochrome', label: 'Monochrome', usesSpread: false, defaultSpread: 0 },
  { id: 'analogous', label: 'Analogous', usesSpread: true, defaultSpread: 30 },
  { id: 'complementary', label: 'Complementary', usesSpread: false, defaultSpread: 0 },
  { id: 'split', label: 'Split complementary', usesSpread: true, defaultSpread: 30 },
  { id: 'triadic', label: 'Triadic', usesSpread: false, defaultSpread: 0 },
  { id: 'tetradic', label: 'Tetradic (rectangle)', usesSpread: true, defaultSpread: 60 },
  { id: 'square', label: 'Square', usesSpread: false, defaultSpread: 0 },
];

/** Hue offsets in degrees from the base hue. The base (0) is always first. */
export function hueOffsets(rule: HarmonyRule, spread: number): number[] {
  const s = spread;
  switch (rule) {
    case 'monochrome': return [0];
    case 'analogous': return [0, -s, s];
    case 'complementary': return [0, 180];
    case 'split': return [0, 180 - s, 180 + s];
    case 'triadic': return [0, 120, 240];
    case 'tetradic': return [0, s, 180, 180 + s];
    case 'square': return [0, 90, 180, 270];
  }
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
