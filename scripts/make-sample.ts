// Generates samples/sample.dxf (an original test drawing) with the app's own DXF writer. Run: npm run sample
import { writeFileSync } from 'node:fs';
import { writeDxf } from '../src/dxfWrite.ts';
import { newId, type Drawing, type Entity } from '../src/model.ts';

const L = (layer: string, a: [number, number], b: [number, number], color = 256): Entity =>
  ({ id: newId(), layer, color, type: 'LINE', a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] } });
const rect = (layer: string, x: number, y: number, w: number, h: number): Entity =>
  ({ id: newId(), layer, color: 256, type: 'POLYLINE', pts: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], bulges: [0, 0, 0, 0], closed: true });

export function sampleDrawing(): Drawing {
  return {
    layers: [
      { name: '0', color: 7, visible: true },
      { name: '벽', color: 1, visible: true },
      { name: '창호', color: 4, visible: true },
      { name: '가구', color: 3, visible: true },
      { name: '문자', color: 2, visible: true },
      { name: '해치', color: 8, visible: true },
      { name: '숨김', color: 6, visible: false },
    ],
    blocks: {
      DOOR: {
        name: 'DOOR', base: { x: 0, y: 0 }, entities: [
          L('0', [0, 0], [0, 900]),
          { id: newId(), layer: '0', color: 256, type: 'ARC', c: { x: 0, y: 0 }, r: 900, a0: 0, a1: Math.PI / 2 },
        ],
      },
      CHAIR: { name: 'CHAIR', base: { x: 0, y: 0 }, entities: [rect('0', -200, -200, 400, 400), L('0', [-200, 150], [200, 150], 0)] },
      TABLESET: {
        name: 'TABLESET', base: { x: 0, y: 0 }, entities: [
          { id: newId(), layer: '가구', color: 256, type: 'CIRCLE', c: { x: 0, y: 0 }, r: 500 },
          ...[0, 1, 2, 3].map((i): Entity => ({
            id: newId(), layer: '0', color: 0, type: 'INSERT', name: 'CHAIR',
            p: { x: 800 * Math.cos((i * Math.PI) / 2), y: 800 * Math.sin((i * Math.PI) / 2) }, sx: 1, sy: 1, rot: (i * Math.PI) / 2 + Math.PI / 2,
          })),
        ],
      },
    },
    entities: [
      // outer walls with a rounded bay window (bulge = tan(90°/4))
      { id: newId(), layer: '벽', color: 256, type: 'POLYLINE', closed: true,
        pts: [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 3000 }, { x: 12000, y: 6000 }, { x: 12000, y: 8000 }, { x: 0, y: 8000 }],
        bulges: [0, 0, -Math.tan(Math.PI / 4), 0, 0, 0] },
      L('벽', [5000, 0], [5000, 3500]),
      L('벽', [5000, 4400], [5000, 8000]),
      L('벽', [0, 4000], [4000, 4000]),
      { id: newId(), layer: '0', color: 256, type: 'INSERT', name: 'DOOR', p: { x: 5000, y: 3500 }, sx: 1, sy: 1, rot: 0 },
      { id: newId(), layer: '0', color: 5, type: 'INSERT', name: 'DOOR', p: { x: 4000, y: 4000 }, sx: -1, sy: 1, rot: Math.PI / 2 },
      { id: newId(), layer: '가구', color: 256, type: 'INSERT', name: 'TABLESET', p: { x: 8500, y: 4000 }, sx: 1, sy: 1, rot: 0 },
      rect('창호', 1500, -100, 2000, 200),
      { id: newId(), layer: '가구', color: 256, type: 'ELLIPSE', c: { x: 2500, y: 6000 }, major: { x: 1200, y: 0 }, ratio: 0.5, a0: 0, a1: Math.PI * 2 },
      { id: newId(), layer: '가구', color: 30, type: 'SPLINE', degree: 3, closed: false,
        ctrl: [{ x: 6000, y: 7000 }, { x: 7000, y: 7800 }, { x: 8000, y: 6200 }, { x: 9000, y: 7600 }, { x: 10500, y: 7000 }],
        knots: [0, 0, 0, 0, 0.5, 1, 1, 1, 1], weights: [], fit: [] },
      { id: newId(), layer: '가구', color: 256, type: 'POINT', p: { x: 8500, y: 4000 } },
      { id: newId(), layer: '문자', color: 256, type: 'TEXT', p: { x: 500, y: 7300 }, h: 350, rot: 0, text: '거실 LIVING', halign: 0, valign: 0 },
      { id: newId(), layer: '문자', color: 256, type: 'TEXT', p: { x: 2500, y: 2000 }, h: 300, rot: 0, text: '침실', halign: 1, valign: 2, p2: { x: 2500, y: 2000 } },
      { id: newId(), layer: '문자', color: 256, type: 'MTEXT', p: { x: 6000, y: 2600 }, h: 250, rot: 0, width: 4000, attach: 1, text: '샘플 도면\\P(원본 테스트용)' },
      { id: newId(), layer: '해치', color: 256, type: 'HATCH', solid: false, pattern: 'ANSI31', loops: [{ pts: [{ x: 5000, y: 0 }, { x: 5300, y: 0 }, { x: 5300, y: 300 }, { x: 5000, y: 300 }], bulges: [0, 0, 0, 0] }] },
      L('숨김', [0, 0], [12000, 8000]),
      { id: newId(), layer: '0', color: 256, rgb: 0xff8800, type: 'CIRCLE', c: { x: 11000, y: 1000 }, r: 400 },
    ],
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(new URL('../samples/sample.dxf', import.meta.url), writeDxf(sampleDrawing()));
  console.log('samples/sample.dxf written');
}
