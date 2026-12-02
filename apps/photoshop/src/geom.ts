// Wheel geometry shared by the image generator (build time) and the panel.
// The wheel is a disc: angle = hue (0 at the top, clockwise), distance from
// the center = chroma relative to the most the hue allows. Lightness is a
// separate bar. All values are CSS pixels.
export const WHEEL = 200;
export const CENTER = WHEEL / 2;
export const RADIUS = 96;

/** One disc image per lightness step. */
export const L_MIN = 0.06;
export const L_MAX = 0.96;
export const L_STEP = 0.03;
export const L_STEPS: number[] = Array.from(
  { length: Math.round((L_MAX - L_MIN) / L_STEP) + 1 },
  (_, i) => Math.round((L_MIN + i * L_STEP) * 1000) / 1000,
);

/**
 * Image densities generated. UXP scales images with nearest-neighbour, so a 2x
 * image shown on a 1x screen looks jagged; the panel picks the set matching
 * the screen instead.
 */
export const DENSITIES = [1, 2] as const;
export type Density = (typeof DENSITIES)[number];

/** Disc position for a hue and relative chroma (0..1). Returns [x, y]. */
export function discPoint(h: number, rel: number): [number, number] {
  const a = ((h - 90) * Math.PI) / 180;
  const r = Math.min(1, Math.max(0, rel)) * RADIUS;
  return [CENTER + r * Math.cos(a), CENTER + r * Math.sin(a)];
}

export function nearestL(l: number): number {
  let best = L_STEPS[0];
  for (const s of L_STEPS) if (Math.abs(s - l) < Math.abs(best - l)) best = s;
  return best;
}

export const discFile = (l: number, d: Density): string =>
  `wheel/disc${String(Math.round(nearestL(l) * 100)).padStart(2, '0')}@${d}x.png`;
