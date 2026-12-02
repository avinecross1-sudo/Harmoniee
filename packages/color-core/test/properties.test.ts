// Property tests: fast-check throws many random inputs at the color math and
// checks rules that must hold for every color, not just hand-picked ones.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  HarmonyRule, LCH, RULES, VALUE_KEYS, buildScheme, deltaEOK, formatColor, harmonyColors, hueDelta,
  hueOffsets, inGamut, maxChroma, normalizeLch, oklchToRgb, parseColor, relativeChroma, rgbToOklab,
  rgbToOklch, scale, shades, tints, toGamut, tones,
} from '../src';

const RUNS = { numRuns: 400 };

const channel = fc.integer({ min: 0, max: 255 });
const rgbArb = fc.record({ r: channel, g: channel, b: channel });
/** Any OKLCH value, including ones far outside sRGB. */
const lchArb = fc.record({
  l: fc.double({ min: 0, max: 1, noNaN: true }),
  c: fc.double({ min: 0, max: 0.5, noNaN: true }),
  h: fc.double({ min: -720, max: 720, noNaN: true }),
});
/** Garbage numbers: NaN, infinities, huge and negative values. */
const wildNum = fc.oneof(
  fc.double(),
  fc.constantFrom(NaN, Infinity, -Infinity, -0, 1e300, -1e300),
);
const wildLch = fc.record({ l: wildNum, c: wildNum, h: wildNum });
const ruleArb = fc.constantFrom(...RULES.map((r) => r.id)) as fc.Arbitrary<HarmonyRule>;
const keyArb = fc.constantFrom(...VALUE_KEYS.map((k) => k.id));

const isValidLch = (c: LCH) =>
  Number.isFinite(c.l) && Number.isFinite(c.c) && Number.isFinite(c.h) &&
  c.l >= 0 && c.l <= 1 && c.c >= 0 && c.h >= 0 && c.h < 360;

describe('conversion properties', () => {
  it('sRGB -> OKLCH -> sRGB round trips within 1/255 per channel', () => {
    fc.assert(fc.property(rgbArb, (rgb) => {
      const back = oklchToRgb(rgbToOklch(rgb));
      return Math.abs(back.r - rgb.r) < 1 && Math.abs(back.g - rgb.g) < 1 && Math.abs(back.b - rgb.b) < 1;
    }), RUNS);
  });

  it('every sRGB color converts to a valid OKLCH color that is in gamut', () => {
    fc.assert(fc.property(rgbArb, (rgb) => {
      const lch = rgbToOklch(rgb);
      return isValidLch(lch) && inGamut(lch);
    }), RUNS);
  });

  it('normalizeLch turns any input into a valid color', () => {
    fc.assert(fc.property(wildLch, (x) => isValidLch(normalizeLch(x))), RUNS);
  });
});

describe('gamut properties', () => {
  it('toGamut never raises chroma, keeps L and h, and lands in gamut', () => {
    fc.assert(fc.property(lchArb, (raw) => {
      const lch = normalizeLch(raw);
      const g = toGamut(lch);
      return g.c <= lch.c + 1e-12 && g.l === lch.l && g.h === lch.h && inGamut(g);
    }), RUNS);
  });

  it('toGamut leaves in-gamut colors alone', () => {
    fc.assert(fc.property(rgbArb, (rgb) => {
      const lch = rgbToOklch(rgb);
      const g = toGamut(lch);
      return g.c === lch.c;
    }), RUNS);
  });

  it('maxChroma is in gamut and close to the edge', () => {
    fc.assert(fc.property(
      fc.double({ min: 0.02, max: 0.98, noNaN: true }),
      fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
      (l, h) => {
        const m = maxChroma(l, h);
        return inGamut({ l, c: m, h }) && !inGamut({ l, c: m + 0.003, h });
      },
    ), RUNS);
  });

  it('relativeChroma is between 0 and 1', () => {
    fc.assert(fc.property(lchArb, (raw) => {
      const r = relativeChroma(normalizeLch(raw));
      return r >= 0 && r <= 1;
    }), RUNS);
  });
});

describe('harmony properties', () => {
  it('harmony hues sit exactly at the rule offsets from the base', () => {
    fc.assert(fc.property(rgbArb, ruleArb, fc.integer({ min: 0, max: 180 }), (rgb, rule, spread) => {
      const base = rgbToOklch(rgb);
      fc.pre(base.c > 0.02); // grays have no meaningful hue
      const cols = harmonyColors(base, rule, spread);
      const offs = hueOffsets(rule, spread);
      expect(cols).toHaveLength(offs.length);
      cols.forEach((c, i) => {
        expect(Math.abs(hueDelta(base.h + offs[i], c.h))).toBeLessThan(1e-9);
        expect(c.l).toBeCloseTo(base.l, 12);
        expect(inGamut(c)).toBe(true);
      });
    }), RUNS);
  });

  it('partners keep the base relative chroma', () => {
    fc.assert(fc.property(rgbArb, ruleArb, (rgb, rule) => {
      const base = rgbToOklch(rgb);
      fc.pre(base.l > 0.03 && base.l < 0.97);
      const rel = relativeChroma(base);
      for (const c of harmonyColors(base, rule, 30)) expect(relativeChroma(c)).toBeCloseTo(rel, 2);
    }), RUNS);
  });
});

describe('scheme properties', () => {
  const optsArb = fc.record({
    base: lchArb,
    rule: ruleArb,
    spread: fc.integer({ min: 0, max: 180 }),
    contrast: fc.integer({ min: 0, max: 100 }),
    valueKey: keyArb,
    coolShadow: fc.boolean(),
  });

  it('always gives five valid, in-gamut roles, for any base, rule and settings', () => {
    fc.assert(fc.property(optsArb, (opts) => {
      const s = buildScheme(opts);
      expect(s.roles).toHaveLength(5);
      for (const r of s.roles) {
        expect(isValidLch(r.lch)).toBe(true);
        expect(inGamut(r.lch)).toBe(true);
        expect(r.hex).toMatch(/^#[0-9A-F]{6}$/);
      }
      for (const h of s.harmony) expect(isValidLch(h)).toBe(true);
    }), RUNS);
  });

  it('never breaks on garbage input', () => {
    fc.assert(fc.property(wildLch, ruleArb, wildNum, wildNum, (base, rule, spread, contrast) => {
      const s = buildScheme({ base, rule, spread, contrast });
      return s.roles.every((r) => isValidLch(r.lch) && inGamut(r.lch));
    }), RUNS);
  });

  it('is deterministic', () => {
    fc.assert(fc.property(optsArb, (opts) => {
      expect(buildScheme(opts)).toEqual(buildScheme(opts));
    }), { numRuns: 100 });
  });

  it('roles stay inside the value preset range (shadow included)', () => {
    fc.assert(fc.property(optsArb, (opts) => {
      let [lo, hi] = VALUE_KEYS.find((k) => k.id === opts.valueKey)!.range;
      const s = buildScheme(opts);
      if (opts.valueKey === 'full') {
        // Full range keeps the base exactly as picked, even beyond the range.
        lo = Math.min(lo, s.roles[0].lch.l);
        hi = Math.max(hi, s.roles[0].lch.l);
      }
      for (const r of s.roles) {
        expect(r.lch.l).toBeGreaterThanOrEqual(lo - 1e-9);
        expect(r.lch.l).toBeLessThanOrEqual(hi + 1e-9);
      }
    }), RUNS);
  });

  it('more tone contrast never brings the accent closer in value to the dominant', () => {
    fc.assert(fc.property(optsArb, fc.integer({ min: 0, max: 100 }), (opts, other) => {
      const [a, b] = [opts.contrast, other].sort((x, y) => x - y);
      const gap = (contrast: number) => {
        const s = buildScheme({ ...opts, contrast });
        return Math.abs(s.roles[0].lch.l - s.roles[2].lch.l);
      };
      expect(gap(b)).toBeGreaterThanOrEqual(gap(a) - 1e-9);
    }), RUNS);
  });

  it('the shadow is the darkest role', () => {
    fc.assert(fc.property(optsArb, (opts) => {
      const s = buildScheme(opts);
      const shadow = s.roles[4].lch.l;
      for (const r of s.roles) expect(shadow).toBeLessThanOrEqual(r.lch.l + 1e-9);
    }), RUNS);
  });
});

describe('variation properties', () => {
  it('tints, shades, tones and scale are valid and in gamut, base first or snapped in', () => {
    fc.assert(fc.property(rgbArb, (rgb) => {
      const base = rgbToOklch(rgb);
      for (const list of [tints(base), shades(base), tones(base)]) {
        expect(list).toHaveLength(11);
        expect(deltaEOK(rgbToOklab(rgb), rgbToOklab(oklchToRgb(list[0])))).toBeLessThan(1e-6);
        for (const c of list) expect(isValidLch(c) && inGamut(c)).toBe(true);
      }
      const sc = scale(base);
      expect(sc.colors).toHaveLength(11);
      for (const c of sc.colors) expect(isValidLch(c) && inGamut(c)).toBe(true);
    }), { numRuns: 200 });
  });
});

describe('text round trips', () => {
  it('format then parse gives back the same color, in every format', () => {
    fc.assert(fc.property(rgbArb, (rgb) => {
      const lch = rgbToOklch(rgb);
      const hex = formatColor(lch, 'hex');
      for (const f of ['hex', 'rgb', 'hsl', 'oklch'] as const) {
        const parsed = parseColor(formatColor(lch, f));
        expect(parsed?.format).toBe(f);
        const back = formatColor(parsed!.lch, 'hex');
        if (f === 'hex' || f === 'rgb') expect(back).toBe(hex);
        else {
          // HSL keeps one decimal and OKLCH four: allow one 8-bit step per channel.
          const b = oklchToRgb(toGamut(parsed!.lch));
          expect(Math.abs(b.r - rgb.r)).toBeLessThanOrEqual(1);
          expect(Math.abs(b.g - rgb.g)).toBeLessThanOrEqual(1);
          expect(Math.abs(b.b - rgb.b)).toBeLessThanOrEqual(1);
        }
      }
    }), RUNS);
  });
});
