// Thin wrappers around the Photoshop UXP API. Everything that changes Photoshop
// runs inside core.executeAsModal, as UXP requires.
import type { PaletteCard, RGB } from '@harmoniee/color-core';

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

/** Calls back when the user switches, opens, closes or converts a document. */
export function onDocumentChange(cb: () => void): void {
  if (!ps) return;
  ps.action.addNotificationListener(['select', 'open', 'close', 'convertMode', 'newDocument'], () => cb());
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
