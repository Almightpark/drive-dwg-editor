// In-memory drawing model shared by the DXF/DWG readers, the DXF writer, the renderer and the editor.
// All angles are radians. Entities are treated as immutable: edits replace the object (keeps undo cheap).

export interface Pt { x: number; y: number }

/** ACI colour: 256 = BYLAYER (default), 0 = BYBLOCK, 1..255 = palette. rgb (0xRRGGBB) overrides when set. */
interface Base { id: number; layer: string; color: number; rgb?: number }

export type Entity = Base & (
  | { type: 'LINE'; a: Pt; b: Pt }
  | { type: 'CIRCLE'; c: Pt; r: number }
  | { type: 'ARC'; c: Pt; r: number; a0: number; a1: number }
  | { type: 'ELLIPSE'; c: Pt; major: Pt; ratio: number; a0: number; a1: number }
  | { type: 'POLYLINE'; pts: Pt[]; bulges: number[]; closed: boolean }
  | { type: 'SPLINE'; degree: number; ctrl: Pt[]; knots: number[]; weights: number[]; fit: Pt[]; closed: boolean }
  | { type: 'POINT'; p: Pt }
  | { type: 'TEXT'; p: Pt; h: number; rot: number; text: string; halign: number; valign: number; p2?: Pt }
  | { type: 'MTEXT'; p: Pt; h: number; rot: number; text: string; width: number; attach: number }
  | { type: 'INSERT'; name: string; p: Pt; sx: number; sy: number; rot: number }
  | { type: 'HATCH'; loops: { pts: Pt[]; bulges: number[] }[]; solid: boolean; pattern: string }
);

export type EntityType = Entity['type'];

export interface Layer { name: string; color: number; visible: boolean; rgb?: number }
export interface Block { name: string; base: Pt; entities: Entity[] }

export interface Drawing {
  layers: Layer[];
  blocks: Record<string, Block>;
  entities: Entity[];
}

let nextId = 1;
export const newId = () => nextId++;

export function emptyDrawing(): Drawing {
  return { layers: [{ name: '0', color: 7, visible: true }], blocks: {}, entities: [] };
}

/** Make sure every layer an entity (or block entity) uses exists in the layer table. */
export function ensureLayers(d: Drawing): Drawing {
  const known = new Set(d.layers.map((l) => l.name));
  const add = (n: string) => { if (!known.has(n)) { known.add(n); d.layers.push({ name: n, color: 7, visible: true }); } };
  add('0');
  d.entities.forEach((e) => add(e.layer));
  Object.values(d.blocks).forEach((b) => b.entities.forEach((e) => add(e.layer)));
  return d;
}

/** Strip MTEXT inline formatting into plain lines (\P = paragraph). */
export function mtextPlain(s: string): string {
  return s
    .replace(/\\P/g, '\n')
    .replace(/\\[ACFHQTWfhqtwacp][^;\\{}]*;/g, '')
    .replace(/\\S([^;]*?)[\^#/]([^;]*?);/g, '$1/$2')
    .replace(/\\[LlOoKkNn]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/\\([\\{}])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±');
}
