// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

interface RobotFrameEntry {
  name: string;
  w: number;
  h: number;
}

const root = process.cwd();
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'src/data/robots.json'), 'utf8'),
) as RobotFrameEntry[];

/**
 * Guards the robot frame cleanup contract:
 *  - real alpha channel,
 *  - fully transparent pixels carry no RGB (no brown background bleeding),
 *  - every frame has visible pixels,
 *  - the shared canvas is bottom-aligned so the feet never jitter.
 */
describe('robot frame transparency and alignment', () => {
  it('has manifest entries to check', () => {
    expect(manifest.length).toBeGreaterThan(0);
  });

  it('every robot frame is transparent, clean and bottom-aligned', async () => {
    for (const entry of manifest) {
      const file = path.join(root, 'public/sprites/robots', `${entry.name}.png`);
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
      let visible = 0;
      let bottomVisible = 0;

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
          visible++;
          if (y === info.height - 1) bottomVisible++;
        }
      }

      expect(transparent, `${entry.name} has no transparent background`).toBeGreaterThan(0);
      expect(rgbUnderAlpha, `${entry.name} has RGB under transparent pixels`).toBe(0);
      expect(visible, `${entry.name} is empty`).toBeGreaterThan(0);
      // Bottom-aligned shared canvas: the feet row must contain the sprite.
      expect(bottomVisible, `${entry.name} is not bottom-aligned`).toBeGreaterThan(0);
    }
  }, 30_000);
});
