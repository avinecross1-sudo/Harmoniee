import { LCH, Lab, RGB, normHue, oklabToOklch, oklchToOklab, rgbToHex } from './convert';
import { lchToDisplayRgb, maxChroma, relativeChroma, toGamut } from './gamut';
import { HarmonyRule, harmonyColors } from './harmony';

export type RoleId = 'dominant' | 'secondary' | 'accent' | 'nuance' | 'shadow';

export interface Role {
  id: RoleId;
  label: string;
  /** Suggested share of the canvas, 0..1 (shadow has none). */
  share: number | null;
  hint: string;
  lch: LCH;
  rgb: RGB;
  hex: string;
}

export interface SchemeOptions {
  base: LCH;
  rule: HarmonyRule;
  /** Degrees, used by analogous, split and tetradic. */
  spread: number;
  /** 0..100, how far role lightness spreads from the base. */
  contrast: number;
  /** Nudge the shadow hue toward blue. Default true. */
  coolShadow?: boolean;
}

export interface Scheme {
  rule: HarmonyRule;
  /** Raw harmony hues at base lightness (what the wheel draws). */
  harmony: LCH[];
  roles: Role[];
  warnings: ValueWarning[];
}

export type ValueWarning = 'accent-low-contrast' | 'flat-values';

const L_MIN = 0.15, L_MAX = 0.97;
const SHADOW_L = 0.22, SHADOW_CHROMA = 0.4, SHADOW_HUE = 265, SHADOW_SHIFT = 15;

/** Lightness change for a contrast slider value: 100 gives +/-0.6. */
export const contrastToDeltaL = (contrast: number): number =>
  (Math.min(100, Math.max(0, contrast)) * 0.006);

const clampL = (l: number) => Math.min(L_MAX, Math.max(L_MIN, l));

/** Re-light a color, keeping its relative chroma (scaled by k). */
function relight(c: LCH, l: number, k = 1): LCH {
  const rel = Math.min(1, relativeChroma(c) * k);
  return toGamut({ l, c: rel * maxChroma(l, c.h), h: c.h });
}

function mixLab(x: LCH, y: LCH, t: number): LCH {
  const a = oklchToOklab(x), b = oklchToOklab(y);
  const m: Lab = { l: a.l + (b.l - a.l) * t, a: a.a + (b.a - a.a) * t, b: a.b + (b.b - a.b) * t };
  return toGamut(oklabToOklch(m));
}

/** Shortest signed angle from h1 to h2, -180..180. */
export function hueDelta(h1: number, h2: number): number {
  return ((h2 - h1 + 540) % 360) - 180;
}

function makeRole(id: RoleId, lch: LCH): Role {
  const meta = ROLE_META[id];
  const rgb = lchToDisplayRgb(lch);
  return { id, ...meta, lch, rgb, hex: rgbToHex(rgb) };
}

export const ROLE_META: Record<RoleId, { label: string; share: number | null; hint: string }> = {
  dominant: { label: 'Dominant', share: 0.6, hint: 'Sets the mood; cover most of the canvas' },
  secondary: { label: 'Secondary', share: 0.3, hint: 'Supports the dominant; keep it a bit less saturated' },
  accent: { label: 'Accent', share: 0.1, hint: 'Use sparingly where you want the eye to go' },
  nuance: { label: 'Nuance', share: null, hint: 'Bridges colors in edges and bounce light' },
  shadow: { label: 'Shadow', share: null, hint: 'Replaces black in shadows' },
};

/** Builds the five role colors for a base color, harmony rule and contrast. */
export function buildScheme(opts: SchemeOptions): Scheme {
  const { rule, spread, contrast } = opts;
  const base = toGamut(opts.base);
  const harmony = harmonyColors(base, rule, spread);
  const dL = contrastToDeltaL(contrast);

  // Accent moves toward whichever end has more room; secondary goes the other way.
  const accentDir = L_MAX - base.l >= base.l - L_MIN ? 1 : -1;
  const secL = clampL(base.l - accentDir * (dL / 2));
  const accL = clampL(base.l + accentDir * dL);

  let secondarySrc: LCH, accentSrc: LCH, nuanceSrc: LCH | null = null;
  switch (harmony.length) {
    case 1: // monochrome: secondary is a muted tone, accent the most vivid version
      secondarySrc = { ...base, c: base.c * 0.55 };
      accentSrc = { ...base, c: maxChroma(base.l, base.h) };
      break;
    case 2: // complementary: secondary is a tone of the base, accent the complement
      secondarySrc = { ...base, c: base.c * 0.6 };
      accentSrc = harmony[1];
      break;
    default:
      secondarySrc = harmony[1];
      accentSrc = harmony[2];
      nuanceSrc = harmony[3] ?? null;
  }

  const dominant = base;
  const secondary = relight(secondarySrc, secL, 0.85);
  const accent = relight(accentSrc, accL, 1.1);
  const nuance = nuanceSrc
    ? relight(nuanceSrc, clampL((base.l + secL) / 2), 0.7)
    : mixLab(dominant, accent, 0.5);

  const coolShadow = opts.coolShadow ?? true;
  const shift = coolShadow
    ? Math.sign(hueDelta(base.h, SHADOW_HUE)) * Math.min(SHADOW_SHIFT, Math.abs(hueDelta(base.h, SHADOW_HUE)))
    : 0;
  const shadow = toGamut({ l: SHADOW_L, c: base.c * SHADOW_CHROMA, h: normHue(base.h + shift) });

  const roles: Role[] = [
    makeRole('dominant', dominant),
    makeRole('secondary', secondary),
    makeRole('accent', accent),
    makeRole('nuance', nuance),
    makeRole('shadow', shadow),
  ];
  return { rule, harmony, roles, warnings: valueWarnings(roles) };
}

/** Flags value structures that will read poorly in grayscale. */
export function valueWarnings(roles: Role[]): ValueWarning[] {
  const get = (id: RoleId) => roles.find((r) => r.id === id)!.lch.l;
  const out: ValueWarning[] = [];
  if (Math.abs(get('dominant') - get('accent')) < 0.15) out.push('accent-low-contrast');
  const ls = (['dominant', 'secondary', 'accent', 'nuance'] as RoleId[]).map(get);
  if (Math.max(...ls) - Math.min(...ls) < 0.2) out.push('flat-values');
  return out;
}

export const WARNING_TEXT: Record<ValueWarning, string> = {
  'accent-low-contrast': 'Accent is close in value to the dominant, so the focal point may not pop. Raise tone contrast.',
  'flat-values': 'All roles sit in a narrow value range; the image may read flat in grayscale.',
};
