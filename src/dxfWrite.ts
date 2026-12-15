// Drawing -> ASCII DXF, AutoCAD 2000 (AC1015) layout: handles, owner pointers and subclass markers included.
import type { Drawing, Entity, Pt } from './model.ts';

const R2D = 180 / Math.PI;

const f = (n: number) => {
  const s = (Number.isFinite(n) ? n : 0).toFixed(10).replace(/\.?0+$/, '');
  return s === '-0' || s === '' ? '0' : s;
};
/** R2000 files are code-page text; escaping everything non-ASCII keeps them pure ASCII and lossless. */
const esc = (s: string) => s.replace(/[^\x20-\x7e]/g, (ch) => (ch === '\t' ? ' ' : '\\U+' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')));

export function writeDxf(d: Drawing): string {
  const out: string[] = [];
  const g = (code: number, v: string | number) => { out.push(String(code), typeof v === 'number' && !Number.isInteger(v) ? f(v) : String(v)); };
  const gf = (code: number, v: number) => out.push(String(code), f(v));
  const pt = (code: number, p: Pt) => { gf(code, p.x); gf(code + 10, p.y); gf(code + 20, 0); };
  let h = 0x10;
  const H = () => (h++).toString(16).toUpperCase();

  // Handles that are referenced before they are written.
  const tableNames = ['VPORT', 'LTYPE', 'LAYER', 'STYLE', 'VIEW', 'UCS', 'APPID', 'DIMSTYLE', 'BLOCK_RECORD'];
  const tableH = Object.fromEntries(tableNames.map((n) => [n, H()]));
  const blockNames = ['*Model_Space', '*Paper_Space', ...Object.keys(d.blocks)];
  const brH = Object.fromEntries(blockNames.map((n) => [n, H()]));
  const rootDict = H(), groupDict = H();

  const entity = (e: Entity, owner: string) => {
    const head = (type: string, sub: string) => {
      g(0, type); g(5, H()); g(330, owner); g(100, 'AcDbEntity'); g(8, esc(e.layer));
      if (e.color !== 256) g(62, e.color);
      if (e.rgb !== undefined) g(420, e.rgb);
      g(100, sub);
    };
    switch (e.type) {
      case 'LINE': head('LINE', 'AcDbLine'); pt(10, e.a); pt(11, e.b); break;
      case 'CIRCLE': head('CIRCLE', 'AcDbCircle'); pt(10, e.c); gf(40, e.r); break;
      case 'ARC': head('ARC', 'AcDbCircle'); pt(10, e.c); gf(40, e.r); g(100, 'AcDbArc'); gf(50, e.a0 * R2D); gf(51, e.a1 * R2D); break;
      case 'ELLIPSE':
        head('ELLIPSE', 'AcDbEllipse'); pt(10, e.c); pt(11, e.major); gf(210, 0); gf(220, 0); gf(230, 1);
        gf(40, e.ratio); gf(41, e.a0); gf(42, e.a1); break;
      case 'POINT': head('POINT', 'AcDbPoint'); pt(10, e.p); break;
      case 'POLYLINE':
        head('LWPOLYLINE', 'AcDbPolyline'); g(90, e.pts.length); g(70, e.closed ? 1 : 0); gf(43, 0);
        e.pts.forEach((p, i) => { gf(10, p.x); gf(20, p.y); if (e.bulges[i]) gf(42, e.bulges[i]); });
        break;
      case 'SPLINE': {
        const rational = e.weights.length === e.ctrl.length && e.weights.some((w) => w !== 1);
        head('SPLINE', 'AcDbSpline'); gf(210, 0); gf(220, 0); gf(230, 1);
        g(70, 8 | (e.closed ? 1 : 0) | (rational ? 4 : 0)); g(71, e.degree);
        g(72, e.knots.length); g(73, e.ctrl.length); g(74, e.fit.length);
        gf(42, 1e-10); gf(43, 1e-10); gf(44, 1e-10);
        e.knots.forEach((k) => gf(40, k));
        if (rational) e.weights.forEach((w) => gf(41, w));
        e.ctrl.forEach((p) => pt(10, p));
        e.fit.forEach((p) => pt(11, p));
        break;
      }
      case 'TEXT':
        head('TEXT', 'AcDbText'); pt(10, e.p); gf(40, e.h); g(1, esc(e.text.replace(/\r?\n/g, ' ')));
        if (e.rot) gf(50, e.rot * R2D);
        if (e.halign) g(72, e.halign);
        if (e.p2) pt(11, e.p2);
        g(100, 'AcDbText');
        if (e.valign) g(73, e.valign);
        break;
      case 'MTEXT': {
        head('MTEXT', 'AcDbMText'); pt(10, e.p); gf(40, e.h); gf(41, e.width); g(71, e.attach || 1); g(72, 1);
        const s = esc(e.text.replace(/\r?\n/g, '\\P'));
        const chunks = s.match(/[\s\S]{1,250}/g) ?? [''];
        chunks.slice(0, -1).forEach((c) => g(3, c));
        g(1, chunks[chunks.length - 1]);
        if (e.rot) gf(50, e.rot * R2D);
        break;
      }
      case 'INSERT':
        head('INSERT', 'AcDbBlockReference'); g(2, esc(e.name)); pt(10, e.p);
        gf(41, e.sx); gf(42, e.sy); gf(43, 1); gf(50, e.rot * R2D); break;
      case 'HATCH':
        head('HATCH', 'AcDbHatch'); pt(10, { x: 0, y: 0 }); gf(210, 0); gf(220, 0); gf(230, 1);
        g(2, esc(e.solid ? 'SOLID' : e.pattern || 'ANSI31')); g(70, e.solid ? 1 : 0); g(71, 0);
        g(91, e.loops.length);
        for (const l of e.loops) {
          const bulge = l.bulges.some((b) => b);
          g(92, 3); g(72, bulge ? 1 : 0); g(73, 1); g(93, l.pts.length);
          l.pts.forEach((p, i) => { gf(10, p.x); gf(20, p.y); if (bulge) gf(42, l.bulges[i] || 0); });
          g(97, 0);
        }
        g(75, 0); g(76, 1);
        if (!e.solid) { gf(52, 0); gf(41, 1); g(77, 0); g(78, 0); }
        g(98, 0);
        break;
    }
  };

  // HEADER
  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1015');
  g(9, '$DWGCODEPAGE'); g(3, 'ANSI_1252');
  const handseedAt = out.length; g(9, '$HANDSEED'); g(5, 'FFFF');
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'CLASSES'); g(0, 'ENDSEC');

  // TABLES
  g(0, 'SECTION'); g(2, 'TABLES');
  const table = (name: string, count: number, body: () => void) => {
    g(0, 'TABLE'); g(2, name); g(5, tableH[name]); g(330, 0); g(100, 'AcDbSymbolTable'); g(70, count);
    if (name === 'DIMSTYLE') g(100, 'AcDbDimStyleTable');
    body();
    g(0, 'ENDTAB');
  };
  const rec = (type: string, sub: string, name: string, owner = tableH[type]) => {
    g(0, type); g(type === 'DIMSTYLE' ? 105 : 5, H()); g(330, owner); g(100, 'AcDbSymbolTableRecord'); g(100, sub); g(2, name);
  };
  table('VPORT', 1, () => {
    rec('VPORT', 'AcDbViewportTableRecord', '*Active'); g(70, 0);
    gf(10, 0); gf(20, 0); gf(11, 1); gf(21, 1); gf(12, 0); gf(22, 0); gf(13, 0); gf(23, 0); gf(14, 1); gf(24, 1); gf(15, 1); gf(25, 1);
    gf(16, 0); gf(26, 0); gf(36, 1); gf(17, 0); gf(27, 0); gf(37, 0); gf(40, 100); gf(41, 1.5); gf(42, 50);
  });
  table('LTYPE', 3, () => {
    for (const [n, desc] of [['ByBlock', ''], ['ByLayer', ''], ['Continuous', 'Solid line']]) {
      rec('LTYPE', 'AcDbLinetypeTableRecord', n); g(70, 0); g(3, desc); g(72, 65); g(73, 0); gf(40, 0);
    }
  });
  table('LAYER', d.layers.length, () => {
    for (const l of d.layers) {
      rec('LAYER', 'AcDbLayerTableRecord', esc(l.name)); g(70, 0); g(62, l.visible ? l.color : -l.color);
      if (l.rgb !== undefined) g(420, l.rgb);
      g(6, 'Continuous');
    }
  });
  table('STYLE', 1, () => {
    rec('STYLE', 'AcDbTextStyleTableRecord', 'Standard'); g(70, 0); gf(40, 0); gf(41, 1); gf(50, 0); g(71, 0); gf(42, 2.5); g(3, 'txt'); g(4, '');
  });
  table('VIEW', 0, () => {});
  table('UCS', 0, () => {});
  table('APPID', 1, () => { rec('APPID', 'AcDbRegAppTableRecord', 'ACAD'); g(70, 0); });
  table('DIMSTYLE', 1, () => { rec('DIMSTYLE', 'AcDbDimStyleTableRecord', 'Standard'); g(70, 0); });
  table('BLOCK_RECORD', blockNames.length, () => {
    for (const n of blockNames) {
      g(0, 'BLOCK_RECORD'); g(5, brH[n]); g(330, tableH.BLOCK_RECORD); g(100, 'AcDbSymbolTableRecord'); g(100, 'AcDbBlockTableRecord'); g(2, esc(n));
    }
  });
  g(0, 'ENDSEC');

  // BLOCKS
  g(0, 'SECTION'); g(2, 'BLOCKS');
  for (const n of blockNames) {
    const b = d.blocks[n];
    g(0, 'BLOCK'); g(5, H()); g(330, brH[n]); g(100, 'AcDbEntity');
    if (n === '*Paper_Space') g(67, 1);
    g(8, '0'); g(100, 'AcDbBlockBegin'); g(2, esc(n)); g(70, n.startsWith('*') && !/^\*(model|paper)_space$/i.test(n) ? 1 : 0);
    pt(10, b?.base ?? { x: 0, y: 0 }); g(3, esc(n)); g(1, '');
    b?.entities.forEach((e) => entity(e, brH[n]));
    g(0, 'ENDBLK'); g(5, H()); g(330, brH[n]); g(100, 'AcDbEntity');
    if (n === '*Paper_Space') g(67, 1);
    g(8, '0'); g(100, 'AcDbBlockEnd');
  }
  g(0, 'ENDSEC');

  // ENTITIES
  g(0, 'SECTION'); g(2, 'ENTITIES');
  d.entities.forEach((e) => entity(e, brH['*Model_Space']));
  g(0, 'ENDSEC');

  // OBJECTS: root dictionary + empty group dictionary
  g(0, 'SECTION'); g(2, 'OBJECTS');
  g(0, 'DICTIONARY'); g(5, rootDict); g(330, 0); g(100, 'AcDbDictionary'); g(281, 1); g(3, 'ACAD_GROUP'); g(350, groupDict);
  g(0, 'DICTIONARY'); g(5, groupDict); g(330, rootDict); g(100, 'AcDbDictionary'); g(281, 1);
  g(0, 'ENDSEC');
  g(0, 'EOF');

  out[handseedAt + 3] = H();
  return out.join('\r\n') + '\r\n';
}
