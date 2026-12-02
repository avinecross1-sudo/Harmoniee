// Wheel geometry shared by the image generator (build time) and the panel.
// All values are CSS pixels; images are rendered at 2x for sharpness.
export const WHEEL = 200; // overall size
export const CENTER = WHEEL / 2;
export const R_OUT = 99;
export const R_IN = 81;
export const SQ = 104; // L/C square side, fits inside the ring
export const SQ0 = CENTER - SQ / 2;
export const RING_L = 0.72; // lightness the hue ring is shown at
export const RING_C = 0.9; // fraction of max chroma for the ring
export const HUE_STEP = 5; // one square image per 5 degrees of hue
/**
 * Image densities generated. UXP scales images with nearest-neighbour, so a 2x
 * image shown on a 1x screen looks jagged; the panel picks the set matching
 * the screen instead.
 */
export const DENSITIES = [1, 2] as const;
export type Density = (typeof DENSITIES)[number];

/** Hue 0 at the top, increasing clockwise. Returns [x, y] in CSS px. */
export function ringPoint(h: number, r = (R_OUT + R_IN) / 2): [number, number] {
  const a = ((h - 90) * Math.PI) / 180;
  return [CENTER + r * Math.cos(a), CENTER + r * Math.sin(a)];
}

export const ringFile = (d: Density): string => `wheel/ring@${d}x.png`;
export const squareFile = (h: number, d: Density): string => {
  const k = (Math.round(h / HUE_STEP) * HUE_STEP) % 360;
  return `wheel/sq${String(k).padStart(3, '0')}@${d}x.png`;
};
