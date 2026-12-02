import { describe, expect, it } from 'vitest';
import {
  RULES, buildScheme, contrastToDeltaL, hexToRgb, hslToRgb, hueOffsets, inGamut, maxChroma,
  oklchToRgb, relativeChroma, rgbToHex, rgbToHsl, rgbToOklch, scale, shades, tints, toGamut, tones,
  harmonyColors, hueDelta, LCH, RGB,
} from '../src';

// Deterministic PRNG so "random" tests are repeatable.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
const rand = rng(42);
const randomRgb = (): RGB => ({ r: Math.floor(rand() * 256), g: Math.floor(rand() * 256), b: Math.floor(rand() * 256) });
const randomColors = Array.from({ length: 300 }, randomRgb);

describe('conversions', () => {
  it.each([
    ['#FF0000', 0.62796, 0.25768, 29.234],
    ['#00FF00', 0.86644, 0.29483, 142.495],
    ['#0000FF', 0.45201, 0.31321, 264.052],
  ])('%s matches published OKLCH values', (hex, l, c, h) => {
    const lch = rgbToOklch(hexToRgb(hex)!);
    expect(lch.l).toBeCloseTo(l, 3);
    expect(lch.c).toBeCloseTo(c, 3);
    expect(lch.h).toBeCloseTo(h, 1);
  });

  it('white and black hit the ends of L with no chroma', () => {
    const w = rgbToOklch({ r: 255, g: 255, b: 255 });
    const k = rgbToOklch({ r: 0, g: 0, b: 0 });
    expect(w.l).toBeCloseTo(1, 4);
    expect(w.c).toBeLessThan(1e-4);
    expect(k.l).toBeCloseTo(0, 6);
  });

  it('sRGB -> OKLCH -> sRGB round trips within 1/255 per channel', () => {
    for (const c of randomColors) {
      const back = oklchToRgb(rgbToOklch(c));
      expect(Math.abs(back.r - c.r)).toBeLessThan(1);
      expect(Math.abs(back.g - c.g)).toBeLessThan(1);
      expect(Math.abs(back.b - c.b)).toBeLessThan(1);
    }
  });

  it('hex parsing and formatting', () => {
    expect(hexToRgb('#c2b15b')).toEqual({ r: 194, g: 177, b: 91 });
    expect(hexToRgb('fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(hexToRgb('nope')).toBeNull();
    expect(rgbToHex({ r: 194, g: 177, b: 91 })).toBe('#C2B15B');
    expect(rgbToHex({ r: 300, g: -4, b: 12.4 })).toBe('#FF000C');
  });

  it('HSL matches the reference readout and round trips', () => {
    const hsl = rgbToHsl({ r: 194, g: 177, b: 91 });
    expect(Math.round(hsl.h)).toBe(50);
    expect(Math.round(hsl.s)).toBe(46);
    expect(Math.round(hsl.l)).toBe(56);
    for (const c of randomColors.slice(0, 50)) {
      const back = hslToRgb(rgbToHsl(c));
      expect(Math.abs(back.r - c.r)).toBeLessThan(1);
    }
  });
});

describe('gamut', () => {
  it('maxChroma is in gamut and slightly more is not', () => {
    for (const h of [0, 30, 100, 145, 200, 265, 330]) {
      const m = maxChroma(0.6, h);
      expect(inGamut({ l: 0.6, c: m, h })).toBe(true);
      expect(inGamut({ l: 0.6, c: m + 0.01, h })).toBe(false);
    }
  });

  it('toGamut never raises chroma and always lands in gamut', () => {
    for (let i = 0; i < 300; i++) {
      const lch = { l: rand(), c: rand() * 0.4, h: rand() * 360 };
      const g = toGamut(lch);
      expect(g.c).toBeLessThanOrEqual(lch.c + 1e-9);
      expect(inGamut(g)).toBe(true);
      expect(g.l).toBe(lch.l);
      expect(g.h).toBe(lch.h);
    }
  });
});

describe('harmony rules', () => {
  it('offsets match the plan', () => {
    expect(hueOffsets('analogous', 30)).toEqual([0, -30, 30]);
    expect(hueOffsets('complementary', 0)).toEqual([0, 180]);
    expect(hueOffsets('split', 30)).toEqual([0, 150, 210]);
    expect(hueOffsets('triadic', 0)).toEqual([0, 120, 240]);
    expect(hueOffsets('tetradic', 60)).toEqual([0, 60, 180, 240]);
    expect(hueOffsets('square', 0)).toEqual([0, 90, 180, 270]);
    expect(hueOffsets('monochrome', 0)).toEqual([0]);
  });

  it('partners keep the base relative chroma and lightness', () => {
    const base = rgbToOklch(hexToRgb('#C2B15B')!);
    const rel = relativeChroma(base);
    const cols = harmonyColors(base, 'triadic', 0);
    expect(cols).toHaveLength(3);
    for (const c of cols.slice(1)) {
      expect(c.l).toBeCloseTo(base.l, 6);
      expect(relativeChroma(c)).toBeCloseTo(rel, 2);
    }
    expect(Math.abs(hueDelta(base.h, cols[1].h))).toBeCloseTo(120, 6);
  });
});

describe('scheme', () => {
  const bases = randomColors.slice(0, 60).map(rgbToOklch);

  it('every rule gives five roles, all valid and in gamut', () => {
    for (const base of bases) {
      for (const rule of RULES) {
        for (const contrast of [0, 28, 100]) {
          const s = buildScheme({ base, rule: rule.id, spread: rule.defaultSpread, contrast });
          expect(s.roles.map((r) => r.id)).toEqual(['dominant', 'secondary', 'accent', 'nuance', 'shadow']);
          for (const r of s.roles) {
            expect(Number.isNaN(r.lch.l + r.lch.c + r.lch.h)).toBe(false);
            expect(r.lch.h).toBeGreaterThanOrEqual(0);
            expect(r.lch.h).toBeLessThan(360);
            expect(inGamut(r.lch)).toBe(true);
            expect(r.hex).toMatch(/^#[0-9A-F]{6}$/);
          }
        }
      }
    }
  });

  it('is deterministic', () => {
    const opts = { base: bases[0], rule: 'tetradic' as const, spread: 60, contrast: 28 };
    expect(buildScheme(opts)).toEqual(buildScheme(opts));
  });

  it('tone contrast spreads accent lightness away from the dominant', () => {
    const base: LCH = { l: 0.6, c: 0.1, h: 250 };
    const low = buildScheme({ base, rule: 'triadic', spread: 0, contrast: 0 });
    const high = buildScheme({ base, rule: 'triadic', spread: 0, contrast: 100 });
    const gap = (s: typeof low) => Math.abs(s.roles[0].lch.l - s.roles[2].lch.l);
    expect(gap(low)).toBeLessThan(0.01);
    expect(gap(high)).toBeGreaterThan(0.3);
    expect(low.warnings).toContain('accent-low-contrast');
    expect(high.warnings).not.toContain('accent-low-contrast');
    expect(contrastToDeltaL(100)).toBeCloseTo(0.6);
    const dflt = buildScheme({ base: rgbToOklch(hexToRgb("#C2B15B")!), rule: "tetradic", spread: 60, contrast: 28 });
    expect(dflt.warnings).toEqual([]);
  });

  it('dominant is the base color and shadow is dark', () => {
    const base = rgbToOklch(hexToRgb('#2F6FD6')!);
    const s = buildScheme({ base, rule: 'split', spread: 30, contrast: 28 });
    expect(s.roles[0].hex).toBe('#2F6FD6');
    expect(s.roles[4].lch.l).toBeCloseTo(0.22, 6);
  });
});

describe('variations', () => {
  const base = rgbToOklch(hexToRgb('#C2B15B')!);

  it('tints get lighter, shades darker, tones duller', () => {
    const t = tints(base), s = shades(base), n = tones(base);
    for (let i = 1; i < t.length; i++) {
      expect(t[i].l).toBeGreaterThan(t[i - 1].l);
      expect(s[i].l).toBeLessThan(s[i - 1].l);
      expect(n[i].c).toBeLessThanOrEqual(n[i - 1].c + 1e-9);
    }
    expect(n[n.length - 1].c).toBeLessThan(1e-9);
  });

  it('scale has 11 steps, dark to light order reversed, base snapped in', () => {
    const { colors, baseIndex } = scale(base);
    expect(colors).toHaveLength(11);
    for (let i = 1; i < colors.length; i++) {
      if (i !== baseIndex && i - 1 !== baseIndex) expect(colors[i].l).toBeLessThan(colors[i - 1].l);
    }
    expect(colors[baseIndex]).toEqual(toGamut(base));
    expect(baseIndex).toBe(4); // L 0.76 snaps to the 400 step (0.75), like the reference screenshot
  });
});
