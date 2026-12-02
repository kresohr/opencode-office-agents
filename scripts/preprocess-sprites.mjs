import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Stationary robot animation frames.
 *
 * Source: `assets-src/robots/sprite_001.png` .. `sprite_008.png` (transparent
 * PNGs). Frames 1-4 are the idle set; the working cycle uses all eight in
 * order, forward or reverse.
 *
 * Every frame is trimmed to its visible alpha bounds and placed on a shared
 * canvas with the feet midpoint at canvas centre and the feet on the bottom
 * edge, so swapping frames never jitters.
 */

const SRC_DIR = 'assets-src/robots';
const SPRITES_OUT = 'public/sprites/robots';
const PREVIEW_OUT = '.preview';
const ROOM_SRC = 'assets-src/new-design-room.jpeg';
const ASSETS_OUT = 'public/assets';
const COUNT = 8;
const CONTACT_TMP = path.join(os.tmpdir(), 'robot-contact.png');

fs.mkdirSync(SPRITES_OUT, { recursive: true });
fs.mkdirSync(PREVIEW_OUT, { recursive: true });
fs.mkdirSync(ASSETS_OUT, { recursive: true });

// Remove previously generated frames so stale files never linger.
for (const file of fs.readdirSync(SPRITES_OUT)) {
  if (file.startsWith('robot-')) {
    fs.rmSync(path.join(SPRITES_OUT, file), { force: true });
  }
}

function trimAlpha(raw, width, height) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (raw[(y * width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const src = ((minY + y) * width + (minX + x)) * 4;
      const dst = (y * w + x) * 4;
      const a = raw[src + 3];
      if (a === 0) continue;
      buf[dst] = raw[src];
      buf[dst + 1] = raw[src + 1];
      buf[dst + 2] = raw[src + 2];
      buf[dst + 3] = a;
    }
  }
  return { buf, w, h };
}

function feetMidpoint(buf, w, h) {
  const band = Math.max(4, Math.round(h * 0.06));
  let min = w, max = -1;
  for (let y = Math.max(0, h - band); y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (buf[(y * w + x) * 4 + 3] === 0) continue;
      if (x < min) min = x;
      if (x > max) max = x;
    }
  }
  return max >= 0 ? (min + max) / 2 : w / 2;
}

const frames = [];
for (let index = 1; index <= COUNT; index++) {
  const name = `sprite_${String(index).padStart(3, '0')}.png`;
  const file = path.join(SRC_DIR, name);
  if (!fs.existsSync(file)) throw new Error(`missing ${file}`);
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const trimmed = trimAlpha(data, info.width, info.height);
  if (!trimmed) throw new Error(`empty frame ${file}`);
  frames.push({ index, ...trimmed, feetMid: feetMidpoint(trimmed.buf, trimmed.w, trimmed.h) });
}

const halfWidth = Math.max(...frames.map((frame) => Math.max(frame.feetMid, frame.w - frame.feetMid)));
const canvasW = Math.ceil(halfWidth * 2);
const canvasH = Math.max(...frames.map((frame) => frame.h));
console.log(`shared robot canvas ${canvasW}x${canvasH}`);

const manifest = [];
for (const frame of frames) {
  const canvas = Buffer.alloc(canvasW * canvasH * 4);
  const left = Math.round(canvasW / 2 - frame.feetMid);
  const top = canvasH - frame.h;
  for (let y = 0; y < frame.h; y++) {
    frame.buf.copy(canvas, ((top + y) * canvasW + left) * 4, y * frame.w * 4, (y + 1) * frame.w * 4);
  }
  const name = `robot-${String(frame.index).padStart(3, '0')}`;
  await sharp(canvas, { raw: { width: canvasW, height: canvasH, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(SPRITES_OUT, `${name}.png`));
  manifest.push({
    name,
    index: frame.index,
    w: canvasW,
    h: canvasH,
    anchor: { x: Math.round(canvasW / 2), y: canvasH },
  });
}

fs.mkdirSync('src/data', { recursive: true });
fs.writeFileSync('src/data/robots.json', JSON.stringify(manifest, null, 2));

// Room background (single plate).
await sharp(ROOM_SRC).webp({ quality: 84, effort: 6 }).toFile(path.join(ASSETS_OUT, 'office-room.webp'));

// Safe review contact sheet.
const COLS = 4;
const CELL = 230;
const LABEL = 18;
const rows = Math.ceil(manifest.length / COLS);
const sheetW = COLS * CELL;
const sheetH = rows * (CELL + LABEL);
const layers = [];
const labels = [];
manifest.forEach((entry, i) => {
  const x = (i % COLS) * CELL;
  const y = Math.floor(i / COLS) * (CELL + LABEL);
  labels.push(
    `<text x="${x + 4}" y="${y + CELL + 13}" font-family="monospace" font-size="11" fill="#fff">${entry.name}</text>`,
  );
  layers.push({ entry, x, y });
});
const composites = [];
for (const layer of layers) {
  const scale = Math.min((CELL - 10) / layer.entry.w, (CELL - 10) / layer.entry.h);
  const w = Math.max(1, Math.round(layer.entry.w * scale));
  const h = Math.max(1, Math.round(layer.entry.h * scale));
  const buf = await sharp(path.join(SPRITES_OUT, `${layer.entry.name}.png`)).resize(w, h, { fit: 'inside' }).png().toBuffer();
  composites.push({
    input: buf,
    left: layer.x + Math.round((CELL - w) / 2),
    top: layer.y + Math.round((CELL - h) / 2),
  });
}
await sharp({ create: { width: sheetW, height: sheetH, channels: 4, background: { r: 30, g: 25, b: 22, alpha: 1 } } })
  .composite([...composites, { input: Buffer.from(`<svg width="${sheetW}" height="${sheetH}" xmlns="http://www.w3.org/2000/svg">${labels.join('')}</svg>`), left: 0, top: 0 }])
  .png()
  .toFile(CONTACT_TMP);
await sharp(CONTACT_TMP).resize({ width: 1000 }).jpeg({ quality: 70 }).toFile(path.join(PREVIEW_OUT, 'sprites.jpg'));

console.log(`wrote ${manifest.length} stationary robot frames (${canvasW}x${canvasH})`);
console.log('contact sheet -> .preview/sprites.jpg');
