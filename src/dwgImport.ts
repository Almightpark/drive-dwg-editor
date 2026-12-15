// DWG -> Drawing via LibreDWG compiled to WebAssembly (loaded only when a DWG is opened).
import { arcPts, ellipsePts, flipOcs, splinePts } from './geom.ts';
import { ensureLayers, newId, type Drawing, type Entity, type Pt } from './model.ts';

// Loose view of the converted LibreDWG objects: only the fields read below.
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const p2 = (p: Any | undefined): Pt => ({ x: p?.x ?? 0, y: p?.y ?? 0 });

function convert(e: Any): Entity | null {
  const c = {
    id: newId(), layer: e.layer || '0', color: e.colorIndex ?? 256,
    ...(typeof e.color === 'number' ? { rgb: e.color & 0xffffff } : {}), // converter sets `color` only for true colours
  };
  let out: Entity | null = null;
  switch (e.type) {
    case 'LINE': out = { ...c, type: 'LINE', a: p2(e.startPoint), b: p2(e.endPoint) }; break;
    case 'CIRCLE': out = { ...c, type: 'CIRCLE', c: p2(e.center), r: e.radius }; break;
    case 'ARC': out = { ...c, type: 'ARC', c: p2(e.center), r: e.radius, a0: e.startAngle, a1: e.endAngle }; break;
    case 'ELLIPSE': out = { ...c, type: 'ELLIPSE', c: p2(e.center), major: p2(e.majorAxisEndPoint), ratio: e.axisRatio, a0: e.startAngle, a1: e.endAngle }; break;
    case 'POINT': out = { ...c, type: 'POINT', p: p2(e.position) }; break;
    case 'LWPOLYLINE':
      out = { ...c, type: 'POLYLINE', pts: e.vertices.map(p2), bulges: e.vertices.map((v: Any) => v.bulge || 0), closed: (e.flag & 512) === 512 }; // DWG stores 'closed' as bit 512
      break;
    case 'POLYLINE2D': case 'POLYLINE3D': {
      if (e.flag & (16 | 64)) return null; // shortcut: meshes skipped, as in the DXF reader
      const vs = (e.vertices as Any[]).filter((v) => !(v.flag & 16));
      out = { ...c, type: 'POLYLINE', pts: vs.map(p2), bulges: vs.map((v) => v.bulge || 0), closed: (e.flag & 1) === 1 };
      break;
    }
    case 'SPLINE':
      out = {
        ...c, type: 'SPLINE', degree: e.degree, ctrl: (e.controlPoints ?? []).map(p2), knots: e.knots ?? [],
        weights: e.weights ?? [], fit: (e.fitPoints ?? []).map(p2), closed: (e.flag & 1) === 1,
      };
      break;
    case 'TEXT': case 'ATTRIB': {
      const t = e.type === 'ATTRIB' ? { ...e, ...(e.text && typeof e.text === 'object' ? e.text : {}) } : e;
      if (typeof t.text !== 'string' || (e.type === 'ATTRIB' && e.flags & 1)) return null;
      out = {
        ...c, type: 'TEXT', p: p2(t.startPoint), h: t.textHeight || 1, rot: t.rotation || 0, text: t.text,
        halign: t.halign || 0, valign: t.valign || 0, ...(t.endPoint && (t.halign || t.valign) ? { p2: p2(t.endPoint) } : {}),
      };
      break;
    }
    case 'MTEXT':
      out = {
        ...c, type: 'MTEXT', p: p2(e.insertionPoint), h: e.textHeight || 1,
        rot: e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : e.rotation || 0,
        text: e.text ?? '', width: e.rectWidth || 0, attach: e.attachmentPoint || 1,
      };
      break;
    case 'INSERT':
      out = { ...c, type: 'INSERT', name: e.name, p: p2(e.insertionPoint), sx: e.xScale ?? 1, sy: e.yScale ?? 1, rot: e.rotation || 0 };
      break;
    case 'DIMENSION':
      if (!e.name) return null;
      out = { ...c, type: 'INSERT', name: e.name, p: { x: 0, y: 0 }, sx: 1, sy: 1, rot: 0 };
      break;
    case 'HATCH':
      out = { ...c, type: 'HATCH', loops: (e.boundaryPaths ?? []).map(hatchLoop), solid: e.solidFill === 1, pattern: e.patternName || 'SOLID' };
      break;
    default: return null;
  }
  return (e.extrusionDirection?.z ?? 1) < 0 ? flipOcs(out) : out;
}

function hatchLoop(path: Any): { pts: Pt[]; bulges: number[] } {
  if (path.vertices) return { pts: path.vertices.map(p2), bulges: path.vertices.map((v: Any) => v.bulge || 0) };
  const pts: Pt[] = [];
  for (const ed of path.edges ?? []) {
    if (ed.type === 1) pts.push(p2(ed.start), p2(ed.end));
    else if (ed.type === 2 || ed.type === 3) {
      let a0 = ed.startAngle, a1 = ed.endAngle;
      const ccw = ed.isCCW !== false;
      if (!ccw) [a0, a1] = [-a1, -a0];
      const seg = ed.type === 2 ? arcPts(p2(ed.center), ed.radius, a0, a1) : ellipsePts(p2(ed.center), p2(ed.end), ed.lengthOfMinorAxis, a0, a1);
      pts.push(...(ccw ? seg : seg.reverse()));
    } else if (ed.type === 4) {
      const ctrl = (ed.controlPoints ?? []).map(p2);
      pts.push(...splinePts(ed.degree, ctrl, ed.knots ?? [], (ed.controlPoints ?? []).map((q: Any) => q.weight ?? 1), (ed.fitDatum ?? []).map(p2)));
    }
  }
  return { pts, bulges: pts.map(() => 0) };
}

const list = (es: Any[] | undefined) => (es ?? [])
  .filter((e) => !e.isInPaperSpace)
  .flatMap((e) => [e, ...(e.attribs ?? [])]) // block attributes become plain texts
  .map(convert)
  .filter((e): e is Entity => !!e);

export function fromDwgDatabase(db: Any): Drawing {
  const blocks: Drawing['blocks'] = {};
  for (const b of db.tables?.BLOCK_RECORD?.entries ?? []) {
    if (/^\*(model|paper)_space/i.test(b.name)) continue;
    blocks[b.name] = { name: b.name, base: p2(b.basePoint), entities: list(b.entities) };
  }
  const layers = (db.tables?.LAYER?.entries ?? []).map((l: Any) => ({
    name: l.name, color: Math.abs(l.colorIndex) || 7, visible: !l.off && !l.frozen,
  }));
  return ensureLayers({ layers, blocks, entities: list(db.entities) });
}

export async function parseDwg(buf: ArrayBuffer): Promise<Drawing> {
  const { LibreDwg } = await import('@mlightcad/libredwg-web');
  const lib = await LibreDwg.create();
  // Read through the raw API: the wrapper only logs error codes, and converting a failed read can hang.
  lib.FS.writeFile('in.dwg', new Uint8Array(buf));
  let r: { error: number; data: number };
  try { r = lib.dwg_read_file('in.dwg'); } finally { lib.FS.unlink('in.dwg'); }
  const ptr = r.data;
  if (!ptr || r.error >= 128) { // LibreDWG's DWG_ERR_CRITICAL threshold
    if (ptr) lib.dwg_abandon(ptr);
    throw new Error(`DWG 파일을 읽지 못했습니다 (오류 코드 ${r.error}). 지원되지 않는 버전이거나 손상된 파일일 수 있습니다.`);
  }
  try {
    return fromDwgDatabase(lib.convert(ptr));
  } finally {
    lib.dwg_free(ptr);
  }
}
