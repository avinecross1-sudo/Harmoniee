// Standalone host (M6): the Tauri app on Windows and macOS, or the same page
// in a browser. Replaces apps/photoshop/src/extras.ts in the desktop build.
import type { RGB } from '@harmoniee/color-core';
import { sampleCenter } from '../../photoshop/src/extras';
import type { Extras, ScreenSample } from '../../photoshop/src/extras';

export type { Extras, ScreenSample };
export { sampleCenter };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tauri: any = typeof window !== 'undefined' ? (window as any).__TAURI__ : null;
const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent);

const bytesOf = (content: Uint8Array | string) => (typeof content === 'string' ? new TextEncoder().encode(content) : content);
const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

const MIME: Record<string, string> = {
  png: 'image/png', json: 'application/json', css: 'text/css', gpl: 'text/plain',
  aco: 'application/octet-stream', ase: 'application/octet-stream', swatches: 'application/zip',
};

// ---- Tauri app -------------------------------------------------------------------------

function desktopExtras(): Extras {
  const { invoke } = tauri.core;
  let restoreSize: { width: number; height: number } | null = null;
  return {
    kind: 'desktop',
    async saveFile(name, ext, content) {
      const path: string | null = await tauri.dialog.save({
        defaultPath: name,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
      if (!path) return null;
      await invoke('write_file', { path, data: Array.from(bytesOf(content)) });
      return baseName(path);
    },
    async openFile(exts, label) {
      const path: string | null = await tauri.dialog.open({ multiple: false, directory: false, filters: [{ name: label, extensions: exts }] });
      if (!path) return null;
      const buf: ArrayBuffer | number[] = await invoke('read_file', { path });
      return { name: baseName(path), bytes: buf instanceof ArrayBuffer ? new Uint8Array(buf) : Uint8Array.from(buf) };
    },
    sampleScreen: (size) => invoke('sample_screen', { size }) as Promise<ScreenSample>,
    systemEyedropper: null,
    async setCompact(on, size) {
      const win = tauri.window.getCurrentWindow();
      const { LogicalSize } = tauri.dpi;
      if (on && size) {
        const scale: number = await win.scaleFactor();
        const inner = await win.innerSize();
        restoreSize = restoreSize ?? { width: inner.width / scale, height: inner.height / scale };
        await win.setMinSize(new LogicalSize(200, 80));
        await win.setSize(new LogicalSize(size.width, size.height));
        await win.setAlwaysOnTop(true);
      } else {
        await win.setAlwaysOnTop(false);
        if (restoreSize) await win.setSize(new LogicalSize(restoreSize.width, restoreSize.height));
        await win.setMinSize(new LogicalSize(260, 200));
        restoreSize = null;
      }
    },
    pickShortcut: isMac ? '⌘⌥H' : 'Ctrl+Alt+H',
    onGlobalPick(cb, onError) {
      tauri.event.listen('global-pick', (e: { payload: ScreenSample }) => cb(sampleCenter(e.payload)));
      tauri.event.listen('global-pick-error', (e: { payload: string }) => onError(String(e.payload)));
    },
  };
}

// ---- Browser page ----------------------------------------------------------------------

function webExtras(): Extras {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const EyeDropper: any = typeof window !== 'undefined' ? (window as any).EyeDropper : undefined;
  return {
    kind: 'web',
    async saveFile(name, ext, content) {
      const blob = new Blob([bytesOf(content) as BlobPart], { type: MIME[ext] ?? 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // Chromium drops a download name containing "·" (saves as "download"), so spell it as a dash.
      a.download = name.replace(/\s*·\s*/g, ' - ');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return a.download;
    },
    openFile(exts) {
      return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = exts.map((e) => `.${e}`).join(',');
        input.addEventListener('change', async () => {
          const f = input.files?.[0];
          resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
        });
        input.click();
      });
    },
    sampleScreen: null,
    systemEyedropper: EyeDropper
      ? async () => {
        try {
          const { sRGBHex } = await new EyeDropper().open();
          const n = parseInt(String(sRGBHex).slice(1), 16);
          return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
        } catch {
          return null; // cancelled with Esc
        }
      }
      : null,
    setCompact: null,
    pickShortcut: null,
    onGlobalPick() { /* no global shortcuts in a browser */ },
  };
}

export const extras: Extras | null = tauri?.core ? desktopExtras() : webExtras();
