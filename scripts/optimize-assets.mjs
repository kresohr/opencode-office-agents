import sharp from 'sharp';
import fs from 'node:fs';

fs.mkdirSync('.preview', { recursive: true });

// Small, model-safe previews (never read multi-MB originals into a prompt).
const previews = [
  ['assets-src/new-design-room.jpeg', '.preview/room.jpg', 1440],
  ['assets-src/robot-new.jpeg', '.preview/robot.jpg', 1440],
  ['assets-src/robotspritesheet.jpeg', '.preview/sprites.jpg', 1440],
  ['assets-src/preview.jpeg', '.preview/preview.jpg', 1440],
];
for (const [src, out, width] of previews) {
  if (!fs.existsSync(src)) {
    console.log(`skip ${src} (missing)`);
    continue;
  }
  await sharp(src).resize({ width, withoutEnlargement: true }).jpeg({ quality: 74, mozjpeg: true }).toFile(out);
  console.log(out, Math.round(fs.statSync(out).size / 1024) + 'KB');
}
