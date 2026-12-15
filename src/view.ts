// Canvas 2D renderer with pan/zoom. World Y points up; geometry is batched into one Path2D per colour.
import { ACI, rgbCss } from './aci.ts';
import { extents, geo, layerVisible, type Box, type Prim } from './geom.ts';
import type { Drawing, Entity, Layer, Pt } from './model.ts';

export const BG = '#1b1f24';
const SEL = '#3d9bff';

export function primColor(p: { color: number; rgb?: number; layer: string }, layers: Map<string, Layer>): string {
  if (p.rgb !== undefined) return rgbCss(p.rgb);
  if (p.color === 256) {
    const l = layers.get(p.layer);
    return l?.rgb !== undefined ? rgbCss(l.rgb) : ACI[l?.color ?? 7];
  }
  return ACI[p.color === 0 ? 7 : Math.min(255, Math.max(1, p.color))];
}

interface Batch { org: Pt; paths: Map<string, Path2D>; points: { p: Pt; css: string }[]; texts: { t: NonNullable<Prim['text']>; css: string }[] }

export class View {
  scale = 1;
  ox = 0;
  oy = 0;
  w = 0;
  h = 0;
  private ctx: CanvasRenderingContext2D;
  private batch: Batch | null = null;
  private batchKey: [unknown, unknown] = [null, null];

  canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const r = this.canvas.getBoundingClientRect();
    const cx = this.w / 2, cy = this.h / 2;
    const keep = this.w > 0 ? this.toWorld(cx, cy) : null;
    this.w = r.width; this.h = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    if (keep) { this.ox = this.w / 2 - keep.x * this.scale; this.oy = this.h / 2 + keep.y * this.scale; }
  }

  toWorld(sx: number, sy: number): Pt { return { x: (sx - this.ox) / this.scale, y: (this.oy - sy) / this.scale }; }
  toScreen(p: Pt): Pt { return { x: p.x * this.scale + this.ox, y: this.oy - p.y * this.scale }; }

  fit(box: Box | null) {
    if (!box) { this.scale = 1; this.ox = this.w / 2; this.oy = this.h / 2; return; }
    const bw = Math.max(box.x1 - box.x0, 1e-9), bh = Math.max(box.y1 - box.y0, 1e-9);
    this.scale = Math.min((this.w * 0.9) / bw, (this.h * 0.9) / bh);
    if (!Number.isFinite(this.scale) || this.scale <= 0) this.scale = 1;
    this.ox = this.w / 2 - ((box.x0 + box.x1) / 2) * this.scale;
    this.oy = this.h / 2 + ((box.y0 + box.y1) / 2) * this.scale;
  }

  zoomAt(sx: number, sy: number, factor: number) {
    const s = Math.min(1e9, Math.max(1e-9, this.scale * factor));
    const w = this.toWorld(sx, sy);
    this.scale = s;
    this.ox = sx - w.x * s;
    this.oy = sy + w.y * s;
  }

  pan(dx: number, dy: number) { this.ox += dx; this.oy += dy; }

  /** Rebuild colour batches only when the entity list or layer table object changed. */
  private getBatch(d: Drawing): Batch {
    if (this.batch && this.batchKey[0] === d.entities && this.batchKey[1] === d.layers) return this.batch;
    const ext = extents(d);
    const org = ext ? { x: (ext.x0 + ext.x1) / 2, y: (ext.y0 + ext.y1) / 2 } : { x: 0, y: 0 };
    const layers = new Map(d.layers.map((l) => [l.name, l]));
    const vis = layerVisible(d);
    const b: Batch = { org, paths: new Map(), points: [], texts: [] };
    for (const e of d.entities) {
      for (const p of geo(e, d).prims) {
        if (!vis(p.layer)) continue;
        const css = primColor(p, layers);
        if (p.text) { b.texts.push({ t: p.text, css }); continue; }
        if (p.pts.length === 1) { b.points.push({ p: p.pts[0], css }); continue; }
        let path = b.paths.get(css);
        if (!path) b.paths.set(css, (path = new Path2D()));
        addPath(path, p, org);
      }
    }
    this.batch = b;
    this.batchKey = [d.entities, d.layers];
    return b;
  }

  render(d: Drawing, selected: Entity[], moveBy: Pt | null, overlay: (ctx: CanvasRenderingContext2D) => void) {
    const ctx = this.ctx, dpr = window.devicePixelRatio || 1, s = this.scale;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, this.w, this.h);
    const b = this.getBatch(d);
    const world = (off: Pt = { x: 0, y: 0 }) =>
      ctx.setTransform(dpr * s, 0, 0, -dpr * s, dpr * (this.ox + (b.org.x + off.x) * s), dpr * (this.oy - (b.org.y + off.y) * s));
    world();
    ctx.lineWidth = 1 / s;
    ctx.lineJoin = 'round';
    for (const [css, path] of b.paths) { ctx.strokeStyle = css; ctx.stroke(path); }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const { p, css } of b.points) {
      const q = this.toScreen(p);
      ctx.fillStyle = css;
      ctx.fillRect(q.x - 1.5, q.y - 1.5, 3, 3);
    }
    for (const { t, css } of b.texts) this.drawText(t, css);

    if (selected.length) {
      const vis = layerVisible(d);
      const path = new Path2D();
      for (const e of selected) for (const p of geo(e, d).prims) {
        if (!vis(p.layer)) continue;
        addPath(path, p.pts.length === 1 ? squareAround(p.pts[0], 3 / s) : p, b.org);
      }
      world(moveBy ?? undefined);
      ctx.lineWidth = 2.5 / s;
      ctx.strokeStyle = SEL;
      if (moveBy) ctx.setLineDash([6 / s, 4 / s]);
      ctx.stroke(path);
      ctx.setLineDash([]);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    overlay(ctx);
  }

  private drawText(t: NonNullable<Prim['text']>, css: string) {
    const hpx = t.h * this.scale;
    if (hpx < 2.5 || hpx > 4000) return;
    const q = this.toScreen(t.p);
    const reach = hpx * 40;
    if (q.x < -reach || q.y < -reach || q.x > this.w + reach || q.y > this.h + reach) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.rotate(-t.rot);
    ctx.fillStyle = css;
    ctx.font = `${hpx * 1.3}px "Noto Sans KR", "Malgun Gothic", sans-serif`; // cap height ~ text height
    ctx.textAlign = t.align;
    ctx.textBaseline = t.base;
    const step = hpx * 1.6, n = t.lines.length;
    const shift = t.base === 'middle' ? ((n - 1) * step) / 2 : t.base === 'bottom' || t.base === 'alphabetic' ? (n - 1) * step : 0;
    t.lines.forEach((line, i) => ctx.fillText(line, 0, i * step - (t.base === 'top' ? 0 : shift)));
    ctx.restore();
  }
}

function squareAround(p: Pt, r: number): Prim {
  return { layer: '', color: 0, pts: [{ x: p.x - r, y: p.y - r }, { x: p.x + r, y: p.y - r }, { x: p.x + r, y: p.y + r }, { x: p.x - r, y: p.y + r }], closed: true };
}

function addPath(path: Path2D, p: Prim, org: Pt) {
  const pts = p.pts;
  if (!pts.length) return;
  path.moveTo(pts[0].x - org.x, pts[0].y - org.y);
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x - org.x, pts[i].y - org.y);
  if (p.closed) path.closePath();
}
