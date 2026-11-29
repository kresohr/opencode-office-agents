// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'src/data/sprites.json'), 'utf8'),
) as Array<{ name: string; kind: 'sprite' | 'icon'; w: number; h: number; anchor: { x: number; y: number } }>;

describe('sprite manifest', () => {
  it('contains the seated character sprites the renderer draws', () => {
    const names = new Set(manifest.map((m) => m.name));
    for (const seated of ['char-r1-00', 'char-r2-00', 'char-r3-00', 'char-r2-08']) {
      expect(names.has(seated)).toBe(true);
    }
  });

  it('contains the status icons the UI relies on', () => {
    const icons = new Set(manifest.filter((m) => m.kind === 'icon').map((m) => m.name));
    for (const name of ['icon-r4-00', 'icon-r4-02', 'icon-r4-04', 'icon-r4-06', 'icon-r4-07']) {
      expect(icons.has(name)).toBe(true);
    }
  });

  it('has unique names and sane dimensions/anchors', () => {
    const names = manifest.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    for (const entry of manifest) {
      expect(entry.w).toBeGreaterThan(0);
      expect(entry.h).toBeGreaterThan(0);
      expect(entry.anchor.x).toBeGreaterThanOrEqual(0);
      expect(entry.anchor.y).toBeGreaterThan(0);
    }
  });

  it('matches the public sprite PNGs one-to-one', () => {
    const dir = path.join(root, 'public/sprites');
    for (const entry of manifest) {
      const file = path.join(dir, `${entry.name}.png`);
      expect(fs.existsSync(file), `missing ${entry.name}.png`).toBe(true);
      expect(fs.statSync(file).size).toBeGreaterThan(0);
    }
  });
});
