// The harmony wheel: an OKLCH hue ring with a lightness/chroma square inside.
// UXP's canvas supports paths, arcs and fills (no images or pixel access), so
// everything is drawn as filled shapes. If canvas is unavailable we fall back
// to a clickable hue strip.
import {
  LCH, lchToDisplayRgb, maxChroma, normHue, relativeChroma, rgbToHex,
} from '@harmoniee/color-core';

export interface WheelCallbacks {
  /** Hue picked on the ring. */
  onHue(h: number): void;
  /** Lightness and relative chroma picked in the square. */
  onLightChroma(l: number, rel: number): void;
}

const SIZE = 220;
const C = SIZE / 2;
const R_OUT = 104;
const R_IN = 84;
const SQ = 104; // inner square side
const SQ0 = C - SQ / 2;
const RING_STEPS = 120;
const SQ_CELLS = 16;
const RING_L = 0.72;

const css = (lch: LCH) => rgbToHex(lchToDisplayRgb(lch));
const rad = (deg: number) => (deg * Math.PI) / 180;

export type WheelMode = 'canvas' | 'strip';

export class Wheel {
  mode: WheelMode = 'canvas';
  // Two stacked canvases: the background (ring + square) is redrawn only when
  // the hue changes; the foreground (handles) is cheap and redrawn every update.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bg: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private ctx: any = null;
  private drag: 'ring' | 'square' | null = null;
  private ringDrawn = false;
  private squareHue = -1;

  constructor(
    private canvas: HTMLCanvasElement,
    bgCanvas: HTMLCanvasElement,
    private strip: HTMLElement,
    private cb: WheelCallbacks,
  ) {
    try {
      this.bg = bgCanvas.getContext('2d');
      this.ctx = canvas.getContext('2d');
      if (!this.ctx || !this.bg || typeof this.ctx.arc !== 'function') throw new Error('no 2d context');
      this.bindCanvas();
    } catch {
      this.mode = 'strip';
      (canvas.parentElement ?? canvas).classList.add('hidden');
      strip.classList.remove('hidden');
      this.buildStrip();
    }
  }

  draw(base: LCH, harmony: LCH[]): void {
    if (this.mode !== 'canvas') return;
    const hueKey = Math.round(base.h / 2) * 2;
    if (!this.ringDrawn || hueKey !== this.squareHue) {
      this.drawBackground(hueKey);
      this.ringDrawn = true;
      this.squareHue = hueKey;
    }
    this.drawHandles(base, harmony);
  }

  private drawBackground(hue: number) {
    const ctx = this.bg;
    // Ring: vivid hues at a fixed, readable lightness. Drawn once.
    const ringL = RING_L;
    for (let i = 0; i < (this.ringDrawn ? 0 : RING_STEPS); i++) {
      const h0 = (i / RING_STEPS) * 360;
      const h1 = ((i + 1.15) / RING_STEPS) * 360;
      const hm = (h0 + h1) / 2;
      ctx.beginPath();
      ctx.arc(C, C, R_OUT, rad(h0 - 90), rad(h1 - 90), false);
      ctx.arc(C, C, R_IN, rad(h1 - 90), rad(h0 - 90), true);
      ctx.closePath();
      ctx.fillStyle = css({ l: ringL, c: maxChroma(ringL, hm) * 0.9, h: hm });
      ctx.fill();
    }

    // Square: x = relative chroma 0..1, y = lightness 1..0, at the base hue.
    // Opaque cells, so no clear is needed and the ring is left untouched.
    const cell = SQ / SQ_CELLS;
    for (let yi = 0; yi < SQ_CELLS; yi++) {
      const l = 1 - (yi + 0.5) / SQ_CELLS;
      const max = maxChroma(l, hue);
      for (let xi = 0; xi < SQ_CELLS; xi++) {
        const rel = (xi + 0.5) / SQ_CELLS;
        ctx.fillStyle = css({ l, c: rel * max, h: hue });
        ctx.fillRect(SQ0 + xi * cell, SQ0 + yi * cell, cell + 0.5, cell + 0.5);
      }
    }
  }

  private drawHandles(base: LCH, harmony: LCH[]) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, SIZE, SIZE);

    // Harmony shape connecting the handles.
    const pts = harmony.map((c) => this.ringPoint(c.h));
    if (pts.length > 1) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
      if (pts.length > 2) ctx.closePath();
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Handles: base is larger.
    harmony.forEach((c, i) => {
      const [x, y] = this.ringPoint(c.h);
      this.handle(x, y, i === 0 ? 8 : 6, css(c));
    });

    // Base marker inside the square.
    const sx = SQ0 + relativeChroma(base) * SQ;
    const sy = SQ0 + (1 - base.l) * SQ;
    this.handle(sx, sy, 6, css(base));
  }

  private handle(x: number, y: number, r: number, fill: string) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, y, r + 1.5, 0, Math.PI * 2);
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r - 2, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  private ringPoint(h: number): [number, number] {
    const r = (R_OUT + R_IN) / 2;
    return [C + r * Math.cos(rad(h - 90)), C + r * Math.sin(rad(h - 90))];
  }

  private bindCanvas() {
    const pos = (e: MouseEvent): [number, number] => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = SIZE / (rect.width || SIZE);
      return [(e.clientX - rect.left) * sx, (e.clientY - rect.top) * sx];
    };
    const apply = (x: number, y: number) => {
      if (this.drag === 'ring') {
        this.cb.onHue(normHue((Math.atan2(y - C, x - C) * 180) / Math.PI + 90));
      } else if (this.drag === 'square') {
        const rel = Math.min(1, Math.max(0, (x - SQ0) / SQ));
        const l = Math.min(0.98, Math.max(0.02, 1 - (y - SQ0) / SQ));
        this.cb.onLightChroma(l, rel);
      }
    };
    this.canvas.addEventListener('mousedown', (e: MouseEvent) => {
      const [x, y] = pos(e);
      const d = Math.hypot(x - C, y - C);
      if (d >= R_IN - 6 && d <= R_OUT + 6) this.drag = 'ring';
      else if (x >= SQ0 && x <= SQ0 + SQ && y >= SQ0 && y <= SQ0 + SQ) this.drag = 'square';
      else return;
      apply(x, y);
    });
    this.canvas.addEventListener('mousemove', (e: MouseEvent) => {
      if (!this.drag) return;
      const [x, y] = pos(e);
      apply(x, y);
    });
    const stop = () => { this.drag = null; };
    this.canvas.addEventListener('mouseup', stop);
    this.canvas.addEventListener('mouseleave', stop);
  }

  private buildStrip() {
    for (let i = 0; i < 36; i++) {
      const h = i * 10;
      const d = document.createElement('div');
      d.style.backgroundColor = css({ l: 0.7, c: maxChroma(0.7, h) * 0.9, h });
      d.title = `Hue ${h}°`;
      d.addEventListener('click', () => this.cb.onHue(h));
      this.strip.appendChild(d);
    }
  }
}
