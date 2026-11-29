/**
 * Split the `seating-characters.jpeg` sheet (characters on a white background)
 * into five transparent sprites for the sofa spots.
 *
 * The source is a JPEG, so its edges carry compression ringing; a naive white
 * key leaves a light halo. After flood-filling the white background from the
 * borders we run an edge de-fringe pass (remove near-white pixels that touch the
 * transparent region) so the characters have clean alpha.
 *
 * Outputs: public/sprites/seat-*.png and src/data/seating.json.
 * Source lives in git-ignored assets-src/.
 */
import sharp from 'sharp';
import fs from 'node:fs';

const SRC = 'assets-src/seating-characters.jpeg';
const img = await sharp(SRC).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { data, info } = img;
const { width: W, height: H, channels: C } = info;

const isWhite = (i) => {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  return r > 224 && g > 224 && b > 224 && Math.max(r, g, b) - Math.min(r, g, b) < 18;
};

// Background = near-white connected to a border (flood fill; interior whites stay).
const bg = new Uint8Array(W * H);
const stack = [];
const seed = (x, y) => {
  const p = y * W + x;
  if (!bg[p] && isWhite(p * C)) { bg[p] = 1; stack.push(p); }
};
for (let x = 0; x < W; x++) { seed(x, 0); seed(x, H - 1); }
for (let y = 0; y < H; y++) { seed(0, y); seed(W - 1, y); }
while (stack.length) {
  const p = stack.pop();
  const x = p % W, y = (p - x) / W;
  for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const q = ny * W + nx;
    if (!bg[q] && isWhite(q * C)) { bg[q] = 1; stack.push(q); }
  }
}

// RGBA with transparent background.
const out = Buffer.alloc(W * H * 4);
for (let p = 0; p < W * H; p++) {
  const s = p * C, d = p * 4;
  out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2];
  out[d + 3] = bg[p] ? 0 : 255;
}

// Edge de-fringe: strip near-white pixels that border the transparent region,
// 2 passes (removes the JPEG halo without eating coloured character edges).
const isLight = (d) => {
  const r = out[d], g = out[d + 1], b = out[d + 2];
  const mn = Math.min(r, g, b), mx = Math.max(r, g, b);
  return mn > 200 && (mx - mn) / 255 < 0.16;
};
const alphaAt = (p) => out[p * 4 + 3];
for (let iter = 0; iter < 2; iter++) {
  const clear = [];
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const p = y * W + x;
      if (alphaAt(p) === 0) continue;
      if (alphaAt(p - 1) === 0 || alphaAt(p + 1) === 0 || alphaAt(p - W) === 0 || alphaAt(p + W) === 0) {
        if (isLight(p * 4)) clear.push(p);
      }
    }
  }
  for (const p of clear) out[p * 4 + 3] = 0;
}

// Connected components of opaque pixels.
const label = new Int32Array(W * H).fill(-1);
const comps = [];
for (let p = 0; p < W * H; p++) {
  if (alphaAt(p) === 0 || label[p] !== -1) continue;
  const id = comps.length;
  const sp = [p]; label[p] = id;
  let minX = W, minY = H, maxX = -1, maxY = -1, n = 0;
  while (sp.length) {
    const q = sp.pop();
    const x = q % W, y = (q - x) / W; n++;
    if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const r = ny * W + nx;
      if (alphaAt(r) !== 0 && label[r] === -1) { label[r] = id; sp.push(r); }
    }
  }
  comps.push({ minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1, n });
}

const chars = comps.filter((c) => c.n > 4000 && c.h > 80).sort((a, b) => a.minX - b.minX);
const NAMES = ['mummy', 'robot', 'jason', 'ninja', 'ghost'];
const manifest = [];
for (let i = 0; i < chars.length; i++) {
  const c = chars[i];
  const pad = 2;
  const left = Math.max(0, c.minX - pad), top = Math.max(0, c.minY - pad);
  const width = Math.min(W - left, c.w + pad * 2), height = Math.min(H - top, c.h + pad * 2);
  const name = `seat-${NAMES[i] ?? 'c' + i}`;
  await sharp(out, { raw: { width: W, height: H, channels: 4 } })
    .extract({ left, top, width, height })
    .png()
    .toFile(`public/sprites/${name}.png`);
  manifest.push({ name, w: width, h: height, anchor: { x: Math.round(width / 2), y: height }, spot: i });
  console.log(name, `${width}x${height}`, `${c.n}px`);
}
fs.writeFileSync('src/data/seating.json', JSON.stringify(manifest, null, 2) + '\n');
console.log('wrote src/data/seating.json + sprites (de-fringed)');
