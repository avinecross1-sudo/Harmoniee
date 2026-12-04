import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  LUT_BITS, applyLut, clusterColors, defaultState, gradientStops, hexToRgb, planRecolor, recolorLut, recolorPixel,
  rgbToOklab, rgbToOklch, rolesForClusters, samplePixels, schemeFor, withBase, withContrast, withRule,
} from '../src';

const ochre = schemeFor(withBase(defaultState(), rgbToOklch(hexToRgb('#C2B15B')!)));

describe('gradientStops', () => {
  it('runs shadow, dominant, accent in order of lightness', () => {
    const stops = gradientStops(ochre);
    expect(stops.map((s) => s.role).sort()).toEqual(['accent', 'dominant', 'shadow']);
    expect(stops[0].role).toBe('shadow');
    for (let i = 1; i < stops.length; i++) expect(stops[i].location).toBeGreaterThanOrEqual(stops[i - 1].location + 0.04 - 1e-9);
  });
  it('keeps stops in 0..1 and apart for any scheme', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 0xffffff }), fc.integer({ min: 0, max: 100 }),
      fc.constantFrom('monochrome', 'analogous', 'complementary', 'split', 'triadic', 'tetradic', 'square'),
      (hex, contrast, rule) => {
        const rgb = { r: hex >> 16, g: (hex >> 8) & 255, b: hex & 255 };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const s = schemeFor(withContrast(withRule(withBase(defaultState(), rgbToOklch(rgb)), rule as any), contrast));
        const stops = gradientStops(s);
        for (const st of stops) { expect(st.location).toBeGreaterThanOrEqual(0); expect(st.location).toBeLessThanOrEqual(1); }
        for (let i = 1; i < stops.length; i++) expect(stops[i].location - stops[i - 1].location).toBeGreaterThan(0.039);
      },
    ));
  });
});

describe('clusterColors', () => {
  const red = { r: 200, g: 30, b: 30 }, blue = { r: 30, g: 40, b: 200 }, dark = { r: 10, g: 10, b: 12 };
  const samples = [...Array(60).fill(red), ...Array(30).fill(blue), ...Array(10).fill(dark)].map(rgbToOklab);

  it('finds the colors and their shares, largest first', () => {
    const c = clusterColors(samples, 3);
    expect(c.map((x) => Math.round(x.share * 100))).toEqual([60, 30, 10]);
  });
  it('handles empty input and fewer samples than k', () => {
    expect(clusterColors([], 5)).toEqual([]);
    expect(clusterColors([rgbToOklab(red)], 5)).toHaveLength(1);
  });
});

describe('rolesForClusters', () => {
  it('goes by area, and makes the darkest of five the shadow', () => {
    const mk = (l: number, share: number) => ({ center: { l, a: 0, b: 0 }, share });
    expect(rolesForClusters([mk(0.6, 0.6), mk(0.5, 0.3), mk(0.7, 0.1)])).toEqual(['dominant', 'secondary', 'accent']);
    expect(rolesForClusters([mk(0.6, 0.4), mk(0.1, 0.25), mk(0.5, 0.2), mk(0.7, 0.1), mk(0.8, 0.05)]))
      .toEqual(['dominant', 'shadow', 'secondary', 'accent', 'nuance']);
  });
});

describe('recolor', () => {
  const art = new Uint8Array([200, 30, 30, 255, 200, 30, 30, 255, 30, 40, 200, 255, 0, 0, 0, 0]);
  const plan = planRecolor(samplePixels(art, 4), ochre);

  it('skips transparent pixels when sampling', () => {
    expect(samplePixels(art, 4)).toHaveLength(3);
  });
  it('turns the biggest color into the dominant', () => {
    const dom = ochre.roles.find((r) => r.id === 'dominant')!;
    const out = recolorPixel({ r: 200, g: 30, b: 30 }, plan, ochre);
    const d = Math.hypot(out.r - dom.rgb.r, out.g - dom.rgb.g, out.b - dom.rgb.b);
    expect(d).toBeLessThan(6);
  });
  it('keeps lightness differences inside a cluster', () => {
    const p = planRecolor([{ r: 120, g: 30, b: 30 }, { r: 200, g: 50, b: 50 }], schemeFor(withRule(withBase(defaultState(), rgbToOklch(hexToRgb('#C2B15B')!)), 'monochrome')));
    const lo = rgbToOklab(recolorPixel({ r: 120, g: 30, b: 30 }, { clusters: [p.clusters[0]], roles: ['dominant'] }, ochre));
    const hi = rgbToOklab(recolorPixel({ r: 200, g: 50, b: 50 }, { clusters: [p.clusters[0]], roles: ['dominant'] }, ochre));
    expect(hi.l).toBeGreaterThan(lo.l + 0.05);
  });
  it('the lookup table matches recolorPixel on grid points and keeps alpha', () => {
    const lut = recolorLut(plan, ochre, 4);
    expect(lut.length).toBe(17 ** 3 * 3);
    const px = new Uint8Array([192, 32, 32, 255, 255, 255, 255, 7]);
    const out = applyLut(px, 4, lut, 4);
    expect(out[3]).toBe(255);
    expect(out[7]).toBe(7);
    const a = recolorPixel({ r: 192, g: 32, b: 32 }, plan, ochre);
    const w = recolorPixel({ r: 255, g: 255, b: 255 }, plan, ochre);
    expect([out[0], out[1], out[2]]).toEqual([a.r, a.g, a.b]);
    expect([out[4], out[5], out[6]]).toEqual([w.r, w.g, w.b]);
  });
  it('stays close to recolorPixel between grid points on average', () => {
    const lut = recolorLut(plan, ochre);
    let total = 0, count = 0;
    for (let r = 3; r < 256; r += 37) for (let g = 5; g < 256; g += 41) for (let b = 7; b < 256; b += 43) {
      const out = applyLut(new Uint8Array([r, g, b]), 3, lut);
      const d = recolorPixel({ r, g, b }, plan, ochre);
      total += Math.abs(out[0] - d.r) + Math.abs(out[1] - d.g) + Math.abs(out[2] - d.b); count += 3;
    }
    // Cluster boundaries blend two roles, so allow a modest average.
    expect(total / count).toBeLessThan(12);
  });
  it('turns a smooth ramp into a smooth ramp', () => {
    const lut = recolorLut(plan, ochre);
    const ramp = new Uint8Array(3 * 40);
    for (let i = 0; i < 40; i++) { ramp[i * 3] = 180 + i; ramp[i * 3 + 1] = 30; ramp[i * 3 + 2] = 30; }
    const out = applyLut(ramp, 3, lut);
    for (let i = 1; i < 40; i++) expect(Math.abs(out[i * 3] - out[i * 3 - 3]) + Math.abs(out[i * 3 + 1] - out[i * 3 - 2])).toBeLessThan(8);
  });
  it('builds the full table quickly', () => {
    const t = Date.now();
    recolorLut(plan, ochre, LUT_BITS);
    expect(Date.now() - t).toBeLessThan(4000);
  });
});
