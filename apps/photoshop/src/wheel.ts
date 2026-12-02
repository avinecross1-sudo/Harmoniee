// The harmony wheel: a pre-rendered OKLCH disc (one image per lightness step)
// with handle elements on top, plus a lightness bar. No canvas: images draw
// instantly in UXP, and an update only moves handles, recolors a few bar
// segments, and swaps the disc image when lightness crosses a step.
import { LCH, lchToDisplayRgb, maxChroma, normHue, relativeChroma, rgbToHex } from '@harmoniee/color-core';
import { CENTER, Density, RADIUS, WHEEL, discFile, discPoint } from './geom';

export interface WheelCallbacks {
  /** Hue and relative chroma picked on the disc. */
  onHueChroma(h: number, rel: number): void;
  /** Lightness picked on the bar. */
  onLightness(l: number): void;
  /** Partner handle `index` (1..) dragged to hue `h`: changes spread or turns the scheme. */
  onPartner(index: number, h: number): void;
}

/** How close (CSS px) a press must be to a partner handle to grab it. */
const GRAB = 10;

const hexOf = (c: LCH) => rgbToHex(lchToDisplayRgb(c));
const MAX_HANDLES = 4;
const BAR_SEGMENTS = 40;
const BAR_L_MIN = 0.05, BAR_L_MAX = 0.97;
const density: Density =
  typeof window !== 'undefined' && (window.devicePixelRatio || 1) >= 1.5 ? 2 : 1;

type Move = (e: MouseEvent) => void;

/**
 * Pointer + mouse dragging that works in UXP: UXP doesn't reliably deliver
 * document-level mouse moves, so we listen on the element (with pointer capture
 * where supported) and on the document.
 */
function draggable(el: HTMLElement, onStart: (e: MouseEvent) => boolean, onMove: Move) {
  let active = false;
  const start = (e: MouseEvent) => {
    if (!onStart(e)) return;
    active = true;
    e.preventDefault();
    const id = (e as PointerEvent).pointerId;
    if (id !== undefined) {
      try { el.setPointerCapture(id); } catch { /* not supported */ }
    }
    onMove(e);
  };
  const move = (e: MouseEvent) => { if (active) { e.preventDefault(); onMove(e); } };
  const end = () => { active = false; };
  const on = (t: EventTarget, type: string, fn: Move | (() => void)) => t.addEventListener(type, fn as EventListener);
  on(el, 'pointerdown', start);
  on(el, 'mousedown', start);
  for (const t of [el, document]) {
    on(t, 'pointermove', move);
    on(t, 'mousemove', move);
    on(t, 'pointerup', end);
    on(t, 'mouseup', end);
    on(t, 'pointercancel', end);
  }
}

export class Wheel {
  private disc: HTMLImageElement;
  private handles: HTMLElement[] = [];
  private discSrc = '';
  private segments: HTMLElement[] = [];
  private thumb: HTMLElement;
  /** Handle centers from the last draw, base first. */
  private points: [number, number][] = [];
  /** Partner handle being dragged, or 0 when dragging the base. */
  private grabbed = 0;

  constructor(private root: HTMLElement, private bar: HTMLElement, private cb: WheelCallbacks) {
    root.style.width = `${WHEEL}px`;
    root.style.height = `${WHEEL}px`;
    this.disc = document.createElement('img');
    this.disc.width = WHEEL;
    this.disc.height = WHEEL;
    this.disc.setAttribute('draggable', 'false');
    this.disc.addEventListener('dragstart', (e) => e.preventDefault());
    root.appendChild(this.disc);
    for (let i = MAX_HANDLES - 1; i >= 0; i--) {
      // Partners first so the base handle sits on top.
      const h = document.createElement('div');
      h.className = i === 0 ? 'handle base' : 'handle';
      root.appendChild(h);
      this.handles[i] = h;
    }

    for (let i = 0; i < BAR_SEGMENTS; i++) {
      const s = document.createElement('div');
      if (i === 0) s.className = 'endL';
      if (i === BAR_SEGMENTS - 1) s.className = 'endR';
      bar.appendChild(s);
      this.segments.push(s);
    }
    this.thumb = document.createElement('div');
    this.thumb.className = 'barThumb';
    bar.appendChild(this.thumb);

    // Press on a partner handle to drag it (spread); anywhere else on the disc
    // moves the base. The base handle wins when it overlaps a partner.
    draggable(root, (e) => {
      const [x, y] = this.local(root, e);
      if (Math.hypot(x - CENTER, y - CENTER) > RADIUS + 8) return false;
      this.grabbed = 0;
      const dist = (i: number) => Math.hypot(x - this.points[i][0], y - this.points[i][1]);
      let best = GRAB;
      if (!this.points[0] || dist(0) > GRAB) {
        for (let i = 1; i < this.points.length; i++) {
          if (dist(i) < best) { best = dist(i); this.grabbed = i; }
        }
      }
      return true;
    }, (e) => {
      const [x, y] = this.local(root, e);
      const h = normHue((Math.atan2(y - CENTER, x - CENTER) * 180) / Math.PI + 90);
      if (this.grabbed) { this.cb.onPartner(this.grabbed, h); return; }
      const rel = Math.min(1, Math.hypot(x - CENTER, y - CENTER) / RADIUS);
      this.cb.onHueChroma(h, rel);
    });
    draggable(bar, () => true, (e) => {
      const [x] = this.local(bar, e);
      const t = Math.min(1, Math.max(0, x / (bar.getBoundingClientRect().width || 1)));
      this.cb.onLightness(BAR_L_MIN + t * (BAR_L_MAX - BAR_L_MIN));
    });
  }

  private local(el: HTMLElement, e: MouseEvent): [number, number] {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  draw(base: LCH, harmony: LCH[]): void {
    const src = discFile(base.l, density);
    if (src !== this.discSrc) {
      this.disc.src = src;
      this.discSrc = src;
    }
    this.points = harmony.map((c) => discPoint(c.h, relativeChroma(c)));
    this.handles.forEach((el, i) => {
      const c = harmony[i];
      if (!c) { el.style.display = 'none'; return; }
      const [x, y] = this.points[i];
      el.style.display = 'block';
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.backgroundColor = hexOf(c);
    });

    // Lightness bar at the base's hue and relative chroma.
    const rel = relativeChroma(base);
    this.segments.forEach((s, i) => {
      const l = BAR_L_MIN + ((i + 0.5) / BAR_SEGMENTS) * (BAR_L_MAX - BAR_L_MIN);
      s.style.backgroundColor = hexOf({ l, c: rel * maxChroma(l, base.h), h: base.h });
    });
    const t = (base.l - BAR_L_MIN) / (BAR_L_MAX - BAR_L_MIN);
    this.thumb.style.left = `${Math.min(100, Math.max(0, t * 100))}%`;
    this.thumb.style.backgroundColor = hexOf(base);
  }
}
