// Small ASCII DXF reader -> Drawing. Covers the entity types the editor understands; others are skipped.
import { arcPts, ellipsePts, flipOcs, splinePts } from './geom.ts';
import { emptyDrawing, ensureLayers, newId, type Drawing, type Entity, type Pt } from './model.ts';

type Tag = [number, string];
const D2R = Math.PI / 180;

/** Decode file bytes: UTF-8 first, else the code page named in $DWGCODEPAGE (e.g. ANSI_949 for Korean). */
export function decodeDxf(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 20000));
    const cp = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*ANSI_(\d+)/i.exec(head)?.[1];
    const map: Record<string, string> = { '949': 'euc-kr', '932': 'shift_jis', '936': 'gbk', '950': 'big5', '1251': 'windows-1251' };
    try { return new TextDecoder(map[cp ?? ''] ?? (cp ? `windows-${cp}` : 'windows-1252')).decode(bytes); }
    catch { return new TextDecoder('windows-1252').decode(bytes); }
  }
}

const unescape = (s: string) => s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

function tags(text: string): Tag[] {
  const lines = text.split(/\r?\n/);
  const out: Tag[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i], 10);
    if (Number.isNaN(code)) throw new Error(`DXF 형식 오류 (${i + 1}번째 줄)`);
    out.push([code, lines[i + 1].trim()]);
  }
  return out;
}

/** Group tags into records that each start with a code-0 tag. */
function records(t: Tag[]): Tag[][] {
  const out: Tag[][] = [];
  for (const tag of t) {
    if (tag[0] === 0 || !out.length) out.push([tag]);
    else out[out.length - 1].push(tag);
  }
  return out;
}

const num = (r: Tag[], code: number, def = 0) => { const t = r.find((x) => x[0] === code); return t ? parseFloat(t[1]) : def; };
const str = (r: Tag[], code: number, def = '') => r.find((x) => x[0] === code)?.[1] ?? def;
const pt = (r: Tag[], cx: number): Pt => ({ x: num(r, cx), y: num(r, cx + 10) });

function common(r: Tag[]) {
  const rgb = r.find((x) => x[0] === 420);
  return { id: newId(), layer: unescape(str(r, 8, '0')), color: num(r, 62, 256), ...(rgb ? { rgb: parseInt(rgb[1], 10) & 0xffffff } : {}) };
}

/** HATCH boundary loops, read sequentially because codes 10/20 repeat. Edges are flattened to points. */
function hatchLoops(r: Tag[]): { pts: Pt[]; bulges: number[] }[] {
  let i = r.findIndex((x) => x[0] === 91);
  if (i < 0) return [];
  const loops: { pts: Pt[]; bulges: number[] }[] = [];
  const nPaths = parseInt(r[i][1], 10);
  i++;
  const next = (code: number) => { while (i < r.length && r[i][0] !== code) i++; return i < r.length ? r[i++][1] : '0'; };
  const nextF = (code: number) => parseFloat(next(code));
  for (let p = 0; p < nPaths && i < r.length; p++) {
    const flag = parseInt(next(92), 10);
    if (flag & 2) {
      const hasBulge = parseInt(next(72), 10);
      next(73);
      const n = parseInt(next(93), 10);
      const pts: Pt[] = [], bulges: number[] = [];
      for (let k = 0; k < n; k++) {
        pts.push({ x: nextF(10), y: nextF(20) });
        bulges.push(hasBulge && r[i]?.[0] === 42 ? parseFloat(r[i++][1]) : 0);
      }
      loops.push({ pts, bulges });
    } else {
      const nEdges = parseInt(next(93), 10);
      const pts: Pt[] = [];
      for (let k = 0; k < nEdges; k++) {
        const type = parseInt(next(72), 10);
        if (type === 1) {
          pts.push({ x: nextF(10), y: nextF(20) }, { x: nextF(11), y: nextF(21) });
        } else if (type === 2 || type === 3) {
          const c = { x: nextF(10), y: nextF(20) };
          const major = type === 3 ? { x: nextF(11), y: nextF(21) } : null;
          const rr = nextF(40);
          let a0 = nextF(50) * D2R, a1 = nextF(51) * D2R;
          const ccw = parseInt(next(73), 10);
          if (!ccw) [a0, a1] = [-a1, -a0]; // clockwise edges store mirrored angles
          let seg = major ? ellipsePts(c, major, rr, a0, a1) : arcPts(c, rr, a0, a1);
          if (!ccw) seg = seg.reverse();
          pts.push(...seg);
        } else if (type === 4) {
          const degree = parseInt(next(94), 10);
          next(73); next(74);
          const nk = parseInt(next(95), 10), nc = parseInt(next(96), 10);
          const knots = Array.from({ length: nk }, () => nextF(40));
          const ctrl: Pt[] = [], w: number[] = [];
          for (let c = 0; c < nc; c++) {
            ctrl.push({ x: nextF(10), y: nextF(20) });
            if (r[i]?.[0] === 42) w.push(parseFloat(r[i++][1]));
          }
          pts.push(...splinePts(degree, ctrl, knots, w, []));
        }
      }
      loops.push({ pts, bulges: pts.map(() => 0) });
    }
  }
  return loops;
}

/** Build one entity from its record; POLYLINE gets its VERTEX records passed in. */
function entity(r: Tag[], vertices: Tag[][] = []): Entity | null {
  const type = r[0][1];
  const c = common(r);
  let e: Entity | null = null;
  switch (type) {
    case 'LINE': e = { ...c, type: 'LINE', a: pt(r, 10), b: pt(r, 11) }; break;
    case 'CIRCLE': e = { ...c, type: 'CIRCLE', c: pt(r, 10), r: num(r, 40) }; break;
    case 'ARC': e = { ...c, type: 'ARC', c: pt(r, 10), r: num(r, 40), a0: num(r, 50) * D2R, a1: num(r, 51) * D2R }; break;
    case 'ELLIPSE': e = { ...c, type: 'ELLIPSE', c: pt(r, 10), major: pt(r, 11), ratio: num(r, 40, 1), a0: num(r, 41, 0), a1: num(r, 42, Math.PI * 2) }; break;
    case 'POINT': e = { ...c, type: 'POINT', p: pt(r, 10) }; break;
    case 'LWPOLYLINE': {
      const pts: Pt[] = [], bulges: number[] = [];
      for (const [code, v] of r) {
        if (code === 10) { pts.push({ x: parseFloat(v), y: 0 }); bulges.push(0); }
        else if (code === 20 && pts.length) pts[pts.length - 1].y = parseFloat(v);
        else if (code === 42 && pts.length) bulges[bulges.length - 1] = parseFloat(v);
      }
      e = { ...c, type: 'POLYLINE', pts, bulges, closed: (num(r, 70) & 1) === 1 };
      break;
    }
    case 'POLYLINE': {
      const flags = num(r, 70);
      if (flags & (16 | 64)) return null; // shortcut: polygon / polyface meshes are not drawn; add if users need 3D meshes
      const vs = vertices.filter((v) => !(num(v, 70) & 16)); // skip spline frame control points
      e = { ...c, type: 'POLYLINE', pts: vs.map((v) => pt(v, 10)), bulges: vs.map((v) => num(v, 42)), closed: (flags & 1) === 1 };
      break;
    }
    case 'SPLINE': {
      const ctrl: Pt[] = [], fit: Pt[] = [], knots: number[] = [], weights: number[] = [];
      for (const [code, v] of r) {
        if (code === 10) ctrl.push({ x: parseFloat(v), y: 0 });
        else if (code === 20) ctrl[ctrl.length - 1].y = parseFloat(v);
        else if (code === 11) fit.push({ x: parseFloat(v), y: 0 });
        else if (code === 21) fit[fit.length - 1].y = parseFloat(v);
        else if (code === 40) knots.push(parseFloat(v));
        else if (code === 41) weights.push(parseFloat(v));
      }
      e = { ...c, type: 'SPLINE', degree: num(r, 71, 3), ctrl, fit, knots, weights, closed: (num(r, 70) & 1) === 1 };
      break;
    }
    case 'TEXT': case 'ATTRIB': {
      if (type === 'ATTRIB' && num(r, 70) & 1) return null; // invisible attribute
      const has11 = r.some((x) => x[0] === 11);
      e = {
        ...c, type: 'TEXT', p: pt(r, 10), h: num(r, 40, 1), rot: num(r, 50) * D2R, text: unescape(str(r, 1)),
        halign: num(r, 72), valign: num(r, type === 'ATTRIB' ? 74 : 73), ...(has11 ? { p2: pt(r, 11) } : {}),
      };
      break;
    }
    case 'MTEXT': {
      const text = r.filter((x) => x[0] === 3).map((x) => x[1]).join('') + str(r, 1);
      const dir = r.some((x) => x[0] === 11) ? Math.atan2(num(r, 21), num(r, 11)) : num(r, 50) * D2R;
      e = { ...c, type: 'MTEXT', p: pt(r, 10), h: num(r, 40, 1), rot: dir, text: unescape(text), width: num(r, 41), attach: num(r, 71, 1) };
      break;
    }
    case 'INSERT': case 'DIMENSION': {
      const name = unescape(str(r, 2));
      if (!name) return null;
      e = type === 'DIMENSION'
        ? { ...c, type: 'INSERT', name, p: { x: 0, y: 0 }, sx: 1, sy: 1, rot: 0 } // a dimension is drawn by its anonymous block
        : { ...c, type: 'INSERT', name, p: pt(r, 10), sx: num(r, 41, 1), sy: num(r, 42, 1), rot: num(r, 50) * D2R };
      break;
    }
    case 'HATCH':
      e = { ...c, type: 'HATCH', loops: hatchLoops(r), solid: num(r, 70) === 1, pattern: str(r, 2, 'SOLID') };
      break;
    default: return null;
  }
  return num(r, 230, 1) < 0 ? flipOcs(e) : e;
}

/** Turn a run of entity records into entities, attaching VERTEX/ATTRIB followers to their parents. */
function entities(recs: Tag[][]): Entity[] {
  const out: Entity[] = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (num(r, 67) === 1) continue; // paper space: shortcut, only model space is loaded
    if (r[0][1] === 'POLYLINE') {
      const verts: Tag[][] = [];
      while (i + 1 < recs.length && recs[i + 1][0][1] === 'VERTEX') verts.push(recs[++i]);
      if (recs[i + 1]?.[0][1] === 'SEQEND') i++;
      const e = entity(r, verts);
      if (e) out.push(e);
      continue;
    }
    if (r[0][1] === 'SEQEND') continue;
    const e = entity(r);
    if (e) out.push(e);
  }
  return out;
}

export function parseDxf(text: string): Drawing {
  const recs = records(tags(text));
  const d = emptyDrawing();
  d.layers = [];
  let section = '';
  let block: { name: string; base: Pt; recs: Tag[][] } | null = null;
  const entityRecs: Tag[][] = [];
  for (const r of recs) {
    const kind = r[0][1];
    if (kind === 'SECTION') { section = str(r, 2); continue; }
    if (kind === 'ENDSEC') { section = ''; continue; }
    if (section === 'TABLES' && kind === 'LAYER' && r.some((x) => x[0] === 2)) {
      const color = num(r, 62, 7);
      const rgb = r.find((x) => x[0] === 420);
      d.layers.push({
        name: unescape(str(r, 2)), color: Math.abs(color) || 7, visible: color >= 0 && !(num(r, 70) & 1),
        ...(rgb ? { rgb: parseInt(rgb[1], 10) & 0xffffff } : {}),
      });
    } else if (section === 'BLOCKS') {
      if (kind === 'BLOCK') block = { name: unescape(str(r, 2)), base: pt(r, 10), recs: [] };
      else if (kind === 'ENDBLK') {
        if (block && !/^\*(model|paper)_space/i.test(block.name)) {
          d.blocks[block.name] = { name: block.name, base: block.base, entities: entities(block.recs) };
        }
        block = null;
      } else block?.recs.push(r);
    } else if (section === 'ENTITIES') entityRecs.push(r);
  }
  d.entities = entities(entityRecs);
  if (!recs.length || (!d.entities.length && !d.layers.length && !recs.some((r) => r[0][1] === 'SECTION'))) {
    throw new Error('DXF 파일로 인식할 수 없습니다.');
  }
  return ensureLayers(d);
}
