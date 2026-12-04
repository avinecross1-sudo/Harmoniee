import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  HISTORY_LIMIT, addToLibrary, canBack, canForward, decodeAse, defaultState, emptyHistory, encodeAse, hexToRgb,
  historyBack, historyForward, libraryAse, libraryJson, pushHistory, randomState, removeFromLibrary, renameInLibrary,
  rgbToOklch, sameState, sanitizeLibrary, sanitizeState, savePalette, schemeCheck, schemeFor, withBase, withContrast,
  withLockToggled, withRule,
} from '../src';

const s0 = withBase(defaultState(), rgbToOklch(hexToRgb('#C2B15B')!));
const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]; };

describe('locks', () => {
  it('a locked role keeps its color when the base changes', () => {
    const locked = withLockToggled(s0, 'accent');
    const accent = schemeFor(locked).roles.find((r) => r.id === 'accent')!.hex;
    const moved = withBase(locked, rgbToOklch(hexToRgb('#3366CC')!));
    expect(schemeFor(moved).roles.find((r) => r.id === 'accent')!.hex).toBe(accent);
    expect(schemeFor(moved).roles.find((r) => r.id === 'dominant')!.hex).not.toBe(schemeFor(locked).roles[0].hex);
  });
  it('toggles off', () => {
    expect(withLockToggled(withLockToggled(s0, 'shadow'), 'shadow').locks).toEqual({});
  });
  it('survive saving and loading, junk is dropped', () => {
    const locked = withLockToggled(s0, 'nuance');
    expect(sanitizeState(JSON.parse(JSON.stringify(locked))).locks.nuance).toBeTruthy();
    expect(sanitizeState({ ...locked, locks: { accent: { l: 'x' }, nope: 1 } }).locks).toEqual({});
  });
});

describe('randomState', () => {
  it('changes the palette but keeps contrast, value key and locks', () => {
    const locked = withLockToggled(withContrast(s0, 40), 'secondary');
    const r = randomState(locked, seq(0.3, 0.7, 0.1, 0.5, 0.9));
    expect(sameState(r, locked)).toBe(false);
    expect(r.contrast).toBe(40);
    expect(r.locks).toEqual(locked.locks);
  });
  it('builds around a locked dominant', () => {
    const locked = withLockToggled(s0, 'dominant');
    const r = randomState(locked, seq(0.9, 0.2, 0.4));
    expect(schemeFor(r).roles[0].hex).toBe(schemeFor(locked).roles[0].hex);
  });
  it('always gives a valid scheme', () => {
    fc.assert(fc.property(fc.array(fc.double({ min: 0, max: 0.9999, noNaN: true }), { minLength: 1, maxLength: 8 }), (vals) => {
      const r = randomState(s0, seq(...vals));
      expect(sanitizeState(r)).toEqual(r);
      expect(schemeFor(r).roles).toHaveLength(5);
    }));
  });
});

describe('history', () => {
  it('goes back and forward and drops redo after a new state', () => {
    const a = s0, b = withRule(s0, 'triadic'), c = withRule(s0, 'square');
    let h = pushHistory(pushHistory(emptyHistory(a), b), c);
    h = historyBack(historyBack(h));
    expect(sameState(h.states[h.index], a)).toBe(true);
    expect(canBack(h)).toBe(false);
    h = historyForward(h);
    expect(sameState(h.states[h.index], b)).toBe(true);
    h = pushHistory(h, withRule(s0, 'analogous'));
    expect(canForward(h)).toBe(false);
    expect(h.states).toHaveLength(3);
  });
  it('skips repeats and keeps the last 30', () => {
    let h = emptyHistory(s0);
    h = pushHistory(h, { ...s0 });
    expect(h.states).toHaveLength(1);
    for (let i = 0; i < 40; i++) h = pushHistory(h, withContrast(s0, i + 50));
    expect(h.states).toHaveLength(HISTORY_LIMIT);
    expect(h.index).toBe(HISTORY_LIMIT - 1);
  });
});

describe('library', () => {
  const p = savePalette(withRule(s0, 'split'), new Date('2026-12-04T00:00:00Z'), 'a');
  it('names a saved palette after its rule and dominant color', () => {
    expect(p.name).toMatch(/^Split complementary · /);
    expect(p.state.follow).toBe(false);
  });
  it('adds newest first, renames and removes', () => {
    const q = savePalette(s0, new Date(), 'b');
    let lib = addToLibrary(addToLibrary([], p), q);
    expect(lib.map((x) => x.id)).toEqual(['b', 'a']);
    lib = renameInLibrary(lib, 'a', '  Sunset  ');
    expect(lib[1].name).toBe('Sunset');
    expect(renameInLibrary(lib, 'a', '   ')[1].name).toBe('Sunset');
    expect(removeFromLibrary(lib, 'b').map((x) => x.id)).toEqual(['a']);
  });
  it('round trips through JSON export and import', () => {
    const lib = [p, savePalette(withLockToggled(s0, 'accent'), new Date(), 'c')];
    const back = sanitizeLibrary(JSON.parse(libraryJson(lib)));
    expect(back.map((x) => x.id)).toEqual(['a', 'c']);
    back.forEach((x, i) => expect(sameState(x.state, lib[i].state)).toBe(true));
    expect(JSON.parse(libraryJson(lib)).palettes[0].colors[0].hex).toMatch(/^#[0-9A-F]{6}$/);
  });
  it('drops junk entries and fixes duplicate ids', () => {
    const back = sanitizeLibrary([null, 3, { id: 'x', state: {} }, { id: 'x', state: { rule: 'square' }, name: '' }, { name: 'no state' }]);
    expect(back.map((x) => x.id)).toEqual(['x', 'x_']);
    expect(back[1].state.rule).toBe('square');
    expect(sanitizeLibrary('junk')).toEqual([]);
  });
});

describe('encodeAse', () => {
  it('round trips groups, names and colors', () => {
    const groups = [{ name: 'Harmoniee · A', colors: [{ name: 'Dominant 60% #C2B15B', rgb: { r: 194, g: 177, b: 91 } }, { name: 'Shadow', rgb: { r: 0, g: 0, b: 255 } }] }, { name: 'B', colors: [] }];
    expect(decodeAse(encodeAse(groups))).toEqual(groups);
  });
  it('starts with the ASEF header and counts every block', () => {
    const bytes = libraryAse([{ name: 'P', state: s0 }]);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('ASEF');
    expect(new DataView(bytes.buffer).getUint32(8)).toBe(7);
    expect(decodeAse(bytes)[0].colors).toHaveLength(5);
  });
});

describe('schemeCheck', () => {
  const scheme = schemeFor(withRule(s0, 'split'));
  const paint = (parts: [number, number][]) => {
    const total = parts.reduce((s, [, n]) => s + n, 0);
    const px = new Uint8Array(total * 4);
    let o = 0;
    for (const [k, n] of parts) for (let i = 0; i < n; i++) { const c = scheme.roles[k].rgb; px[o++] = c.r; px[o++] = c.g; px[o++] = c.b; px[o++] = 255; }
    return px;
  };
  it('reports close to plan for a 60/30/10 painting', () => {
    const r = schemeCheck(paint([[0, 600], [1, 300], [2, 100]]), 4, scheme);
    expect(Math.round(r.shares.dominant * 100)).toBe(60);
    expect(r.offScheme).toBe(0);
    expect(r.verdict).toMatch(/Close to plan/);
  });
  it('says the accent is overused', () => {
    const r = schemeCheck(paint([[0, 450], [1, 300], [2, 250]]), 4, scheme);
    expect(r.verdict).toMatch(/^Accent is overused.*: 25% where about 10%/);
  });
  it('flags off-scheme color and skips transparent pixels', () => {
    const px = new Uint8Array([0, 255, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0]);
    const r = schemeCheck(px, 4, scheme);
    expect(r.counted).toBe(2);
    expect(r.offScheme).toBe(1);
  });
  it('handles an empty canvas', () => {
    expect(schemeCheck(new Uint8Array(0), 4, scheme).verdict).toMatch(/Nothing to check/);
  });
});
