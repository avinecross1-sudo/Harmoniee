import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  RULES, VALUE_KEYS, WARNING_ROLES, WARNING_TEXT, contrastToClear, defaultState, hexToRgb, rgbToOklch,
  schemeFor, withBase, withContrast, withValueKey,
} from '../src';

describe('WARNING_ROLES', () => {
  it('covers every warning with text', () => {
    expect(Object.keys(WARNING_ROLES).sort()).toEqual(Object.keys(WARNING_TEXT).sort());
  });
  it('names the accent for a low-contrast accent', () => {
    expect(WARNING_ROLES['accent-low-contrast']).toContain('accent');
  });
});

describe('contrastToClear', () => {
  const s0 = withContrast(withBase(defaultState(), rgbToOklch(hexToRgb('#C2B15B')!)), 0);

  it('finds a contrast that clears the warnings when contrast is 0', () => {
    expect(schemeFor(s0).warnings.length).toBeGreaterThan(0);
    const c = contrastToClear(s0);
    expect(c).not.toBeNull();
    expect(schemeFor(withContrast(s0, c!)).warnings).toEqual([]);
    // and it is the smallest such value
    if (c! > 0) expect(schemeFor(withContrast(s0, c! - 1)).warnings.length).toBeGreaterThan(0);
  });

  it('keeps the current contrast when there is nothing to fix', () => {
    const s = withContrast(s0, 60);
    if (schemeFor(s).warnings.length === 0) expect(contrastToClear(s)).toBe(60);
  });

  it('never lowers contrast and always returns a clearing value or null', () => {
    fc.assert(fc.property(
      fc.record({ r: fc.integer({ min: 0, max: 255 }), g: fc.integer({ min: 0, max: 255 }), b: fc.integer({ min: 0, max: 255 }) }),
      fc.constantFrom(...RULES.map((r) => r.id)),
      fc.constantFrom(...VALUE_KEYS.map((k) => k.id)),
      fc.integer({ min: 0, max: 100 }),
      (rgb, rule, key, contrast) => {
        const s = withContrast(withValueKey({ ...withBase(defaultState(), rgbToOklch(rgb)), rule }, key), contrast);
        const c = contrastToClear(s);
        if (c === null) {
          expect(schemeFor(withContrast(s, 100)).warnings.length).toBeGreaterThan(0);
        } else {
          expect(c).toBeGreaterThanOrEqual(contrast);
          expect(schemeFor(withContrast(s, c)).warnings).toEqual([]);
        }
      },
    ), { numRuns: 150 });
  });
});

describe('value keys in the panel state', () => {
  it('High key keeps every role light, Low key keeps them dark', () => {
    const s = withBase(defaultState(), rgbToOklch(hexToRgb('#3366AA')!));
    const high = schemeFor(withValueKey(s, 'high'));
    const low = schemeFor(withValueKey(s, 'low'));
    for (const r of high.roles) expect(r.lch.l).toBeGreaterThanOrEqual(0.6 - 1e-6);
    for (const r of low.roles) expect(r.lch.l).toBeLessThanOrEqual(0.5 + 1e-6);
  });
});
