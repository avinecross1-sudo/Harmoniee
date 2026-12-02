// Build-time generator for the wheel images. UXP's canvas is slow and not
// reliable across Photoshop versions, so the hue ring and one L/C square per
// 5 degrees of hue are rendered here as PNGs, in exact OKLCH.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { lchToDisplayRgb, maxChroma } from '@harmoniee/color-core';
import { CENTER, DENSITIES, HUE_STEP, RING_C, RING_L, R_IN, R_OUT, SQ, WHEEL, ringFile, squareFile } from '../src/geom';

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

export function generate(outDir: string) {
  mkdirSync(`${outDir}/wheel`, { recursive: true });
  for (const SCALE of DENSITIES) generateAt(outDir, SCALE);
}

function generateAt(outDir: string, SCALE: (typeof DENSITIES)[number]) {

  // Hue ring with anti-aliased edges.
  const W = WHEEL * SCALE;
  const ring = new Uint8Array(W * W * 4);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x + 0.5) / SCALE - CENTER, dy = (y + 0.5) / SCALE - CENTER;
      const d = Math.hypot(dx, dy);
      const cover = Math.max(0, Math.min(1, (R_OUT - d) * SCALE + 0.5)) * Math.max(0, Math.min(1, (d - R_IN) * SCALE + 0.5));
      if (cover <= 0) continue;
      const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360;
      const { r, g, b } = lchToDisplayRgb({ l: RING_L, c: RING_C * maxChroma(RING_L, h), h });
      const i = (y * W + x) * 4;
      ring[i] = r; ring[i + 1] = g; ring[i + 2] = b; ring[i + 3] = Math.round(cover * 255);
    }
  }
  writeFileSync(`${outDir}/${ringFile(SCALE)}`, png(W, W, ring));

  // L/C squares: x = relative chroma 0..1, y = lightness 1..0.
  const S = SQ * SCALE;
  for (let hue = 0; hue < 360; hue += HUE_STEP) {
    const px = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) {
      const l = 1 - (y + 0.5) / S;
      const max = maxChroma(l, hue);
      for (let x = 0; x < S; x++) {
        const rel = (x + 0.5) / S;
        const { r, g, b } = lchToDisplayRgb({ l, c: rel * max, h: hue });
        const i = (y * S + x) * 4;
        px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
      }
    }
    writeFileSync(`${outDir}/${squareFile(hue, SCALE)}`, png(S, S, px));
  }
}
