// Light and dark theme. Photoshop has four interface brightness levels
// (Settings > Interface): darkest, dark, light and lightest. Surfaces already
// use the host colors (--uxp-host-*); the panel's own tints, lines and warning
// color need a light variant, switched by the `light` class on <html>.
//
// Two routes, because neither is reliable on every Photoshop build:
// - the CSS media query `prefers-color-scheme: light | lightest` in styles.css
//   (UXP 4.1+), which is applied at load;
// - `document.theme` (UXP), which reports the current theme and calls back on
//   change, so switching brightness while the panel is open restyles it.

const isLight = (name: unknown) => /light/i.test(String(name ?? ''));

export function initTheme(): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const theme: any = typeof document !== 'undefined' ? (document as any).theme : null;
  if (!theme || typeof theme.getCurrent !== 'function') return; // browser preview
  const apply = (name: unknown) => {
    const root = document.documentElement;
    root.classList.toggle('light', isLight(name));
    root.classList.toggle('dark', !isLight(name));
  };
  try { apply(theme.getCurrent()); } catch { /* theme API unavailable */ }
  try { theme.onUpdated?.addListener?.(apply); } catch { /* no change events */ }
}
