import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const SRC = 'public/assets/characters.webp';
const OUT = 'public/sprites';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const { data, info } = await sharp(SRC).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;

// --- chroma key: the sheet background is a saturated green (0,255,1) ---
// Soft key on green dominance, with despill toward red/blue for edge pixels.
const rgba = Buffer.from(data);
for (let i = 0; i < rgba.length; i += 4) {
  const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
  const dom = g - Math.max(r, b);
  if (dom > 45) {
    rgba[i + 3] = 0;
  } else if (dom > 18) {
    const t = (dom - 18) / 27; // 0..1
    rgba[i + 3] = Math.round(255 * (1 - t));
    rgba[i + 1] = Math.max(r, b); // despill
  }
}

// Clean the keyed background so it is transparent in every viewer, not just
// ones that honour alpha: fully transparent pixels must not carry green RGB,
// and visible edge pixels must not keep a green cast. Alpha below 8 is
// treated as fringe noise and cleared.
for (let i = 0; i < rgba.length; i += 4) {
  if (rgba[i + 3] < 8) {
    rgba[i] = 0;
    rgba[i + 1] = 0;
    rgba[i + 2] = 0;
    rgba[i + 3] = 0;
    continue;
  }
  const cap = Math.max(rgba[i], rgba[i + 2]);
  if (rgba[i + 1] > cap) {
    rgba[i + 1] = cap;
  }
}

// --- connected components on the keyed alpha ---
const mask = new Uint8Array(W * H);
for (let p = 0, i = 3; p < W * H; p++, i += 4) mask[p] = rgba[i] > 60 ? 1 : 0;
const label = new Int32Array(W * H).fill(-1);
const stack = new Int32Array(W * H);
const comps = [];
for (let p = 0; p < W * H; p++) {
  if (!mask[p] || label[p] !== -1) continue;
  const id = comps.length;
  let sp = 0; stack[sp++] = p; label[p] = id;
  let minX = W, minY = H, maxX = 0, maxY = 0, count = 0;
  const pixels = [];
  while (sp > 0) {
    const q = stack[--sp];
    const x = q % W, y = (q - x) / W;
    count++; pixels.push(q);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const nq = ny * W + nx;
      if (mask[nq] && label[nq] === -1) { label[nq] = id; stack[sp++] = nq; }
    }
  }
  comps.push({ id, minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1, count, pixels });
}

const keep = comps.filter(c => c.count > 400 && c.w > 20 && c.h > 20);
const bandOf = (c) => (c.minY < 365 ? 0 : c.minY < 695 ? 1 : c.minY < 975 ? 2 : c.minY < 1265 ? 3 : 4);
const groups = new Map();
for (const c of keep) {
  const b = bandOf(c);
  if (!groups.has(b)) groups.set(b, []);
  groups.get(b).push(c);
}
const manifest = [];
for (const [band, list] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
  list.sort((a, b) => a.minX - b.minX);
  let n = 0;
  for (const c of list) {
    const kind = band === 4 && c.minX > 1720 ? 'icon' : 'sprite';
    const name = `${kind === 'icon' ? 'icon' : 'char'}-r${band}-${String(n++).padStart(2, '0')}`;
    let buf = Buffer.alloc(c.w * c.h * 4);
    for (let y = 0; y < c.h; y++) {
      for (let x = 0; x < c.w; x++) {
        const src = ((c.minY + y) * W + (c.minX + x)) * 4;
        const dst = (y * c.w + x) * 4;
        rgba.copy(buf, dst, src, src + 4);
      }
    }
    // Trim to the tight alpha bounds so every frame has no transparent border.
    let bx0 = c.w, by0 = c.h, bx1 = -1, by1 = -1;
    for (let y = 0; y < c.h; y++) {
      for (let x = 0; x < c.w; x++) {
        if (buf[(y * c.w + x) * 4 + 3] === 0) continue;
        if (x < bx0) bx0 = x;
        if (y < by0) by0 = y;
        if (x > bx1) bx1 = x;
        if (y > by1) by1 = y;
      }
    }
    if (bx1 < 0) continue;
    const outW = bx1 - bx0 + 1;
    const outH = by1 - by0 + 1;
    if (outW !== c.w || outH !== c.h || bx0 !== 0 || by0 !== 0) {
      const trimmed = Buffer.alloc(outW * outH * 4);
      for (let y = 0; y < outH; y++) {
        for (let x = 0; x < outW; x++) {
          const src = ((by0 + y) * c.w + (bx0 + x)) * 4;
          const dst = (y * outW + x) * 4;
          buf.copy(trimmed, dst, src, src + 4);
        }
      }
      buf = trimmed;
    }
    await sharp(buf, { raw: { width: outW, height: outH, channels: 4 } }).png({ compressionLevel: 9 }).toFile(path.join(OUT, name + '.png'));
    // accent color of the most saturated pixels (useful for icon classification)
    let best = { sat: -1, rgb: [255, 255, 255] };
    for (let y = 0; y < outH; y += 2) for (let x = 0; x < outW; x += 2) {
      const i = (y * outW + x) * 4;
      if (buf[i + 3] < 200) continue;
      const r = buf[i], g = buf[i + 1], b = buf[i + 2];
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (sat > best.sat) best = { sat, rgb: [r, g, b] };
    }
    manifest.push({
      name, kind, band, w: outW, h: outH,
      sheet: { x: c.minX + bx0, y: c.minY + by0 },
      anchor: { x: Math.round(outW / 2), y: outH },
      accent: best.sat > 40 ? best.rgb : null,
    });
  }
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
// Embedded copy: file:// pages cannot fetch() a JSON file, so the renderer
// imports this module instead of doing a runtime fetch.
fs.mkdirSync('src/data', { recursive: true });
fs.writeFileSync('src/data/sprites.json', JSON.stringify(manifest, null, 2));
console.log('sprites', manifest.length, 'sprites:', manifest.filter(m => m.kind === 'sprite').length, 'icons:', manifest.filter(m => m.kind === 'icon').length);
for (const m of manifest.filter(x => x.kind === 'icon')) console.log(m.name, m.w + 'x' + m.h, 'accent', m.accent);

// --- review contact sheet (downscaled, safe to read) ---
const cols = 10, cell = 150, labelH = 16;
const rows = Math.ceil(manifest.length / cols);
const sheetSvg = [];
const composites = [];
let idx = 0;
const canvasW = cols * cell, canvasH = rows * (cell + labelH);
for (const m of manifest) {
  const cx = (idx % cols) * cell, cy = Math.floor(idx / cols) * (cell + labelH);
  const scale = Math.min((cell - 8) / m.w, (cell - 8) / m.h);
  const pw = Math.max(1, Math.round(m.w * scale)), ph = Math.max(1, Math.round(m.h * scale));
  const buf = await sharp(path.join(OUT, m.name + '.png')).resize(pw, ph, { fit: 'inside' }).png().toBuffer();
  composites.push({ input: buf, left: cx + Math.round((cell - pw) / 2), top: cy + Math.round((cell - ph) / 2) });
  sheetSvg.push(`<text x="${cx + 3}" y="${cy + cell + 11}" font-family="monospace" font-size="9" fill="#fff">${m.name.replace('char-', '').replace('icon-', 'I-')}</text>`);
  idx++;
}
await sharp({ create: { width: canvasW, height: canvasH, channels: 4, background: { r: 40, g: 44, b: 52, alpha: 1 } } })
  .composite([...composites, { input: Buffer.from(`<svg width="${canvasW}" height="${canvasH}" xmlns="http://www.w3.org/2000/svg">${sheetSvg.join('')}</svg>`), left: 0, top: 0 }])
  .png().toFile('/tmp/sprite-contact.png');
await sharp('/tmp/sprite-contact.png').resize({ width: 1200 }).jpeg({ quality: 72 }).toFile('.preview/sprites.jpg');
console.log('contact sheet written .preview/sprites.jpg');
