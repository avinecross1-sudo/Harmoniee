// Host features beyond Photoshop's. The plugin has none (null); the standalone
// app's build swaps this module for apps/desktop/src/extras.ts, which fills it
// in for the Tauri app and the web page. The panel code checks `extras` before
// using any of it.
import type { RGB } from '@harmoniee/color-core';

/** A square of screen pixels, `size` × `size`, row by row as RGB bytes; (px, py) is under the pointer. */
export interface ScreenSample { size: number; px: number; py: number; rgb: ArrayLike<number> }

/** The color under the pointer in a sample. */
export function sampleCenter(s: ScreenSample): RGB {
  const i = (s.py * s.size + s.px) * 3;
  return { r: s.rgb[i], g: s.rgb[i + 1], b: s.rgb[i + 2] };
}

export interface Extras {
  /** 'desktop' is the Tauri app; 'web' the same page in a browser. */
  kind: 'desktop' | 'web';
  /** Asks where to save and writes the file. Resolves to the saved name, or null if cancelled. */
  saveFile(name: string, ext: string, content: Uint8Array | string): Promise<string | null>;
  /** Asks for a file to open. Null if cancelled. */
  openFile(exts: string[], label: string): Promise<{ name: string; bytes: Uint8Array } | null>;
  /** Pixels around the pointer anywhere on screen (live eyedropper), or null when not available. */
  sampleScreen: ((size: number) => Promise<ScreenSample>) | null;
  /** A one-shot system eyedropper (the browser's EyeDropper), or null. */
  systemEyedropper: (() => Promise<RGB | null>) | null;
  /** Keeps the window on top at the given size (null restores it), or null when not available. */
  setCompact: ((on: boolean, size: { width: number; height: number } | null) => Promise<void>) | null;
  /** Shortcut that picks under the pointer from any program, e.g. "Ctrl+Alt+H", or null. */
  pickShortcut: string | null;
  /** Called with the color under the pointer when the pick shortcut is pressed. */
  onGlobalPick(cb: (rgb: RGB) => void, onError: (message: string) => void): void;
}

export const extras: Extras | null = null;
