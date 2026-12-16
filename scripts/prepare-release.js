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

function encodeRgbaPngRect(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function encodeRgbaPng(size, rgba) {
  return encodeRgbaPngRect(size, size, rgba);
}

const ZAP_POLYGON = [
  [13, 2],
  [3, 14],
  [12, 14],
  [11, 22],
  [21, 10],
  [12, 10]
];

function pointInPolygon(px, py, poly) {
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

function insideRoundedSquare(x, y, halfSize, cornerRadius, center) {
  const inner = halfSize - cornerRadius;
  const qx = Math.abs(x - center) - inner;
  const qy = Math.abs(y - center) - inner;
  const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
  return dist <= cornerRadius;
}

function renderFlashCanvasRgba({
  width,
  height,
  originX = 0,
  originY = 0,
  iconSize = Math.min(width, height),
  fullBleed = false,
  backgroundRgba = null
}) {
  const rgba = new Uint8Array(width * height * 4);
  const centerX = originX + iconSize / 2;
  const centerY = originY + iconSize / 2;
  const halfSize = iconSize * 0.45;
  const cornerRadius = iconSize * 0.24;
  const boltScale = iconSize * (fullBleed ? 0.62 : 0.66);
  const boltPoly = ZAP_POLYGON.map(([vx, vy]) => [
    centerX + ((vx - 12) / 20) * boltScale,
    centerY + ((vy - 12) / 20) * boltScale
  ]);
  const shadowOffsetY = Math.max(0.7, iconSize * 0.028);
  const glowRadius = iconSize * 0.46;
  const ss = 4;
  const invSamples = 1 / (ss * ss);

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;

      for (let sy = 0; sy < ss; sy++) {
        const uy = py + (sy + 0.5) / ss;
        for (let sx = 0; sx < ss; sx++) {
          const ux = px + (sx + 0.5) / ss;
          const inside = fullBleed
            ? ux >= originX && ux <= originX + iconSize && uy >= originY && uy <= originY + iconSize
            : insideRoundedSquare(ux - originX, uy - originY, halfSize, cornerRadius, iconSize / 2);

          if (!inside) {
            if (backgroundRgba) {
              sumR += backgroundRgba[0];
              sumG += backgroundRgba[1];
              sumB += backgroundRgba[2];
              sumA += backgroundRgba[3];
            }
            continue;
          }

          const t = Math.max(0, Math.min(1, ((ux - originX) + (uy - originY)) / (2 * iconSize)));
          const glowDist = Math.hypot(ux - centerX, uy - (centerY - iconSize * 0.04));
          const glow = Math.max(0, 1 - glowDist / glowRadius);

          let r = 59 + t * (139 - 59) + glow * 22;
          let g = 130 + t * (92 - 130) + glow * 16;
          let b = 246 + t * (246 - 246) + glow * 9;

          if (pointInPolygon(ux, uy, boltPoly)) {
            r = 255;
            g = 255;
            b = 255;
          } else if (pointInPolygon(ux, uy - shadowOffsetY, boltPoly)) {
            const sa = 0.26;
            r = r * (1 - sa) + 15 * sa;
            g = g * (1 - sa) + 23 * sa;
            b = b * (1 - sa) + 42 * sa;
          }

          sumR += Math.min(255, r);
          sumG += Math.min(255, g);
          sumB += Math.min(255, b);
          sumA += 255;
        }
      }

      if (sumA > 0) {
        const idx = (py * width + px) * 4;
        const avgA = sumA * invSamples;
        rgba[idx] = Math.round(sumR / (sumA / 255));
        rgba[idx + 1] = Math.round(sumG / (sumA / 255));
        rgba[idx + 2] = Math.round(sumB / (sumA / 255));
        rgba[idx + 3] = Math.round(avgA);
      }
    }
  }

  return rgba;
}

function renderFlashIconPng(size, { fullBleed = false } = {}) {
  const rgba = renderFlashCanvasRgba({
    width: size,
    height: size,
    iconSize: size,
    fullBleed
  });
  return encodeRgbaPng(size, rgba);
}

function renderWideTilePng(width, height) {
  const iconSize = Math.round(height * 0.72);
  const rgba = renderFlashCanvasRgba({
    width,
    height,
    originX: (width - iconSize) / 2,
    originY: (height - iconSize) / 2,
    iconSize,
    fullBleed: false,
    backgroundRgba: [11, 16, 27, 255]
  });
  return encodeRgbaPngRect(width, height, rgba);
}

function renderMonochromeBadgePng(size = 96) {
  const rgba = new Uint8Array(size * size * 4);
  const center = size / 2;
  const boltScale = size * 0.84;
  const boltPoly = ZAP_POLYGON.map(([vx, vy]) => [
    center + ((vx - 12) / 20) * boltScale,
    center + ((vy - 12) / 20) * boltScale
  ]);
  const ss = 4;
  const invSamples = 1 / (ss * ss);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < ss; sy++) {
        const uy = py + (sy + 0.5) / ss;
        for (let sx = 0; sx < ss; sx++) {
          const ux = px + (sx + 0.5) / ss;
          if (pointInPolygon(ux, uy, boltPoly)) {
            hits++;
          }
        }
      }
      if (hits > 0) {
        const idx = (py * size + px) * 4;
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = Math.round(hits * invSamples * 255);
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
    buffer: renderFlashIconPng(size, { fullBleed: false })
  }));
  fs.writeFileSync(path.join(buildDir, 'icon.png'), pngEntries[pngEntries.length - 1].buffer);
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildMultiResIco(pngEntries));

  // 1a. Generate Microsoft Store MSIX/AppX tile assets under build/appx/
  const appxDir = path.join(buildDir, 'appx');
  if (!fs.existsSync(appxDir)) {
    fs.mkdirSync(appxDir, { recursive: true });
  }
  fs.writeFileSync(path.join(appxDir, 'StoreLogo.png'), renderFlashIconPng(50, { fullBleed: true }));
  fs.writeFileSync(path.join(appxDir, 'Square44x44Logo.png'), renderFlashIconPng(44, { fullBleed: false }));
  fs.writeFileSync(path.join(appxDir, 'Square150x150Logo.png'), renderFlashIconPng(150, { fullBleed: false }));
  fs.writeFileSync(path.join(appxDir, 'Wide310x150Logo.png'), renderWideTilePng(310, 150));

  // 1b. Generate full-bleed maskable PWA icons inside public-mobile/
  const mobilePublicDir = path.join(rootDir, 'public-mobile');
  if (!fs.existsSync(mobilePublicDir)) {
    fs.mkdirSync(mobilePublicDir, { recursive: true });
  }
  fs.writeFileSync(path.join(mobilePublicDir, 'icon-192.png'), renderFlashIconPng(192, { fullBleed: true }));
  fs.writeFileSync(path.join(mobilePublicDir, 'icon-512.png'), renderFlashIconPng(512, { fullBleed: true }));
  fs.writeFileSync(path.join(mobilePublicDir, 'apple-touch-icon.png'), renderFlashIconPng(180, { fullBleed: true }));
  fs.writeFileSync(path.join(mobilePublicDir, 'badge-96.png'), renderMonochromeBadgePng(96));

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
  console.log('Prepared build/icon.ico, build/icon.png, build/appx/*, and build/oauth.config.json.');
}

main();
