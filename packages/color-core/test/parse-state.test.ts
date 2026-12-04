import { describe, expect, it } from 'vitest';
import {
  RULES, VALUE_KEYS, buildScheme, dragPartner, harmonyColors, hueDelta, hueOffsets, withPartnerDrag, defaultState, formatColor, hexToRgb, inGamut, maxChroma, parseColor,
  relativeChroma, rgbToOklch, sanitizeState, schemeFor, withBase, withContrast, withHueChroma,
  withLightness, withRule, withSpread, withValueKey,
} from '../src';

const ref = rgbToOklch(hexToRgb('#C2B15B')!);
const hexOf = (text: string) => {
  const p = parseColor(text);
  return p ? formatColor(p.lch, 'hex') : null;
};

describe('parseColor', () => {
  it.each([
    ['#C2B15B', 'hex'], ['c2b15b', 'hex'], ['  #c2b15b  ', 'hex'],
    ['rgb(194, 177, 91)', 'rgb'], ['rgb(194 177 91)', 'rgb'], ['RGB 194 177 91', 'rgb'],
    ['194, 177, 91', 'rgb'], ['194 177 91', 'rgb'], ['rgba(194, 177, 91)', 'rgb'],
    ['hsl(50.1, 45.8%, 55.9%)', 'hsl'], ['HSL 50.1 45.8 55.9', 'hsl'], ['hsl(50.1deg 45.8% 55.9%)', 'hsl'],
  ])('%s reads as #C2B15B (%s)', (text, format) => {
    expect(parseColor(text)?.format).toBe(format);
    expect(hexOf(text)).toBe('#C2B15B');
  });

  it('reads short hex', () => {
    expect(hexOf('#fff')).toBe('#FFFFFF');
    expect(hexOf('C5B')).toBe('#CC55BB');
  });

  it('reads OKLCH as a number, a percentage, or a readout label', () => {
    const exact = formatColor(ref, 'oklch');
    expect(hexOf(exact)).toBe('#C2B15B');
    for (const text of ['oklch(0.7600 0.1100 98)', 'oklch(76% 0.11 98deg)', 'OKLCH 0.76 0.11 98°', 'oklch(76 0.11 98)']) {
      const p = parseColor(text);
      expect(p?.format).toBe('oklch');
      expect(p!.lch.l).toBeCloseTo(0.76, 6);
      expect(p!.lch.c).toBeCloseTo(0.11, 6);
      expect(p!.lch.h).toBeCloseTo(98, 6);
    }
    expect(parseColor('oklch(0.5 0.1 -30)')!.lch.h).toBeCloseTo(330, 6);
  });

  it('flags OKLCH colors outside sRGB, and they map into gamut', () => {
    const p = parseColor('oklch(0.7 0.37 145)')!;
    expect(p.inGamut).toBe(false);
    const hex = formatColor(p.lch, 'hex');
    expect(hex).toMatch(/^#[0-9A-F]{6}$/);
    expect(parseColor('oklch(0.7 0.05 145)')!.inGamut).toBe(true);
  });

  it.each([
    '', 'nope', '#12345', '#GGGGGG', 'rgb(300, 0, 0)', 'rgb(1, 2)', 'rgb(1, 2, 3, 4)', 'hsl(10, 120%, 50%)',
    'oklch(150% 0.1 20)', 'oklch(0.5 0.9 20)', 'oklch(0.5 0.1 20%)', 'rgb(1deg, 2, 3)', 'hsl(10%, 50%, 50%)', '1 2 three',
  ])('rejects %j', (text) => {
    expect(parseColor(text)).toBeNull();
  });
});

describe('formatColor', () => {
  it('writes each format', () => {
    expect(formatColor(ref, 'hex')).toBe('#C2B15B');
    expect(formatColor(ref, 'rgb')).toBe('rgb(194, 177, 91)');
    expect(formatColor(ref, 'hsl')).toBe('hsl(50.1, 45.8%, 55.9%)');
    expect(formatColor(ref, 'oklch')).toMatch(/^oklch\(0\.7\d* 0\.1\d* 9\d(\.\d+)?\)$/);
  });

  it('writes grays with hue 0', () => {
    expect(formatColor({ l: 0.5, c: 0, h: 123 }, 'oklch')).toMatch(/ 0 0\)$/);
  });

  it('describes the gamut-mapped color for out-of-gamut input', () => {
    const wild = { l: 0.7, c: 0.4, h: 145 };
    expect(hexOf(formatColor(wild, 'oklch'))).toBe(formatColor(wild, 'hex'));
  });
});

describe('value presets', () => {
  const base = { l: 0.5, c: 0.12, h: 30 };

  it('full range matches the default scheme', () => {
    const plain = buildScheme({ base, rule: 'triadic', spread: 0, contrast: 40 });
    const full = buildScheme({ base, rule: 'triadic', spread: 0, contrast: 40, valueKey: 'full' });
    expect(full).toEqual(plain);
    expect(full.valueKey).toBe('full');
  });

  it.each(VALUE_KEYS.filter((k) => k.id !== 'full'))('$label keeps every role in L $range', ({ id, range }) => {
    for (const rule of RULES) {
      const s = buildScheme({ base, rule: rule.id, spread: rule.defaultSpread, contrast: 60, valueKey: id });
      for (const r of s.roles) {
        expect(r.lch.l).toBeGreaterThanOrEqual(range[0] - 1e-9);
        expect(r.lch.l).toBeLessThanOrEqual(range[1] + 1e-9);
      }
    }
  });

  it('moves lightness but keeps the hues', () => {
    const full = buildScheme({ base, rule: 'triadic', spread: 0, contrast: 40 });
    const high = buildScheme({ base, rule: 'triadic', spread: 0, contrast: 40, valueKey: 'high' });
    for (let i = 0; i < 3; i++) expect(high.roles[i].lch.h).toBeCloseTo(full.roles[i].lch.h, 6);
    expect(high.roles[0].lch.l).toBeCloseTo(0.6, 6);
    expect(relativeChroma(high.roles[0].lch)).toBeCloseTo(relativeChroma(full.roles[0].lch), 2);
  });

  it('a base already inside the range stays exactly as picked', () => {
    const dark = rgbToOklch(hexToRgb('#3A5560')!);
    expect(dark.l).toBeLessThan(0.5);
    const s = buildScheme({ base: dark, rule: 'split', spread: 30, contrast: 28, valueKey: 'low' });
    expect(s.roles[0].lch).toEqual(dark);
  });

  it('a very dark base pulls the shadow down so it stays darkest', () => {
    const s = buildScheme({ base: { l: 0.1, c: 0.03, h: 300 }, rule: 'complementary', spread: 0, contrast: 0 });
    expect(s.roles[4].lch.l).toBeLessThanOrEqual(0.1);
  });
});

describe('panel state', () => {
  it('defaults match the reference color and tetradic rule', () => {
    const s = defaultState();
    expect(formatColor(s.base, 'hex')).toBe('#C2B15B');
    expect(s).toMatchObject({ rule: 'tetradic', spread: 60, contrast: 28, valueKey: 'full', follow: true });
  });

  it('sanitizeState repairs junk and keeps good fields', () => {
    const d = defaultState();
    expect(sanitizeState(null)).toEqual(d);
    expect(sanitizeState('x')).toEqual(d);
    expect(sanitizeState({ base: { l: 'a', c: 0, h: 0 } }).base).toEqual(d.base);
    expect(sanitizeState({ base: { l: 0.5, c: null, h: 0 } }).base).toEqual(d.base);
    const s = sanitizeState({ rule: 'nope', spread: 33.6, contrast: 900, valueKey: 'mid', follow: 'yes' });
    expect(s).toMatchObject({ rule: d.rule, spread: 34, contrast: 100, valueKey: d.valueKey, follow: d.follow });
    const good = { base: { l: 0.4, c: 0.05, h: 400 }, rule: 'split', spread: 20, contrast: 10, valueKey: 'low', follow: false };
    // States saved before locks existed load with no locks.
    expect(sanitizeState(good)).toEqual({ ...good, base: { l: 0.4, c: 0.05, h: 40 }, locks: {} });
  });

  it('sanitizeState brings an out-of-gamut saved base into gamut', () => {
    expect(inGamut(sanitizeState({ base: { l: 0.7, c: 0.4, h: 145 } }).base)).toBe(true);
  });

  it('changing rule resets spread only for rules that use it', () => {
    const s = withSpread(defaultState(), 90);
    expect(withRule(s, 'analogous').spread).toBe(30);
    expect(withRule(s, 'split').spread).toBe(30);
    expect(withRule(s, 'triadic').spread).toBe(90);
    expect(withRule(s, 'bogus' as never)).toBe(s);
  });

  it('spread and contrast are whole numbers in range', () => {
    const s = defaultState();
    expect(withSpread(s, 45.4).spread).toBe(45);
    expect(withSpread(s, 400).spread).toBe(90); // tetradic limits: 5..90
    expect(withSpread(s, -5).spread).toBe(5);
    expect(withSpread(withRule(s, 'triadic'), 400).spread).toBe(180); // unused, only kept in 0..180
    expect(withContrast(s, 33.5).contrast).toBe(34);
    expect(withContrast(s, NaN).contrast).toBe(s.contrast);
    expect(withValueKey(s, 'high').valueKey).toBe('high');
  });

  it('wheel drag sets hue and relative chroma at the current lightness', () => {
    const s = withHueChroma(defaultState(), 250, 0.5);
    expect(s.base.h).toBe(250);
    expect(s.base.l).toBe(defaultState().base.l);
    expect(s.base.c).toBeCloseTo(0.5 * maxChroma(s.base.l, 250), 9);
    expect(withHueChroma(s, 250, 7).base.c).toBeCloseTo(maxChroma(s.base.l, 250), 9);
  });

  it('lightness drag keeps hue and relative chroma', () => {
    const s = defaultState();
    const darker = withLightness(s, 0.4);
    expect(darker.base.l).toBe(0.4);
    expect(darker.base.h).toBe(s.base.h);
    expect(relativeChroma(darker.base)).toBeCloseTo(relativeChroma(s.base), 2);
    expect(withLightness(s, NaN).base.l).toBe(s.base.l);
  });

  it('a new base is always made valid and in gamut', () => {
    const s = withBase(defaultState(), { l: 2, c: 0.9, h: -90 });
    expect(s.base.l).toBe(1);
    expect(s.base.h).toBe(270);
    expect(inGamut(s.base)).toBe(true);
  });

  it('same state gives the same swatches', () => {
    const s = withValueKey(withContrast(withRule(defaultState(), 'split'), 50), 'low');
    expect(schemeFor(s)).toEqual(schemeFor({ ...s, base: { ...s.base } }));
    expect(schemeFor(defaultState()).roles.map((r) => r.hex)).toEqual(
      buildScheme({ base: defaultState().base, rule: 'tetradic', spread: 60, contrast: 28 }).roles.map((r) => r.hex),
    );
  });
});

describe('accented analogous', () => {
  it('is analogous plus the complement as the accent', () => {
    expect(hueOffsets('accented', 30)).toEqual([0, -30, 180, 30]);
    const base = rgbToOklch(hexToRgb('#8958CA')!);
    const s = buildScheme({ base, rule: 'accented', spread: 30, contrast: 28 });
    expect(Math.abs(hueDelta(base.h, s.roles[2].lch.h))).toBeCloseTo(180, 0); // accent = complement
    expect(Math.abs(hueDelta(base.h, s.roles[1].lch.h))).toBeCloseTo(30, 0); // secondary = -spread
    expect(harmonyColors(base, 'accented', 30)).toHaveLength(4);
  });
});

describe('dragging partner handles on the wheel', () => {
  it('a spread handle sets the spread from the pointer angle, base stays', () => {
    expect(dragPartner('analogous', 100, 30, 2, 145)).toEqual({ baseHue: 100, spread: 45 });
    expect(dragPartner('analogous', 100, 30, 1, 60)).toEqual({ baseHue: 100, spread: 40 });
    expect(dragPartner('split', 10, 30, 1, 170)).toEqual({ baseHue: 10, spread: 20 }); // 180+10-20
    expect(dragPartner('tetradic', 350, 60, 3, 230)).toEqual({ baseHue: 350, spread: 60 }); // across 0°
    expect(dragPartner('accented', 100, 30, 3, 120)).toEqual({ baseHue: 100, spread: 20 });
  });

  it('spread stays inside the rule limits', () => {
    expect(dragPartner('analogous', 100, 30, 2, 250).spread).toBe(90);
    expect(dragPartner('analogous', 100, 30, 2, 90).spread).toBe(5); // dragged past the base
  });

  it('a fixed handle turns the whole scheme', () => {
    expect(dragPartner('complementary', 100, 0, 1, 300)).toEqual({ baseHue: 120, spread: 0 });
    expect(dragPartner('triadic', 100, 0, 2, 0)).toEqual({ baseHue: 120, spread: 0 });
    expect(dragPartner('accented', 100, 30, 2, 0)).toEqual({ baseHue: 180, spread: 30 });
  });

  it('ignores the base handle and handles the rule does not have', () => {
    expect(dragPartner('triadic', 100, 0, 0, 50)).toEqual({ baseHue: 100, spread: 0 });
    expect(dragPartner('triadic', 100, 0, 3, 50)).toEqual({ baseHue: 100, spread: 0 });
    expect(dragPartner('monochrome', 100, 0, 1, 50)).toEqual({ baseHue: 100, spread: 0 });
  });

  it('the dragged handle lands where the pointer is (within the limits)', () => {
    for (const rule of RULES) {
      const terms = hueOffsets(rule.id, 1).length;
      for (let i = 1; i < terms; i++) {
        const base = 40, ptr = 40 + hueOffsets(rule.id, 50)[i];
        const r = dragPartner(rule.id, base, rule.defaultSpread, i, ptr);
        expect(Math.abs(hueDelta(r.baseHue + hueOffsets(rule.id, r.spread)[i], ptr))).toBeLessThan(1e-9);
      }
    }
  });

  it('turning the scheme keeps the base lightness and relative chroma', () => {
    const s = withRule(defaultState(), 'complementary');
    const t = withPartnerDrag(s, 1, 0);
    expect(t.base.h).toBeCloseTo(180, 9);
    expect(t.base.l).toBe(s.base.l);
    expect(relativeChroma(t.base)).toBeCloseTo(relativeChroma(s.base), 2);
    expect(withPartnerDrag(defaultState(), 1, defaultState().base.h + 45).spread).toBe(45);
  });
});
