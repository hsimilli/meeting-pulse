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

function blendPixel(
  rgba: Uint8Array,
  width: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number
): void {
  if (x < 0 || y < 0 || x >= width || y >= width || a <= 0) return;
  const idx = (y * width + x) * 4;
  const srcA = Math.min(1, Math.max(0, a));
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;

  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

const PALETTES: Record<TrayIconVariant, { bg: [number, number, number]; ring: [number, number, number]; core: [number, number, number] }> = {
  normal: { bg: [37, 99, 235], ring: [96, 165, 250], core: [255, 255, 255] },
  'heads-up': { bg: [217, 119, 6], ring: [251, 191, 36], core: [255, 255, 255] },
  takeover: { bg: [225, 29, 72], ring: [253, 164, 175], core: [255, 255, 255] },
  paused: { bg: [71, 85, 105], ring: [148, 163, 184], core: [226, 232, 240] }
};

export function createTrayIconPng(variant: TrayIconVariant, size = 32): Buffer {
  const rgba = new Uint8Array(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = size * 0.44;
  const ringR = size * 0.28;
  const coreR = size * 0.14;
  const palette = PALETTES[variant];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      // Soft anti-aliased filled circle badge
      const bgAlpha = Math.max(0, Math.min(1, outerR + 0.75 - dist));
      if (bgAlpha > 0) {
        blendPixel(rgba, size, x, y, palette.bg[0], palette.bg[1], palette.bg[2], bgAlpha);
      }

      // Pulse ring
      const ringDist = Math.abs(dist - ringR);
      const ringAlpha = Math.max(0, Math.min(1, 1.5 - ringDist));
      if (ringAlpha > 0 && bgAlpha > 0.2) {
        blendPixel(rgba, size, x, y, palette.ring[0], palette.ring[1], palette.ring[2], ringAlpha * 0.9);
      }

      // Inner bright core / clock hands hint
      const coreAlpha = Math.max(0, Math.min(1, coreR + 0.6 - dist));
      if (coreAlpha > 0) {
        blendPixel(rgba, size, x, y, palette.core[0], palette.core[1], palette.core[2], coreAlpha);
      }
    }
  }

  // Crisp small clock hand notch pointing top-right
  const handLen = Math.round(size * 0.2);
  for (let i = 0; i <= handLen; i++) {
    const hx = Math.round(cx + i * 0.65);
    const hy = Math.round(cy - i * 0.75);
    blendPixel(rgba, size, hx, hy, palette.core[0], palette.core[1], palette.core[2], 0.95);
    blendPixel(rgba, size, hx + 1, hy, palette.core[0], palette.core[1], palette.core[2], 0.55);
  }

  return encodeRgbaPng(size, size, rgba);
}
