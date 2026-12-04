import { describe, expect, it } from 'vitest';
import {
  crc32, decodeAco, decodeGpl, encodeGpl, encodeProcreate, exportScheme, paletteCss, rgbToHsb, schemeFor,
  defaultState, swatchList, unzipStore, zipStore,
} from '../src';

const scheme = schemeFor(defaultState());

describe('M6 export formats', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('.gpl round-trips names and colors', () => {
    const list = swatchList(scheme);
    const text = encodeGpl('Harmoniee · test', list);
    expect(text.startsWith('GIMP Palette\nName: Harmoniee · test\n')).toBe(true);
    const back = decodeGpl(text);
    expect(back.name).toBe('Harmoniee · test');
    expect(back.colors).toEqual(list);
  });

  it('.gpl puts names with line breaks on one line', () => {
    const text = encodeGpl('a\nb c', [{ name: 'x\ny', rgb: { r: 1, g: 2, b: 3 } }]);
    expect(text.split('\n')).toContain('Name: a b c');
    expect(decodeGpl(text).colors[0].name).toBe('x y');
  });

  it('zip store round-trips and has valid signatures', () => {
    const data = new TextEncoder().encode('hello');
    const zip = zipStore([{ name: 'Swatches.json', data }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    const files = unzipStore(zip);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('Swatches.json');
    expect(new TextDecoder().decode(files[0].data)).toBe('hello');
  });

  it('Procreate .swatches holds the five roles as HSB', () => {
    const list = swatchList(scheme);
    const files = unzipStore(encodeProcreate('P', list));
    const json = JSON.parse(new TextDecoder().decode(files[0].data));
    expect(json[0].name).toBe('P');
    expect(json[0].swatches).toHaveLength(5);
    json[0].swatches.forEach((s: Record<string, number>, i: number) => {
      const want = rgbToHsb(list[i].rgb);
      expect(s.hue).toBeCloseTo(want.h, 10);
      expect(s.saturation).toBeGreaterThanOrEqual(0);
      expect(s.brightness).toBeLessThanOrEqual(1);
      expect(s.alpha).toBe(1);
    });
  });

  it('rgbToHsb gives known values', () => {
    expect(rgbToHsb({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 1, v: 1 });
    const blue = rgbToHsb({ r: 0, g: 0, b: 255 });
    expect(blue.h).toBeCloseTo(2 / 3, 10);
    expect(rgbToHsb({ r: 0, g: 0, b: 0 })).toEqual({ h: 0, s: 0, v: 0 });
  });

  it('CSS has one property per role', () => {
    const css = paletteCss(scheme);
    for (const r of scheme.roles) expect(css).toContain(`--harmoniee-${r.id}: ${r.hex};`);
  });

  it('exportScheme .aco decodes to the swatch list', () => {
    const aco = exportScheme(scheme, 'aco') as Uint8Array;
    expect(decodeAco(aco)).toEqual(swatchList(scheme));
  });
});
