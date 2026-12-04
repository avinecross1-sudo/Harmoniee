# Harmoniee

A free color harmony helper for artists. Pick one base color, choose a harmony rule, and Harmoniee builds a five-role scheme (Dominant 60%, Secondary 30%, Accent 10%, Nuance, Shadow) with OKLCH color math, then helps you put it on the canvas.

Plan: see the project plan doc ("Harmoniee: Photoshop color harmony plugin plan").

## Status: v1.2.0 plugin release (M5 check and library)

- `packages/color-core` (0.7.0): the color engine. Pure TypeScript, no Photoshop code, shared by the panel and the future standalone app.
  - OKLCH / OKLab / sRGB / HSL conversions; gamut mapping that lowers chroma at fixed L and h
  - 8 harmony rules (including Accented analogous: base, ±spread and the complement) with relative chroma, five-role scheme with tone contrast and value warnings
  - Value presets: Full range, High key (L 0.6 to 0.95), Low key (L 0.15 to 0.5)
  - Tints, shades, tones and the 50 to 950 scale
  - `parseColor` / `formatColor`: reads and writes Hex, `rgb()`, `hsl()`, `oklch()` and readout text like `OKLCH 0.76 0.11 98°`
  - Panel state rules (`sanitizeState`, `withRule`, `withHueChroma`, `withLightness`, `schemeFor`, ...)
  - `colorName` / `paletteText`: plain color names ("light ochre", "dark olive") and the scheme as a recolor prompt, hex list or JSON for AI recolor tools
  - Value warnings name the roles they are about (`WARNING_ROLES`); `contrastToClear` finds the smallest tone contrast that clears them
  - Photoshop outputs: `swatchGroupName` / `swatchList`, `encodeAco` / `decodeAco` (.aco swatch files), `paletteCard` (layout for the strip, grid and 60/30/10 cards) and `printShift` (CMYK print check)
  - Apply tools: `gradientStops` (Gradient Map stops by value), `planRecolor` / `recolorLut` / `applyLut` (k-means in OKLab, clusters mapped to roles by area, shading kept, interpolated lookup table)
  - Check and library: locks (`withLockToggled`), `randomState`, history (`pushHistory`, `historyBack`, `historyForward`), saved palettes (`savePalette`, `sanitizeLibrary`, `libraryJson`), `encodeAse` / `decodeAse`, `schemeCheck` (real role split and value range against 60/30/10)
  - 161 tests: unit tests plus fast-check property tests over random colors and garbage input
- `apps/photoshop` (1.2.0): UXP panel (manifest v5, Photoshop 2024 / v25+). Disc wheel with lightness bar (drag a partner handle to change the spread, or to turn the scheme for fixed rules), rule and tone contrast, value key (Full range, High key, Low key), value warnings marked on the value strip with a one-click **Fix**, light and dark theme that follows Photoshop's interface brightness, role bar with value strip, variations, click a role to set the brush color, **Add swatch group** (the five roles as one named group in the Swatches panel), **palette card** (Strip, Grid or 60/30/10 card drawn on a new "Harmoniee palette" layer group, one undo step), CMYK print marks on roles that will print duller, **Apply to layers** (role fill layer in Color or Normal mode clipped to the selected layer, Gradient Map from shadow to dominant to accent, Recolor that maps the selected area's colors to the roles on a new masked layer, Value check toggle), variations for the base or any role, **Lock** roles and roll a **Random** palette around them, back and forward through recent palettes, **Scheme check** (reads the canvas and says how close it is to 60/30/10), **Library** of saved palettes with .ase and JSON export and JSON import, **Extract for AI** (copies the scheme as a recolor prompt for Illustrator Generative Recolor, Photoshop Generative Fill or Firefly, or as a hex list or JSON), follow brush color changes. The color field accepts any of the formats above.
- `apps/desktop` (standalone app) comes in M6.

## Install the release

Double-click `Harmoniee-1.2.0.ccx` (build it with `npm run package`; it lands in `apps/photoshop/release/`). Creative Cloud asks to confirm a plugin from outside the Marketplace, then installs it; open it from Plugins > Harmoniee. If Creative Cloud refuses an unsigned file, load the folder with UXP Developer Tool as below.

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
npm run package   # build and write apps/photoshop/release/Harmoniee-<version>.ccx
```

## M5 checklist (try in Photoshop)

The manifest changed (file access for export and import), so **Unload** and **Load** in UXP Developer Tool instead of Reload.

- [ ] **Lock** a role (click its dot under the value strip), then **Random** a few times: the locked color stays, the rest changes. Lock the dominant: every random palette is built around it
- [ ] **‹ ›** step back and forward through the last palettes, including ones from Random and loaded from the library
- [ ] **Scheme check > Check canvas** on a painting: the Canvas bar shows the real split, the verdict names the biggest problem (or "Close to plan"), and changing the scheme updates the result without reading again
- [ ] **Library > Save** a few palettes, Reload the plugin: they are still there. Click one to load it, ✕ removes it
- [ ] **.ase** asks where to save; the file opens in Illustrator (Swatches > Open Swatch Library > Other Library) with one group per palette
- [ ] **JSON** export, then **Import** the same file: nothing is duplicated; import into a fresh library brings every palette back
- [ ] **Release**: double-click `Harmoniee-1.2.0.ccx` with the developer version unloaded; Creative Cloud installs it and the panel opens from Plugins > Harmoniee

## M4 checklist (try in Photoshop)

Open **Apply to layers** under Variations.

- [ ] **Add fill** with a pixel layer selected: a Solid Color fill layer appears above it, clipped (the small arrow in the Layers panel), in the blend mode chosen. With a selection active it gets a mask. On a Background layer it is added unclipped and the status line says why
- [ ] **Gradient map**: a Gradient Map adjustment layer appears; darks take the shadow color, mid values the dominant, lights the accent. Double-click its icon: the gradient has three stops
- [ ] **Recolor** on a flat-color painting in an 8-bit RGB document: a "Harmoniee recolor" layer appears above, the largest color area became the dominant, shading is kept. With a lasso selection it is masked to the selection. One Ctrl/Cmd+Z removes it
- [ ] Recolor in CMYK, 16-bit, or with a text layer selected: a clear message, no error
- [ ] **Value check**: adds "Harmoniee value check" at the top of the layer stack and the button stays highlighted; press again to remove it. The layer you had selected stays selected
- [ ] **Variations**: the row of dots switches the strips between the base and each role

## M3 checklist (try in Photoshop)

- [ ] **Add swatch group**: the Swatches panel gets one group named like "Harmoniee · Split complementary · light ochre" with five swatches (status says "Added swatch group"). If it says "Added 5 swatches named ...", the group import failed and loose swatches were added instead
- [ ] **Card > Draw** in an RGB 8-bit document: a "Harmoniee palette" group appears top-left with the swatches and readable labels; one Ctrl/Cmd+Z removes all of it. Try all three styles
- [ ] Same in a 300 ppi document: label text is about the same size relative to the card as at 72 ppi
- [ ] Draw in RGB 16-bit, CMYK and Grayscale documents: no errors (Grayscale shows values only)
- [ ] With no document open, Draw says to open a document; in an Indexed Color document it says to switch modes
- [ ] In a CMYK document, a very saturated base (try #00FF00) puts a small dot on roles that will print duller, and hovering one shows the printed hex. The dots go away when you switch to an RGB document
- [ ] Light theme (still untested from M2): Settings > Interface > Color Theme, light options; the Card row, chips and Draw button stay readable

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
