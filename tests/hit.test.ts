import { describe, expect, it } from 'vitest';
import { boxSelect, bulgePts, hitTest, moveEntity } from '../src/geom.ts';
import { emptyDrawing, newId, type Drawing, type Entity } from '../src/model.ts';

function doc(...entities: Entity[]): Drawing {
  return { ...emptyDrawing(), entities };
}
const line: Entity = { id: newId(), layer: '0', color: 256, type: 'LINE', a: { x: 0, y: 0 }, b: { x: 10, y: 0 } };
const circle: Entity = { id: newId(), layer: '0', color: 256, type: 'CIRCLE', c: { x: 20, y: 0 }, r: 5 };
const text: Entity = { id: newId(), layer: '0', color: 256, type: 'TEXT', p: { x: 0, y: 20 }, h: 2, rot: 0, text: 'ABCD', halign: 0, valign: 0 };

describe('hit testing', () => {
  const d = doc(line, circle, text);

  it('hits a line within tolerance and misses outside', () => {
    expect(hitTest(d, { x: 5, y: 0.4 }, 0.5)?.id).toBe(line.id);
    expect(hitTest(d, { x: 5, y: 0.6 }, 0.5)).toBeNull();
  });

  it('hits a circle on its outline, not in its empty middle', () => {
    expect(hitTest(d, { x: 25.2, y: 0 }, 0.5)?.id).toBe(circle.id);
    expect(hitTest(d, { x: 20, y: 0 }, 0.5)).toBeNull();
  });

  it('hits text inside its box', () => {
    expect(hitTest(d, { x: 2, y: 21 }, 0.1)?.id).toBe(text.id);
  });

  it('ignores entities on hidden layers', () => {
    const hidden = { ...d, layers: [{ name: '0', color: 7, visible: false }] };
    expect(hitTest(hidden, { x: 5, y: 0 }, 0.5)).toBeNull();
  });

  it('hits block geometry through an INSERT transform', () => {
    const ins: Entity = { id: newId(), layer: '0', color: 256, type: 'INSERT', name: 'B', p: { x: 100, y: 100 }, sx: 2, sy: 2, rot: Math.PI / 2 };
    const withBlock: Drawing = { ...doc(ins), blocks: { B: { name: 'B', base: { x: 0, y: 0 }, entities: [line] } } };
    // block line (0,0)-(10,0) scaled x2, rotated 90deg -> (100,100)-(100,120)
    expect(hitTest(withBlock, { x: 100, y: 115 }, 0.5)?.id).toBe(ins.id);
    expect(hitTest(withBlock, { x: 110, y: 100 }, 0.5)).toBeNull();
  });

  it('window vs crossing box selection', () => {
    const r = { x0: -1, y0: -1, x1: 16, y1: 1 }; // contains the line, crosses the circle
    expect(boxSelect(d, r, false).map((e) => e.id)).toEqual([line.id]);
    expect(boxSelect(d, r, true).map((e) => e.id)).toEqual([line.id, circle.id]);
  });

  it('moves entities', () => {
    const m = moveEntity(line, 1, 2);
    expect(m.type === 'LINE' && [m.a, m.b]).toEqual([{ x: 1, y: 2 }, { x: 11, y: 2 }]);
  });

  it('bulge 1 makes a half circle through the expected apex', () => {
    const pts = bulgePts([{ x: 0, y: 0 }, { x: 10, y: 0 }], [1, 0], false);
    const lowest = Math.min(...pts.map((p) => p.y));
    expect(lowest).toBeCloseTo(-5, 1); // positive bulge = counter-clockwise from (0,0) to (10,0): arc dips below
  });
});
