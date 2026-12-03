import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CARD_STYLES, CardStyle, PRINT_SHIFT_LIMIT, RULES, decodeAco, defaultState, encodeAco, hexToRgb, paletteCard,
  printShift, rgbToOklch, safeFileName, schemeFor, swatchGroupName, swatchList, withBase, withRule,
} from '../src';

const ochre = schemeFor(withBase(defaultState(), rgbToOklch(hexToRgb('#C2B15B')!)));

describe('swatch group', () => {
  it('names the group after the rule and the dominant color', () => {
    const name = swatchGroupName(schemeFor(withRule(withBase(defaultState(), rgbToOklch(hexToRgb('#C2B15B')!)), 'split')));
    expect(name).toMatch(/^Harmoniee · Split complementary · /);
    expect(name).toMatch(/ochre|olive|yellow/);
  });
  it('lists five named swatches with shares and hex', () => {
    const list = swatchList(ochre);
    expect(list).toHaveLength(5);
    expect(list[0].name).toMatch(/^Dominant 60% #[0-9A-F]{6}$/);
    expect(list[4].name).toMatch(/^Shadow #[0-9A-F]{6}$/);
  });
  it('makes safe file names', () => {
    expect(safeFileName('a/b:c*?"<>|  d')).toBe('abc d');
    expect(safeFileName('   ')).toBe('Harmoniee');
    expect(safeFileName('x'.repeat(300))).toHaveLength(100);
  });
});

describe('encodeAco', () => {
  it('round trips names and colors', () => {
    const list = swatchList(ochre);
    expect(decodeAco(encodeAco(list))).toEqual(list);
  });
  it('writes the version 1 header and 16-bit channels', () => {
    const bytes = encodeAco([{ name: 'A', rgb: { r: 255, g: 0, b: 1 } }]);
    expect(Array.from(bytes.slice(0, 14))).toEqual([0, 1, 0, 1, 0, 0, 0xff, 0xff, 0, 0, 1, 1, 0, 0]);
    // v1: 4 + 10; v2: 4 + 10 + 4 + 2 * (1 + 1)
    expect(bytes.length).toBe(14 + 22);
  });
  it('round trips any colors and names', () => {
    fc.assert(fc.property(
      fc.array(fc.record({
        name: fc.string({ maxLength: 40 }).map((s) => s.replace(/\u0000/g, '')),
        rgb: fc.record({ r: fc.integer({ min: 0, max: 255 }), g: fc.integer({ min: 0, max: 255 }), b: fc.integer({ min: 0, max: 255 }) }),
      }), { maxLength: 12 }),
      (list) => { expect(decodeAco(encodeAco(list))).toEqual(list); },
    ));
  });
});

describe('paletteCard', () => {
  const styles = CARD_STYLES.map((s) => s.id);
  const inside = (r: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h;
  const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it.each(styles)('%s: every rectangle sits inside the card and the document', (style) => {
    const card = paletteCard(ochre, style, 3000, 2000);
    expect(inside(card, { x: 0, y: 0, w: 3000, h: 2000 })).toBe(true);
    for (const r of card.rects) expect(inside(r, card)).toBe(true);
    for (const r of card.rects) for (const v of [r.x, r.y, r.w, r.h]) expect(Number.isInteger(v)).toBe(true);
  });

  it.each(styles)('%s: shows every role once and role swatches do not overlap', (style) => {
    const card = paletteCard(ochre, style, 2400, 2400);
    const swatches = card.rects.filter((r) => r.role && !r.role.endsWith('-value'));
    expect(swatches.map((r) => r.role).sort()).toEqual(ochre.roles.map((r) => r.id).sort());
    for (let i = 0; i < swatches.length; i++)
      for (let j = i + 1; j < swatches.length; j++) expect(overlap(swatches[i], swatches[j])).toBe(false);
  });

  it('sizes the 60/30/10 bars by share', () => {
    const card = paletteCard(ochre, 'bars', 4000, 3000);
    const w = (id: string) => card.rects.find((r) => r.role === id)!.w;
    expect(w('dominant') / w('accent')).toBeCloseTo(6, 0);
    expect(w('secondary') / w('accent')).toBeCloseTo(3, 0);
  });

  it('is about 40% of the document width with a margin', () => {
    const card = paletteCard(ochre, 'strip', 3000, 2000);
    expect(card.w).toBe(1200);
    expect(card.x).toBe(60);
  });

  it('labels the card with the rule', () => {
    expect(paletteCard(ochre, 'grid', 1000, 1000).labels[0].text).toBe(`Harmoniee · ${RULES.find((r) => r.id === ochre.rule)!.label}`);
  });

  it('fits tiny and odd documents', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 5000 }), fc.integer({ min: 1, max: 5000 }), fc.constantFrom(...styles),
      (W, H, style: CardStyle) => {
        const card = paletteCard(ochre, style, W, H);
        expect(card.w).toBeGreaterThan(0);
        expect(card.x + card.w).toBeLessThanOrEqual(Math.max(1, W));
        expect(card.y + card.h).toBeLessThanOrEqual(Math.max(1, H));
        for (const r of card.rects) expect(inside(r, card)).toBe(true);
      },
    ));
  });
});

describe('printShift', () => {
  it('ignores a round trip that changes nothing', () => {
    expect(printShift({ r: 10, g: 200, b: 30 }, { r: 10, g: 200, b: 30 })).toEqual({ delta: 0, shifts: false });
  });
  it('flags saturated RGB green that prints duller', () => {
    expect(printShift({ r: 0, g: 255, b: 0 }, { r: 60, g: 180, b: 75 }).shifts).toBe(true);
  });
  it('ignores a one-step rounding change', () => {
    expect(printShift({ r: 120, g: 80, b: 60 }, { r: 121, g: 80, b: 59 }).delta).toBeLessThan(PRINT_SHIFT_LIMIT);
  });
});
