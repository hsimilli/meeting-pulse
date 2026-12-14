import * as zlib from 'zlib';

export type TrayIconVariant = 'normal' | 'heads-up' | 'takeover' | 'paused';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

const ZAP_POLYGON: ReadonlyArray<[number, number]> = [
  [13, 2],
  [3, 14],
  [12, 14],
  [11, 22],
  [21, 10],
  [12, 10]
];

function pointInPolygon(px: number, py: number, poly: ReadonlyArray<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function insideRoundedSquare(
  x: number,
  y: number,
  halfSize: number,
  cornerRadius: number,
  center: number
): boolean {
  const inner = halfSize - cornerRadius;
  const qx = Math.abs(x - center) - inner;
  const qy = Math.abs(y - center) - inner;
  const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
  return dist <= cornerRadius;
}

const PALETTES: Record<
  TrayIconVariant,
  { start: [number, number, number]; end: [number, number, number]; bolt: [number, number, number] }
> = {
  normal: { start: [59, 130, 246], end: [139, 92, 246], bolt: [255, 255, 255] },
  'heads-up': { start: [245, 158, 11], end: [217, 119, 6], bolt: [255, 255, 255] },
  takeover: { start: [244, 63, 94], end: [225, 29, 72], bolt: [255, 255, 255] },
  paused: { start: [100, 116, 139], end: [71, 85, 105], bolt: [226, 232, 240] }
};

export function createTrayIconPng(variant: TrayIconVariant, size = 32): Buffer {
  const rgba = new Uint8Array(size * size * 4);
  const palette = PALETTES[variant];
  const center = size / 2;
  const halfSize = size * 0.46;
  const cornerRadius = size * 0.24;
  const boltScale = size * 0.68;
  const boltPoly: Array<[number, number]> = ZAP_POLYGON.map(([vx, vy]) => [
    center + ((vx - 12) / 20) * boltScale,
    center + ((vy - 12) / 20) * boltScale
  ]);
  const shadowOffsetY = Math.max(0.5, size * 0.03);
  const ss = 4;
  const invSamples = 1 / (ss * ss);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;

      for (let sy = 0; sy < ss; sy++) {
        const uy = py + (sy + 0.5) / ss;
        for (let sx = 0; sx < ss; sx++) {
          const ux = px + (sx + 0.5) / ss;

          if (!insideRoundedSquare(ux, uy, halfSize, cornerRadius, center)) {
            continue;
          }

          const t = Math.max(0, Math.min(1, (ux + uy) / (2 * size)));
          let r = palette.start[0] + t * (palette.end[0] - palette.start[0]);
          let g = palette.start[1] + t * (palette.end[1] - palette.start[1]);
          let b = palette.start[2] + t * (palette.end[2] - palette.start[2]);

          if (pointInPolygon(ux, uy, boltPoly)) {
            r = palette.bolt[0];
            g = palette.bolt[1];
            b = palette.bolt[2];
          } else if (pointInPolygon(ux, uy - shadowOffsetY, boltPoly)) {
            const sa = 0.25;
            r = r * (1 - sa) + 15 * sa;
            g = g * (1 - sa) + 23 * sa;
            b = b * (1 - sa) + 42 * sa;
          }

          sumR += r;
          sumG += g;
          sumB += b;
          sumA += 255;
        }
      }

      if (sumA > 0) {
        const idx = (py * size + px) * 4;
        const avgA = sumA * invSamples;
        rgba[idx] = Math.round(sumR / (sumA / 255));
        rgba[idx + 1] = Math.round(sumG / (sumA / 255));
        rgba[idx + 2] = Math.round(sumB / (sumA / 255));
        rgba[idx + 3] = Math.round(avgA);
      }
    }
  }

  return encodeRgbaPng(size, size, rgba);
}
