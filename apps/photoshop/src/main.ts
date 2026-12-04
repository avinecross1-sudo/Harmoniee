import {
  History, ROLE_IDS, SavedPalette, SchemeCheck, addToLibrary, canBack, canForward, emptyHistory, historyBack, historyForward,
  libraryAse, libraryJson, pushHistory, randomState, removeFromLibrary, sameState, sanitizeLibrary,
  savePalette, schemeCheck, withLockToggled,
  CARD_STYLES, CardStyle, RoleId, applyLut, encodeAco, gradientStops, planRecolor, recolorLut, samplePixels, paletteCard, printShift, safeFileName, swatchGroupName, swatchList,
  HarmonyRule, LCH, PALETTE_FORMATS, PaletteFormat, PanelState, RGB, RULES, Role, Scheme, VALUE_KEYS,
  ValueKey, WARNING_ROLES, WARNING_TEXT, contrastToClear, lchToDisplayRgb, paletteText, parseColor,
  rgbToHex, rgbToOklch, sanitizeState, scale, schemeFor, shades, tints, tones, withBase, withContrast,
  withHueChroma, withLightness, withPartnerDrag, withRule, withValueKey,
  EXPORT_FORMATS, ExportFormat, exportScheme,
} from '@harmoniee/color-core';
import {
  openTextFile, readComposite, saveFile,
  activeDoc, activeLayerInfo, addFillLayer, addGradientMap, addSwatchGroup, recolorToNewLayer, toggleValueCheck,
  valueCheckOn, cmykRoundTrip, drawPaletteCard, getForeground, inPhotoshop, onDocumentChange,
  onForegroundChange, setForeground,
} from './ps';
import { extras, sampleCenter } from './extras';
import { initTheme } from './theme';
import { Wheel } from './wheel';

const STORE_KEY = 'harmoniee.state.v1';
const AI_FORMAT_KEY = 'harmoniee.aiFormat';
const CARD_STYLE_KEY = 'harmoniee.cardStyle';
const APPLY_KEY = 'harmoniee.apply';
const LIBRARY_KEY = 'harmoniee.library.v1';
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let state: PanelState = loadState();
let scheme: Scheme;
/** Ignore foreground events caused by our own writes for this long. */
let suppressFollowUntil = 0;

/** Saved state from any older build is repaired field by field (see sanitizeState). */
function loadState(): PanelState {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return sanitizeState(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizeState(null);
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

// ---- Wheel ---------------------------------------------------------------------

const wheel = new Wheel($('wheel'), $('lightBar'), {
  onHueChroma(h, rel) {
    state = withHueChroma(state, h, rel);
    scheduleUpdate();
  },
  onLightness(l) {
    state = withLightness(state, l);
    scheduleUpdate();
  },
  onPartner(index, h) {
    const before = state.spread;
    state = withPartnerDrag(state, index, h);
    // There is no spread slider, so say the angle while it changes.
    if (state.spread !== before) setStatus(`Spread ${state.spread}°`);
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
  $<HTMLSelectElement>('ruleSelect').value = state.rule;
  $<HTMLInputElement>('contrastInput').value = String(state.contrast);
  $('contrastVal').textContent = String(state.contrast);
  const chips = $('valueKeys').children;
  VALUE_KEYS.forEach((k, i) => chips[i]?.classList.toggle('on', k.id === state.valueKey));
}

interface Band { bar: HTMLElement; barValue: HTMLElement; mark: HTMLElement }
const bands: Band[] = [];
/** What the hint line shows while the pointer is over a band; null = default. */
let hovering: (() => string) | null = null;

/** Builds the bar bands once; later renders only change colors. */
function renderRoles() {
  scheme.roles.forEach((role, i) => {
    const b = bands[i] ?? (bands[i] = buildBand(role, i, scheme.roles.length));
    b.bar.style.backgroundColor = role.hex;
    b.barValue.style.backgroundColor = grayOf(role.lch.l);
  });
  // Mark the roles a value warning is about; flat values mark the whole strip.
  const flagged = new Set(scheme.warnings.flatMap((w) => WARNING_ROLES[w]));
  scheme.roles.forEach((role, i) => bands[i].barValue.classList.toggle('warn', flagged.has(role.id)));
  $('mixValue').classList.toggle('warnAll', scheme.warnings.includes('flat-values'));
  renderPrintMarks();
  renderHint();
}

/**
 * One fixed-height hint line carries guidance, value warnings and hover
 * details, so changing colors never pushes the layout up or down.
 */
function renderHint() {
  const hint = $('hint');
  // "Fix" shows only with a warning that more tone contrast can clear.
  const fixable = !hovering && scheme.warnings.length > 0 && contrastToClear(state) !== null;
  $('fixWarning').classList.toggle('hidden', !fixable);
  if (hovering) {
    hint.textContent = hovering();
    hint.classList.remove('warn');
  } else if (scheme.warnings.length) {
    hint.textContent = WARNING_TEXT[scheme.warnings[0]];
    hint.classList.add('warn');
  } else if (printShifts.some(Boolean)) {
    const n = printShifts.filter(Boolean).length;
    hint.textContent = `${n === 1 ? '1 role' : `${n} roles`} will print duller in this CMYK document (dotted). Hover for details.`;
    hint.classList.remove('warn');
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

/**
 * One band of the proportion bar (and its value strip). Hover shows the role,
 * its hex and how to use it; click sets the brush color and copies the hex.
 */
function buildBand(role: Role, i: number, count: number): Band {
  // Read the current role at event time, not the one from when the band was built.
  const current = () => scheme.roles[i];
  const ends = (i === 0 ? ' endL' : '') + (i === count - 1 ? ' endR' : '');

  const bar = el('div', ends.trim());
  bar.style.flex = String(BAR_WIDTH[role.id]);
  bar.addEventListener('click', async () => {
    const r = current();
    await pickColor(r.rgb, r.label);
    // The standalone app's pickColor already copies; the plugin also sets the brush.
    if (!extras) await copyHex(r.hex, r.label);
  });
  hover(bar, () => {
    const r = current();
    const print = printShifts[i] ? ` Prints as ${printShifts[i]} in CMYK.` : '';
    return `${r.label}${r.share ? ` ${shareText(r)}` : ''}  ${r.hex}. ${r.hint}.${print} ${extras ? 'Click to copy the hex.' : 'Click to use as brush and copy.'}`;
  });
  const mark = el('span', 'printMark hidden');
  mark.title = 'Shifts in CMYK print';
  bar.appendChild(mark);
  $('mixColor').appendChild(bar);

  const barValue = el('div', ends.trim());
  barValue.style.flex = String(BAR_WIDTH[role.id]);
  barValue.title = 'Value (grayscale) of each role';
  $('mixValue').appendChild(barValue);

  return { bar, barValue, mark };
}

/** Copies text to the clipboard (UXP or browser). Throws if neither works. */
async function copyText(text: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const clip: any = typeof navigator !== 'undefined' ? navigator.clipboard : null;
  if (clip?.setContent) await clip.setContent({ 'text/plain': text }); // UXP
  else if (clip?.writeText) {
    // Browser and standalone app; some webviews refuse without focus, so fall back.
    try { await clip.writeText(text); } catch (e) { if (!legacyCopy(text)) throw e; }
  } else if (!legacyCopy(text)) throw new Error('clipboard unavailable');
}

/** Clipboard fallback for webviews without navigator.clipboard. */
function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

async function copyHex(hex: string, label: string) {
  try {
    await copyText(hex);
    setStatus(inPhotoshop ? `Brush set to ${label}, ${hex} copied` : `Copied ${label} ${hex}`);
  } catch (e) {
    setStatus(`Couldn't copy ${hex}: ${(e as Error).message}`);
  }
}

// ---- CMYK print check ----------------------------------------------------------------

/** For each role: the hex it prints as when it shifts in the active CMYK document, else null. */
let printShifts: (string | null)[] = [];
let printTimer: ReturnType<typeof setTimeout> | null = null;

function schedulePrintCheck() {
  if (!inPhotoshop) return;
  if (printTimer) clearTimeout(printTimer);
  printTimer = setTimeout(runPrintCheck, 250);
}

function runPrintCheck() {
  const doc = activeDoc();
  let next: (string | null)[] = [];
  if (doc?.mode === 'cmyk') {
    const back = cmykRoundTrip(scheme.roles.map((r) => r.rgb));
    next = scheme.roles.map((r, i) => {
      const b = back[i];
      return b && printShift(r.rgb, b).shifts ? rgbToHex(b) : null;
    });
  }
  if (next.join() === printShifts.join()) return;
  printShifts = next;
  renderPrintMarks();
  renderHint();
}

function renderPrintMarks() {
  bands.forEach((b, i) => {
    b.mark.classList.toggle('hidden', !printShifts[i]);
    b.mark.classList.toggle('dark', (scheme.roles[i]?.lch.l ?? 0) > 0.62);
  });
}

// ---- AI recolor palette --------------------------------------------------------------

let aiOpen = false;
let aiFormat: PaletteFormat = loadAiFormat();

function loadAiFormat(): PaletteFormat {
  try {
    const v = localStorage.getItem(AI_FORMAT_KEY);
    if (PALETTE_FORMATS.some((f) => f.id === v)) return v as PaletteFormat;
  } catch { /* storage unavailable */ }
  return 'prompt';
}

/** Keeps the preview in step with the scheme while the box is open. */
function renderAi() {
  if (!aiOpen || !scheme) return;
  $('aiText').textContent = paletteText(scheme, aiFormat);
  $('aiText').classList.toggle('mono', aiFormat !== 'prompt');
  $('aiHint').textContent = PALETTE_FORMATS.find((f) => f.id === aiFormat)!.hint;
  const chips = $('aiFormats').children;
  PALETTE_FORMATS.forEach((f, i) => chips[i]?.classList.toggle('on', f.id === aiFormat));
}

async function copyAi() {
  const what: Record<PaletteFormat, string> = { prompt: 'recolor prompt', list: 'hex list', json: 'palette JSON' };
  try {
    await copyText(paletteText(scheme, aiFormat));
    setStatus(`Copied the ${what[aiFormat]}. Paste it into your AI recolor tool.`);
  } catch (e) {
    setStatus(`Couldn't copy the palette: ${(e as Error).message}`);
  }
}

function setAiOpen(open: boolean) {
  aiOpen = open;
  $('aiBox').classList.toggle('hidden', !open);
  renderAi();
}

function initAi() {
  const box = $('aiFormats');
  for (const f of PALETTE_FORMATS) {
    const chip = el('div', '', f.label);
    chip.title = f.hint;
    onPress(chip, () => {
      aiFormat = f.id;
      try { localStorage.setItem(AI_FORMAT_KEY, f.id); } catch { /* storage unavailable */ }
      renderAi();
      copyAi();
    });
    box.appendChild(chip);
  }
  // Extract opens the box and copies straight away, so one press is enough.
  onPress($('extractPalette'), () => { setAiOpen(true); copyAi(); });
  onPress($('aiCopy'), copyAi);
  onPress($('aiClose'), () => setAiOpen(false));
}

let variationsOpen = false;
/** Which color the variations are for: the base or one of the roles. */
let varFor: 'base' | RoleId = 'base';

// ---- Role dots: a row of small color squares to pick a role ----------------------------

interface Dots { render: (selected: string) => void }

function roleDots(container: HTMLElement, withBase: boolean, onPick: (id: string) => void): Dots {
  const ids = [...(withBase ? ['base'] : []), ...schemeFor(state).roles.map((r) => r.id)];
  const dots = ids.map((id) => {
    const d = el('div', 'dot');
    d.setAttribute('role', 'button');
    d.tabIndex = 0;
    onPress(d, () => onPick(id));
    container.appendChild(d);
    return d;
  });
  return {
    render(selected) {
      ids.forEach((id, i) => {
        const role = scheme.roles.find((r) => r.id === id);
        const hex = role ? role.hex : hexOf(state.base);
        dots[i].style.backgroundColor = hex;
        dots[i].title = role ? `${role.label} ${role.hex}` : `Base ${hex}`;
        dots[i].classList.toggle('on', id === selected);
      });
    },
  };
}

let varDots: Dots | null = null;

function renderVariations() {
  if (!variationsOpen) return;
  varDots?.render(varFor);
  const box = $('variations');
  box.innerHTML = '';
  const role = scheme.roles.find((r) => r.id === varFor);
  const base = role ? role.lch : state.base;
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
      const cell = el('div', [i === baseIdx ? 'base' : '', i === 0 ? 'endL' : '', i === colors.length - 1 ? 'endR' : ''].join(' ').trim());
      cell.style.backgroundColor = rgbToHex(rgb);
      cell.title = rgbToHex(rgb);
      cell.addEventListener('click', () => pickColor(rgb, `${role ? role.label : 'base'} ${label.toLowerCase()}`));
      strip.appendChild(cell);
    });
    row.appendChild(strip);
    box.appendChild(row);
  }
}

function update() {
  scheme = schemeFor(state);
  renderHeader();
  renderControls();
  wheel.draw(state.base, scheme.harmony);
  renderRoles();
  renderVariations();
  renderApply();
  renderExplore();
  renderLibrary();
  renderCheck();
  renderAi();
  scheduleSave();
  schedulePrintCheck();
  scheduleHistory();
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

// ---- Explore: locks, random, history (M5) ----------------------------------------------

let history: History = emptyHistory(state);
let historyTimer: ReturnType<typeof setTimeout> | null = null;
/** True while showing a history step, so it isn't recorded again. */
let navigating = false;

/** Records the state once it has settled (no change for 700 ms). */
function scheduleHistory() {
  if (navigating) { navigating = false; return; }
  if (historyTimer) clearTimeout(historyTimer);
  historyTimer = setTimeout(() => { history = pushHistory(history, state); renderExplore(); }, 700);
}

function goHistory(dir: -1 | 1) {
  // Record a change that hasn't settled yet, so Back returns to it later.
  if (historyTimer) { clearTimeout(historyTimer); historyTimer = null; history = pushHistory(history, state); }
  const next = dir < 0 ? historyBack(history) : historyForward(history);
  if (next === history) return;
  history = next;
  navigating = true;
  state = { ...history.states[history.index], follow: state.follow };
  scheduleUpdate();
  setStatus(`Palette ${history.index + 1} of ${history.states.length}`);
}

const lockDotEls: HTMLElement[] = [];

function renderExplore() {
  if (!scheme) return;
  ROLE_IDS.forEach((id, i) => {
    const d = lockDotEls[i];
    if (!d) return;
    const role = scheme.roles.find((r) => r.id === id)!;
    const locked = !!state.locks[id];
    d.style.backgroundColor = role.hex;
    d.classList.toggle('on', locked);
    d.title = locked ? `${role.label} ${role.hex} is locked. Click to unlock` : `Lock ${role.label} ${role.hex} so Random keeps it`;
  });
  $('histBack').classList.toggle('disabled', !canBack(history));
  $('histFwd').classList.toggle('disabled', !canForward(history));
}

function initExplore() {
  ROLE_IDS.forEach((id) => {
    const d = el('div', 'dot');
    d.setAttribute('role', 'button');
    d.tabIndex = 0;
    onPress(d, () => {
      state = withLockToggled(state, id);
      scheduleUpdate();
      const label = scheme.roles.find((r) => r.id === id)!.label;
      setStatus(state.locks[id] ? `${label} locked. Random and color changes keep it` : `${label} unlocked`);
    });
    $('lockDots').appendChild(d);
    lockDotEls.push(d);
  });
  onPress($('randomize'), () => {
    state = randomState(state);
    scheduleUpdate();
    const n = Object.keys(state.locks).length;
    setStatus(n ? `Random palette around ${n} locked ${n === 1 ? 'role' : 'roles'}` : 'Random palette. Lock a role to keep it next time');
  });
  onPress($('histBack'), () => goHistory(-1));
  onPress($('histFwd'), () => goHistory(1));
}

// ---- Library (M5) -----------------------------------------------------------------------

let libraryOpen = false;
let library: SavedPalette[] = loadLibrary();

function loadLibrary(): SavedPalette[] {
  try { return sanitizeLibrary(JSON.parse(localStorage.getItem(LIBRARY_KEY) ?? '[]')); } catch { return []; }
}

function storeLibrary() {
  try { localStorage.setItem(LIBRARY_KEY, JSON.stringify(library)); } catch { setStatus("Couldn't save the library in Photoshop's plugin storage"); }
}

/** The list is rebuilt only when the library changes, not on every color change. */
let libraryDrawn = '';
function renderLibrary() {
  if (!libraryOpen) return;
  const key = JSON.stringify(library.map((p) => [p.id, p.name]));
  $('libEmpty').classList.toggle('hidden', library.length > 0);
  $('libCount').textContent = library.length ? `${library.length} saved` : '';
  if (key === libraryDrawn) return;
  libraryDrawn = key;
  const list = $('libList');
  list.innerHTML = '';
  for (const p of library) {
    const row = el('div', 'libRow');
    const strip = el('div', 'libStrip');
    schemeFor(p.state).roles.forEach((r, i, all) => {
      const seg = el('div', (i === 0 ? 'endL ' : '') + (i === all.length - 1 ? 'endR' : ''));
      seg.style.backgroundColor = r.hex;
      seg.style.flex = String(BAR_WIDTH[r.id]);
      strip.appendChild(seg);
    });
    row.appendChild(strip);
    const name = el('div', 'libName', p.name);
    name.title = `Saved ${new Date(p.savedAt).toLocaleDateString()}. Click to load`;
    row.appendChild(name);
    const del = el('div', 'libDel', '✕');
    del.title = 'Remove from library';
    del.setAttribute('role', 'button');
    onPress(del, () => {
      library = removeFromLibrary(library, p.id);
      storeLibrary();
      renderLibrary();
      setStatus(`Removed "${p.name}"`);
    });
    row.appendChild(del);
    onPress(strip, () => loadPalette(p));
    onPress(name, () => loadPalette(p));
    list.appendChild(row);
  }
}

function loadPalette(p: SavedPalette) {
  state = { ...p.state, follow: state.follow };
  scheduleUpdate();
  setStatus(`Loaded "${p.name}". Back (‹) returns to the previous palette`);
}

async function exportFile(what: string, name: string, ext: string, content: () => Uint8Array | string | Promise<Uint8Array | string>) {
  if (!inPhotoshop && !extras) { setStatus(`Open in Photoshop to export ${what}`); return; }
  try {
    const data = await content();
    const saved = extras ? await extras.saveFile(name, ext, data) : await saveFile(name, ext, data);
    setStatus(saved ? `Saved ${saved}` : 'Export cancelled');
  } catch (e) {
    setStatus(`Couldn't export ${what}: ${(e as Error).message}`);
  }
}

function initLibrary() {
  const toggle = $('toggleLibrary');
  const setToggle = () => { toggle.textContent = `${libraryOpen ? '▾' : '▸'}  Library`; };
  setToggle();
  onPress(toggle, () => {
    libraryOpen = !libraryOpen;
    $('libraryBox').classList.toggle('hidden', !libraryOpen);
    setToggle();
    renderLibrary();
  });
  onPress($('libSave'), () => {
    if (library.some((p) => sameState(p.state, state))) { setStatus('This palette is already in the library'); return; }
    const p = savePalette(state);
    library = addToLibrary(library, p);
    storeLibrary();
    if (!libraryOpen) toggle.click(); else renderLibrary();
    setStatus(`Saved "${p.name}" to the library`);
  });
  // With an empty library, export the current palette so the buttons always do something.
  const entries = () => (library.length ? library : [savePalette(state)]);
  onPress($('libAse'), () => exportFile('swatches', library.length ? 'Harmoniee library.ase' : `${safeFileName(swatchGroupName(scheme))}.ase`, 'ase',
    () => libraryAse(entries().map((p) => ({ name: `Harmoniee · ${p.name}`, state: p.state })))));
  onPress($('libJson'), () => exportFile('the library', 'Harmoniee library.json', 'json', () => libraryJson(entries())));
  onPress($('libImport'), async () => {
    if (!inPhotoshop && !extras) { setStatus('Open in Photoshop to import a library'); return; }
    try {
      const file = extras ? await openTextExtras(['json'], 'Harmoniee library') : await openTextFile('json');
      if (!file) { setStatus('Import cancelled'); return; }
      const incoming = sanitizeLibrary(JSON.parse(file.text));
      if (!incoming.length) { setStatus(`No Harmoniee palettes found in ${file.name}`); return; }
      const fresh = incoming.filter((p) => !library.some((q) => sameState(q.state, p.state)));
      for (const p of [...fresh].reverse()) library = addToLibrary(library, library.some((q) => q.id === p.id) ? { ...p, id: `${p.id}_${Date.now().toString(36)}` } : p);
      storeLibrary();
      if (!libraryOpen) toggle.click(); else renderLibrary();
      setStatus(`Imported ${fresh.length} of ${incoming.length} palettes from ${file.name}${fresh.length < incoming.length ? ' (the rest were already saved)' : ''}`);
    } catch (e) {
      setStatus(`Couldn't import: ${(e as Error).message}`);
    }
  });
}

// ---- Scheme check (M5) ----------------------------------------------------------------

let checkOpen = false;
/** The last canvas read, kept so the result follows scheme changes without reading again. */
let checkPixels: { data: Uint8Array; components: number; title: string } | null = null;
let checkResult: SchemeCheck | null = null;
let checkBuilt = false;

function renderCheck() {
  if (!checkOpen || !checkPixels) return;
  checkResult = schemeCheck(checkPixels.data, checkPixels.components, scheme);
  const r = checkResult;
  $('checkResult').classList.remove('hidden');
  if (!checkBuilt) {
    checkBuilt = true;
    for (const id of ROLE_IDS) {
      const p = el('div', ''); p.dataset.role = id; $('checkPlan').appendChild(p);
      const c = el('div', ''); c.dataset.role = id; $('checkCanvas').appendChild(c);
    }
    $('checkCanvas').appendChild(el('div', 'off'));
    for (let i = 0; i < 10; i++) $('checkValues').appendChild(el('div', ''));
  }
  // Plan: 60/30/10 plus slivers; canvas: real shares of the in-scheme part, then off-scheme gray.
  const planKids = $('checkPlan').children, canvasKids = $('checkCanvas').children;
  scheme.roles.forEach((role, i) => {
    const p = planKids[i] as HTMLElement, c = canvasKids[i] as HTMLElement;
    p.style.backgroundColor = role.hex; p.style.flex = String(BAR_WIDTH[role.id]);
    const share = r.shares[role.id] * (1 - r.offScheme);
    c.style.backgroundColor = role.hex; c.style.flex = String(Math.max(0.0001, share * 100));
    c.style.display = share > 0.004 ? 'flex' : 'none';
    c.title = `${role.label}: ${Math.round(r.shares[role.id] * 100)}% of the in-scheme canvas`;
  });
  const off = canvasKids[ROLE_IDS.length] as HTMLElement;
  off.style.flex = String(Math.max(0.0001, r.offScheme * 100));
  off.style.display = r.offScheme > 0.004 ? 'flex' : 'none';
  off.title = `Off-scheme: ${Math.round(r.offScheme * 100)}%`;
  $('checkVerdict').textContent = r.verdict;
  $('checkVerdict').classList.toggle('warn', r.notes.length > 0);
  $('checkNotes').textContent = r.notes.slice(1, 3).join(' ');
  const max = Math.max(...r.values, 0.0001);
  Array.from($('checkValues').children).forEach((b, i) => {
    const bar = b as HTMLElement;
    bar.style.height = `${Math.max(1, Math.round((r.values[i] / max) * 24))}px`;
    bar.style.backgroundColor = grayOf((i + 0.5) / 10);
  });
  $('checkValues').title = `Values from dark to light. Range ${r.valueRange.toFixed(2)} L`;
}

async function runCheck() {
  if (extras) { await runImageCheck(); return; }
  if (!inPhotoshop) { setStatus('Open in Photoshop to check a painting'); return; }
  const doc = activeDoc();
  if (!doc) { setStatus('Open a document to check it against the scheme'); return; }
  try {
    setStatus('Reading the canvas...');
    const px = await readComposite(256);
    checkPixels = { data: px.data, components: px.components, title: doc.title };
    renderCheck();
    setStatus(`Checked "${doc.title}" (${px.width} × ${px.height} preview). The result follows the scheme as you change it`);
  } catch (e) {
    setStatus(`Couldn't read the canvas: ${(e as Error).message}`);
  }
}

function initCheck() {
  const toggle = $('toggleCheck');
  const setToggle = () => { toggle.textContent = `${checkOpen ? '▾' : '▸'}  Scheme check`; };
  setToggle();
  onPress(toggle, () => {
    checkOpen = !checkOpen;
    $('checkBox').classList.toggle('hidden', !checkOpen);
    setToggle();
    renderCheck();
  });
  onPress($('runCheck'), runCheck);
  // Browser preview only: #expand shows a sample check result for review screenshots.
  if (!inPhotoshop && typeof location !== 'undefined' && location.hash.startsWith('#expand')) {
    const sample = schemeFor(state).roles;
    const parts: [number, number][] = [[0, 480], [1, 260], [2, 200], [3, 30], [4, 30]];
    const data = new Uint8Array(parts.reduce((n, [, c]) => n + c, 0) * 3);
    let o = 0;
    for (const [k, c] of parts) for (let i = 0; i < c; i++) { const v = sample[k].rgb; data[o++] = v.r; data[o++] = v.g; data[o++] = v.b; }
    checkPixels = { data, components: 3, title: 'preview' };
  }
}

// ---- Photoshop actions -------------------------------------------------------------

async function pickColor(rgb: RGB, label: string) {
  if (extras) { await copyHex(rgbToHex(rgb), label); return; }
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
  state = withBase(state, rgbToOklch(fg));
  scheduleUpdate();
  if (announce) setStatus(`Base set from brush ${rgbToHex(fg)}`);
}

async function addAllSwatches() {
  if (extras) { setExportOpen(!exportOpen); return; }
  if (!inPhotoshop) { setStatus('Open in Photoshop to add swatches'); return; }
  const group = swatchGroupName(scheme);
  const list = swatchList(scheme);
  try {
    const how = await addSwatchGroup(safeFileName(group), encodeAco(list), group, list);
    setStatus(how === 'group' ? `Added swatch group "${group}"` : `Added ${list.length} swatches named "${group}: ..."`);
  } catch (e) {
    setStatus(`Couldn't add swatches: ${(e as Error).message}`);
  }
}

let cardStyle: CardStyle = loadCardStyle();

function loadCardStyle(): CardStyle {
  try {
    const v = localStorage.getItem(CARD_STYLE_KEY);
    if (CARD_STYLES.some((c) => c.id === v)) return v as CardStyle;
  } catch { /* storage unavailable */ }
  return 'strip';
}

function renderCardStyles() {
  const chips = $('cardStyles').children;
  CARD_STYLES.forEach((c, i) => chips[i]?.classList.toggle('on', c.id === cardStyle));
}

/** Why the card can't be drawn in the active document, or null when it can. */
function cardBlocker(): string | null {
  if (!inPhotoshop) return 'Open in Photoshop to draw the palette card';
  const doc = activeDoc();
  if (!doc) return 'Open or create a document to draw the palette card';
  if (doc.mode === 'other') return 'This color mode has no room for a card. Switch to RGB, CMYK or Grayscale (Image > Mode) and try again';
  return null;
}

let drawing = false;
async function drawCard() {
  if (extras) { await exportFile('the palette card', `${safeFileName(swatchGroupName(scheme))}.png`, 'png', cardPng); return; }
  const blocked = cardBlocker();
  if (blocked) { setStatus(blocked); return; }
  if (drawing) return;
  drawing = true;
  const doc = activeDoc()!;
  const card = paletteCard(scheme, cardStyle, doc.width, doc.height);
  setStatus('Drawing the palette card...');
  try {
    const { labels } = await drawPaletteCard(card);
    const gray = doc.mode === 'gray' ? ' The document is Grayscale, so the card shows values only.' : '';
    const noText = labels < card.labels.length ? ` ${card.labels.length - labels} labels couldn't be added.` : '';
    setStatus(`Palette card added as "Harmoniee palette". Undo removes it in one step.${gray}${noText}`);
  } catch (e) {
    setStatus(`Couldn't draw the palette card: ${(e as Error).message}`);
  } finally {
    drawing = false;
  }
}

// ---- Apply to layers (M4) ------------------------------------------------------------

interface ApplyPrefs { role: RoleId; blend: 'color' | 'normal' }
let applyOpen = false;
let apply: ApplyPrefs = loadApply();
let applyDots: Dots | null = null;

function loadApply(): ApplyPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(APPLY_KEY) ?? 'null');
    const roles: RoleId[] = ['dominant', 'secondary', 'accent', 'nuance', 'shadow'];
    return { role: roles.includes(v?.role) ? v.role : 'dominant', blend: v?.blend === 'normal' ? 'normal' : 'color' };
  } catch {
    return { role: 'dominant', blend: 'color' };
  }
}

function saveApply() {
  try { localStorage.setItem(APPLY_KEY, JSON.stringify(apply)); } catch { /* storage unavailable */ }
}

function renderApply() {
  if (!applyOpen) return;
  applyDots?.render(apply.role);
  const chips = $('blendModes').children;
  (['color', 'normal'] as const).forEach((b, i) => chips[i]?.classList.toggle('on', b === apply.blend));
  const r = scheme.roles.find((x) => x.id === apply.role)!;
  $('fillLabel').textContent = `${r.label} ${r.hex}`;
  renderValueCheck();
}

function renderValueCheck() {
  $('valueCheck').classList.toggle('on', inPhotoshop && valueCheckOn());
}

/** Why an apply action can't run in the active document, or null when it can. */
function applyBlocker(what: string): string | null {
  if (!inPhotoshop) return `Open in Photoshop to ${what}`;
  const doc = activeDoc();
  if (!doc) return `Open a document to ${what}`;
  if (doc.mode === 'other') return `This color mode doesn't take adjustment layers. Switch to RGB, CMYK or Grayscale (Image > Mode) to ${what}`;
  return null;
}

let applying = false;
async function runApply(what: string, fn: () => Promise<string>) {
  const blocked = applyBlocker(what);
  if (blocked) { setStatus(blocked); return; }
  if (applying) return;
  applying = true;
  try {
    setStatus(await fn());
  } catch (e) {
    setStatus(`Couldn't ${what}: ${(e as Error).message}`);
  } finally {
    applying = false;
    renderValueCheck();
  }
}

function applyFill() {
  return runApply('add a fill layer', async () => {
    const r = scheme.roles.find((x) => x.id === apply.role)!;
    const { clipped } = await addFillLayer(`Harmoniee ${r.label} ${r.hex}`, r.rgb, apply.blend);
    const mode = apply.blend === 'color' ? 'Color' : 'Normal';
    return clipped
      ? `${r.label} fill layer added in ${mode} mode, clipped to the layer below`
      : `${r.label} fill layer added in ${mode} mode (a Background layer can't be clipped to)`;
  });
}

function applyGradientMap() {
  return runApply('add a gradient map', async () => {
    const stops = gradientStops(scheme);
    await addGradientMap(`Harmoniee gradient map (${stops.map((s) => s.role).join(', ')})`, stops);
    return 'Gradient map added: darks take the shadow, mid values the dominant, lights the accent. Lower its opacity to blend';
  });
}

function applyRecolor() {
  const doc = activeDoc();
  if (doc && doc.mode !== 'rgb') { setStatus('Recolor works in RGB documents. Switch with Image > Mode > RGB Color'); return; }
  if (doc && doc.bits !== 8) { setStatus('Recolor works in 8-bit documents for now. Switch with Image > Mode > 8 Bits/Channel'); return; }
  const layer = activeLayerInfo();
  if (doc && (!layer || !/pixel|normal/i.test(layer.kind))) { setStatus('Select a pixel layer to recolor'); return; }
  return runApply('recolor', async () => {
    setStatus('Recoloring...');
    const { width, height, masked } = await recolorToNewLayer((data, components) => {
      const plan = planRecolor(samplePixels(data, components), scheme);
      const lut = recolorLut(plan, scheme);
      return (d, c) => applyLut(d, c, lut);
    });
    return `Recolored ${width} × ${height} px into a new "Harmoniee recolor" layer${masked ? ', masked to your selection' : ''}. The largest color became the dominant`;
  });
}

function applyValueCheck() {
  return runApply('run the value check', async () => {
    const on = await toggleValueCheck();
    return on ? 'Value check on: the image shows in grayscale. Press again to remove it' : 'Value check off';
  });
}

function initApply() {
  const toggle = $('toggleApply');
  const setToggle = () => { toggle.textContent = `${applyOpen ? '▾' : '▸'}  Apply to layers`; };
  setToggle();
  onPress(toggle, () => {
    applyOpen = !applyOpen;
    $('applyBox').classList.toggle('hidden', !applyOpen);
    setToggle();
    renderApply();
  });
  applyDots = roleDots($('applyRoles'), false, (id) => { apply = { ...apply, role: id as RoleId }; saveApply(); renderApply(); });
  for (const [id, label] of [['color', 'Color'], ['normal', 'Normal']] as const) {
    const chip = el('div', '', label);
    chip.title = id === 'color' ? 'Takes hue and saturation, keeps the shading underneath' : 'Covers with the flat color';
    onPress(chip, () => { apply = { ...apply, blend: id }; saveApply(); renderApply(); });
    $('blendModes').appendChild(chip);
  }
  onPress($('addFill'), applyFill);
  onPress($('gradientMap'), applyGradientMap);
  onPress($('recolor'), applyRecolor);
  onPress($('valueCheck'), applyValueCheck);
}

// ---- Standalone app (M6): eyedropper, exports, image check, compact mode ------------------
// Only runs when `extras` is set (the desktop app or the web page), never in Photoshop.

let exportOpen = false;

function setExportOpen(open: boolean) {
  exportOpen = open;
  $('exportBox').classList.toggle('hidden', !open);
  $('addSwatches').classList.toggle('on', open);
  if (open) $('exportBox').scrollIntoView?.({ block: 'nearest' });
}

/** Bytes for one export format of the current scheme. */
async function exportContent(f: ExportFormat): Promise<Uint8Array | string> {
  if (f === 'png') return cardPng();
  if (f === 'ase') return libraryAse([{ name: swatchGroupName(scheme), state }]);
  if (f === 'json') return libraryJson([savePalette(state)]);
  return exportScheme(scheme, f);
}

function exportScheme1(f: ExportFormat) {
  const info = EXPORT_FORMATS.find((x) => x.id === f)!;
  return exportFile(info.label, `${safeFileName(swatchGroupName(scheme))}.${info.ext}`, info.ext, () => exportContent(f));
}

/** The palette card as a PNG, in the style picked on the Card row, about 1200 px wide. */
async function cardPng(): Promise<Uint8Array> {
  const card = paletteCard(scheme, cardStyle, 3000, 3000);
  const canvas = document.createElement('canvas');
  canvas.width = card.w;
  canvas.height = card.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('drawing is not available');
  for (const r of card.rects) {
    ctx.fillStyle = rgbToHex(r.rgb);
    ctx.fillRect(r.x - card.x, r.y - card.y, r.w, r.h);
  }
  ctx.textBaseline = 'top';
  for (const l of card.labels) {
    ctx.fillStyle = rgbToHex(l.rgb);
    // Label size is the letter height; a font's capitals are about 0.72 em.
    ctx.font = `600 ${Math.round(l.size / 0.72)}px 'Segoe UI', system-ui, sans-serif`;
    ctx.fillText(l.text, l.x - card.x, l.y - card.y);
  }
  const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('the picture could not be encoded');
  return new Uint8Array(await blob.arrayBuffer());
}

async function openTextExtras(exts: string[], label: string): Promise<{ name: string; text: string } | null> {
  const f = await extras!.openFile(exts, label);
  return f ? { name: f.name, text: new TextDecoder().decode(f.bytes) } : null;
}

/** Scheme check on a picture of the painting: decoded and shrunk to 256 px, like the plugin's canvas read. */
async function runImageCheck() {
  try {
    const f = await extras!.openFile(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'], 'Images');
    if (!f) { setStatus('Check cancelled'); return; }
    setStatus(`Reading ${f.name}...`);
    const bitmap = await createImageBitmap(new Blob([f.bytes as BlobPart]));
    const k = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * k)), h = Math.max(1, Math.round(bitmap.height * k));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    // Drop transparent pixels so a cut-out's empty background doesn't count.
    const rgb: number[] = [];
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3] > 127) rgb.push(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (!rgb.length) { setStatus(`${f.name} is fully transparent`); return; }
    checkPixels = { data: Uint8Array.from(rgb), components: 3, title: f.name };
    renderCheck();
    setStatus(`Checked ${f.name}. The result follows the scheme as you change it`);
  } catch (e) {
    setStatus(`Couldn't read that image: ${(e as Error).message}`);
  }
}

// Eyedropper: the desktop app samples the screen live around the pointer; Space,
// Enter or clicking in another window takes the color, Esc cancels. The web page
// uses the browser's own eyedropper where there is one (Chrome, Edge).

const LOUPE = 11;
let picking = false;
let pickTimer: ReturnType<typeof setTimeout> | null = null;
let lastSample: RGB | null = null;

function drawLoupe(s: { size: number; px: number; py: number; rgb: ArrayLike<number> }) {
  const canvas = $<HTMLCanvasElement>('loupe');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const cell = canvas.width / s.size;
  for (let y = 0; y < s.size; y++) {
    for (let x = 0; x < s.size; x++) {
      const i = (y * s.size + x) * 3;
      ctx.fillStyle = `rgb(${s.rgb[i]},${s.rgb[i + 1]},${s.rgb[i + 2]})`;
      ctx.fillRect(x * cell, y * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }
  const c = sampleCenter(s);
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgbToOklch(c).l > 0.6 ? '#000' : '#fff';
  ctx.strokeRect(s.px * cell + 1, s.py * cell + 1, cell - 2, cell - 2);
}

async function pollPick() {
  if (!picking || !extras?.sampleScreen) return;
  try {
    const s = await extras.sampleScreen(LOUPE);
    if (!picking) return;
    lastSample = sampleCenter(s);
    drawLoupe(s);
    const hex = rgbToHex(lastSample);
    $('pickHex').textContent = hex;
    $('pickChip').style.backgroundColor = hex;
    pickTimer = setTimeout(pollPick, 40);
  } catch (e) {
    endPick(null);
    const mac = /Mac/i.test(navigator.platform);
    setStatus(`Couldn't read the screen: ${(e as Error).message}${mac ? '. Allow Harmoniee in System Settings > Privacy & Security > Screen Recording, then reopen it' : ''}`);
  }
}

async function startPick() {
  if (!extras) return;
  if (extras.systemEyedropper) {
    setStatus('Click any pixel on the screen. Esc cancels');
    const rgb = await extras.systemEyedropper();
    if (rgb) takePicked(rgb, 'Picked');
    else setStatus('Pick cancelled');
    return;
  }
  if (!extras.sampleScreen) { setStatus('This browser has no eyedropper. Use Chrome or Edge, or the desktop app'); return; }
  if (picking) { endPick(null); setStatus('Pick cancelled'); return; }
  picking = true;
  lastSample = null;
  $('pickBox').classList.remove('hidden');
  $('fromFg').classList.add('on');
  setStatus(`Point at any pixel on screen, then press Space (or click it). Esc cancels.${extras.pickShortcut ? ` Any time: ${extras.pickShortcut} picks under the pointer` : ''}`);
  pollPick();
}

function takePicked(rgb: RGB, how: string) {
  state = withBase(state, rgbToOklch(rgb));
  scheduleUpdate();
  setStatus(`${how} ${rgbToHex(rgb)} as the base`);
}

function endPick(take: RGB | null) {
  if (!picking) return;
  picking = false;
  if (pickTimer) clearTimeout(pickTimer);
  pickTimer = null;
  $('pickBox').classList.add('hidden');
  $('fromFg').classList.remove('on');
  if (take) takePicked(take, 'Picked');
}

// Compact mode: only the base, the scheme bar and the value strip, in a small
// window that stays on top of the painting program.
let compact = false;

async function setCompact(on: boolean) {
  if (!extras?.setCompact) return;
  compact = on;
  document.documentElement.classList.toggle('compact', on);
  $('compactToggle').classList.toggle('on', on);
  $('compactToggle').title = on ? 'Back to the full window' : 'Small window that stays on top';
  try {
    // Height of what compact mode keeps: down to the status line, plus the bottom padding.
    const box = $('scroller');
    box.scrollTop = 0;
    const height = on ? Math.ceil($('status').getBoundingClientRect().bottom - box.getBoundingClientRect().top) + 8 : 0;
    await extras.setCompact(on, on ? { width: 300, height } : null);
  } catch (e) {
    setStatus(`Couldn't change the window: ${(e as Error).message}`);
  }
}

function initStandalone() {
  const x = extras!;
  const root = document.documentElement;
  root.classList.add('standalone', x.kind);
  // Follow the system's light or dark mode (the plugin follows Photoshop's instead).
  if (typeof matchMedia === 'function' && !location.hash.includes('light')) {
    const mq = matchMedia('(prefers-color-scheme: light)');
    const applyTheme = () => { root.classList.toggle('light', mq.matches); root.classList.toggle('dark', !mq.matches); };
    applyTheme();
    mq.addEventListener?.('change', applyTheme);
  }
  // Header button: the eyedropper instead of "From brush".
  const pick = $('fromFg');
  pick.textContent = 'Pick';
  pick.title = x.sampleScreen || x.systemEyedropper
    ? `Pick a color anywhere on screen${x.pickShortcut ? ` (or press ${x.pickShortcut} over it, from any program)` : ''}`
    : 'Needs Chrome, Edge or the desktop app';
  if (!x.sampleScreen && !x.systemEyedropper) pick.classList.add('disabled');

  // Swatch group becomes Export; Draw becomes Save PNG; Check canvas opens a picture.
  $('addSwatches').textContent = 'Export';
  $('addSwatches').title = 'Save the scheme as a swatch file for your painting program';
  $('drawCard').textContent = 'Save PNG';
  $('cardRow').title = 'Save a labeled palette card as a picture';
  $('runCheck').textContent = 'Open image';
  $('checkHint').textContent = 'Compares a picture of your painting with the plan';
  $('libAse').title = 'Export the library as .ase swatches (Illustrator, InDesign, Photoshop, Affinity)';

  const list = $('exportFormats');
  for (const f of EXPORT_FORMATS) {
    const chip = el('div', 'btn pill', f.label);
    chip.setAttribute('role', 'button');
    chip.tabIndex = 0;
    chip.title = f.hint;
    onPress(chip, () => exportScheme1(f.id));
    list.appendChild(chip);
  }
  onPress($('exportClose'), () => setExportOpen(false));

  if (x.setCompact) onPress($('compactToggle'), () => setCompact(!compact));
  else $('compactToggle').classList.add('hidden');

  // Capture phase, so Space doesn't also press the focused Pick button and restart picking.
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!picking) return;
    const take = e.key === ' ' || e.key === 'Enter', cancel = e.key === 'Escape';
    if (!take && !cancel) return;
    e.preventDefault();
    e.stopPropagation();
    if (take) endPick(lastSample);
    else { endPick(null); setStatus('Pick cancelled'); }
  }, true);
  // Clicking a pixel in another window moves focus there: take what was under the pointer.
  window.addEventListener('blur', () => { if (picking && lastSample) endPick(lastSample); });

  x.onGlobalPick((rgb) => takePicked(rgb, `${x.pickShortcut}: picked`), (msg) => setStatus(`Couldn't pick: ${msg}`));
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
  initTheme();
  const select = $<HTMLSelectElement>('ruleSelect');
  for (const r of RULES) {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = r.label;
    select.appendChild(opt);
  }
  select.addEventListener('change', () => {
    state = withRule(state, select.value as HarmonyRule);
    scheduleUpdate();
  });

  // UXP range inputs report fractional values; keep the model in whole steps.
  const num = (id: string) => Math.round(Number($<HTMLInputElement>(id).value));
  $('contrastInput').addEventListener('input', () => { state = withContrast(state, num('contrastInput')); scheduleUpdate(); });

  const keys = $('valueKeys');
  for (const k of VALUE_KEYS) {
    const chip = el('div', '', k.label);
    onPress(chip, () => {
      state = withValueKey(state, k.id as ValueKey);
      scheduleUpdate();
      setStatus(k.id === 'full' ? '' : `${k.label}: every role stays between L ${k.range[0]} and ${k.range[1]}`);
    });
    keys.appendChild(chip);
  }

  onPress($('fixWarning'), () => {
    const c = contrastToClear(state);
    if (c === null) return;
    state = withContrast(state, c);
    scheduleUpdate();
    setStatus(`Tone contrast raised to ${c}`);
  });

  // Color field: shows the hex; click to type a color in any format
  // (Hex, rgb(), hsl(), oklch()); Enter or leaving the field applies it.
  const hexField = $('hexField'), hexText = $('hexText'), hexInput = $<HTMLInputElement>('hexInput');
  const endEdit = (apply: boolean) => {
    if (hexInput.classList.contains('hidden')) return;
    if (apply) {
      const parsed = parseColor(hexInput.value);
      if (parsed) {
        state = withBase(state, parsed.lch);
        scheduleUpdate();
        setStatus(parsed.inGamut ? '' : 'That OKLCH color is outside sRGB; using the closest displayable one');
      } else if (hexInput.value.trim() !== (hexText.textContent ?? '')) {
        setStatus('Type a color like #C2B15B, rgb(194, 177, 91), hsl(50, 46%, 56%) or oklch(0.76 0.11 98)');
      }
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

  onPress($('fromFg'), () => (extras ? startPick() : baseFromForeground(true)));
  const follow = followCheckbox();
  follow.checked = state.follow;
  follow.addEventListener('change', () => { state = { ...state, follow: !!follow.checked }; saveState(); });
  onForegroundChange(() => {
    if (!state.follow || Date.now() < suppressFollowUntil) return;
    baseFromForeground(false);
  });

  const toggle = $('toggleVariations');
  const setToggle = () => { toggle.textContent = `${variationsOpen ? '▾' : '▸'}  Variations`; };
  setToggle();
  onPress(toggle, () => {
    variationsOpen = !variationsOpen;
    $('varBox').classList.toggle('hidden', !variationsOpen);
    setToggle();
    renderVariations();
  });

  onPress($('addSwatches'), addAllSwatches);
  for (const c of CARD_STYLES) {
    const chip = el('div', '', c.label);
    chip.title = c.hint;
    onPress(chip, () => {
      cardStyle = c.id;
      try { localStorage.setItem(CARD_STYLE_KEY, c.id); } catch { /* storage unavailable */ }
      renderCardStyles();
    });
    $('cardStyles').appendChild(chip);
  }
  renderCardStyles();
  onPress($('drawCard'), drawCard);
  varDots = roleDots($('varRoles'), true, (id) => { varFor = id as typeof varFor; renderVariations(); });
  initApply();
  initExplore();
  initLibrary();
  initCheck();
  onDocumentChange(() => { schedulePrintCheck(); renderValueCheck(); });
  initAi();
  if (extras) initStandalone();

  // Browser preview only: #light previews the light Photoshop theme.
  if (typeof location !== 'undefined' && location.hash.includes('light')) document.documentElement.classList.add('light');
  // Browser preview only: #ai opens the AI recolor box.
  if (typeof location !== 'undefined' && location.hash.startsWith('#ai')) setAiOpen(true);

  update();
  // Browser preview only: #expand opens every section for review screenshots (after
  // the first render, so the sections have a scheme to show).
  if (typeof location !== 'undefined' && location.hash.startsWith('#expand')) { toggle.click(); $('toggleApply').click(); $('toggleLibrary').click(); $('toggleCheck').click(); }
  setStatus(inPhotoshop || extras ? '' : 'Preview mode, not in Photoshop');
}

init();
