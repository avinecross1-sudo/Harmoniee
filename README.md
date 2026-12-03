# Harmoniee

A free color harmony helper for artists. Pick one base color, choose a harmony rule, and Harmoniee builds a five-role scheme (Dominant 60%, Secondary 30%, Accent 10%, Nuance, Shadow) with OKLCH color math, then helps you put it on the canvas.

Plan: see the project plan doc ("Harmoniee: Photoshop color harmony plugin plan").

## Status: M2 panel UI (v0.5.0)

- `packages/color-core` (0.4.0): the color engine. Pure TypeScript, no Photoshop code, shared by the panel and the future standalone app.
  - OKLCH / OKLab / sRGB / HSL conversions; gamut mapping that lowers chroma at fixed L and h
  - 8 harmony rules (including Accented analogous: base, ±spread and the complement) with relative chroma, five-role scheme with tone contrast and value warnings
  - Value presets: Full range, High key (L 0.6 to 0.95), Low key (L 0.15 to 0.5)
  - Tints, shades, tones and the 50 to 950 scale
  - `parseColor` / `formatColor`: reads and writes Hex, `rgb()`, `hsl()`, `oklch()` and readout text like `OKLCH 0.76 0.11 98°`
  - Panel state rules (`sanitizeState`, `withRule`, `withHueChroma`, `withLightness`, `schemeFor`, ...)
  - `colorName` / `paletteText`: plain color names ("light ochre", "dark olive") and the scheme as a recolor prompt, hex list or JSON for AI recolor tools
  - Value warnings name the roles they are about (`WARNING_ROLES`); `contrastToClear` finds the smallest tone contrast that clears them
  - 112 tests: unit tests plus fast-check property tests over random colors and garbage input
- `apps/photoshop` (0.5.0): UXP panel (manifest v5, Photoshop 2024 / v25+). Disc wheel with lightness bar (drag a partner handle to change the spread, or to turn the scheme for fixed rules), rule and tone contrast, value key (Full range, High key, Low key), value warnings marked on the value strip with a one-click **Fix**, light and dark theme that follows Photoshop's interface brightness, role bar with value strip, variations, click a role to set the brush color, Add to Swatches, **Extract for AI** (copies the scheme as a recolor prompt for Illustrator Generative Recolor, Photoshop Generative Fill or Firefly, or as a hex list or JSON), follow brush color changes. The color field accepts any of the formats above.
- `apps/desktop` (standalone app) comes in M6.

## Load the plugin in Photoshop

1. Install **UXP Developer Tool** from the Creative Cloud app (Apps > Categories > Developer tools) and open Photoshop 2024 or later.
2. In Photoshop: Settings > Plugins > tick **Enable Developer Mode**, then restart Photoshop.
3. In UXP Developer Tool: **Add Plugin**, choose `apps/photoshop/dist/manifest.json`.
4. Click **Load** (⋯ menu). The panel appears under Plugins > Harmoniee.

The ready-built panel is in `apps/photoshop/dist`, so you can load it without building.

## Build from source

Requires Node 18+.

```
npm install
npm test          # color core unit and property tests
npm run typecheck
npm run build     # writes apps/photoshop/dist
npm run watch     # rebuild on change; use "Reload" in UXP Developer Tool
```

## M2 checklist (try in Photoshop)

- [ ] Value: High key keeps every role light, Low key keeps every role dark; the choice survives a Reload
- [ ] Drag Contrast to 0: the hint turns orange, the value strip is underlined, and **Fix** raises contrast until the warning clears
- [ ] Settings > Interface > Color Theme: on the two light themes the panel's fields, lines and warning text stay readable, also when you switch while the panel is open

## M0 spike checklist (try in Photoshop)

- [ ] Panel loads and the status line says "Connected to Photoshop · wheel: canvas" (if it says "wheel: strip", UXP canvas failed and the hue strip fallback is in use)
- [ ] Dragging on the ring changes hue; dragging in the square changes lightness and chroma
- [ ] Clicking a role swatch sets the foreground color
- [ ] "From brush" reads the foreground color
- [ ] With "Follow brush color changes" on, picking a color in the Color Picker, Swatches, or with the eyedropper updates the base
- [ ] "Add to Swatches" adds five named swatches
- [ ] Works on RGB, CMYK and Grayscale documents, and with no document open
