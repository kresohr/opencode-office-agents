import sharp from 'sharp';
import fs from 'node:fs';

fs.mkdirSync('.preview', { recursive: true });

// Small, model-safe previews (never read multi-MB originals into a prompt)
const previews = [
  ['assets-src/preview.jpeg', '.preview/preview.jpg', 1440],
  ['assets-src/office.jpeg', '.preview/office.jpg', 1440],
  ['assets-src/characters.jpeg', '.preview/characters.jpg', 1440],
];
for (const [src, out, width] of previews) {
  await sharp(src).resize({ width, withoutEnlargement: true }).jpeg({ quality: 74, mozjpeg: true }).toFile(out);
  console.log(out, Math.round(fs.statSync(out).size / 1024) + 'KB');
}

// Build intermediates live in the git-ignored assets-src/ (not shipped). The
// runtime plates (office-new-*.webp) are produced by build-new-office-assets.mjs.
await sharp('assets-src/office.jpeg').resize({ width: 2048, withoutEnlargement: true }).webp({ quality: 82, effort: 5 }).toFile('assets-src/office.webp');
await sharp('assets-src/preview.jpeg').resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 80, effort: 5 }).toFile('assets-src/preview.webp');
await sharp('assets-src/characters.jpeg').webp({ quality: 88, effort: 5 }).toFile('assets-src/characters.webp');
for (const f of ['office', 'preview', 'characters']) {
  console.log('assets-src/' + f + '.webp', Math.round(fs.statSync('assets-src/' + f + '.webp').size / 1024) + 'KB');
}
