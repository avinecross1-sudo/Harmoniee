// Thin wrappers around the Photoshop UXP API. Everything that changes Photoshop
// runs inside core.executeAsModal, as UXP requires.
import type { RGB } from '@harmoniee/color-core';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ps: any = typeof require === 'function' ? safeRequire('photoshop') : null;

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
