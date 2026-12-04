// Renders the app icon (a hue ring, like the plugin's) at 1024 px with the
// preinstalled Chromium, for `tauri icon`. Run with: npm run icons
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { mkdirSync } from 'node:fs';

mkdirSync('.cache', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
await page.setContent(`<html><body style="margin:0;background:transparent">
<div style="width:1024px;height:1024px;display:flex;align-items:center;justify-content:center">
  <div style="width:880px;height:880px;border-radius:50%;
    background:conic-gradient(from 90deg, #ff3b30, #ff9500, #ffcc00, #a8e03a, #34c759, #30d5c8, #32ade6, #5e5ce6, #af52de, #ff2d92, #ff3b30);
    -webkit-mask:radial-gradient(circle, transparent 0 46%, #000 46.5%);mask:radial-gradient(circle, transparent 0 46%, #000 46.5%)"></div>
</div></body></html>`);
await page.screenshot({ path: '.cache/icon-1024.png', omitBackground: true });
await browser.close();
console.log('wrote .cache/icon-1024.png');
