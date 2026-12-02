import {
  HarmonyRule, LCH, RGB, RULES, Role, Scheme, WARNING_TEXT, buildScheme, hexToRgb, lchToDisplayRgb,
  maxChroma, relativeChroma, rgbToHex, rgbToOklch, scale, shades, tints, toGamut, tones,
} from '@harmoniee/color-core';
import { addSwatches, getForeground, inPhotoshop, onForegroundChange, setForeground } from './ps';
import { Wheel } from './wheel';

interface State {
  base: LCH;
  rule: HarmonyRule;
  spread: number;
  contrast: number;
  follow: boolean;
}

const STORE_KEY = 'harmoniee.state.v1';
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const state: State = loadState();
let scheme: Scheme;
/** Ignore foreground events caused by our own writes for this long. */
let suppressFollowUntil = 0;

function loadState(): State {
  const fallback: State = {
    base: rgbToOklch(hexToRgb('#C2B15B')!),
    rule: 'tetradic',
    spread: 60,
    contrast: 28,
    follow: true,
  };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return fallback;
    const s = { ...fallback, ...JSON.parse(raw) } as State;
    // Older builds could save fractional slider values.
    s.spread = Math.round(s.spread);
    s.contrast = Math.round(s.contrast);
    return s;
  } catch {
    return fallback;
  }
}

function saveState() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
}

const hexOf = (lch: LCH) => rgbToHex(lchToDisplayRgb(lch));
const grayOf = (l: number) => hexOf({ l, c: 0, h: 0 });
const setStatus = (msg: string) => { $('status').textContent = msg; };

// Display widths for the proportion bar. Nuance and shadow have no fixed share,
// so they get small slivers that are still easy to click.
const BAR_WIDTH: Record<string, number> = { dominant: 60, secondary: 30, accent: 10, nuance: 5, shadow: 5 };
const shareText = (r: Role) => (r.share ? `${Math.round(r.share * 100)}%` : '');
const hintText = (r: Role) => `${r.label}${r.share ? ` ${shareText(r)}` : ''}: ${r.hint}`;

// ---- Wheel ---------------------------------------------------------------------

const wheel = new Wheel($('wheel'), $('lightBar'), {
  onHueChroma(h, rel) {
    state.base = toGamut({ l: state.base.l, c: rel * maxChroma(state.base.l, h), h });
    scheduleUpdate();
  },
  onLightness(l) {
    const rel = relativeChroma(state.base);
    state.base = toGamut({ l, c: rel * maxChroma(l, state.base.h), h: state.base.h });
    scheduleUpdate();
  },
});

// ---- Rendering -------------------------------------------------------------------

function renderHeader() {
  const rgb = lchToDisplayRgb(state.base);
  const hex = rgbToHex(rgb);
  const b = state.base;
  $('baseChip').style.backgroundColor = hex;
  $('hexText').textContent = hex;
  $('roOklch').textContent = `OKLCH ${b.l.toFixed(2)} ${b.c.toFixed(2)} ${Math.round(b.h)}°`;
  $('baseChip').title = `Base color, RGB ${rgb.r} ${rgb.g} ${rgb.b}`;

  // The UI accent follows the base color; text on it flips for contrast.
  document.body.style.setProperty('--accent', hex);
  document.body.style.setProperty('--on-accent', b.l > 0.62 ? '#1a1a1a' : '#ffffff');
}

function renderControls() {
  const info = RULES.find((r) => r.id === state.rule)!;
  $<HTMLSelectElement>('ruleSelect').value = state.rule;
  $<HTMLInputElement>('spreadInput').value = String(state.spread);
  $('spreadVal').textContent = info.usesSpread ? `${state.spread}°` : '--';
  $('spreadRow').classList.toggle('disabled', !info.usesSpread);
  $<HTMLInputElement>('spreadInput').disabled = !info.usesSpread;
  $<HTMLInputElement>('contrastInput').value = String(state.contrast);
  $('contrastVal').textContent = String(state.contrast);
}

interface RoleRow { chip: HTMLElement; value: HTMLElement; bar: HTMLElement; barValue: HTMLElement }
const rows: RoleRow[] = [];
/** What the hint line shows while the pointer is over a row or band; null = default. */
let hovering: (() => string) | null = null;

/** Builds rows and bar segments once; later renders only change colors. */
function renderRoles() {
  scheme.roles.forEach((role, i) => {
    let r = rows[i];
    if (!r) r = rows[i] = buildRoleRow(role, i);
    r.chip.style.backgroundColor = role.hex;
    r.value.style.backgroundColor = grayOf(role.lch.l);
    r.value.title = `Value ${Math.round(role.lch.l * 100)}`;
    r.bar.style.backgroundColor = role.hex;
    r.barValue.style.backgroundColor = grayOf(role.lch.l);
  });
  renderHint();
}

/**
 * One fixed-height hint line carries guidance, value warnings and hover
 * details, so changing colors never pushes the layout up or down.
 */
function renderHint() {
  const hint = $('hint');
  if (hovering) {
    hint.textContent = hovering();
    hint.classList.remove('warn');
  } else if (scheme.warnings.length) {
    hint.textContent = WARNING_TEXT[scheme.warnings[0]];
    hint.classList.add('warn');
  } else {
    hint.textContent = 'Cover about 60% with the dominant, 30% secondary, 10% accent.';
    hint.classList.remove('warn');
  }
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function hover(target: HTMLElement, text: () => string) {
  target.addEventListener('mouseenter', () => { hovering = text; renderHint(); });
  target.addEventListener('mouseleave', () => { hovering = null; renderHint(); });
}

function buildRoleRow(role: Role, i: number): RoleRow {
  // Read the current role at event time, not the one from when the row was built.
  const current = () => scheme.roles[i];

  const row = el('div', 'role');
  const chip = el('div', 'chip');
  const value = el('div', 'value');
  row.appendChild(chip);
  row.appendChild(el('div', 'name', role.label));
  row.appendChild(el('div', 'share', shareText(role)));
  row.appendChild(value);
  row.title = 'Set as brush color';
  row.addEventListener('click', () => pickColor(current().rgb, current().label));
  hover(row, () => hintText(current()));
  $('roles').appendChild(row);

  // Proportion bar band: hover shows the hex, click copies it.
  const bar = el('div', '');
  bar.style.flex = String(BAR_WIDTH[role.id]);
  bar.addEventListener('click', () => copyHex(current().hex, current().label));
  hover(bar, () => `${current().label}${current().share ? ` ${shareText(current())}` : ''}   ${current().hex}   Click to copy`);
  $('mixColor').appendChild(bar);
  const barValue = el('div', '');
  barValue.style.flex = String(BAR_WIDTH[role.id]);
  $('mixValue').appendChild(barValue);

  return { chip, value, bar, barValue };
}

async function copyHex(hex: string, label: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const clip: any = typeof navigator !== 'undefined' ? navigator.clipboard : null;
  try {
    if (clip?.setContent) await clip.setContent({ 'text/plain': hex }); // UXP
    else if (clip?.writeText) await clip.writeText(hex); // browser preview
    else throw new Error('clipboard unavailable');
    setStatus(`Copied ${label} ${hex}`);
  } catch (e) {
    setStatus(`Couldn't copy ${hex}: ${(e as Error).message}`);
  }
}

let variationsOpen = false;

function renderVariations() {
  if (!variationsOpen) return;
  const box = $('variations');
  box.innerHTML = '';
  const base = state.base;
  const { colors: scaleColors, baseIndex } = scale(base);
  const groups: [string, LCH[], number][] = [
    ['Scale 50 to 950', scaleColors, baseIndex],
    ['Tints', tints(base), 0],
    ['Shades', shades(base), 0],
    ['Tones', tones(base), 0],
  ];
  for (const [label, colors, baseIdx] of groups) {
    const row = el('div', 'varRow');
    row.appendChild(el('div', 'lbl', label));
    const strip = el('div', 'strip');
    colors.forEach((c, i) => {
      const rgb = lchToDisplayRgb(c);
      const cell = el('div', i === baseIdx ? 'base' : '');
      cell.style.backgroundColor = rgbToHex(rgb);
      cell.title = rgbToHex(rgb);
      cell.addEventListener('click', () => pickColor(rgb, label));
      strip.appendChild(cell);
    });
    row.appendChild(strip);
    box.appendChild(row);
  }
}

function update() {
  scheme = buildScheme({
    base: state.base, rule: state.rule, spread: state.spread, contrast: state.contrast,
  });
  renderHeader();
  renderControls();
  wheel.draw(state.base, scheme.harmony);
  renderRoles();
  renderVariations();
  scheduleSave();
}

// Sliders and wheel drags fire many events per frame; coalesce them into one
// render per animation frame so the panel stays responsive.
let frameQueued = false;
const nextFrame: (cb: () => void) => void =
  typeof requestAnimationFrame === 'function' ? (cb) => { requestAnimationFrame(cb); } : (cb) => { setTimeout(cb, 16); };

function scheduleUpdate() {
  if (frameQueued) return;
  frameQueued = true;
  nextFrame(() => {
    frameQueued = false;
    update();
  });
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveState, 400);
}

// ---- Photoshop actions -------------------------------------------------------------

async function pickColor(rgb: RGB, label: string) {
  if (!inPhotoshop) { setStatus(`${rgbToHex(rgb)} (preview, not in Photoshop)`); return; }
  try {
    suppressFollowUntil = Date.now() + 800;
    await setForeground(rgb);
    setStatus(`Brush set to ${label} ${rgbToHex(rgb)}`);
  } catch (e) {
    setStatus(`Couldn't set the brush color: ${(e as Error).message}`);
  }
}

function baseFromForeground(announce: boolean) {
  const fg = getForeground();
  if (!fg) { if (announce) setStatus('Open in Photoshop to read the brush color'); return; }
  state.base = toGamut(rgbToOklch(fg));
  scheduleUpdate();
  if (announce) setStatus(`Base set from brush ${rgbToHex(fg)}`);
}

async function addAllSwatches() {
  if (!inPhotoshop) { setStatus('Open in Photoshop to add swatches'); return; }
  const rule = RULES.find((r) => r.id === state.rule)!.label;
  const list = scheme.roles.map((r) => ({
    name: `Harmoniee ${rule}: ${r.label}${r.share ? ` ${shareText(r)}` : ''} ${r.hex}`,
    rgb: r.rgb,
  }));
  try {
    await addSwatches(list);
    setStatus(`Added ${list.length} swatches`);
  } catch (e) {
    setStatus(`Couldn't add swatches: ${(e as Error).message}`);
  }
}

// ---- Wiring ------------------------------------------------------------------------

/** Click or Enter/Space on a plain element used as a button. */
function onPress(target: HTMLElement, fn: () => void) {
  target.addEventListener('click', fn);
  target.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); }
  });
}

/**
 * Photoshop's <sp-checkbox> follows the host theme. Outside Photoshop (browser
 * preview) it doesn't exist, so swap in a native checkbox with the same label.
 */
function followCheckbox(): { checked: boolean; addEventListener: HTMLElement['addEventListener'] } {
  const sp = $('followFg') as HTMLElement & { checked: boolean };
  if (inPhotoshop) return sp;
  const label = document.createElement('label');
  label.className = 'nativeCheck';
  const box = document.createElement('input');
  box.type = 'checkbox';
  label.appendChild(box);
  label.appendChild(document.createTextNode('Follow brush color'));
  sp.replaceWith(label);
  return box;
}

function init() {
  const select = $<HTMLSelectElement>('ruleSelect');
  for (const r of RULES) {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = r.label;
    select.appendChild(opt);
  }
  select.addEventListener('change', () => {
    state.rule = select.value as HarmonyRule;
    const info = RULES.find((r) => r.id === state.rule)!;
    if (info.usesSpread) state.spread = info.defaultSpread;
    scheduleUpdate();
  });

  // UXP range inputs report fractional values; keep the model in whole steps.
  const num = (id: string) => Math.round(Number($<HTMLInputElement>(id).value));
  $('spreadInput').addEventListener('input', () => { state.spread = num('spreadInput'); scheduleUpdate(); });
  $('contrastInput').addEventListener('input', () => { state.contrast = num('contrastInput'); scheduleUpdate(); });

  // Hex field: shows text; click to edit, Enter or leaving the field applies it.
  const hexField = $('hexField'), hexText = $('hexText'), hexInput = $<HTMLInputElement>('hexInput');
  const endEdit = (apply: boolean) => {
    if (hexInput.classList.contains('hidden')) return;
    if (apply) {
      const rgb = hexToRgb(hexInput.value);
      if (rgb) { state.base = rgbToOklch(rgb); scheduleUpdate(); }
      else setStatus('Type a hex color like #C2B15B');
    }
    hexInput.classList.add('hidden');
    hexText.classList.remove('hidden');
  };
  hexField.addEventListener('click', () => {
    if (!hexInput.classList.contains('hidden')) return;
    hexInput.value = hexText.textContent ?? '';
    hexText.classList.add('hidden');
    hexInput.classList.remove('hidden');
    hexInput.focus();
    hexInput.select();
  });
  hexInput.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter') endEdit(true);
    if (e.key === 'Escape') endEdit(false);
  });
  hexInput.addEventListener('blur', () => endEdit(true));

  onPress($('fromFg'), () => baseFromForeground(true));
  const follow = followCheckbox();
  follow.checked = state.follow;
  follow.addEventListener('change', () => { state.follow = !!follow.checked; saveState(); });
  onForegroundChange(() => {
    if (!state.follow || Date.now() < suppressFollowUntil) return;
    baseFromForeground(false);
  });

  const toggle = $('toggleVariations');
  const setToggle = () => { toggle.textContent = `${variationsOpen ? '▾' : '▸'}  Variations`; };
  setToggle();
  onPress(toggle, () => {
    variationsOpen = !variationsOpen;
    $('variations').classList.toggle('hidden', !variationsOpen);
    setToggle();
    renderVariations();
  });

  onPress($('addSwatches'), addAllSwatches);

  // Browser preview only: #expand opens every section for review screenshots.
  if (typeof location !== 'undefined' && location.hash === '#expand') toggle.click();

  update();
  setStatus(inPhotoshop ? '' : 'Preview mode, not in Photoshop');
}

init();
