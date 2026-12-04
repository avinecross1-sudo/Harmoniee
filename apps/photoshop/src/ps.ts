// Thin wrappers around the Photoshop UXP API. Everything that changes Photoshop
// runs inside core.executeAsModal, as UXP requires.
import type { GradientStop, PaletteCard, RGB } from '@harmoniee/color-core';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ps: any = typeof require === 'function' ? safeRequire('photoshop') : null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const uxp: any = typeof require === 'function' ? safeRequire('uxp') : null;

function safeRequire(name: string) {
  try {
    return require!(name);
  } catch {
    return null;
  }
}

/** False when the panel is opened outside Photoshop (for example a browser preview). */
export const inPhotoshop = !!ps;

export function getForeground(): RGB | null {
  if (!ps) return null;
  const c = ps.app.foregroundColor;
  return { r: c.rgb.red, g: c.rgb.green, b: c.rgb.blue };
}

export async function setForeground(rgb: RGB): Promise<void> {
  if (!ps) return;
  await ps.core.executeAsModal(
    async () => {
      const color = new ps.app.SolidColor();
      color.rgb.red = rgb.r;
      color.rgb.green = rgb.g;
      color.rgb.blue = rgb.b;
      ps.app.foregroundColor = color;
    },
    { commandName: 'Harmoniee: set brush color' },
  );
}

/** Adds each color to the Swatches panel. One modal call, so it is quick. */
export async function addSwatches(list: { name: string; rgb: RGB }[]): Promise<void> {
  if (!ps) return;
  const commands = list.map(({ name, rgb }) => ({
    _obj: 'make',
    _target: [{ _ref: 'colors' }],
    using: {
      _obj: 'colors',
      name,
      color: { _obj: 'RGBColor', red: rgb.r, grain: rgb.g, blue: rgb.b },
    },
  }));
  await ps.core.executeAsModal(
    async () => {
      await ps.action.batchPlay(commands, {});
    },
    { commandName: 'Harmoniee: add swatches' },
  );
}

const rgbDesc = (rgb: RGB) => ({ _obj: 'RGBColor', red: rgb.r, grain: rgb.g, blue: rgb.b });

/**
 * Adds the swatches as one named group. Photoshop 2020+ imports a .aco file as
 * a group named after the file, so we write one to the plugin's temporary
 * folder and load it with append. If that fails (older builds, no file
 * access), the swatches are added loose with the group name in front.
 * Returns how they were added.
 */
export async function addSwatchGroup(
  fileName: string, aco: Uint8Array, groupName: string, list: { name: string; rgb: RGB }[],
): Promise<'group' | 'loose'> {
  if (!ps) return 'loose';
  try {
    const fs = uxp.storage.localFileSystem;
    const tmp = await fs.getTemporaryFolder();
    const file = await tmp.createFile(`${fileName}.aco`, { overwrite: true });
    await file.write(aco.buffer.slice(aco.byteOffset, aco.byteOffset + aco.byteLength), { format: uxp.storage.formats.binary });
    const token = fs.createSessionToken(file);
    await ps.core.executeAsModal(
      async () => {
        await ps.action.batchPlay([{
          _obj: 'set',
          _target: [{ _ref: 'property', _property: 'colors' }, { _ref: 'application', _enum: 'ordinal', _value: 'targetEnum' }],
          to: { _path: token, _kind: 'local' },
          append: true,
        }], {});
      },
      { commandName: 'Harmoniee: add swatch group' },
    );
    return 'group';
  } catch {
    await addSwatches(list.map((s) => ({ name: `${groupName}: ${s.name}`, rgb: s.rgb })));
    return 'loose';
  }
}

/** What the active document allows; null when no document is open. */
export interface DocInfo {
  id: number;
  title: string;
  width: number;
  height: number;
  /** 'rgb' | 'cmyk' | 'gray' | 'lab' | 'other' (indexed, bitmap, duotone, multichannel). */
  mode: 'rgb' | 'cmyk' | 'gray' | 'lab' | 'other';
  bits: number;
}

export function activeDoc(): DocInfo | null {
  const doc = ps?.app?.activeDocument;
  if (!doc) return null;
  const m = String(doc.mode ?? '').toLowerCase();
  const mode = m.includes('rgb') ? 'rgb' : m.includes('cmyk') ? 'cmyk' : m.includes('gray') ? 'gray' : m.includes('lab') ? 'lab' : 'other';
  const b = String(doc.bitsPerChannel ?? '');
  const bits = /32/.test(b) ? 32 : /16/.test(b) ? 16 : /Depth1$|^1$/.test(b) ? 1 : 8;
  return { id: doc.id, title: doc.title ?? doc.name ?? '', width: Math.round(Number(doc.width)), height: Math.round(Number(doc.height)), mode, bits };
}

/**
 * Converts colors to CMYK and back with Photoshop's own color settings, to see
 * how they will print. Returns null where Photoshop can't convert.
 */
export function cmykRoundTrip(colors: RGB[]): (RGB | null)[] {
  if (!ps) return colors.map(() => null);
  return colors.map((rgb) => {
    try {
      const a = new ps.app.SolidColor();
      a.rgb.red = rgb.r; a.rgb.green = rgb.g; a.rgb.blue = rgb.b;
      const k = a.cmyk;
      const b = new ps.app.SolidColor();
      b.cmyk.cyan = k.cyan; b.cmyk.magenta = k.magenta; b.cmyk.yellow = k.yellow; b.cmyk.black = k.black;
      const back = b.rgb;
      return { r: Math.round(back.red), g: Math.round(back.green), b: Math.round(back.blue) };
    } catch {
      return null;
    }
  });
}

/**
 * Draws the palette card in the active document as one undo step: a layer
 * group "Harmoniee palette" holding a pixel layer with the swatches and one
 * text layer per label. Labels are best effort; if text layers fail the
 * swatches still land. Returns how many labels were placed.
 */
export async function drawPaletteCard(card: PaletteCard): Promise<{ labels: number }> {
  if (!ps) return { labels: 0 };
  const doc = ps.app.activeDocument;
  if (!doc) throw new Error('no document open');
  let placed = 0;
  await ps.core.executeAsModal(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async (ctx: any) => {
      const suspension = await ctx.hostControl.suspendHistory({ documentID: doc.id, name: 'Harmoniee palette card' });
      try {
        const swatchLayer = await doc.createPixelLayer({ name: 'Harmoniee swatches' });
        for (const r of card.rects) {
          await doc.selection.selectRectangle({ top: r.y, left: r.x, bottom: r.y + r.h, right: r.x + r.w });
          await ps.action.batchPlay([{
            _obj: 'fill',
            using: { _enum: 'fillContents', _value: 'color' },
            color: rgbDesc(r.rgb),
            opacity: { _unit: 'percentUnit', _value: 100 },
            mode: { _enum: 'blendMode', _value: 'normal' },
          }], {});
        }
        await doc.selection.deselect();

        const layers = [swatchLayer];
        for (const label of card.labels) {
          try {
            const t = await doc.createTextLayer({ name: label.text, contents: label.text, fontSize: label.size, position: { x: label.x, y: label.y + label.size } });
            if (!t) continue;
            try {
              const color = new ps.app.SolidColor();
              color.rgb.red = label.rgb.r; color.rgb.green = label.rgb.g; color.rgb.blue = label.rgb.b;
              t.textItem.characterStyle.color = color;
            } catch { /* keep the default text color */ }
            // fontSize units differ between builds (points or pixels); scale the
            // text so its letters are about the size the card asked for.
            try {
              const b = t.boundsNoEffects ?? t.bounds;
              const h = b.bottom - b.top;
              const want = label.size * 0.95;
              if (h > 0 && (h > want * 1.6 || h < want * 0.6)) {
                t.textItem.characterStyle.size = t.textItem.characterStyle.size * (want / h);
              }
              const b2 = t.boundsNoEffects ?? t.bounds;
              await t.translate(label.x - b2.left, label.y - b2.top);
            } catch { /* leave it where Photoshop put it */ }
            layers.push(t);
            placed++;
          } catch { /* labels are optional */ }
        }
        try {
          await doc.createLayerGroup({ name: 'Harmoniee palette', fromLayers: layers });
        } catch {
          swatchLayer.name = 'Harmoniee palette';
        }
      } finally {
        await ctx.hostControl.resumeHistory(suspension);
      }
    },
    { commandName: 'Harmoniee: draw palette card' },
  );
  return { labels: placed };
}

// ---- Apply tools (M4) ----------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Layer = any;

/** Kind of the active layer, or null when there is none. */
export function activeLayerInfo(): { name: string; kind: string; background: boolean } | null {
  const layer: Layer = ps?.app?.activeDocument?.activeLayers?.[0];
  if (!layer) return null;
  return { name: layer.name, kind: String(layer.kind ?? ''), background: !!layer.isBackgroundLayer };
}

/**
 * A Solid Color fill layer above the active layer, clipped to it where
 * Photoshop allows (not to a Background layer). An active selection becomes
 * its mask automatically. Returns whether it was clipped.
 */
export async function addFillLayer(name: string, rgb: RGB, blend: 'color' | 'normal'): Promise<{ clipped: boolean }> {
  if (!ps) return { clipped: false };
  const info = activeLayerInfo();
  const clip = !!info && !info.background;
  await ps.core.executeAsModal(
    async () => {
      await ps.action.batchPlay([{
        _obj: 'make',
        _target: [{ _ref: 'contentLayer' }],
        using: {
          _obj: 'contentLayer',
          name,
          mode: { _enum: 'blendMode', _value: blend },
          group: clip,
          type: { _obj: 'solidColorLayer', color: rgbDesc(rgb) },
        },
      }], {});
    },
    { commandName: 'Harmoniee: fill layer' },
  );
  return { clipped: clip };
}

/** A Gradient Map adjustment layer above the active layer with the given stops. */
export async function addGradientMap(name: string, stops: GradientStop[]): Promise<void> {
  if (!ps) return;
  const loc = (t: number) => Math.round(Math.min(1, Math.max(0, t)) * 4096);
  await ps.core.executeAsModal(
    async () => {
      await ps.action.batchPlay([{
        _obj: 'make',
        _target: [{ _ref: 'adjustmentLayer' }],
        using: {
          _obj: 'adjustmentLayer',
          name,
          type: {
            _obj: 'gradientMapClass',
            gradientsInterpolationMethod: { _enum: 'gradientInterpolationMethodType', _value: 'perceptual' },
            gradient: {
              _obj: 'gradientClassEvent',
              name: 'Harmoniee',
              gradientForm: { _enum: 'gradientForm', _value: 'customStops' },
              interfaceIconFrameDimmed: 4096,
              colors: stops.map((st) => ({
                _obj: 'colorStop',
                color: rgbDesc(st.rgb),
                type: { _enum: 'colorStopType', _value: 'userStop' },
                location: loc(st.location),
                midpoint: 50,
              })),
              transparency: [0, 1].map((t) => ({
                _obj: 'transferSpec', opacity: { _unit: 'percentUnit', _value: 100 }, location: loc(t), midpoint: 50,
              })),
            },
          },
        },
      }], {});
    },
    { commandName: 'Harmoniee: gradient map' },
  );
}

/**
 * Reads the selected area of the active layer (or the whole layer without a
 * selection), lets `process` turn its pixels into new ones, and writes them to
 * a new layer "Harmoniee recolor" above it, masked to the selection. One undo
 * step; the original layer is untouched. `prepare` sees the pixels first (for
 * sampling) and returns the processor.
 */
export async function recolorToNewLayer(
  prepare: (pixels: Uint8Array, components: number) => (pixels: Uint8Array, components: number) => Uint8Array,
): Promise<{ width: number; height: number; masked: boolean }> {
  if (!ps) throw new Error('not in Photoshop');
  const doc = ps.app.activeDocument;
  if (!doc) throw new Error('no document open');
  const layer: Layer = doc.activeLayers?.[0];
  if (!layer) throw new Error('no layer selected');
  const imaging = ps.imaging;
  let result = { width: 0, height: 0, masked: false };
  await ps.core.executeAsModal(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async (ctx: any) => {
      const suspension = await ctx.hostControl.suspendHistory({ documentID: doc.id, name: 'Harmoniee recolor' });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let src: any = null, dst: any = null;
      try {
        let sel = null;
        try { sel = doc.selection?.bounds ?? null; } catch { sel = null; }
        const b = sel ?? layer.boundsNoEffects ?? layer.bounds;
        const bounds = {
          left: Math.max(0, Math.floor(b.left)), top: Math.max(0, Math.floor(b.top)),
          right: Math.min(Number(doc.width), Math.ceil(b.right)), bottom: Math.min(Number(doc.height), Math.ceil(b.bottom)),
        };
        if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) throw new Error('the selected area is empty');
        const got = await imaging.getPixels({
          documentID: doc.id, layerID: layer.id, sourceBounds: bounds, colorSpace: 'RGB', componentSize: 8, applyAlpha: false,
        });
        src = got.imageData;
        const data: Uint8Array = await src.getData();
        const components: number = src.components;
        const out = prepare(data, components)(data, components);
        const target = await doc.createPixelLayer({ name: 'Harmoniee recolor' });
        dst = await imaging.createImageDataFromBuffer(out, {
          width: src.width, height: src.height, components, chunky: true, colorSpace: 'RGB',
          ...(src.colorProfile ? { colorProfile: src.colorProfile } : {}),
        });
        const at = got.sourceBounds ?? bounds;
        await imaging.putPixels({ documentID: doc.id, layerID: target.id, imageData: dst, targetBounds: { left: at.left, top: at.top }, replace: true });
        if (sel) {
          await ps.action.batchPlay([{
            _obj: 'make',
            new: { _class: 'channel' },
            at: { _ref: 'channel', _enum: 'channel', _value: 'mask' },
            using: { _enum: 'userMaskEnabled', _value: 'revealSelection' },
          }], {});
        }
        result = { width: src.width, height: src.height, masked: !!sel };
      } finally {
        try { src?.dispose(); } catch { /* already freed */ }
        try { dst?.dispose(); } catch { /* already freed */ }
        await ctx.hostControl.resumeHistory(suspension);
      }
    },
    { commandName: 'Harmoniee: recolor selection' },
  );
  return result;
}

export const VALUE_CHECK_NAME = 'Harmoniee value check';

/** True when the value check layer is in the active document. */
export function valueCheckOn(): boolean {
  const doc = ps?.app?.activeDocument;
  if (!doc) return false;
  try { return doc.layers.some((l: Layer) => l.name === VALUE_CHECK_NAME); } catch { return false; }
}

/**
 * Adds a Black & White adjustment layer at the top of the stack, or removes it
 * when it is there. The layer that was active stays active. Returns the new state.
 */
export async function toggleValueCheck(): Promise<boolean> {
  if (!ps) return false;
  const doc = ps.app.activeDocument;
  if (!doc) throw new Error('no document open');
  let on = false;
  await ps.core.executeAsModal(
    async () => {
      const existing = doc.layers.filter((l: Layer) => l.name === VALUE_CHECK_NAME);
      if (existing.length) {
        for (const l of existing) await l.delete();
        on = false;
        return;
      }
      const before: Layer = doc.activeLayers?.[0];
      const top: Layer = doc.layers[0];
      if (top) await ps.action.batchPlay([{ _obj: 'select', _target: [{ _ref: 'layer', _id: top.id }], makeVisible: false }], {});
      await ps.action.batchPlay([{
        _obj: 'make',
        _target: [{ _ref: 'adjustmentLayer' }],
        using: {
          _obj: 'adjustmentLayer',
          name: VALUE_CHECK_NAME,
          type: {
            _obj: 'blackAndWhite',
            presetKind: { _enum: 'presetKindType', _value: 'presetKindDefault' },
            red: 40, yellow: 60, green: 40, cyan: 60, blue: 20, magenta: 80,
            useTint: false,
          },
        },
      }], {});
      // Keep it above everything even if the top layer was an open group.
      try {
        const made: Layer = doc.activeLayers?.[0];
        const first: Layer = doc.layers[0];
        if (made && first && made.id !== first.id) await made.move(first, ps.constants.ElementPlacement.PLACEBEFORE);
      } catch { /* leave it where Photoshop put it */ }
      if (before) {
        try { await ps.action.batchPlay([{ _obj: 'select', _target: [{ _ref: 'layer', _id: before.id }], makeVisible: false }], {}); } catch { /* fine */ }
      }
      on = true;
    },
    { commandName: 'Harmoniee: value check' },
  );
  return on;
}

// ---- Check and library (M5) -------------------------------------------------------------

/**
 * The visible canvas (all layers merged), scaled so its long side is at most
 * `maxSide` pixels. Interleaved 8-bit RGB or RGBA.
 */
export async function readComposite(maxSide = 256): Promise<{ data: Uint8Array; components: number; width: number; height: number }> {
  if (!ps) throw new Error('not in Photoshop');
  const doc = ps.app.activeDocument;
  if (!doc) throw new Error('no document open');
  const W = Number(doc.width), H = Number(doc.height);
  const k = Math.min(1, maxSide / Math.max(W, H));
  const targetSize = { width: Math.max(1, Math.round(W * k)), height: Math.max(1, Math.round(H * k)) };
  let out = { data: new Uint8Array(0), components: 3, width: 0, height: 0 };
  await ps.core.executeAsModal(
    async () => {
      const got = await ps.imaging.getPixels({ documentID: doc.id, targetSize, colorSpace: 'RGB', componentSize: 8 });
      const img = got.imageData;
      try {
        out = { data: await img.getData(), components: img.components, width: img.width, height: img.height };
      } finally {
        try { img.dispose(); } catch { /* already freed */ }
      }
    },
    { commandName: 'Harmoniee: scheme check' },
  );
  return out;
}

/**
 * Asks where to save and writes the file. Returns the file name, or null when
 * the artist cancels.
 */
export async function saveFile(suggestedName: string, ext: string, content: Uint8Array | string): Promise<string | null> {
  if (!uxp) throw new Error('not in Photoshop');
  const fs = uxp.storage.localFileSystem;
  const file = await fs.getFileForSaving(suggestedName, { types: [ext] });
  if (!file) return null;
  if (typeof content === 'string') await file.write(content, { format: uxp.storage.formats.utf8 });
  else await file.write(content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength), { format: uxp.storage.formats.binary });
  return file.name ?? suggestedName;
}

/** Asks for a file to open and returns its text, or null when the artist cancels. */
export async function openTextFile(ext: string): Promise<{ name: string; text: string } | null> {
  if (!uxp) throw new Error('not in Photoshop');
  const file = await uxp.storage.localFileSystem.getFileForOpening({ types: [ext] });
  if (!file) return null;
  const text = await file.read({ format: uxp.storage.formats.utf8 });
  return { name: file.name, text: String(text) };
}

/** Calls back when the user switches, opens, closes or converts a document. */
export function onDocumentChange(cb: () => void): void {
  if (!ps) return;
  ps.action.addNotificationListener(['select', 'open', 'close', 'convertMode', 'newDocument', 'delete', 'make'], () => cb());
}

/**
 * Calls back when the foreground color changes in Photoshop (Color Picker,
 * Color panel, Swatches, eyedropper). Which events fire for each tool is one of
 * the M0 spike checks; we listen broadly and re-read the color.
 */
export function onForegroundChange(cb: () => void): void {
  if (!ps) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handler = (_event: string, descriptor: any) => {
    const target = descriptor?._target?.[0];
    if (!target || target._property === 'foregroundColor' || target._ref === 'color') cb();
  };
  ps.action.addNotificationListener(['set', 'select', 'exchange', 'reset'], handler);
}
