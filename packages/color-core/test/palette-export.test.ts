import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { PALETTE_FORMATS, RULES, buildScheme, colorName, hexToRgb, paletteText, rgbToOklch } from '../src';

const name = (hex: string) => colorName(rgbToOklch(hexToRgb(hex)!));
const scheme = () => buildScheme({ base: rgbToOklch(hexToRgb('#C2B15B')!), rule: 'split', spread: 30, contrast: 28 });

describe('colorName', () => {
  it.each([
    ['#FF0000', 'vivid red'],
    ['#0000FF', 'vivid blue'],
    ['#000080', 'navy'],
    ['#008080', 'teal'],
    ['#00AA00', 'vivid green'],
    ['#8B4513', 'brown'],
    ['#808000', 'olive'],
    ['#FF7F50', 'vivid coral'],
    ['#FFC0CB', 'light pink'],
    ['#800000', 'deep red'],
    ['#808080', 'gray'],
    ['#FFFFFF', 'white'],
    ['#000000', 'near black'],
  ])('%s is %s', (hex, expected) => {
    expect(name(hex)).toBe(expected);
  });

  it('gives every sRGB color a name of one to three words', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffff }), (n) => {
        const hex = '#' + n.toString(16).padStart(6, '0');
        const words = name(hex).split(' ');
        expect(words.length).toBeGreaterThanOrEqual(1);
        expect(words.length).toBeLessThanOrEqual(3);
        expect(words.every((w) => /^[a-z]+$/.test(w))).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });
});

describe('paletteText', () => {
  it('prompt names every role color with its hex and the shares', () => {
    const s = scheme();
    const text = paletteText(s, 'prompt');
    for (const r of s.roles) expect(text).toContain(r.hex);
    expect(text).toContain('split complementary');
    expect(text).toMatch(/60%.*30%.*10%/);
    expect(text).toContain('instead of black');
  });

  it('hex list has one line per role, starting with the hex', () => {
    const s = scheme();
    const lines = paletteText(s, 'list').split('\n');
    expect(lines).toHaveLength(5);
    lines.forEach((line, i) => expect(line.startsWith(s.roles[i].hex)).toBe(true));
    expect(lines[0]).toContain('Dominant 60%');
  });

  it('JSON parses and round-trips the roles', () => {
    const s = scheme();
    const data = JSON.parse(paletteText(s, 'json'));
    expect(data.rule).toBe('Split complementary');
    expect(data.colors.map((c: { hex: string }) => c.hex)).toEqual(s.roles.map((r) => r.hex));
    expect(data.colors[0].oklch).toHaveLength(3);
  });

  it('works for every rule and format', () => {
    for (const r of RULES) {
      const s = buildScheme({ base: rgbToOklch(hexToRgb('#3366AA')!), rule: r.id, spread: r.defaultSpread, contrast: 50 });
      for (const f of PALETTE_FORMATS) expect(paletteText(s, f.id).length).toBeGreaterThan(20);
    }
  });
});
