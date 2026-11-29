#!/usr/bin/env node
/**
 * Offline sofa/sit-in-couch probe.
 *
 * Composites the split seating sprites onto the empty base plate using the
 * EXACT same math as drawSeat() in src/ui/OfficeCanvas.tsx (contain-fit to the
 * SOFA_SPOTS box, bottom-centre anchored), then re-stamps the couch-front
 * occluder rects from the base plate over the sprites' lower bodies.
 *
 * Writes a full sofa-cluster crop plus per-spot zoom crops under
 * test-results/sofa-probe/ so the occluders can be tuned by eye without ever
 * launching Electron.
 *
 *   node scripts/dev/sofa-probe.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const BASE = path.join(ROOT, 'public/assets/office-new-off-screens.webp');
const OUT = path.join(ROOT, 'test-results/sofa-probe');
fs.mkdirSync(OUT, { recursive: true });

function readSofaSource() {
  const src = fs.readFileSync(path.join(ROOT, 'src/data/sofas.ts'), 'utf8');
  const block = src.match(/SOFA_SPOTS[^=]*=\s*\[([\s\S]*?)\];/)[1];
  const re = /\{\s*x:\s*(-?\d+)\s*,\s*y:\s*(-?\d+)\s*,\s*w:\s*(\d+)\s*,\s*h:\s*(\d+)\s*\}/g;
  const spots = [];
  let m;
  while ((m = re.exec(block)) !== null) spots.push({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] });
  const occBlock = src.match(/SOFA_OCCLUDER[^=]*=\s*\{([\s\S]*?)\n\};/);
  const occluders = {};
  if (occBlock) {
    const re2 = /(\d+):\s*\[([^\]]*)\]/g;
    let mm;
    while ((mm = re2.exec(occBlock[1])) !== null) {
      const rects = [];
      const re3 = /\{\s*x:\s*(-?\d+)\s*,\s*y:\s*(-?\d+)\s*,\s*w:\s*(\d+)\s*,\s*h:\s*(\d+)\s*\}/g;
      let m3;
      while ((m3 = re3.exec(mm[2])) !== null) rects.push({ x: +m3[1], y: +m3[2], w: +m3[3], h: +m3[4] });
      occluders[mm[1]] = rects;
    }
  }
  return { spots, occluders };
}
const SOFA = readSofaSource();
const SEATING = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/seating.json'), 'utf8'));
const seatBySpot = new Map(SEATING.map((s) => [s.spot, s]));
const SOFA_FLIP = { 4: true };
function spotBox(spot) {
  return SOFA.spots[spot];
}
const OCCLUDERS = SOFA.occluders;

async function main() {
  const baseBuf = await sharp(BASE).png().toBuffer();
  // Painter's order (by box.y ascending) matches the renderer's scene sort, so
  // each sprite's couch-front occluder is stamped BEFORE the next (nearer)
  // sprite is drawn — a nearer character is never erased by an occluder.
  const order = SOFA.spots.map((_, i) => i).sort((a, b) => spotBox(a).y - spotBox(b).y);
  const comps = [];
  for (const spot of order) {
    const box = spotBox(spot);
    const seat = seatBySpot.get(spot);
    if (!seat) continue;
    const fit = Math.min(box.w / seat.w, box.h / seat.h);
    const drawW = Math.max(1, Math.round(seat.w * fit));
    const drawH = Math.max(1, Math.round(seat.h * fit));
    let img = sharp(path.join(ROOT, `public/sprites/${seat.name}.png`)).resize(drawW, drawH, {
      kernel: 'nearest',
    });
    if (SOFA_FLIP[spot]) img = img.flop();
    const buf = await img.png().toBuffer();
    const left = Math.round(box.x + box.w / 2 - seat.anchor.x * fit);
    const top = Math.round(box.y + box.h - seat.anchor.y * fit);
    comps.push({ input: buf, left, top });
    for (const r of OCCLUDERS[spot] ?? []) {
      const patch = await sharp(BASE).extract({ left: r.x, top: r.y, width: r.w, height: r.h }).png().toBuffer();
      comps.push({ input: patch, left: r.x, top: r.y });
    }
  }
  console.log('spots:', SOFA.spots.length, 'composites (sprite+occluder):', comps.length);
  const full = await sharp(baseBuf).composite(comps).png().toBuffer();
  await sharp(full).png().toFile(path.join(OUT, 'full-plate.png'));

  await sharp(full)
    .extract({ left: 1040, top: 800, width: 900, height: 560 })
    .resize(900)
    .jpeg({ quality: 92 })
    .toFile(path.join(OUT, 'sofa-full.jpg'));

  const zooms = [
    [0, 1060, 1050, 320, 340],
    [1, 1200, 1030, 340, 380],
    [2, 1490, 840, 350, 360],
    [3, 1550, 930, 330, 390],
    [4, 1650, 890, 350, 410],
  ];
  for (const [spot, l, t, w, h] of zooms) {
    await sharp(full)
      .extract({ left: l, top: t, width: w, height: h })
      .resize(560)
      .jpeg({ quality: 94 })
      .toFile(path.join(OUT, `spot${spot}.jpg`));
  }
  console.log('wrote', OUT, 'occluders:', JSON.stringify(OCCLUDERS));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
