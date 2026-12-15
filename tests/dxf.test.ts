import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDxf } from '../src/dxfParse.ts';
import { writeDxf } from '../src/dxfWrite.ts';
import type { Drawing, Entity } from '../src/model.ts';
import { sampleDrawing } from '../scripts/make-sample.ts';

/** Drop ids and round numbers so a written-then-read drawing can be compared with the original. */
function norm(e: Entity) {
  const { id: _id, ...rest } = e;
  return JSON.parse(JSON.stringify(rest, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));
}
const normDoc = (d: Drawing) => ({
  layers: d.layers,
  entities: d.entities.map(norm),
  blocks: Object.fromEntries(Object.entries(d.blocks).map(([k, b]) => [k, { base: b.base, entities: b.entities.map(norm) }])),
});

describe('DXF writer round-trip', () => {
  it('write -> parse gives the same entities, layers and blocks', () => {
    const d = sampleDrawing();
    const back = parseDxf(writeDxf(d));
    expect(normDoc(back)).toEqual(normDoc(d));
  });

  it('round-trips a second time identically (stable output)', () => {
    const once = writeDxf(parseDxf(writeDxf(sampleDrawing())));
    expect(writeDxf(parseDxf(once))).toBe(once);
  });

  it('declares AutoCAD 2000 and ends with EOF', () => {
    const s = writeDxf(sampleDrawing());
    expect(s).toMatch(/\$ACADVER\r\n1\r\nAC1015/);
    expect(s.trimEnd().endsWith('EOF')).toBe(true);
    expect(/[^\x00-\x7f]/.test(s)).toBe(false); // Korean is escaped as \U+XXXX
  });

  it('keeps unique handles', () => {
    const lines = writeDxf(sampleDrawing()).split('\r\n');
    const handles = lines.filter((_, i) => i % 2 === 1 && (lines[i - 1] === '5' || lines[i - 1] === '105'));
    expect(new Set(handles).size).toBe(handles.length);
  });

  it('committed sample file parses', () => {
    const d = parseDxf(readFileSync(new URL('../samples/sample.dxf', import.meta.url), 'utf8'));
    expect(d.entities.length).toBe(sampleDrawing().entities.length);
    expect(d.layers.find((l) => l.name === '숨김')?.visible).toBe(false);
  });
});

describe('DXF reader details', () => {
  const wrap = (body: string) => `0\nSECTION\n2\nENTITIES\n${body}0\nENDSEC\n0\nEOF\n`;

  it('reads old-style POLYLINE/VERTEX with bulge', () => {
    const d = parseDxf(wrap('0\nPOLYLINE\n8\nA\n66\n1\n70\n1\n0\nVERTEX\n10\n0\n20\n0\n42\n1\n0\nVERTEX\n10\n10\n20\n0\n0\nSEQEND\n'));
    expect(d.entities).toHaveLength(1);
    const e = d.entities[0];
    expect(e.type === 'POLYLINE' && e.closed && e.bulges[0]).toBe(1);
  });

  it('mirrors entities with extrusion 0,0,-1', () => {
    const d = parseDxf(wrap('0\nCIRCLE\n8\n0\n10\n5\n20\n2\n40\n1\n230\n-1\n'));
    const e = d.entities[0];
    expect(e.type === 'CIRCLE' && e.c).toEqual({ x: -5, y: 2 });
  });

  it('reads HATCH edge boundaries', () => {
    const hatch = '0\nHATCH\n8\n0\n10\n0\n20\n0\n30\n0\n2\nSOLID\n70\n1\n91\n1\n92\n1\n93\n2\n'
      + '72\n1\n10\n0\n20\n0\n11\n10\n21\n0\n72\n2\n10\n5\n20\n0\n40\n5\n50\n0\n51\n180\n73\n1\n97\n0\n75\n0\n76\n1\n98\n0\n';
    const e = parseDxf(wrap(hatch)).entities[0];
    expect(e.type).toBe('HATCH');
    if (e.type === 'HATCH') expect(e.loops[0].pts.length).toBeGreaterThan(10);
  });

  it('rejects text that is not DXF', () => {
    expect(() => parseDxf('hello\nworld\n')).toThrow();
  });
});
