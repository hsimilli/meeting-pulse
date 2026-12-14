const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function blendPixel(rgba, size, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
  const idx = (y * size + x) * 4;
  const srcA = Math.min(1, Math.max(0, a));
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

function renderAppIconPng(size) {
  const rgba = new Uint8Array(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = size * 0.45;
  const ringR = size * 0.29;
  const coreR = size * 0.13;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const t = (x + y) / (2 * size);
      const bgR = Math.round(37 + t * 52);
      const bgG = Math.round(99 - t * 20);
      const bgB = Math.round(235 + t * 15);

      const bgAlpha = Math.max(0, Math.min(1, outerR + 0.8 - dist));
      if (bgAlpha > 0) {
        blendPixel(rgba, size, x, y, bgR, bgG, bgB, bgAlpha);
      }

      const ringWidth = Math.max(1.2, size * 0.045);
      const ringAlpha = Math.max(0, Math.min(1, ringWidth - Math.abs(dist - ringR)));
      if (ringAlpha > 0 && bgAlpha > 0.2) {
        blendPixel(rgba, size, x, y, 147, 197, 253, ringAlpha * 0.92);
      }

      const coreAlpha = Math.max(0, Math.min(1, coreR + 0.6 - dist));
      if (coreAlpha > 0) {
        blendPixel(rgba, size, x, y, 255, 255, 255, coreAlpha);
      }
    }
  }

  // Clock hand
  const steps = Math.max(8, Math.round(size * 0.26));
  const thickness = Math.max(1, Math.round(size * 0.035));
  for (let i = 0; i <= steps; i++) {
    const hx = Math.round(cx + i * 0.65);
    const hy = Math.round(cy - i * 0.72);
    for (let oy = -thickness; oy <= thickness; oy++) {
      for (let ox = -thickness; ox <= thickness; ox++) {
        if (ox * ox + oy * oy <= thickness * thickness) {
          blendPixel(rgba, size, hx + ox, hy + oy, 255, 255, 255, 0.96);
        }
      }
    }
  }

  return encodeRgbaPng(size, rgba);
}

function buildMultiResIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(pngEntries.length, 4);

  const dirEntries = [];
  let offset = 6 + pngEntries.length * 16;

  for (const { size, buffer } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += buffer.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.buffer)]);
}

function parseClientJson(jsonPath) {
  const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  if (raw.clientId) {
    return {
      clientId: String(raw.clientId).trim(),
      clientSecret: String(raw.clientSecret || '').trim()
    };
  }
  const block = raw.installed || raw.web;
  if (!block || !block.client_id) {
    throw new Error(`File ${jsonPath} does not contain clientId or installed.client_id`);
  }
  return {
    clientId: String(block.client_id).trim(),
    clientSecret: String(block.client_secret || '').trim()
  };
}

function main() {
  if (!fs.existsSync(buildDir)) {
    fs.mkdirSync(buildDir, { recursive: true });
  }

  // 1. Generate build/icon.png (256x256) and multi-res build/icon.ico
  const sizes = [16, 32, 48, 256];
  const pngEntries = sizes.map((size) => ({
    size,
    buffer: renderAppIconPng(size)
  }));
  fs.writeFileSync(path.join(buildDir, 'icon.png'), pngEntries[pngEntries.length - 1].buffer);
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildMultiResIco(pngEntries));

  // 1b. Generate PWA icons inside public-mobile/
  const mobilePublicDir = path.join(rootDir, 'public-mobile');
  if (!fs.existsSync(mobilePublicDir)) {
    fs.mkdirSync(mobilePublicDir, { recursive: true });
  }
  fs.writeFileSync(path.join(mobilePublicDir, 'icon-192.png'), renderAppIconPng(192));
  fs.writeFileSync(path.join(mobilePublicDir, 'icon-512.png'), renderAppIconPng(512));
  fs.writeFileSync(path.join(mobilePublicDir, 'apple-touch-icon.png'), renderAppIconPng(180));

  // 2. Resolve OAuth config to bundle into build/oauth.config.json
  const args = process.argv.slice(2);
  const clientJsonIdx = args.indexOf('--client-json');
  const buildOAuthPath = path.join(buildDir, 'oauth.config.json');
  const rootOAuthPath = path.join(rootDir, 'oauth.config.json');

  let oauthConfig = null;

  if (clientJsonIdx !== -1 && args[clientJsonIdx + 1]) {
    oauthConfig = parseClientJson(path.resolve(args[clientJsonIdx + 1]));
    console.log(`Bundled OAuth credentials from ${args[clientJsonIdx + 1]}`);
  } else if (process.env.MEETINGPULSE_GOOGLE_CLIENT_ID) {
    oauthConfig = {
      clientId: process.env.MEETINGPULSE_GOOGLE_CLIENT_ID.trim(),
      clientSecret: (process.env.MEETINGPULSE_GOOGLE_CLIENT_SECRET || '').trim()
    };
    console.log('Bundled OAuth credentials from MEETINGPULSE_GOOGLE_CLIENT_ID env var.');
  } else if (fs.existsSync(rootOAuthPath)) {
    oauthConfig = parseClientJson(rootOAuthPath);
    console.log('Bundled OAuth credentials from oauth.config.json.');
  } else if (fs.existsSync(buildOAuthPath)) {
    const existing = parseClientJson(buildOAuthPath);
    if (existing.clientId) {
      oauthConfig = existing;
      console.log('Keeping existing build/oauth.config.json credentials.');
    }
  }

  if (!oauthConfig) {
    oauthConfig = { clientId: '', clientSecret: '' };
    console.warn(
      'NOTE: No Google OAuth client credentials found yet. Packaging with empty build/oauth.config.json.\n' +
        'To enable 1-click Google sign-in for everyone you share the .exe with, run:\n' +
        '  node scripts/prepare-release.js --client-json "C:\\path\\to\\client_secret.json"\n' +
        'and then rebuild with: npm run dist'
    );
  }

  fs.writeFileSync(buildOAuthPath, JSON.stringify(oauthConfig, null, 2) + '\n', 'utf8');
  console.log('Prepared build/icon.ico, build/icon.png, and build/oauth.config.json.');
}

main();
