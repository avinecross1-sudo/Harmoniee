// Builds the standalone app's page into dist/: the Photoshop panel's code and
// styles with the desktop host swapped in (src/extras.ts replaces the plugin's
// empty extras), plus the same wheel images. dist/ is what Tauri packages and
// also works as a plain web page (npx serve dist).
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const watch = process.argv.includes('--watch');
const panel = resolve('../photoshop');
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync(resolve(panel, 'static/styles.css'), 'dist/styles.css');
cpSync('static', 'dist', { recursive: true });
cpSync('src-tauri/icons/128x128.png', 'dist/icon.png');

// Same wheel images as the plugin (hue ring + one L/C disc per lightness step).
const genOut = resolve('.cache/gen-wheel.mjs');
await esbuild.build({
  entryPoints: [resolve(panel, 'scripts/gen-wheel.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: genOut,
  logLevel: 'warning',
});
const { generate } = await import(pathToFileURL(genOut).href + `?t=${Date.now()}`);
generate('dist');

/** Points the panel's `./extras` import at the desktop host. */
const desktopHost = {
  name: 'desktop-host',
  setup(build) {
    build.onResolve({ filter: /^\.\/extras$/ }, (args) =>
      dirname(args.importer) === resolve(panel, 'src') ? { path: resolve('src/extras.ts') } : undefined);
  },
};

const options = {
  entryPoints: [resolve(panel, 'src/main.ts')],
  bundle: true,
  outfile: 'dist/index.js',
  format: 'iife',
  target: 'es2020',
  plugins: [desktopHost],
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
