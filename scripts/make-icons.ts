// Draws the original app icon (blue tile, white drafting circle + set square) to public/icons/icon-{32,128,256}.png.
// Run: npm run icons. Self-contained PNG encoder (zlib from Node) so no image tool is needed.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Colour of the icon at unit coords (u, v) in [0,1]: RGBA. */
function shade(u: number, v: number): [number, number, number, number] {
  const r = 0.2, inX = Math.max(r - u, u - (1 - r), 0), inY = Math.max(r - v, v - (1 - r), 0);
  if (Math.hypot(inX, inY) > r) return [0, 0, 0, 0];
  const white =
    Math.abs(Math.hypot(u - 0.66, v - 0.34) - 0.16) < 0.04 || // circle
    segDist(u, v, 0.22, 0.78, 0.22, 0.36) < 0.04 || // set-square triangle
    segDist(u, v, 0.22, 0.78, 0.64, 0.78) < 0.04 ||
    segDist(u, v, 0.22, 0.36, 0.64, 0.78) < 0.04;
  if (white) return [255, 255, 255, 255];
  const g = v; // vertical gradient
  return [Math.round(26 - 15 * g), Math.round(115 - 28 * g), Math.round(232 - 24 * g), 255];
}

function png(size: number): Buffer {
  const ss = 4, rows: Buffer[] = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = shade((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size);
        acc[0] += c[0] * c[3]; acc[1] += c[1] * c[3]; acc[2] += c[2] * c[3]; acc[3] += c[3];
      }
      const a = acc[3];
      row.set(a ? [acc[0] / a, acc[1] / a, acc[2] / a, a / (ss * ss)].map(Math.round) : [0, 0, 0, 0], 1 + x * 4);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

for (const s of [32, 128, 256]) writeFileSync(new URL(`../public/icons/icon-${s}.png`, import.meta.url), png(s));
console.log('icons written');
