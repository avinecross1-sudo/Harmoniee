// Check and library (M5): the saved palette library, .ase and JSON export, and
// the scheme check that compares a painting with its 60/30/10 plan.
import { Lab, RGB, rgbToOklab } from './convert';
import { RoleId, Scheme } from './scheme';
import { PanelState, ROLE_IDS, sanitizeState, schemeFor } from './state';
import { swatchGroupName, swatchList } from './photoshop-out';

// ---- Library -------------------------------------------------------------------------

export interface SavedPalette {
  id: string;
  name: string;
  /** ISO date. */
  savedAt: string;
  state: PanelState;
}

export const LIBRARY_LIMIT = 200;

/** A new library entry for the current state. The name drops the "Harmoniee · " prefix. */
export function savePalette(state: PanelState, now = new Date(), id = `p${now.getTime().toString(36)}`): SavedPalette {
  const name = swatchGroupName(schemeFor(state)).replace(/^Harmoniee · /, '');
  return { id, name, savedAt: now.toISOString(), state: { ...state, follow: false } };
}

/** Newest first; at most LIBRARY_LIMIT entries. */
export const addToLibrary = (lib: SavedPalette[], p: SavedPalette): SavedPalette[] => [p, ...lib.filter((x) => x.id !== p.id)].slice(0, LIBRARY_LIMIT);
export const removeFromLibrary = (lib: SavedPalette[], id: string): SavedPalette[] => lib.filter((x) => x.id !== id);
export const renameInLibrary = (lib: SavedPalette[], id: string, name: string): SavedPalette[] =>
  lib.map((x) => (x.id === id ? { ...x, name: name.trim().slice(0, 80) || x.name } : x));

/** Repairs a stored or imported library: bad entries are dropped, states sanitized. */
export function sanitizeLibrary(raw: unknown): SavedPalette[] {
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' && Array.isArray((raw as { palettes?: unknown }).palettes))
    ? (raw as { palettes: unknown[] }).palettes : [];
  const out: SavedPalette[] = [];
  const seen = new Set<string>();
  list.forEach((e, i) => {
    if (!e || typeof e !== 'object') return;
    const r = e as Record<string, unknown>;
    if (!r.state || typeof r.state !== 'object') return;
    let id = typeof r.id === 'string' && r.id ? r.id.slice(0, 40) : `p_import_${i}`;
    while (seen.has(id)) id += '_';
    seen.add(id);
    const state = sanitizeState(r.state);
    const savedAt = typeof r.savedAt === 'string' && !Number.isNaN(Date.parse(r.savedAt)) ? r.savedAt : new Date(0).toISOString();
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : swatchGroupName(schemeFor(state)).replace(/^Harmoniee · /, '');
    out.push({ id, name, savedAt, state: { ...state, follow: false } });
  });
  return out.slice(0, LIBRARY_LIMIT);
}

/** Library as JSON: settings to reload each palette plus its colors for other tools. */
export function libraryJson(lib: SavedPalette[]): string {
  return JSON.stringify({
    app: 'Harmoniee',
    version: 1,
    palettes: lib.map((p) => {
      const scheme = schemeFor(p.state);
      return {
        id: p.id, name: p.name, savedAt: p.savedAt, state: p.state,
        colors: scheme.roles.map((r) => ({ role: r.id, label: r.label, hex: r.hex, share: r.share })),
      };
    }),
  }, null, 2);
}

// ---- .ase (Adobe Swatch Exchange) ------------------------------------------------------

export interface AseGroup { name: string; colors: { name: string; rgb: RGB }[] }

/**
 * Adobe Swatch Exchange 1.0, one group per palette, RGB process colors.
 * Opens in Illustrator, InDesign, Photoshop and most design tools.
 */
export function encodeAse(groups: AseGroup[]): Uint8Array {
  const bytes: number[] = [];
  const u16 = (v: number) => bytes.push((v >> 8) & 255, v & 255);
  const u32 = (v: number) => bytes.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const f32 = (v: number) => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v); for (let i = 0; i < 4; i++) bytes.push(b.getUint8(i)); };
  const nameBytes = (name: string) => {
    const s = name.slice(0, 120);
    const out: number[] = [];
    out.push(((s.length + 1) >> 8) & 255, (s.length + 1) & 255);
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) >> 8, s.charCodeAt(i) & 255);
    out.push(0, 0);
    return out;
  };
  const blocks = groups.reduce((n, g) => n + g.colors.length + 2, 0);
  [0x41, 0x53, 0x45, 0x46].forEach((b) => bytes.push(b)); // "ASEF"
  u16(1); u16(0); u32(blocks);
  for (const g of groups) {
    const gn = nameBytes(g.name);
    u16(0xc001); u32(gn.length); bytes.push(...gn);
    for (const c of g.colors) {
      const cn = nameBytes(c.name);
      u16(0x0001); u32(cn.length + 4 + 12 + 2); bytes.push(...cn);
      [0x52, 0x47, 0x42, 0x20].forEach((b) => bytes.push(b)); // "RGB "
      [c.rgb.r, c.rgb.g, c.rgb.b].forEach((v) => f32(Math.min(255, Math.max(0, v)) / 255));
      u16(2); // normal (not global, not spot)
    }
    u16(0xc002); u32(0);
  }
  return Uint8Array.from(bytes);
}

/** Reads an .ase back into groups (colors outside a group go into one unnamed group). */
export function decodeAse(data: Uint8Array): AseGroup[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (String.fromCharCode(data[0], data[1], data[2], data[3]) !== 'ASEF') throw new Error('not an .ase file');
  const count = v.getUint32(8);
  let p = 12;
  const groups: AseGroup[] = [];
  let current: AseGroup | null = null;
  const readName = (at: number) => {
    const len = v.getUint16(at);
    let s = '';
    for (let i = 0; i < len - 1; i++) s += String.fromCharCode(v.getUint16(at + 2 + i * 2));
    return { name: s, next: at + 2 + len * 2 };
  };
  for (let b = 0; b < count; b++) {
    const type = v.getUint16(p), len = v.getUint32(p + 2), body = p + 6;
    if (type === 0xc001) { current = { name: readName(body).name, colors: [] }; groups.push(current); }
    else if (type === 0xc002) current = null;
    else if (type === 0x0001) {
      const { name, next } = readName(body);
      const model = String.fromCharCode(data[next], data[next + 1], data[next + 2], data[next + 3]);
      if (model === 'RGB ') {
        const rgb = { r: Math.round(v.getFloat32(next + 4) * 255), g: Math.round(v.getFloat32(next + 8) * 255), b: Math.round(v.getFloat32(next + 12) * 255) };
        if (!current) { current = { name: '', colors: [] }; groups.push(current); }
        current.colors.push({ name, rgb });
      }
    }
    p = body + len;
  }
  return groups;
}

/** The .ase for a list of palettes: one group each, named like the swatch group. */
export function libraryAse(states: { name: string; state: PanelState }[]): Uint8Array {
  return encodeAse(states.map(({ name, state }) => ({ name, colors: swatchList(schemeFor(state)) })));
}

// ---- Scheme check ----------------------------------------------------------------------

export interface SchemeCheck {
  /** Share of the counted canvas nearest to each role, 0..1. */
  shares: Record<RoleId, number>;
  /** Share of the canvas not close to any role. */
  offScheme: number;
  /** Lightness histogram, 10 bins from dark to light, shares 0..1. */
  values: number[];
  /** Spread between the 10th and 90th lightness percentile. */
  valueRange: number;
  /** One-line verdict, e.g. "Accent is overused: 21% where about 10% is planned." */
  verdict: string;
  /** Short notes behind the verdict, most important first. */
  notes: string[];
  /** Pixels counted. */
  counted: number;
}

/** OKLab distance beyond which a pixel counts as off-scheme. */
export const OFF_SCHEME = 0.14;

const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * Compares a painting's pixels (interleaved RGB or RGBA, any size; transparent
 * pixels skipped) with the scheme: assigns each pixel to its nearest role in
 * OKLab and reports the real split against 60/30/10, plus the value range.
 */
export function schemeCheck(pixels: Uint8Array, components: number, scheme: Scheme): SchemeCheck {
  const roles = scheme.roles;
  const labs: Lab[] = roles.map((r) => rgbToOklab(r.rgb));
  const counts = new Array(roles.length).fill(0);
  const bins = new Array(10).fill(0);
  let off = 0, counted = 0;
  const lightness: number[] = [];
  const cache = new Map<number, number>(); // 15-bit color -> role index, or -1 when off-scheme
  for (let i = 0; i + 2 < pixels.length; i += components) {
    if (components === 4 && pixels[i + 3] < 128) continue;
    const key = ((pixels[i] >> 3) << 10) | ((pixels[i + 1] >> 3) << 5) | (pixels[i + 2] >> 3);
    const p = rgbToOklab({ r: pixels[i], g: pixels[i + 1], b: pixels[i + 2] });
    let j = cache.get(key);
    if (j === undefined) {
      let best = 0, bestD = Infinity;
      for (let k = 0; k < labs.length; k++) {
        const d = Math.hypot(p.l - labs[k].l, p.a - labs[k].a, p.b - labs[k].b);
        if (d < bestD) { bestD = d; best = k; }
      }
      j = bestD > OFF_SCHEME ? -1 : best;
      cache.set(key, j);
    }
    counted++;
    if (j < 0) off++; else counts[j]++;
    const L = Math.min(0.9999, Math.max(0, p.l));
    bins[Math.floor(L * 10)]++;
    if ((counted & 7) === 0) lightness.push(L);
  }
  const shares = Object.fromEntries(ROLE_IDS.map((id) => [id, 0])) as Record<RoleId, number>;
  const inScheme = counted - off;
  roles.forEach((r, k) => { shares[r.id] = inScheme ? counts[k] / inScheme : 0; });
  lightness.sort((a, b) => a - b);
  const q = (t: number) => (lightness.length ? lightness[Math.min(lightness.length - 1, Math.floor(t * lightness.length))] : 0);
  const valueRange = q(0.9) - q(0.1);
  const values = bins.map((b) => (counted ? b / counted : 0));
  const offScheme = counted ? off / counted : 0;
  const { verdict, notes } = judge(shares, offScheme, valueRange, counted);
  return { shares, offScheme, values, valueRange, verdict, notes, counted };
}

function judge(shares: Record<RoleId, number>, offScheme: number, valueRange: number, counted: number): { verdict: string; notes: string[] } {
  if (!counted) return { verdict: 'Nothing to check: the canvas is empty or transparent.', notes: [] };
  const notes: { weight: number; text: string }[] = [];
  const plan: [RoleId, string, number][] = [['dominant', 'Dominant', 0.6], ['secondary', 'Secondary', 0.3], ['accent', 'Accent', 0.1]];
  // Nuance and shadow are free; judge the three planned roles within their own total.
  const planned = shares.dominant + shares.secondary + shares.accent || 1;
  for (const [id, label, target] of plan) {
    const real = shares[id] / planned;
    const diff = real - target;
    const tolerance = Math.max(0.06, target * 0.35);
    if (diff > tolerance) {
      const word = id === 'accent' ? 'overused, so it no longer leads the eye' : id === 'dominant' ? 'covering almost everything; give the secondary more room' : 'competing with the dominant';
      notes.push({ weight: diff / target, text: `${label} is ${word}: ${pct(real)} where about ${pct(target)} is planned.` });
    } else if (diff < -tolerance) {
      const word = id === 'accent' ? 'barely there; add a few touches where the eye should go' : id === 'dominant' ? 'too weak to set the mood; let it cover more' : 'thin; add it to mid-ground and supporting shapes';
      notes.push({ weight: -diff / target, text: `${label} is ${word}: ${pct(real)} where about ${pct(target)} is planned.` });
    }
  }
  if (offScheme > 0.25) notes.push({ weight: offScheme * 2, text: `${pct(offScheme)} of the canvas is far from every role, so it reads off-scheme.` });
  if (valueRange < 0.25) notes.push({ weight: (0.25 - valueRange) * 4, text: 'Values sit in a narrow range, so the image may read flat. Push lights and darks apart.' });
  notes.sort((a, b) => b.weight - a.weight);
  const texts = notes.map((n) => n.text);
  return { verdict: texts[0] ?? 'Close to plan: the roles cover roughly 60/30/10 and the values have range.', notes: texts };
}
