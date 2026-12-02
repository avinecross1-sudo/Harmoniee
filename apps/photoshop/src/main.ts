import {
  HarmonyRule, LCH, RULES, Scheme, WARNING_TEXT, buildScheme, hexToRgb, lchToDisplayRgb,
  maxChroma, relativeChroma, rgbToHex, rgbToHsl, rgbToOklch, scale, shades, tints, toGamut, tones,
  RGB,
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
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function saveState() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
}

const hexOf = (lch: LCH) => rgbToHex(lchToDisplayRgb(lch));
const grayOf = (l: number) => hexOf({ l, c: 0, h: 0 });

function setStatus(msg: string) {
  $('status').textContent = msg;
}

// ---- Rendering -------------------------------------------------------------

const wheel = new Wheel($<HTMLCanvasElement>('wheel'), $('hueStrip'), {
  onHue(h) {
    const rel = relativeChroma(state.base);
    state.base = toGamut({ l: state.base.l, c: rel * maxChroma(state.base.l, h), h });
    update();
  },
  onLightChroma(l, rel) {
    state.base = toGamut({ l, c: rel * maxChroma(l, state.base.h), h: state.base.h });
    update();
  },
});

function renderHeader() {
  const rgb = lchToDisplayRgb(state.base);
  const hex = rgbToHex(rgb);
  const hsl = rgbToHsl(rgb);
  const b = state.base;
  $('baseChip').style.backgroundColor = hex;
  const hexInput = $<HTMLInputElement>('hexInput');
  if (document.activeElement !== hexInput) hexInput.value = hex;
  $('readouts').textContent =
    `RGB ${rgb.r}, ${rgb.g}, ${rgb.b} · HSL ${Math.round(hsl.h)}, ${Math.round(hsl.s)}, ${Math.round(hsl.l)} · ` +
    `OKLCH ${b.l.toFixed(2)}, ${b.c.toFixed(2)}, ${Math.round(b.h)}`;

  $<HTMLInputElement>('lInput').value = String(Math.round(b.l * 100));
  $('lVal').textContent = b.l.toFixed(2);
  const rel = relativeChroma(b);
  $<HTMLInputElement>('cInput').value = String(Math.round(rel * 100));
  $('cVal').textContent = `${Math.round(rel * 100)}%`;
}

function renderControls() {
  const info = RULES.find((r) => r.id === state.rule)!;
  $<HTMLSelectElement>('ruleSelect').value = state.rule;
  $<HTMLInputElement>('spreadInput').value = String(state.spread);
  $('spreadVal').textContent = info.usesSpread ? `${state.spread}°` : '';
  $('spreadRow').style.opacity = info.usesSpread ? '1' : '0.4';
  $<HTMLInputElement>('spreadInput').disabled = !info.usesSpread;
  $<HTMLInputElement>('contrastInput').value = String(state.contrast);
  $('contrastVal').textContent = String(state.contrast);
}

function renderRoles() {
  const box = $('roles');
  box.innerHTML = '';
  for (const role of scheme.roles) {
    const row = document.createElement('div');
    row.className = 'role';
    row.title = `${role.hex} · click to set the brush color`;

    const chip = document.createElement('div');
    chip.className = 'chip';
    chip.style.backgroundColor = role.hex;

    const text = document.createElement('div');
    text.className = 'col name';
    const name = document.createElement('div');
    name.textContent = role.share ? `${role.label} (${Math.round(role.share * 100)}%)` : role.label;
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = role.hint;
    text.appendChild(name);
    text.appendChild(hint);

    const gray = document.createElement('div');
    gray.className = 'gray';
    gray.title = `Value ${role.lch.l.toFixed(2)}`;
    gray.style.backgroundColor = grayOf(role.lch.l);

    row.appendChild(chip);
    row.appendChild(text);
    row.appendChild(gray);
    row.addEventListener('click', () => pickColor(role.rgb, role.label));
    box.appendChild(row);
  }

  const warn = $('warnings');
  warn.innerHTML = '';
  for (const w of scheme.warnings) {
    const d = document.createElement('div');
    d.className = 'warning';
    d.textContent = WARNING_TEXT[w];
    warn.appendChild(d);
  }
}

let variationsOpen = false;

function renderVariations() {
  const box = $('variations');
  if (!variationsOpen) return;
  box.innerHTML = '';
  const base = state.base;
  const { colors: scaleColors, baseIndex } = scale(base);
  const rows: [string, LCH[], number][] = [
    ['Scale 50 to 950', scaleColors, baseIndex],
    ['Tints', tints(base), 0],
    ['Shades', shades(base), 0],
    ['Tones', tones(base), 0],
  ];
  for (const [label, colors, baseIdx] of rows) {
    const row = document.createElement('div');
    row.className = 'varRow';
    const lbl = document.createElement('div');
    lbl.className = 'lbl';
    lbl.textContent = label;
    const strip = document.createElement('div');
    strip.className = 'strip';
    colors.forEach((c, i) => {
      const cell = document.createElement('div');
      const rgb = lchToDisplayRgb(c);
      cell.style.backgroundColor = rgbToHex(rgb);
      cell.title = rgbToHex(rgb);
      if (i === baseIdx) cell.className = 'base';
      cell.addEventListener('click', () => pickColor(rgb, label));
      strip.appendChild(cell);
    });
    row.appendChild(lbl);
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
  saveState();
}

// ---- Photoshop actions -------------------------------------------------------

async function pickColor(rgb: RGB, label: string) {
  if (!inPhotoshop) { setStatus(`${rgbToHex(rgb)} (preview mode, not in Photoshop)`); return; }
  try {
    suppressFollowUntil = Date.now() + 800;
    await setForeground(rgb);
    setStatus(`Brush set to ${label} ${rgbToHex(rgb)}`);
  } catch (e) {
    setStatus(`Could not set the brush color: ${(e as Error).message}`);
  }
}

function baseFromForeground(announce: boolean) {
  const fg = getForeground();
  if (!fg) { if (announce) setStatus('Open in Photoshop to read the brush color'); return; }
  state.base = toGamut(rgbToOklch(fg));
  update();
  if (announce) setStatus(`Base set from brush ${rgbToHex(fg)}`);
}

async function addAllSwatches() {
  if (!inPhotoshop) { setStatus('Open in Photoshop to add swatches'); return; }
  const rule = RULES.find((r) => r.id === state.rule)!.label;
  const list = scheme.roles.map((r) => ({
    name: `Harmoniee ${rule}: ${r.label}${r.share ? ` ${Math.round(r.share * 100)}%` : ''} ${r.hex}`,
    rgb: r.rgb,
  }));
  try {
    await addSwatches(list);
    setStatus(`Added ${list.length} swatches to the Swatches panel`);
  } catch (e) {
    setStatus(`Could not add swatches: ${(e as Error).message}`);
  }
}

// ---- Wiring ------------------------------------------------------------------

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
    update();
  });

  const num = (id: string) => Number($<HTMLInputElement>(id).value);
  $('spreadInput').addEventListener('input', () => { state.spread = num('spreadInput'); update(); });
  $('contrastInput').addEventListener('input', () => { state.contrast = num('contrastInput'); update(); });
  $('lInput').addEventListener('input', () => {
    const l = num('lInput') / 100;
    const rel = relativeChroma(state.base);
    state.base = toGamut({ l, c: rel * maxChroma(l, state.base.h), h: state.base.h });
    update();
  });
  $('cInput').addEventListener('input', () => {
    const rel = num('cInput') / 100;
    state.base = toGamut({ ...state.base, c: rel * maxChroma(state.base.l, state.base.h) });
    update();
  });

  const hexInput = $<HTMLInputElement>('hexInput');
  const applyHex = () => {
    const rgb = hexToRgb(hexInput.value);
    if (!rgb) { setStatus('Type a hex color like #C2B15B'); return; }
    state.base = rgbToOklch(rgb);
    update();
  };
  hexInput.addEventListener('change', applyHex);
  hexInput.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Enter') applyHex(); });

  $('fromFg').addEventListener('click', () => baseFromForeground(true));
  const follow = $<HTMLInputElement>('followFg');
  follow.checked = state.follow;
  follow.addEventListener('change', () => { state.follow = follow.checked; saveState(); });
  onForegroundChange(() => {
    if (!state.follow || Date.now() < suppressFollowUntil) return;
    baseFromForeground(false);
  });

  $('toggleVariations').addEventListener('click', () => {
    variationsOpen = !variationsOpen;
    $('variations').classList.toggle('hidden', !variationsOpen);
    $('toggleVariations').innerHTML = `${variationsOpen ? '&#9662;' : '&#9656;'} Variations`;
    renderVariations();
  });

  $('addSwatches').addEventListener('click', addAllSwatches);

  update();
  setStatus(
    `${inPhotoshop ? 'Connected to Photoshop' : 'Preview mode (not in Photoshop)'} · wheel: ${wheel.mode}`,
  );
}

init();
