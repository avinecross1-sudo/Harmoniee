// The harmony wheel, built from pre-rendered images plus a few absolutely
// positioned handle elements. No canvas: images draw instantly in UXP and an
// update only moves handles and swaps the square image when the hue changes.
import { LCH, lchToDisplayRgb, normHue, relativeChroma, rgbToHex } from '@harmoniee/color-core';
import { CENTER, R_IN, R_OUT, SQ, SQ0, WHEEL, ringPoint, squareFile } from './geom';

export interface WheelCallbacks {
  /** Hue picked on the ring. */
  onHue(h: number): void;
  /** Lightness and relative chroma picked in the square. */
  onLightChroma(l: number, rel: number): void;
}

const hexOf = (c: LCH) => rgbToHex(lchToDisplayRgb(c));
const MAX_HANDLES = 4;

export class Wheel {
  private square: HTMLImageElement;
  private handles: HTMLElement[] = [];
  private marker: HTMLElement;
  private squareSrc = '';
  private drag: 'ring' | 'square' | null = null;

  constructor(private root: HTMLElement, private cb: WheelCallbacks) {
    root.style.width = `${WHEEL}px`;
    root.style.height = `${WHEEL}px`;

    const ring = this.img('wheel/ring.png', 0, 0, WHEEL);
    this.square = this.img('', SQ0, SQ0, SQ);
    this.square.className = 'wheelSquare';
    root.appendChild(ring);
    root.appendChild(this.square);

    for (let i = 0; i < MAX_HANDLES; i++) {
      const h = document.createElement('div');
      h.className = i === 0 ? 'handle base' : 'handle';
      root.appendChild(h);
      this.handles.push(h);
    }
    this.marker = document.createElement('div');
    this.marker.className = 'handle marker';
    root.appendChild(this.marker);

    this.bind();
  }

  private img(src: string, x: number, y: number, size: number): HTMLImageElement {
    const el = document.createElement('img');
    if (src) el.src = src;
    el.width = size;
    el.height = size;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.setAttribute('draggable', 'false');
    el.addEventListener('dragstart', (e) => e.preventDefault());
    return el;
  }

  draw(base: LCH, harmony: LCH[]): void {
    const src = squareFile(base.h);
    if (src !== this.squareSrc) {
      this.square.src = src;
      this.squareSrc = src;
    }
    this.handles.forEach((el, i) => {
      const c = harmony[i];
      if (!c) { el.style.display = 'none'; return; }
      const [x, y] = ringPoint(c.h);
      el.style.display = 'block';
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.backgroundColor = hexOf(c);
    });
    this.marker.style.left = `${SQ0 + relativeChroma(base) * SQ}px`;
    this.marker.style.top = `${SQ0 + (1 - base.l) * SQ}px`;
    this.marker.style.backgroundColor = hexOf(base);
  }

  private bind() {
    const pos = (e: MouseEvent): [number, number] => {
      const r = this.root.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const apply = (x: number, y: number) => {
      if (this.drag === 'ring') {
        this.cb.onHue(normHue((Math.atan2(y - CENTER, x - CENTER) * 180) / Math.PI + 90));
      } else if (this.drag === 'square') {
        const rel = Math.min(1, Math.max(0, (x - SQ0) / SQ));
        const l = Math.min(0.98, Math.max(0.02, 1 - (y - SQ0) / SQ));
        this.cb.onLightChroma(l, rel);
      }
    };
    this.root.addEventListener('mousedown', (e: MouseEvent) => {
      const [x, y] = pos(e);
      const d = Math.hypot(x - CENTER, y - CENTER);
      if (d >= R_IN - 8 && d <= R_OUT + 6) this.drag = 'ring';
      else if (x >= SQ0 - 4 && x <= SQ0 + SQ + 4 && y >= SQ0 - 4 && y <= SQ0 + SQ + 4) this.drag = 'square';
      else return;
      e.preventDefault();
      apply(x, y);
    });
    // Track on the document so a drag keeps working when the pointer leaves the wheel.
    document.addEventListener('mousemove', (e: MouseEvent) => {
      if (!this.drag) return;
      const [x, y] = pos(e);
      apply(x, y);
    });
    document.addEventListener('mouseup', () => { this.drag = null; });
  }
}
