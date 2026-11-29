/**
 * Build runtime assets for the new office plates.
 *
 * Converts the three JPEG sources to WebP. Monitor/sofa geometry now lives in
 * `src/data/chairs.json` and `src/data/sofas.ts`; the renderer clips the ON
 * plate to each monitor glass box, so no diff-region extraction is needed here.
 */
import sharp from 'sharp';
import path from 'node:path';

// Source JPEGs live in `assets-src/` (git-ignored, not shipped); the optimized
// WebP runtime assets are written to `public/assets/`.
const SRC_DIR = 'assets-src';
const OUT_DIR = 'public/assets';
const SOURCES = [
  ['office-new-off-screens.jpeg', 'office-new-off-screens.webp'],
  ['office-new-on-screens.jpeg', 'office-new-on-screens.webp'],
  ['office-new-chill.jpeg', 'office-new-chill.webp'],
];

for (const [src, out] of SOURCES) {
  await sharp(path.join(SRC_DIR, src)).webp({ quality: 84, effort: 6 }).toFile(path.join(OUT_DIR, out));
}
console.log('wrote webp assets');
