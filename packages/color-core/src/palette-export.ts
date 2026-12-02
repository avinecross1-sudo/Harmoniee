import { LCH, normHue } from './convert';
import { relativeChroma } from './gamut';
import { RULES } from './harmony';
import { Role, Scheme } from './scheme';

/**
 * Palette export for AI recolor tools (Illustrator Generative Recolor,
 * Photoshop Generative Fill, Firefly, image models in general). Those tools
 * read color names far better than hex codes, so each color gets a plain
 * name ("muted teal") with the hex alongside for tools that accept exact swatches.
 */

export type PaletteFormat = 'prompt' | 'list' | 'json';

export const PALETTE_FORMATS: { id: PaletteFormat; label: string; hint: string }[] = [
  { id: 'prompt', label: 'Prompt', hint: 'A recolor prompt for Generative Recolor, Generative Fill or Firefly' },
  { id: 'list', label: 'Hex list', hint: 'One color per line, for swatch fields and other apps' },
  { id: 'json', label: 'JSON', hint: 'Roles, names, hex and OKLCH, for scripts and design tools' },
];

// Hue families by OKLCH hue angle: [upper bound (exclusive), name].
const HUES: [number, string][] = [
  [12, 'pink'],
  [45, 'red'],
  [65, 'orange'],
  [88, 'amber'],
  [115, 'yellow'],
  [138, 'chartreuse'],
  [165, 'green'],
  [215, 'teal'],
  [275, 'blue'],
  [290, 'indigo'],
  [318, 'violet'],
  [345, 'magenta'],
  [360, 'pink'],
];

function hueName(h: number): string {
  const hh = normHue(h);
  return HUES.find(([max]) => hh < max)![1];
}

/** Families whose name already implies how dark they are. */
const DARK_FAMILIES = ['brown', 'navy', 'olive', 'maroon'];

/**
 * A short, plain color name such as "deep teal", "pale amber", "warm gray".
 * Built from the OKLCH hue family plus one lightness or saturation word.
 */
export function colorName(lch: LCH): string {
  const { l, c } = lch;
  const h = normHue(lch.h);

  // Near neutrals: name by lightness, with a warm or cool tint if one shows.
  if (c < 0.025) {
    const gray = l > 0.95 ? 'white' : l > 0.8 ? 'light gray' : l > 0.5 ? 'gray' : l > 0.25 ? 'charcoal' : 'near black';
    if (c < 0.01 || gray === 'white' || gray === 'near black') return gray;
    const warm = h < 115 || h >= 345;
    return `${warm ? 'warm' : 'cool'} ${gray}`;
  }

  const rel = relativeChroma(lch);
  let family = hueName(h);
  if (family === 'teal' && l > 0.72) family = 'cyan';
  else if ((family === 'orange' || family === 'amber') && l < 0.56) family = 'brown';
  else if (family === 'red' && l < 0.5 && rel < 0.5) family = 'brown';
  else if ((family === 'orange' || family === 'amber') && l > 0.65 && rel < 0.6) family = 'tan';
  else if (family === 'red' && h >= 32 && l > 0.68) family = 'coral';
  else if ((family === 'yellow' || family === 'chartreuse') && l < 0.62) family = 'olive';
  else if (family === 'yellow' && l < 0.82 && rel < 0.8) family = 'ochre';
  else if (family === 'blue' && l < 0.36) family = 'navy';
  else if (family === 'pink' && l < 0.48) family = 'maroon';

  const tone = l > 0.9 ? 'pale' : l > 0.74 ? 'light' : l < 0.32 ? 'dark' : l < 0.44 ? 'deep' : '';
  const sat = rel < 0.28 ? 'grayish' : rel < 0.55 ? 'muted' : rel > 0.85 && c > 0.14 ? 'vivid' : '';

  let word: string;
  if (DARK_FAMILIES.includes(family)) {
    // "deep brown" says nothing more than "brown"; "dark olive" and "muted navy" do.
    word = sat === 'grayish' || sat === 'muted' ? sat : tone === 'dark' && family !== 'navy' ? 'dark' : '';
  } else if (sat === 'vivid') {
    word = tone === 'dark' || tone === 'deep' ? tone : 'vivid';
  } else if (sat) {
    word = tone === 'dark' || tone === 'pale' ? tone : sat;
  } else {
    word = tone;
  }
  return word ? `${word} ${family}` : family;
}

const pct = (share: number | null) => (share ? `${Math.round(share * 100)}%` : '');

export interface PaletteEntry {
  role: string;
  name: string;
  hex: string;
  share: string;
  use: string;
}

/** The scheme as plain entries: role, color name, hex, share and how to use it. */
export function paletteEntries(scheme: Scheme): PaletteEntry[] {
  return scheme.roles.map((r: Role) => ({
    role: r.label,
    name: colorName(r.lch),
    hex: r.hex,
    share: pct(r.share),
    use: r.hint,
  }));
}

const ruleLabel = (scheme: Scheme) => RULES.find((r) => r.id === scheme.rule)?.label ?? scheme.rule;

/** A recolor prompt that names each role, its share and where it goes. */
export function palettePrompt(scheme: Scheme): string {
  const byId = Object.fromEntries(scheme.roles.map((r) => [r.id, r])) as Record<Role['id'], Role>;
  const c = (r: Role) => `${colorName(r.lch)} (${r.hex})`;
  return [
    `Recolor this image with a ${ruleLabel(scheme).replace(/\s*\(.*\)/, '').toLowerCase()} color palette.`,
    `Use ${c(byId.dominant)} as the dominant color over about 60% of the image,`,
    `${c(byId.secondary)} as the secondary color over about 30%,`,
    `and ${c(byId.accent)} as the accent on about 10%, only at the focal point.`,
    `Use ${c(byId.nuance)} for transitions and bounce light,`,
    `and ${c(byId.shadow)} instead of black in the shadows.`,
    'Keep the original composition, lighting and values.',
  ].join(' ');
}

/** The palette as text in the chosen format, ready to paste. */
export function paletteText(scheme: Scheme, format: PaletteFormat): string {
  switch (format) {
    case 'prompt':
      return palettePrompt(scheme);
    case 'list':
      return paletteEntries(scheme)
        .map((e) => `${e.hex}  ${e.role}${e.share ? ` ${e.share}` : ''}, ${e.name}`)
        .join('\n');
    case 'json':
      return JSON.stringify(
        {
          rule: ruleLabel(scheme),
          colors: scheme.roles.map((r) => ({
            role: r.id,
            name: colorName(r.lch),
            hex: r.hex,
            share: r.share,
            oklch: [+r.lch.l.toFixed(3), +r.lch.c.toFixed(3), Math.round(r.lch.h)],
          })),
        },
        null,
        2,
      );
  }
}
