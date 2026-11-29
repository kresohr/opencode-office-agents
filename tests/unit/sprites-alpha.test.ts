// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const root = process.cwd();
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'src/data/sprites.json'), 'utf8'),
) as Array<{ name: string; w: number; h: number }>;

/**
 * Guards the sprite cleanup contract:
 *  - the PNG has a real alpha channel,
 *  - fully transparent pixels carry no RGB (so viewers that ignore alpha
 *    cannot show a green/coloured box),
 *  - visible pixels have no green chroma-key cast,
 *  - the image is trimmed to its alpha bounds: each outer row/column still
 *    contains at least one visible pixel.
 */
describe('sprite transparency and trim', () => {
  it('has manifest entries to check', () => {
    expect(manifest.length).toBeGreaterThan(0);
  });

  it('every sprite is transparent, despilled and trimmed', async () => {
    for (const entry of manifest) {
      const file = path.join(root, 'public/sprites', `${entry.name}.png`);
      const image = sharp(file);
      const meta = await image.metadata();
      expect(meta.hasAlpha, `${entry.name} has no alpha`).toBe(true);
      expect(meta.width).toBe(entry.w);
      expect(meta.height).toBe(entry.h);

      const { data, info } = await image
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      let transparent = 0;
      let rgbUnderAlpha = 0;
      let greenCast = 0;
      const borderVisible = { top: 0, bottom: 0, left: 0, right: 0 };

      for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
          const i = (y * info.width + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];

          if (a === 0) {
            transparent++;
            if (r !== 0 || g !== 0 || b !== 0) rgbUnderAlpha++;
            continue;
          }

          if (g - Math.max(r, b) > 20) greenCast++;
          if (y === 0) borderVisible.top++;
          if (y === info.height - 1) borderVisible.bottom++;
          if (x === 0) borderVisible.left++;
          if (x === info.width - 1) borderVisible.right++;
        }
      }

      expect(transparent, `${entry.name} has no transparent background`).toBeGreaterThan(0);
      expect(rgbUnderAlpha, `${entry.name} has RGB under transparent pixels`).toBe(0);
      expect(greenCast, `${entry.name} keeps visible green chroma cast`).toBe(0);
      expect(borderVisible.top, `${entry.name} has a blank top row`).toBeGreaterThan(0);
      expect(borderVisible.bottom, `${entry.name} has a blank bottom row`).toBeGreaterThan(0);
      expect(borderVisible.left, `${entry.name} has a blank left column`).toBeGreaterThan(0);
      expect(borderVisible.right, `${entry.name} has a blank right column`).toBeGreaterThan(0);
    }
  }, 30_000);
});
