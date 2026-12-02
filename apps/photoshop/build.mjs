// Bundles the panel into dist/, which is the folder you load in UXP Developer Tool.
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const watch = process.argv.includes('--watch');
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('static', 'dist', { recursive: true });

// Render the wheel images (hue ring + one L/C square per 5 degrees).
const genOut = resolve('.cache/gen-wheel.mjs');
await esbuild.build({
  entryPoints: ['scripts/gen-wheel.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: genOut,
  logLevel: 'warning',
});
const { generate } = await import(pathToFileURL(genOut).href + `?t=${Date.now()}`);
generate('dist');

const options = {
  entryPoints: ['src/main.ts'],
  bundle: true,
  outfile: 'dist/index.js',
  format: 'iife',
  target: 'es2019',
  // Provided by Photoshop at runtime through require().
  external: ['photoshop', 'uxp'],
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
