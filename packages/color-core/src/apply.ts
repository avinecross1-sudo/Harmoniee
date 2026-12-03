// Apply tools (M4): putting the scheme onto existing artwork. Pure functions;
// the panel turns them into Photoshop layers.
import { LCH, Lab, RGB, clampRgb, oklabToOklch, oklchToRgb, rgbToOklab } from './convert';
import { inGamut, toGamut } from './gamut';
import { Role, RoleId, Scheme } from './scheme';

// ---- Gradient map --------------------------------------------------------------------

export interface GradientStop { rgb: RGB; hex: string; role: RoleId; /** 0..1 along the gradient. */ location: number }

/**
 * Gradient map stops: Shadow, Dominant and Accent placed at their own
 * lightness, so each part of the image keeps roughly its value while taking the
 * scheme's hues. Darker than the darkest stop gets that stop's color, lighter
 * than the lightest gets that one. Stops at least 0.04 apart and in order.
 */
export function gradientStops(scheme: Scheme): GradientStop[] {
  const pick = (id: RoleId) => scheme.roles.find((r) => r.id === id);
  const roles = (['shadow', 'dominant', 'accent'] as RoleId[]).map(pick).filter((r): r is Role => !!r);
  const sorted = [...roles].sort((a, b) => a.lch.l - b.lch.l);
  const stops: GradientStop[] = [];
  for (const r of sorted) {
    let loc = Math.min(1, Math.max(0, r.lch.l));
    const prev = stops[stops.length - 1];
    if (prev && loc < prev.location + 0.04) loc = Math.min(1, prev.location + 0.04);
    stops.push({ rgb: r.rgb, hex: r.hex, role: r.id, location: loc });
  }
  // If the last stops got pushed past 1, spread them back inside.
  for (let i = stops.length - 1; i > 0; i--) {
    if (stops[i].location - stops[i - 1].location < 0.04) stops[i - 1].location = Math.max(0, stops[i].location - 0.04);
  }
  return stops;
}

// ---- Recolor selection ---------------------------------------------------------------

export interface Cluster { center: Lab; /** Share of the sampled pixels, 0..1. */ share: number }

/**
 * k-means in OKLab over sampled pixels (deterministic: seeds spread by
 * lightness). Returns up to k clusters with their shares, largest first.
 * Empty clusters are dropped.
 */
export function clusterColors(samples: Lab[], k: number, iterations = 12): Cluster[] {
  const n = samples.length;
  if (!n || k < 1) return [];
  // Farthest-point seeding: start at the median lightness, then repeatedly
  // take the sample farthest from every seed so far. Deterministic.
  const sortedL = [...samples].sort((a, b) => a.l - b.l);
  let centers: Lab[] = [{ ...sortedL[Math.floor(n / 2)] }];
  const dist = samples.map((p) => d2(p, centers[0]));
  while (centers.length < k) {
    let far = -1, farD = 1e-6;
    for (let i = 0; i < n; i++) if (dist[i] > farD) { farD = dist[i]; far = i; }
    if (far < 0) break; // every sample already sits on a seed
    const c = { ...samples[far] };
    centers.push(c);
    for (let i = 0; i < n; i++) dist[i] = Math.min(dist[i], d2(samples[i], c));
  }
  const assign = new Int32Array(n);
  for (let it = 0; it < iterations; it++) {
    const sum = centers.map(() => ({ l: 0, a: 0, b: 0, n: 0 }));
    for (let i = 0; i < n; i++) {
      const j = nearest(samples[i], centers);
      assign[i] = j;
      const s = sum[j]; const p = samples[i];
      s.l += p.l; s.a += p.a; s.b += p.b; s.n++;
    }
    centers = centers.map((c, j) => (sum[j].n ? { l: sum[j].l / sum[j].n, a: sum[j].a / sum[j].n, b: sum[j].b / sum[j].n } : c));
  }
  const counts = new Array(centers.length).fill(0);
  for (let i = 0; i < n; i++) counts[nearest(samples[i], centers)]++;
  return centers
    .map((center, j) => ({ center, share: counts[j] / n }))
    .filter((c) => c.share > 0)
    .sort((a, b) => b.share - a.share);
}

const d2 = (p: Lab, c: Lab) => (p.l - c.l) ** 2 + (p.a - c.a) ** 2 + (p.b - c.b) ** 2;

function nearest(p: Lab, centers: Lab[]): number {
  let best = 0, bestD = Infinity;
  for (let j = 0; j < centers.length; j++) {
    const c = centers[j];
    const d = (p.l - c.l) ** 2 + (p.a - c.a) ** 2 + (p.b - c.b) ** 2;
    if (d < bestD) { bestD = d; best = j; }
  }
  return best;
}

/**
 * Which role each cluster becomes. With five clusters the darkest becomes the
 * shadow; the rest go by area: largest dominant, then secondary, accent,
 * nuance. Returns role ids in the clusters' order.
 */
export function rolesForClusters(clusters: Cluster[]): RoleId[] {
  const out: RoleId[] = new Array(clusters.length);
  const order = clusters.map((_, i) => i);
  let rest = order;
  if (clusters.length >= 5) {
    const darkest = order.reduce((d, i) => (clusters[i].center.l < clusters[d].center.l ? i : d), 0);
    out[darkest] = 'shadow';
    rest = order.filter((i) => i !== darkest);
  }
  const byArea: RoleId[] = ['dominant', 'secondary', 'accent', 'nuance', 'shadow'];
  rest.sort((a, b) => clusters[b].share - clusters[a].share).forEach((i, k) => { out[i] = byArea[k] ?? 'nuance'; });
  return out;
}

export interface RecolorPlan { clusters: Cluster[]; roles: RoleId[] }

/** Clusters sampled pixels (RGB) into the scheme's roles. */
export function planRecolor(samples: RGB[], scheme: Scheme): RecolorPlan {
  const clusters = clusterColors(samples.map(rgbToOklab), Math.min(5, scheme.roles.length));
  return { clusters, roles: rolesForClusters(clusters) };
}

/**
 * Maps one color: find its cluster, move to that cluster's role, and keep the
 * pixel's own offset in lightness and its relative saturation, so shading and
 * texture survive the swap.
 */
export function recolorPixel(rgb: RGB, plan: RecolorPlan, scheme: Scheme): RGB {
  if (!plan.clusters.length) return rgb;
  const p = rgbToOklab(rgb);
  const j = nearest(p, plan.clusters.map((c) => c.center));
  const c = plan.clusters[j].center;
  const role = scheme.roles.find((r) => r.id === plan.roles[j]) ?? scheme.roles[0];
  const pc = oklabToOklch(p), cc = oklabToOklch(c);
  const satRatio = cc.c > 0.01 ? Math.min(2, pc.c / cc.c) : 1;
  const out: LCH = {
    l: Math.min(1, Math.max(0, role.lch.l + (pc.l - cc.l))),
    c: Math.max(0, role.lch.c * satRatio),
    h: role.lch.h,
  };
  return clampRgb(oklchToRgb(inGamut(out) ? out : toGamut(out)));
}

/** Bits per channel of the recolor lookup table: 33 grid points per channel. */
export const LUT_BITS = 5;

/**
 * Lookup table for recolorPixel on a grid of 2^bits + 1 points per channel
 * (0, 8, 16 ... 255 at 5 bits), so mapping a large selection is a cheap
 * interpolated read per pixel. Index = ((r * n) + g) * n + b, n = 2^bits + 1.
 */
export function recolorLut(plan: RecolorPlan, scheme: Scheme, bits = LUT_BITS): Uint8Array {
  const n = (1 << bits) + 1, step = 256 >> bits;
  const at = (i: number) => Math.min(255, i * step);
  const lut = new Uint8Array(n * n * n * 3);
  let o = 0;
  for (let r = 0; r < n; r++)
    for (let g = 0; g < n; g++)
      for (let b = 0; b < n; b++) {
        const v = recolorPixel({ r: at(r), g: at(g), b: at(b) }, plan, scheme);
        lut[o++] = v.r; lut[o++] = v.g; lut[o++] = v.b;
      }
  return lut;
}

/**
 * Applies the table to interleaved pixels (3 or 4 components; alpha is kept)
 * with trilinear interpolation, so smooth gradients stay smooth. Returns a new buffer.
 */
export function applyLut(pixels: Uint8Array, components: number, lut: Uint8Array, bits = LUT_BITS): Uint8Array {
  const out = new Uint8Array(pixels.length);
  const n = (1 << bits) + 1, step = 256 >> bits;
  const sr = n * n * 3, sg = n * 3;
  // Grid position of each 8-bit value: cell index and weight.
  const cell = new Int32Array(256), frac = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const top = n - 1;
    let c = Math.floor(v / step);
    // The last grid point sits at 255, not 256.
    if (c >= top - 1) { c = top - 1; frac[v] = (v - c * step) / (255 - c * step); } else frac[v] = (v - c * step) / step;
    cell[v] = c;
  }
  for (let i = 0; i + 2 < pixels.length; i += components) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const fr = frac[r], fg = frac[g], fb = frac[b];
    const base = cell[r] * sr + cell[g] * sg + cell[b] * 3;
    for (let ch = 0; ch < 3; ch++) {
      const o = base + ch;
      const c00 = lut[o] + (lut[o + 3] - lut[o]) * fb;
      const c01 = lut[o + sg] + (lut[o + sg + 3] - lut[o + sg]) * fb;
      const c10 = lut[o + sr] + (lut[o + sr + 3] - lut[o + sr]) * fb;
      const c11 = lut[o + sr + sg] + (lut[o + sr + sg + 3] - lut[o + sr + sg]) * fb;
      const c0 = c00 + (c01 - c00) * fg, c1 = c10 + (c11 - c10) * fg;
      out[i + ch] = Math.round(c0 + (c1 - c0) * fr);
    }
    if (components === 4) out[i + 3] = pixels[i + 3];
  }
  return out;
}

/** Every nth pixel of an interleaved buffer, at most `max` samples, skipping transparent ones. */
export function samplePixels(pixels: Uint8Array, components: number, max = 20000): RGB[] {
  const count = Math.floor(pixels.length / components);
  const step = Math.max(1, Math.floor(count / max));
  const out: RGB[] = [];
  for (let p = 0; p < count; p += step) {
    const i = p * components;
    if (components === 4 && pixels[i + 3] < 128) continue;
    out.push({ r: pixels[i], g: pixels[i + 1], b: pixels[i + 2] });
  }
  return out;
}
