// The panel's state and the rules for changing it. Kept here, free of any
// Photoshop or DOM code, so the Photoshop panel and the standalone app share
// it and it can be unit tested.
import { LCH, normalizeLch, rgbToHex, rgbToOklch, hexToRgb } from './convert';
import { lchToDisplayRgb, maxChroma, relativeChroma, toGamut } from './gamut';
import { HarmonyRule, RULES, dragPartner } from './harmony';
import { RoleId, Scheme, ValueKey, VALUE_KEYS, buildScheme, clampSpread, valueWarnings } from './scheme';

export const ROLE_IDS: RoleId[] = ['dominant', 'secondary', 'accent', 'nuance', 'shadow'];

/** Role colors the artist locked: they stay as they are while the rest changes. */
export type Locks = Partial<Record<RoleId, LCH>>;

export interface PanelState {
  base: LCH;
  rule: HarmonyRule;
  /** Whole degrees, 0..180. */
  spread: number;
  /** Whole steps, 0..100. */
  contrast: number;
  valueKey: ValueKey;
  /** Follow the Photoshop foreground color as it changes. */
  follow: boolean;
  /** Locked role colors (see Locks). */
  locks: Locks;
}

export const DEFAULT_BASE_HEX = '#C2B15B';

export function defaultState(): PanelState {
  return {
    base: rgbToOklch(hexToRgb(DEFAULT_BASE_HEX)!),
    rule: 'tetradic',
    spread: 60,
    contrast: 28,
    valueKey: 'full',
    follow: true,
    locks: {},
  };
}

const isRule = (v: unknown): v is HarmonyRule => RULES.some((r) => r.id === v);
const isValueKey = (v: unknown): v is ValueKey => VALUE_KEYS.some((k) => k.id === v);
const whole = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
};

/**
 * Turns anything (saved JSON from an older build, a hand-edited value, junk)
 * into a valid state. Missing or bad fields get their defaults.
 */
export function sanitizeState(raw: unknown): PanelState {
  const d = defaultState();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const b = r.base as Partial<LCH> | undefined;
  const baseOk = !!b && typeof b === 'object' && [b.l, b.c, b.h].every((v) => Number.isFinite(Number(v)) && v !== null);
  return {
    base: baseOk ? toGamut(normalizeLch(b)) : d.base,
    rule: isRule(r.rule) ? r.rule : d.rule,
    spread: whole(r.spread, 0, 180, d.spread),
    contrast: whole(r.contrast, 0, 100, d.contrast),
    valueKey: isValueKey(r.valueKey) ? r.valueKey : d.valueKey,
    follow: typeof r.follow === 'boolean' ? r.follow : d.follow,
    locks: sanitizeLocks(r.locks),
  };
}

function sanitizeLocks(raw: unknown): Locks {
  const out: Locks = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const id of ROLE_IDS) {
    const v = (raw as Record<string, Partial<LCH> | undefined>)[id];
    if (v && typeof v === 'object' && [v.l, v.c, v.h].every((x) => x !== null && Number.isFinite(Number(x)))) {
      out[id] = toGamut(normalizeLch(v));
    }
  }
  return out;
}

/** Locks a role at its current color, or unlocks it. */
export function withLockToggled(s: PanelState, id: RoleId): PanelState {
  const locks = { ...s.locks };
  if (locks[id]) delete locks[id];
  else {
    const role = schemeFor(s).roles.find((r) => r.id === id);
    if (!role) return s;
    locks[id] = role.lch;
  }
  return { ...s, locks };
}

/** Random source, injectable for tests: returns 0 <= x < 1. */
export type Rng = () => number;

/**
 * A random palette that keeps every locked role. A locked dominant becomes
 * the base, so the rest is built around it. The rule, spread and (unless the
 * dominant is locked) base color change; contrast and value key stay.
 */
export function randomState(s: PanelState, rng: Rng = Math.random): PanelState {
  const rule = RULES[Math.floor(rng() * RULES.length) % RULES.length];
  const spread = rule.usesSpread ? Math.round(rule.minSpread + rng() * (Math.min(rule.maxSpread, 60) - rule.minSpread)) : s.spread;
  let base: LCH;
  if (s.locks.dominant) base = s.locks.dominant;
  else {
    const h = rng() * 360, l = 0.45 + rng() * 0.4, rel = 0.35 + rng() * 0.55;
    base = { l, c: rel * maxChroma(l, h), h };
  }
  return withBase({ ...s, rule: rule.id, spread }, base);
}

/** Changing the rule resets spread to that rule's default (when it uses spread). */
export function withRule(s: PanelState, rule: HarmonyRule): PanelState {
  const info = RULES.find((r) => r.id === rule);
  if (!info) return s;
  return { ...s, rule, spread: info.usesSpread ? info.defaultSpread : s.spread };
}

/** Spread in whole degrees, inside the current rule's limits when it uses spread. */
export function withSpread(s: PanelState, spread: number): PanelState {
  const info = RULES.find((r) => r.id === s.rule);
  let v = clampSpread(spread);
  if (info?.usesSpread) v = Math.min(info.maxSpread, Math.max(info.minSpread, v));
  return { ...s, spread: Math.round(v) };
}

export const withContrast = (s: PanelState, contrast: number): PanelState =>
  ({ ...s, contrast: whole(contrast, 0, 100, s.contrast) });

export const withValueKey = (s: PanelState, valueKey: ValueKey): PanelState =>
  (isValueKey(valueKey) ? { ...s, valueKey } : s);

/** A new base color from anywhere (typed, brush, eyedropper): made safe and in gamut. */
export const withBase = (s: PanelState, base: LCH): PanelState =>
  ({ ...s, base: toGamut(normalizeLch(base)) });

/**
 * Wheel disc drag: angle sets hue, distance sets chroma relative to what the
 * hue allows at the current lightness (0..1).
 */
export function withHueChroma(s: PanelState, h: number, rel: number): PanelState {
  const r = Math.min(1, Math.max(0, Number.isFinite(rel) ? rel : 0));
  const l = s.base.l;
  return withBase(s, { l, c: r * maxChroma(l, h), h });
}

/** Lightness bar drag: keeps hue and relative chroma, so the color stays as vivid. */
export function withLightness(s: PanelState, l: number): PanelState {
  const rel = relativeChroma(s.base);
  const L = Math.min(1, Math.max(0, Number.isFinite(l) ? l : s.base.l));
  return withBase(s, { l: L, c: rel * maxChroma(L, s.base.h), h: s.base.h });
}

/**
 * Dragging partner handle `index` (1..) on the wheel to hue `h`: changes the
 * spread, or turns the whole scheme for handles at fixed offsets. The base
 * keeps its lightness and relative chroma.
 */
export function withPartnerDrag(s: PanelState, index: number, h: number): PanelState {
  const next = dragPartner(s.rule, s.base.h, s.spread, index, h);
  let out = next.spread === s.spread ? s : { ...s, spread: next.spread };
  if (next.baseHue !== s.base.h) {
    const rel = relativeChroma(s.base);
    out = withBase(out, { l: s.base.l, c: rel * maxChroma(s.base.l, next.baseHue), h: next.baseHue });
  }
  return out;
}

/** The scheme the panel shows for a state. Same state, same scheme. */
export function schemeFor(s: PanelState): Scheme {
  const scheme = buildScheme({ base: s.base, rule: s.rule, spread: s.spread, contrast: s.contrast, valueKey: s.valueKey });
  const locks = s.locks ?? {};
  if (!Object.keys(locks).length) return scheme;
  const roles = scheme.roles.map((r) => {
    const lch = locks[r.id];
    if (!lch) return r;
    const rgb = lchToDisplayRgb(lch);
    return { ...r, lch, rgb, hex: rgbToHex(rgb) };
  });
  return { ...scheme, roles, warnings: valueWarnings(roles) };
}

/** Same palette (ignores follow), for history and the library. */
export function sameState(a: PanelState, b: PanelState): boolean {
  const key = (s: PanelState) => JSON.stringify([s.base, s.rule, s.spread, s.contrast, s.valueKey, s.locks]);
  return key(a) === key(b);
}

// ---- History -----------------------------------------------------------------------

export interface History { states: PanelState[]; index: number }

export const HISTORY_LIMIT = 30;

export const emptyHistory = (s: PanelState): History => ({ states: [s], index: 0 });

/** Records a settled state. Drops any redo states, skips repeats, keeps the last 30. */
export function pushHistory(h: History, s: PanelState): History {
  if (sameState(h.states[h.index], s)) return h;
  const states = [...h.states.slice(0, h.index + 1), s].slice(-HISTORY_LIMIT);
  return { states, index: states.length - 1 };
}

export const canBack = (h: History) => h.index > 0;
export const canForward = (h: History) => h.index < h.states.length - 1;
export const historyBack = (h: History): History => (canBack(h) ? { ...h, index: h.index - 1 } : h);
export const historyForward = (h: History): History => (canForward(h) ? { ...h, index: h.index + 1 } : h);

/**
 * The smallest tone contrast at or above the current one whose scheme has no
 * value warnings, or null when even 100 can't clear them (for example a
 * narrow value key with a base at the edge of its range). Used by the panel's
 * "Fix" action, so it never lowers contrast the artist already chose.
 */
export function contrastToClear(s: PanelState): number | null {
  for (let c = s.contrast; c <= 100; c++) {
    if (schemeFor({ ...s, contrast: c }).warnings.length === 0) return c;
  }
  return null;
}
