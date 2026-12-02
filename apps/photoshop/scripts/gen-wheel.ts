// Build-time generator for the wheel discs. UXP's canvas is slow and not
// reliable across Photoshop versions, so one disc per lightness step is
// rendered here as a PNG, in exact OKLCH: angle = hue, radius = chroma
// relative to the hue's maximum at that lightness.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { lchToDisplayRgb, maxChroma } from '@harmoniee/color-core';
import { CENTER, DENSITIES, Density, L_STEPS, RADIUS, WHEEL, discFile } from '../src/geom';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** RGBA pixels -> PNG bytes. */
function png(w: number, h: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function disc(l: number, scale: Density): Buffer {
  const W = WHEEL * scale;
  const px = new Uint8Array(W * W * 4);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x + 0.5) / scale - CENTER, dy = (y + 0.5) / scale - CENTER;
      const d = Math.hypot(dx, dy);
      const cover = Math.max(0, Math.min(1, (RADIUS - d) * scale + 0.5)); // anti-aliased edge
      if (cover <= 0) continue;
      const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360;
      const rel = Math.min(1, d / RADIUS);
      const { r, g, b } = lchToDisplayRgb({ l, c: rel * maxChroma(l, h), h });
      const i = (y * W + x) * 4;
      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = Math.round(cover * 255);
    }
  }
  return png(W, W, px);
}

export function generate(outDir: string) {
  mkdirSync(`${outDir}/wheel`, { recursive: true });
  for (const scale of DENSITIES) {
    for (const l of L_STEPS) writeFileSync(`${outDir}/${discFile(l, scale)}`, disc(l, scale));
  }
}
