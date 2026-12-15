// Cross-check with an independent reader: LibreDWG (the same WASM engine used for DWG) must accept our DXF,
// and its converted database must map back (through the DWG importer) to the same drawing.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
import { fromDwgDatabase } from '../src/dwgImport.ts';
import { writeDxf } from '../src/dxfWrite.ts';
import type { Entity } from '../src/model.ts';
import { sampleDrawing } from '../scripts/make-sample.ts';

const norm = (e: Entity) => {
  const { id: _id, ...rest } = e;
  return JSON.parse(JSON.stringify(rest, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)));
};

describe('LibreDWG cross-check', () => {
  it('reads the written DXF and maps to the same entities', async () => {
    const wasmDir = fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm', import.meta.url));
    const lib = await LibreDwg.create(wasmDir);
    const d = sampleDrawing();
    const ptr = lib.dwg_read_data(writeDxf(d), Dwg_File_Type.DXF);
    expect(ptr).toBeTruthy();
    const back = fromDwgDatabase(lib.convert(ptr!));
    lib.dwg_free(ptr!);
    expect(back.entities.map(norm)).toEqual(d.entities.map(norm));
    expect(Object.keys(back.blocks).sort()).toEqual(Object.keys(d.blocks).sort());
    expect(back.blocks.TABLESET.entities.map(norm)).toEqual(d.blocks.TABLESET.entities.map(norm));
  }, 30000);
});
