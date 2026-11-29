#!/usr/bin/env node
/**
 * Pixel-level scene verification for the isometric office.
 *
 *   node scripts/verify-scene.mjs <screenshot.png> <scenario> [options]
 *
 * Scenarios:
 *   working        1 room, desk 1 lit + seated, every sofa empty
 *   idle           1 room, desk 1 dark, idle agents on sofas
 *   ten-working    1 room (ten workers fill the base office)
 *   eleven-working 2 fitted rooms, content in both plate regions
 *   idle-overflow  1 room, exactly five sofa characters, nothing else
 *
 * Options (all optional, mainly for the Playwright harness):
 *   --cw=<css px>   canvas CSS width (defaults to the image width / dpr)
 *   --ch=<css px>   canvas CSS height (defaults to the image height / dpr)
 *   --dpr=<n>       device pixel ratio (defaults to image.width / cw)
 *   --json          also print a machine-readable JSON summary
 *
 * The screenshot is expected to be a canvas-only capture (the Playwright spec
 * clips to `[data-testid="office-canvas"]`). The transform below mirrors
 * `layoutSceneView()` in src/ui/OfficeCanvas.tsx exactly: a single room is
 * cover-fitted, multiple rooms are fit-all, and the room gap is visible.
 *
 * This script is intentionally dependency-light: sharp + Node only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ----------------------------------------------------------------------- */
/* CLI                                                                     */
/* ----------------------------------------------------------------------- */

function usage(message) {
  if (message) console.error(message);
  console.error(
    'usage: node scripts/verify-scene.mjs <screenshot.png> <scenario> ' +
      '[--cw=<css px>] [--ch=<css px>] [--dpr=<n>] [--json]',
  );
  process.exit(2);
}

const positional = [];
const flags = {};
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--')) {
    const [key, value] = arg.slice(2).split('=');
    flags[key] = value === undefined ? true : value;
  } else {
    positional.push(arg);
  }
}

const [screenshotPath, scenario] = positional;
if (!screenshotPath) usage('missing <screenshot.png>');
if (!scenario) usage('missing <scenario>');

const SCENARIOS = {
  working: {
    rooms: 1,
    monitorsLit: [{ desk: 1, room: 0 }],
    sprites: [{ desk: 1, room: 0 }],
    sofasEmpty: [0, 1, 2, 3, 4],
    sofaCount: 0,
    viewportCover: true,
  },
  idle: {
    rooms: 1,
    monitorsDark: [{ desk: 1, room: 0 }],
    sprites: [],
    spritesAbsent: [{ desk: 1, room: 0 }],
    sofaCount: 2,
    sofaRequired: [0],
    sofasEmpty: [2, 3, 4],
    strayCheck: true,
    viewportCover: true,
  },
  'ten-working': {
    rooms: 1,
    monitorsLit: [{ desk: 1, room: 0 }],
    sprites: [
      { desk: 1, room: 0 },
      { desk: 2, room: 0 },
      { desk: 3, room: 0 },
      { desk: 4, room: 0 },
      { desk: 5, room: 0 },
      { desk: 6, room: 0 },
      { desk: 7, room: 0 },
      { desk: 8, room: 0 },
      { desk: 9, room: 0 },
      { desk: 10, room: 0 },
    ],
    // Sofa crops are not asserted here: with ten seated agents the foreground
    // desk sprites can overlap a sofa crop box, so a base-plate diff cannot
    // distinguish "empty sofa" from "foreground worker". That check is only
    // meaningful when no worker sprites are near the sofas (working/idle).
    viewportCover: true,
  },
  'eleven-working': {
    rooms: 2,
    monitorsLit: [{ desk: 1, room: 0 }],
    sprites: [
      { desk: 1, room: 0 },
      { desk: 1, room: 1 },
    ],
    viewportCover: false,
    roomGutter: true,
  },
  'idle-overflow': {
    rooms: 1,
    monitorsDark: [{ desk: 1, room: 0 }],
    sprites: [],
    spritesAbsent: [{ desk: 1, room: 0 }],
    sofaCount: 5,
    sofaRequired: [0, 1, 2, 3, 4],
    strayCheck: true,
    viewportCover: true,
  },
};

if (!SCENARIOS[scenario]) {
  usage(`unknown scenario "${scenario}" (expected ${Object.keys(SCENARIOS).join(', ')})`);
}
if (!fs.existsSync(screenshotPath)) usage(`screenshot not found: ${screenshotPath}`);

/* ----------------------------------------------------------------------- */
/* Calibration data                                                        */
/* ----------------------------------------------------------------------- */

/** Fallbacks used only if the source files cannot be parsed (kept in sync). */
const FALLBACK = {
  office: { width: 2752, height: 1536 },
  roomGap: 280,
  desks: [
    { id: 1, x: 600, y: 795 },
    { id: 2, x: 985, y: 660 },
    { id: 3, x: 1345, y: 700 },
    { id: 4, x: 1560, y: 510 },
    { id: 5, x: 1990, y: 790 },
    { id: 6, x: 2410, y: 975 },
    { id: 7, x: 1785, y: 935 },
    { id: 8, x: 1130, y: 1125 },
    { id: 9, x: 1690, y: 1225 },
    { id: 10, x: 2110, y: 1190 },
  ],
  sofas: [
    { x: 1130, y: 1128, w: 108, h: 210 },
    { x: 1228, y: 1152, w: 150, h: 224 },
    { x: 1562, y: 862, w: 194, h: 348 },
    { x: 1578, y: 1128, w: 152, h: 232 },
    { x: 1738, y: 1068, w: 148, h: 218 },
  ],
};

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function extractBlock(src, re) {
  const match = src.match(re);
  return match ? match[1] : '';
}

function readCalibration() {
  const warnings = [];
  let office = { ...FALLBACK.office };
  let roomGap = FALLBACK.roomGap;
  let desks = FALLBACK.desks.map((d) => ({ ...d }));
  let sofas = FALLBACK.sofas.map((s) => ({ ...s }));

  const desksPath = path.join(ROOT, 'src/data/desks.ts');
  const sofasPath = path.join(ROOT, 'src/data/sofas.ts');

  if (fs.existsSync(desksPath)) {
    const src = stripComments(fs.readFileSync(desksPath, 'utf8'));
    const officeBlock = extractBlock(src, /export const OFFICE\s*=\s*\{([\s\S]*?)\}\s*as const/);
    const width = Number(officeBlock.match(/width:\s*(\d+)/)?.[1]);
    const height = Number(officeBlock.match(/height:\s*(\d+)/)?.[1]);
    if (width && height) office = { width, height };
    else warnings.push('could not parse OFFICE size from src/data/desks.ts; using fallback');

    const gap = Number(src.match(/export const ROOM_GAP\s*=\s*(\d+)/)?.[1]);
    if (gap) roomGap = gap;
    else warnings.push('could not parse ROOM_GAP from src/data/desks.ts; using fallback');

    const block = extractBlock(src, /export const DEFAULT_DESKS[^=]*=\s*\[([\s\S]*?)\];/);
    const parsed = [];
    const re = /\{\s*id:\s*(\d+)\s*,\s*x:\s*(-?\d+)\s*,\s*y:\s*(-?\d+)\s*,\s*scale:\s*([0-9.]+)\s*\}/g;
    let m;
    while ((m = re.exec(block)) !== null) {
      parsed.push({ id: Number(m[1]), x: Number(m[2]), y: Number(m[3]), scale: Number(m[4]) });
    }
    if (parsed.length === 10) desks = parsed;
    else warnings.push(`parsed ${parsed.length} desk anchors (expected 10); using fallback`);
  } else {
    warnings.push('src/data/desks.ts missing; using fallback calibration');
  }

  if (fs.existsSync(sofasPath)) {
    const src = stripComments(fs.readFileSync(sofasPath, 'utf8'));
    const block = extractBlock(src, /export const SOFA_SPOTS[^=]*=\s*\[([\s\S]*?)\];/);
    const parsed = [];
    const re = /\{\s*x:\s*(-?\d+)\s*,\s*y:\s*(-?\d+)\s*,\s*w:\s*(\d+)\s*,\s*h:\s*(\d+)\s*\}/g;
    let m;
    while ((m = re.exec(block)) !== null) {
      parsed.push({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) });
    }
    if (parsed.length === 5) sofas = parsed;
    else warnings.push(`parsed ${parsed.length} sofa spots (expected 5); using fallback`);
  } else {
    warnings.push('src/data/sofas.ts missing; using fallback calibration');
  }

  const chairsPath = path.join(ROOT, 'src/data/chairs.json');
  let chairs = [];
  if (fs.existsSync(chairsPath)) {
    chairs = JSON.parse(fs.readFileSync(chairsPath, 'utf8'));
  } else {
    warnings.push('src/data/chairs.json missing; monitor checks disabled');
  }

  return { office, roomGap, desks, sofas, chairs, warnings };
}

const CAL = readCalibration();
const OFFICE = CAL.office;
const ROOM_GAP = CAL.roomGap;
const DESKS = CAL.desks;
const SOFAS = CAL.sofas;
const CHAIRS = CAL.chairs;
const ROOM_SPAN = OFFICE.width + ROOM_GAP;

/* ----------------------------------------------------------------------- */
/* Image helpers                                                           */
/* ----------------------------------------------------------------------- */

async function loadRaw(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

function deltaAt(a, ai, b, bi) {
  return (
    Math.abs(a[ai] - b[bi]) +
    Math.abs(a[ai + 1] - b[bi + 1]) +
    Math.abs(a[ai + 2] - b[bi + 2])
  );
}

/** Exact copy of layoutSceneView() from src/ui/OfficeCanvas.tsx. */
function computeView(cw, ch, rooms, zoom = 1) {
  const totalW = OFFICE.width * rooms + ROOM_GAP * (rooms - 1);
  const base =
    rooms > 1
      ? Math.min(cw / totalW, ch / OFFICE.height)
      : Math.max(cw / OFFICE.width, ch / OFFICE.height);
  const scale = base * zoom;
  return {
    scale,
    ox: (cw - totalW * scale) / 2,
    oy: (ch - OFFICE.height * scale) / 2,
    totalW,
  };
}

/**
 * Maps plate pixels <-> screenshot device pixels. The canvas draws with
 * `imageSmoothingEnabled = false`, so an inverse nearest-neighbour lookup is
 * the same sampling the browser performs.
 */
function makeMapper(view, dpr) {
  const scale = view.scale * dpr;
  const ox = view.ox * dpr;
  const oy = view.oy * dpr;
  return {
    scale,
    ox,
    oy,
    toX: (plateX, room = 0) => ox + (plateX + room * ROOM_SPAN) * scale,
    toY: (plateY) => oy + plateY * scale,
    toPlateX: (px, room = 0) => Math.floor((px + 0.5 - ox) / scale - room * ROOM_SPAN),
    toPlateY: (py) => Math.floor((py + 0.5 - oy) / scale),
  };
}

function regionDelta(img, base, map, rect, room, deltaThreshold, step = 1) {
  const x0 = Math.max(0, Math.floor(map.toX(rect.x, room)));
  const x1 = Math.min(img.width, Math.ceil(map.toX(rect.x + rect.w, room)));
  const y0 = Math.max(0, Math.floor(map.toY(rect.y)));
  const y1 = Math.min(img.height, Math.ceil(map.toY(rect.y + rect.h)));
  let samples = 0;
  let changed = 0;
  let sum = 0;
  for (let py = y0; py < y1; py += step) {
    for (let px = x0; px < x1; px += step) {
      const sx = map.toPlateX(px, room);
      const sy = map.toPlateY(py);
      if (sx < 0 || sy < 0 || sx >= OFFICE.width || sy >= OFFICE.height) continue;
      const si = (py * img.width + px) * img.channels;
      const bi = (sy * base.width + sx) * base.channels;
      const d = deltaAt(img.data, si, base.data, bi);
      samples += 1;
      sum += d;
      if (d > deltaThreshold) changed += 1;
    }
  }
  return {
    samples,
    changed,
    frac: samples ? changed / samples : 0,
    mean: samples ? sum / samples : 0,
    bounds: { x0, x1, y0, y1 },
  };
}

/* ----------------------------------------------------------------------- */
/* Derived overlays                                                        */
/* ----------------------------------------------------------------------- */

const chairById = new Map(CHAIRS.map((c) => [c.id, c]));

/** Screen-space sprite sample box, expressed in plate coordinates. */
function spriteBox(desk) {
  return { x: desk.x - 75, y: desk.y - 140, w: 150, h: 110 };
}

/** Lower 55% of a sofa crop (bubbles stack above the crop, so stay below). */
function sofaBox(spot) {
  const y = spot.y + Math.round(spot.h * 0.45);
  return { x: spot.x, y, w: spot.w, h: spot.y + spot.h - y };
}

function rectsIntersect(a, b) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return ix * iy;
}

/** Pixels that actually change between the OFF and ON plates, per desk. */
const litMaskCache = new Map();
function litMask(deskId, off, on) {
  if (litMaskCache.has(deskId)) return litMaskCache.get(deskId);
  const chair = chairById.get(deskId);
  const points = [];
  if (chair) {
    const m = chair.monitor;
    for (let y = m.y; y < m.y + m.h; y += 1) {
      for (let x = m.x; x < m.x + m.w; x += 1) {
        const i = (y * off.width + x) * off.channels;
        if (deltaAt(on.data, i, off.data, i) > 60) points.push([x, y]);
      }
    }
  }
  litMaskCache.set(deskId, points);
  return points;
}

/**
 * Fraction of the calibrated "this pixel is lit on the ON plate" mask that
 * actually differs from the OFF plate in the screenshot. ~0 when dark.
 */
function measureMonitor(img, off, on, map, deskId, room) {
  const points = litMask(deskId, off, on);
  let samples = 0;
  let changed = 0;
  let sum = 0;
  for (const [x, y] of points) {
    const px = Math.round(map.toX(x + 0.5, room) - 0.5);
    const py = Math.round(map.toY(y + 0.5) - 0.5);
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
    const si = (py * img.width + px) * img.channels;
    const bi = (y * off.width + x) * off.channels;
    const d = deltaAt(img.data, si, off.data, bi);
    samples += 1;
    sum += d;
    if (d > 60) changed += 1;
  }
  return {
    litFrac: samples ? changed / samples : 0,
    samples,
    mask: points.length,
    meanDelta: samples ? sum / samples : 0,
  };
}

/** Comparison fraction against the base plate over the visible viewport. */
function viewportMatch(img, base, map, room = 0, step = 3) {
  let samples = 0;
  let matched = 0;
  for (let py = 0; py < img.height; py += step) {
    for (let px = 0; px < img.width; px += step) {
      const sx = map.toPlateX(px, room);
      const sy = map.toPlateY(py);
      samples += 1;
      if (sx < 0 || sy < 0 || sx >= OFFICE.width || sy >= OFFICE.height) continue;
      const si = (py * img.width + px) * img.channels;
      const bi = (sy * base.width + sx) * base.channels;
      if (deltaAt(img.data, si, base.data, bi) <= 45) matched += 1;
    }
  }
  return samples ? matched / samples : 0;
}

function average(values) {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

const ROOM_PATCHES = [
  { x: 260, y: 980, w: 420, h: 340 },
  { x: 760, y: 1080, w: 360, h: 300 },
];

function roomPatchMatch(img, base, map, room) {
  return average(
    ROOM_PATCHES.map(
      (patch) => 1 - regionDelta(img, base, map, patch, room, 45, 2).frac,
    ),
  );
}

/* ----------------------------------------------------------------------- */
/* Runner                                                                  */
/* ----------------------------------------------------------------------- */

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
}

function fmt(value, digits = 3) {
  return typeof value === 'number' ? value.toFixed(digits) : String(value);
}

async function main() {
  const shot = await loadRaw(screenshotPath);
  const off = await loadRaw(path.join(ROOT, 'public/assets/office-new-off-screens.webp'));
  const on = await loadRaw(path.join(ROOT, 'public/assets/office-new-on-screens.webp'));

  const cw = flags.cw !== undefined ? Number(flags.cw) : shot.width;
  const ch = flags.ch !== undefined ? Number(flags.ch) : shot.height;
  if (!Number.isFinite(cw) || !Number.isFinite(ch) || cw <= 0 || ch <= 0) {
    usage('invalid --cw/--ch');
  }
  const dpr = flags.dpr !== undefined ? Number(flags.dpr) : shot.width / cw;
  if (!Number.isFinite(dpr) || dpr <= 0) usage('invalid --dpr');

  const spec = SCENARIOS[scenario];

  console.log('verify-scene');
  console.log(`  screenshot : ${screenshotPath}`);
  console.log(`  scenario   : ${scenario}`);
  console.log(`  image      : ${shot.width}x${shot.height} (${shot.channels}ch)`);
  console.log(`  canvas css : ${fmt(cw, 2)}x${fmt(ch, 2)} @ dpr ${fmt(dpr, 3)}`);
  for (const warning of CAL.warnings) console.log(`  note       : ${warning}`);
  console.log(
    `  calibration: ${DESKS.length} desks, ${SOFAS.length} sofas, ${CHAIRS.length} chairs, ` +
      `plate ${OFFICE.width}x${OFFICE.height}, gap ${ROOM_GAP}`,
  );

  // Calibration sanity -----------------------------------------------------
  check(
    'calibration',
    DESKS.length === 10 && SOFAS.length === 5 && CHAIRS.length >= 10,
    `desks=${DESKS.length}/10 sofas=${SOFAS.length}/5 chairs=${CHAIRS.length}/10`,
  );

  // Rooms are detected independently of the scenario's expectation ---------
  const view1 = computeView(cw, ch, 1);
  const view2 = computeView(cw, ch, 2);
  const map1 = makeMapper(view1, dpr);
  const map2 = makeMapper(view2, dpr);

  const room1Match2 = roomPatchMatch(shot, off, map2, 1);
  const room0Match2 = roomPatchMatch(shot, off, map2, 0);
  const room0Match1 = roomPatchMatch(shot, off, map1, 0);
  const detectedRooms = room1Match2 >= 0.6 ? 2 : 1;

  const map = detectedRooms > 1 ? map2 : map1;
  const view = detectedRooms > 1 ? view2 : view1;

  console.log(
    `  transform  : rooms=${detectedRooms} scale=${fmt(view.scale, 4)} ` +
      `ox=${fmt(view.ox, 2)} oy=${fmt(view.oy, 2)}`,
  );
  console.log(
    `  room probe : room1@2room=${fmt(room1Match2)} room0@2room=${fmt(room0Match2)} ` +
      `room0@1room=${fmt(room0Match1)}`,
  );

  check(
    'rooms',
    detectedRooms === spec.rooms,
    `detected=${detectedRooms} expected=${spec.rooms} (room1 patch match ${fmt(room1Match2)} >= 0.6 ⇒ 2 rooms)`,
  );

  // One room must cover the viewport (cover-fit leaves no gutter). --------
  if (spec.viewportCover) {
    const cover = viewportMatch(shot, off, map, 0);
    check(
      'viewport-cover',
      cover >= 0.75,
      `plate match=${fmt(cover)} threshold>=0.750 (single room fills the viewport)`,
    );
  }

  // Two rooms must be separated by a background gutter. -------------------
  if (spec.roomGutter) {
    const gx0 = map.toX(OFFICE.width, 0);
    const gx1 = map.toX(0, 1);
    const midY = map.toY(OFFICE.height / 2);
    let samples = 0;
    let background = 0;
    for (let px = Math.ceil(gx0) + 1; px < Math.floor(gx1) - 1; px += 1) {
      const py = Math.round(midY);
      if (px < 0 || py < 0 || px >= shot.width || py >= shot.height) continue;
      const i = (py * shot.width + px) * shot.channels;
      samples += 1;
      if (
        Math.abs(shot.data[i] - 8) <= 8 &&
        Math.abs(shot.data[i + 1] - 9) <= 8 &&
        Math.abs(shot.data[i + 2] - 11) <= 8
      ) {
        background += 1;
      }
    }
    const frac = samples ? background / samples : 0;
    check(
      'room-gutter',
      frac >= 0.8,
      `background=${fmt(frac)} threshold>=0.800 (gap ${fmt(gx1 - gx0, 1)}px between rooms)`,
    );
  }

  // Monitor brightness ----------------------------------------------------
  for (const target of spec.monitorsLit ?? []) {
    const desk = DESKS.find((d) => d.id === target.desk);
    if (!desk) {
      check(`monitor-${target.desk}-${target.room}-lit`, false, 'desk not in calibration');
      continue;
    }
    const m = measureMonitor(shot, off, on, map, target.desk, target.room);
    check(
      `monitor-${target.desk}-r${target.room}-lit`,
      m.mask >= 100 && m.litFrac >= 0.4,
      `litFrac=${fmt(m.litFrac)} threshold>=0.400 mask=${m.mask}px meanDelta=${fmt(m.meanDelta, 1)}`,
    );
  }
  for (const target of spec.monitorsDark ?? []) {
    const m = measureMonitor(shot, off, on, map, target.desk, target.room);
    check(
      `monitor-${target.desk}-r${target.room}-dark`,
      m.litFrac <= 0.1,
      `litFrac=${fmt(m.litFrac)} threshold<=0.100 mask=${m.mask}px meanDelta=${fmt(m.meanDelta, 1)}`,
    );
  }

  // Seated sprite presence ------------------------------------------------
  for (const target of spec.sprites ?? []) {
    const desk = DESKS.find((d) => d.id === target.desk);
    if (!desk) {
      check(`sprite-${target.desk}-r${target.room}`, false, 'desk not in calibration');
      continue;
    }
    const box = spriteBox(desk);
    const stats = regionDelta(shot, off, map, box, target.room, 60, 1);
    check(
      `sprite-${target.desk}-r${target.room}`,
      stats.frac >= 0.12,
      `changed=${fmt(stats.frac)} threshold>=0.120 (${stats.changed}/${stats.samples}px above desk ${target.desk})`,
    );
  }
  for (const target of spec.spritesAbsent ?? []) {
    const desk = DESKS.find((d) => d.id === target.desk);
    if (!desk) continue;
    const box = spriteBox(desk);
    const stats = regionDelta(shot, off, map, box, target.room, 60, 1);
    check(
      `sprite-${target.desk}-r${target.room}-absent`,
      stats.frac <= 0.06,
      `changed=${fmt(stats.frac)} threshold<=0.060 (no seated sprite above desk ${target.desk})`,
    );
  }

  // Sofa occupancy --------------------------------------------------------
  const sofaStats = SOFAS.map((spot, index) => {
    const stats = regionDelta(shot, off, map, sofaBox(spot), 0, 60, 1);
    return { index, frac: stats.frac };
  });
  const present = sofaStats.filter((s) => s.frac >= 0.15).map((s) => s.index);

  if (spec.sofaCount !== undefined) {
    check(
      'sofa-count',
      present.length === spec.sofaCount,
      `present=[${present.join(',')}] count=${present.length} expected=${spec.sofaCount} ` +
        `(${sofaStats.map((s) => `${s.index}:${fmt(s.frac, 2)}`).join(' ')})`,
    );
  }
  for (const index of spec.sofaRequired ?? []) {
    const stats = sofaStats[index];
    check(
      `sofa-${index}-present`,
      stats.frac >= 0.15,
      `changed=${fmt(stats.frac)} threshold>=0.150`,
    );
  }
  for (const index of spec.sofasEmpty ?? []) {
    const stats = sofaStats[index];
    check(
      `sofa-${index}-empty`,
      stats.frac <= 0.06,
      `changed=${fmt(stats.frac)} threshold<=0.060`,
    );
  }

  // No sofa character / scene item may bleed outside the calibrated spots. -
  if (spec.strayCheck) {
    const allowed = SOFAS.map((spot) => ({
      x: spot.x - 8,
      y: spot.y - 8,
      w: spot.w + 16,
      h: spot.h + 16,
    }));
    let samples = 0;
    let changed = 0;
    const roomBox = { x: 0, y: 0, w: OFFICE.width, h: OFFICE.height };
    const x0 = Math.max(0, Math.floor(map.toX(roomBox.x, 0)));
    const x1 = Math.min(shot.width, Math.ceil(map.toX(roomBox.x + roomBox.w, 0)));
    const y0 = Math.max(0, Math.floor(map.toY(roomBox.y)));
    const y1 = Math.min(shot.height, Math.ceil(map.toY(roomBox.y + roomBox.h)));
    for (let py = y0; py < y1; py += 3) {
      for (let px = x0; px < x1; px += 3) {
        const sx = map.toPlateX(px, 0);
        const sy = map.toPlateY(py);
        if (sx < 0 || sy < 0 || sx >= OFFICE.width || sy >= OFFICE.height) continue;
        if (allowed.some((r) => sx >= r.x && sx < r.x + r.w && sy >= r.y && sy < r.y + r.h)) continue;
        const si = (py * shot.width + px) * shot.channels;
        const bi = (sy * off.width + sx) * off.channels;
        samples += 1;
        if (deltaAt(shot.data, si, off.data, bi) > 60) changed += 1;
      }
    }
    const frac = samples ? changed / samples : 0;
    check(
      'no-stray-overlay',
      frac <= 0.02,
      `changed=${fmt(frac)} threshold<=0.020 outside the five sofa crops`,
    );
  }

  // Generic overlap guard: calibrated crops may layer slightly, but a gross
  // calibration drift (or a sixth overlapping crop) must fail.
  let worstOverlap = 0;
  for (let i = 0; i < SOFAS.length; i += 1) {
    for (let j = i + 1; j < SOFAS.length; j += 1) {
      const area = rectsIntersect(SOFAS[i], SOFAS[j]);
      if (!area) continue;
      const smaller = Math.min(SOFAS[i].w * SOFAS[i].h, SOFAS[j].w * SOFAS[j].h);
      worstOverlap = Math.max(worstOverlap, area / smaller);
    }
  }
  check(
    'sofa-overlap',
    worstOverlap <= 0.4,
    `maxPairOverlap=${fmt(worstOverlap)} threshold<=0.400 (bounded depth layering)`,
  );

  // Report ---------------------------------------------------------------
  console.log('');
  let failed = 0;
  for (const result of results) {
    if (!result.ok) failed += 1;
    console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name.padEnd(24)} ${result.detail}`);
  }
  console.log('');
  const verdict = failed === 0 ? 'PASS' : 'FAIL';
  console.log(`VERDICT: ${verdict} (${results.length - failed}/${results.length} rules passed)`);

  if (flags.json) {
    console.log(
      JSON.stringify({
        scenario,
        screenshot: screenshotPath,
        image: { width: shot.width, height: shot.height, dpr },
        canvas: { width: cw, height: ch },
        detectedRooms,
        transform: view,
        rules: results,
        verdict,
      }),
    );
  }

  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exit(2);
});
