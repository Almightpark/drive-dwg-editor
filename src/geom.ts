// Geometry: turns entities into drawable primitives (polylines + text), plus hit testing and moves.
import { mtextPlain, type Block, type Drawing, type Entity, type Pt } from './model.ts';

const TAU = Math.PI * 2;

/** A drawable piece of an entity, with colour/layer already resolved through BYBLOCK / layer-0 rules. */
export interface Prim {
  layer: string;
  color: number;
  rgb?: number;
  pts: Pt[];
  closed?: boolean;
  /** Present for text: pts then holds the text's outline box (used for hit test only). */
  text?: { p: Pt; h: number; rot: number; lines: string[]; align: CanvasTextAlign; base: CanvasTextBaseline };
}
export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Geo { prims: Prim[]; box: Box | null }

// ---------- curve tessellation ----------

export function arcPts(c: Pt, r: number, a0: number, a1: number): Pt[] {
  let span = a1 - a0;
  while (span <= 0) span += TAU;
  const n = Math.max(4, Math.ceil((span / TAU) * 96));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + (span * i) / n;
    return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
  });
}

export function ellipsePts(c: Pt, major: Pt, ratio: number, a0: number, a1: number): Pt[] {
  let span = a1 - a0;
  while (span <= 1e-12) span += TAU;
  const n = Math.max(8, Math.ceil((span / TAU) * 96));
  const minor = { x: -major.y * ratio, y: major.x * ratio };
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = a0 + (span * i) / n;
    const cs = Math.cos(t), sn = Math.sin(t);
    return { x: c.x + major.x * cs + minor.x * sn, y: c.y + major.y * cs + minor.y * sn };
  });
}

/** Points along a polyline with bulges (bulge = tan(sweep/4); positive = counter-clockwise). */
export function bulgePts(pts: Pt[], bulges: number[], closed: boolean): Pt[] {
  if (pts.length < 2) return pts.slice();
  const out: Pt[] = [pts[0]];
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const p1 = pts[i], p2 = pts[(i + 1) % pts.length], b = bulges[i] || 0;
    if (Math.abs(b) < 1e-9) { out.push(p2); continue; }
    const sweep = 4 * Math.atan(b);
    const dx = p2.x - p1.x, dy = p2.y - p1.y, chord = Math.hypot(dx, dy);
    if (chord < 1e-12) continue;
    const r = chord / (2 * Math.sin(sweep / 2));
    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const h = r * Math.cos(sweep / 2); // signed distance mid -> centre, left of the chord direction
    const c = { x: mid.x - (dy / chord) * h, y: mid.y + (dx / chord) * h };
    const a0 = Math.atan2(p1.y - c.y, p1.x - c.x);
    const segs = Math.max(2, Math.ceil((Math.abs(sweep) / TAU) * 96));
    const rr = Math.abs(r);
    for (let k = 1; k <= segs; k++) {
      const a = a0 + (sweep * k) / segs;
      out.push({ x: c.x + rr * Math.cos(a), y: c.y + rr * Math.sin(a) });
    }
    out[out.length - 1] = p2;
  }
  return out;
}

/** NURBS evaluation (de Boor). Falls back to fit/control polygon when knots don't match. */
export function splinePts(degree: number, ctrl: Pt[], knots: number[], weights: number[], fit: Pt[]): Pt[] {
  const n = ctrl.length;
  if (n < 2 || knots.length !== n + degree + 1 || degree < 1) return fit.length >= 2 ? fit.slice() : ctrl.slice();
  const w = weights.length === n ? weights : ctrl.map(() => 1);
  const t0 = knots[degree], t1 = knots[n];
  const samples = Math.min(2000, n * 12);
  const out: Pt[] = [];
  for (let s = 0; s <= samples; s++) {
    const t = t0 + ((t1 - t0) * s) / samples;
    let k = degree;
    while (k < n - 1 && t >= knots[k + 1]) k++;
    const d = Array.from({ length: degree + 1 }, (_, j) => {
      const i = k - degree + j, wi = w[i];
      return { x: ctrl[i].x * wi, y: ctrl[i].y * wi, w: wi };
    });
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = k - degree + j;
        const den = knots[i + degree - r + 1] - knots[i];
        const a = den === 0 ? 0 : (t - knots[i]) / den;
        d[j] = { x: (1 - a) * d[j - 1].x + a * d[j].x, y: (1 - a) * d[j - 1].y + a * d[j].y, w: (1 - a) * d[j - 1].w + a * d[j].w };
      }
    }
    const q = d[degree];
    out.push({ x: q.x / q.w, y: q.y / q.w });
  }
  return out;
}

// ---------- OCS (extrusion 0,0,-1 mirrors X) ----------

/** Convert a 2D entity stored in a mirrored object coordinate system (extrusion Z < 0) into world XY. */
export function flipOcs(e: Entity): Entity {
  const f = (p: Pt) => ({ x: -p.x, y: p.y });
  switch (e.type) {
    case 'CIRCLE': return { ...e, c: f(e.c) };
    case 'ARC': return { ...e, c: f(e.c), a0: Math.PI - e.a1, a1: Math.PI - e.a0 };
    case 'ELLIPSE': return { ...e, a0: -e.a1, a1: -e.a0 }; // centre/axis are already WCS; only the sweep direction flips
    case 'POLYLINE': return { ...e, pts: e.pts.map(f), bulges: e.bulges.map((b) => -b) };
    case 'INSERT': return { ...e, p: f(e.p), sx: -e.sx, rot: -e.rot };
    case 'TEXT': return { ...e, p: f(e.p), p2: e.p2 && f(e.p2), rot: Math.PI - e.rot };
    case 'HATCH': return { ...e, loops: e.loops.map((l) => ({ pts: l.pts.map(f), bulges: l.bulges.map((b) => -b) })) };
    default: return e;
  }
}

// ---------- transforms ----------

type M = [number, number, number, number, number, number]; // x' = a x + c y + e ; y' = b x + d y + f
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const ap = (m: M, p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
function insertMatrix(e: Extract<Entity, { type: 'INSERT' }>, base: Pt): M {
  const c = Math.cos(e.rot), s = Math.sin(e.rot);
  return mul([c * e.sx, s * e.sx, -s * e.sy, c * e.sy, e.p.x, e.p.y], [1, 0, 0, 1, -base.x, -base.y]);
}

// ---------- entity -> primitives ----------

const HALIGN: CanvasTextAlign[] = ['left', 'center', 'right', 'left', 'center', 'left'];
const VALIGN: CanvasTextBaseline[] = ['alphabetic', 'bottom', 'middle', 'top'];

function textPrim(p: Pt, h: number, rot: number, lines: string[], align: CanvasTextAlign, base: CanvasTextBaseline): Prim['text'] {
  return { p, h, rot, lines, align, base };
}

/** Rough outline box of a text item, in world units (glyph width ~0.8 h, CJK counted wider). */
function textBox(t: NonNullable<Prim['text']>): Pt[] {
  const width = Math.max(...t.lines.map((l) => [...l].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 1 : 0.7), 0))) * t.h;
  const height = t.h * (1 + (t.lines.length - 1) * 1.6);
  const x0 = t.align === 'center' ? -width / 2 : t.align === 'right' ? -width : 0;
  const y1 = t.base === 'top' ? 0 : t.base === 'middle' ? height / 2 : t.base === 'bottom' ? height : t.h;
  const y0 = y1 - height;
  const c = Math.cos(t.rot), s = Math.sin(t.rot);
  return [[x0, y0], [x0 + width, y0], [x0 + width, y1], [x0, y1]].map(([x, y]) => ({ x: t.p.x + x * c - y * s, y: t.p.y + x * s + y * c }));
}

function basePrims(e: Entity): Prim[] {
  const P = (pts: Pt[], closed = false): Prim => ({ layer: e.layer, color: e.color, rgb: e.rgb, pts, closed });
  switch (e.type) {
    case 'LINE': return [P([e.a, e.b])];
    case 'CIRCLE': return [P(arcPts(e.c, e.r, 0, TAU), true)];
    case 'ARC': return [P(arcPts(e.c, e.r, e.a0, e.a1))];
    case 'ELLIPSE': return [P(ellipsePts(e.c, e.major, e.ratio, e.a0, e.a1))];
    case 'POLYLINE': return [P(bulgePts(e.pts, e.bulges, e.closed), e.closed)];
    case 'SPLINE': return [P(splinePts(e.degree, e.ctrl, e.knots, e.weights, e.fit), e.closed)];
    case 'POINT': return [P([e.p])];
    case 'HATCH': return e.loops.map((l) => P(bulgePts(l.pts, l.bulges, true), true));
    case 'TEXT': {
      const aligned = (e.halign || e.valign) && e.p2 && e.halign !== 3 && e.halign !== 5;
      const t = textPrim(aligned ? e.p2! : e.p, e.h, e.rot, [e.text.replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±')],
        HALIGN[e.halign] ?? 'left', e.halign === 4 ? 'middle' : VALIGN[e.valign] ?? 'alphabetic');
      return [{ ...P(textBox(t!), true), text: t }];
    }
    case 'MTEXT': {
      const a = Math.min(9, Math.max(1, e.attach || 1)) - 1;
      const t = textPrim(e.p, e.h, e.rot, mtextPlain(e.text).split('\n'), (['left', 'center', 'right'] as const)[a % 3],
        (['top', 'middle', 'bottom'] as const)[Math.floor(a / 3)]);
      return [{ ...P(textBox(t!), true), text: t }];
    }
    case 'INSERT': return [];
  }
}

function insertPrims(e: Extract<Entity, { type: 'INSERT' }>, blocks: Record<string, Block>, depth: number): Prim[] {
  const b = blocks[e.name];
  if (!b || depth > 16) return [];
  const m = insertMatrix(e, b.base);
  const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const rot = Math.atan2(m[1], m[0]);
  const out: Prim[] = [];
  for (const child of b.entities) {
    for (const p of entityPrims(child, blocks, depth + 1)) {
      const byBlock = p.color === 0;
      out.push({
        ...p,
        layer: p.layer === '0' ? e.layer : p.layer,
        color: byBlock ? e.color : p.color === 256 && p.layer === '0' ? e.color : p.color,
        rgb: byBlock || (p.color === 256 && p.layer === '0') ? e.rgb : p.rgb,
        pts: p.pts.map((q) => ap(m, q)),
        text: p.text && { ...p.text, p: ap(m, p.text.p), h: p.text.h * scale, rot: p.text.rot + rot },
      });
    }
  }
  return out;
}

export function entityPrims(e: Entity, blocks: Record<string, Block>, depth = 0): Prim[] {
  return e.type === 'INSERT' ? insertPrims(e, blocks, depth) : basePrims(e);
}

const cache = new WeakMap<Entity, Geo>();
/** Cached primitives + bounding box. Safe because entities are never mutated in place. */
export function geo(e: Entity, d: Drawing): Geo {
  let g = cache.get(e);
  if (!g) {
    const prims = entityPrims(e, d.blocks);
    let box: Box | null = null;
    for (const p of prims) for (const q of p.pts) {
      if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) continue;
      if (!box) box = { x0: q.x, y0: q.y, x1: q.x, y1: q.y };
      else { box.x0 = Math.min(box.x0, q.x); box.y0 = Math.min(box.y0, q.y); box.x1 = Math.max(box.x1, q.x); box.y1 = Math.max(box.y1, q.y); }
    }
    g = { prims, box };
    cache.set(e, g);
  }
  return g;
}

export function layerVisible(d: Drawing): (name: string) => boolean {
  const hidden = new Set(d.layers.filter((l) => !l.visible).map((l) => l.name));
  return (n) => !hidden.has(n);
}

export function extents(d: Drawing): Box | null {
  const vis = layerVisible(d);
  let box: Box | null = null;
  for (const e of d.entities) {
    if (!vis(e.layer)) continue;
    const b = geo(e, d).box;
    if (!b) continue;
    box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : { ...b };
  }
  return box;
}

// ---------- hit testing ----------

export function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function inPoly(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function primDist(p: Pt, pr: Prim): number {
  if (pr.text && inPoly(p, pr.pts)) return 0;
  const pts = pr.pts;
  if (pts.length === 1) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) best = Math.min(best, distToSeg(p, pts[i - 1], pts[i]));
  if (pr.closed && pts.length > 2) best = Math.min(best, distToSeg(p, pts[pts.length - 1], pts[0]));
  return best;
}

/** Topmost visible entity within `tol` world units of `p` (closest wins). */
export function hitTest(d: Drawing, p: Pt, tol: number): Entity | null {
  const vis = layerVisible(d);
  let best: Entity | null = null, bestD = tol;
  for (let i = d.entities.length - 1; i >= 0; i--) {
    const e = d.entities[i], g = geo(e, d);
    if (!g.box || p.x < g.box.x0 - tol || p.x > g.box.x1 + tol || p.y < g.box.y0 - tol || p.y > g.box.y1 + tol) continue;
    for (const pr of g.prims) {
      if (!vis(pr.layer)) continue;
      const dist = primDist(p, pr);
      if (dist <= bestD) { bestD = dist; best = e; if (dist === 0) return e; }
    }
  }
  return best;
}

function segHitsBox(a: Pt, b: Pt, r: Box): boolean {
  // Liang-Barsky clip
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const checks: [number, number][] = [[-dx, a.x - r.x0], [dx, r.x1 - a.x], [-dy, a.y - r.y0], [dy, r.y1 - a.y]];
  for (const [pp, q] of checks) {
    if (pp === 0) { if (q < 0) return false; continue; }
    const t = q / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}

/** Window select (entity fully inside) or crossing select (entity touches the box). */
export function boxSelect(d: Drawing, r: Box, crossing: boolean): Entity[] {
  const vis = layerVisible(d);
  return d.entities.filter((e) => {
    const g = geo(e, d);
    if (!g.box || !g.prims.some((p) => vis(p.layer))) return false;
    const b = g.box;
    if (b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1) return true;
    if (!crossing || b.x1 < r.x0 || b.x0 > r.x1 || b.y1 < r.y0 || b.y0 > r.y1) return false;
    return g.prims.some((pr) => {
      if (!vis(pr.layer)) return false;
      const pts = pr.pts;
      if (pts.some((q) => q.x >= r.x0 && q.x <= r.x1 && q.y >= r.y0 && q.y <= r.y1)) return true;
      for (let i = 1; i < pts.length; i++) if (segHitsBox(pts[i - 1], pts[i], r)) return true;
      return pr.closed && pts.length > 2 && (segHitsBox(pts[pts.length - 1], pts[0], r) || inPoly({ x: r.x0, y: r.y0 }, pts));
    });
  });
}

// ---------- editing ----------

export function moveEntity(e: Entity, dx: number, dy: number): Entity {
  const m = (p: Pt) => ({ x: p.x + dx, y: p.y + dy });
  switch (e.type) {
    case 'LINE': return { ...e, a: m(e.a), b: m(e.b) };
    case 'CIRCLE': case 'ARC': case 'ELLIPSE': return { ...e, c: m(e.c) };
    case 'POLYLINE': return { ...e, pts: e.pts.map(m) };
    case 'SPLINE': return { ...e, ctrl: e.ctrl.map(m), fit: e.fit.map(m) };
    case 'POINT': case 'MTEXT': case 'INSERT': return { ...e, p: m(e.p) };
    case 'TEXT': return { ...e, p: m(e.p), p2: e.p2 && m(e.p2) };
    case 'HATCH': return { ...e, loops: e.loops.map((l) => ({ ...l, pts: l.pts.map(m) })) };
  }
}
