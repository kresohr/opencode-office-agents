// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { crossfadeAt, frameIndexAt, monitorGlowAt, parseFrame } from '../../src/lib/animation';
import {
  CHARACTER_ANIMATIONS,
  ROSTER,
  SEAT_OFFSET_Y,
  rosterForDesk,
} from '../../src/data/animation';

describe('parseFrame', () => {
  it('splits the sprite name from flags', () => {
    expect(parseFrame('char-r2-00')).toEqual({ name: 'char-r2-00', flip: false, alt: false });
    expect(parseFrame('char-r2-00#flip')).toEqual({ name: 'char-r2-00', flip: true, alt: false });
    expect(parseFrame('char-r3-00#flip#alt')).toEqual({ name: 'char-r3-00', flip: true, alt: true });
  });
});

describe('frameIndexAt', () => {
  it('returns 0 for empty or degenerate sequences', () => {
    expect(frameIndexAt(1000, 0, 5000)).toBe(0);
    expect(frameIndexAt(1000, 3, 0)).toBe(0);
  });

  it('steps once per interval and wraps', () => {
    expect(frameIndexAt(0, 3, 5000)).toBe(0);
    expect(frameIndexAt(4999, 3, 5000)).toBe(0);
    expect(frameIndexAt(5000, 3, 5000)).toBe(1);
    expect(frameIndexAt(10_000, 3, 5000)).toBe(2);
    expect(frameIndexAt(15_000, 3, 5000)).toBe(0);
    expect(frameIndexAt(20_000, 3, 5000)).toBe(1);
  });

  it('is deterministic and honours a per-desk phase offset', () => {
    expect(frameIndexAt(6000, 2, 5000)).toBe(frameIndexAt(6000, 2, 5000));
    expect(frameIndexAt(6000, 2, 5000, 2500)).toBe(1);
    expect(frameIndexAt(6000, 2, 5000, 5000)).toBe(0);
  });
});

describe('crossfadeAt', () => {
  it('ramps from 0 to 1 inside the fade window', () => {
    expect(crossfadeAt(0, 5000, 500)).toBe(0);
    expect(crossfadeAt(250, 5000, 500)).toBe(0.5);
    expect(crossfadeAt(500, 5000, 500)).toBe(1);
    expect(crossfadeAt(4000, 5000, 500)).toBe(1);
  });

  it('clamps and handles degenerate inputs', () => {
    expect(crossfadeAt(0, 0, 500)).toBe(1);
    expect(crossfadeAt(0, 5000, 0)).toBe(1);
    expect(crossfadeAt(10_000, 5000, 500)).toBe(0); // wrapped to start of interval
  });
});

describe('monitorGlowAt', () => {
  it('stays in the CRT-visible range and is deterministic', () => {
    for (let t = 0; t < 20_000; t += 137) {
      const v = monitorGlowAt(t);
      expect(v).toBeGreaterThanOrEqual(0.45);
      expect(v).toBeLessThanOrEqual(0.95);
      expect(v).toBe(monitorGlowAt(t));
    }
  });

  it('varies over time and shifts with the phase', () => {
    const values = new Set<number>();
    for (let t = 0; t < 4000; t += 100) values.add(monitorGlowAt(t));
    expect(values.size).toBeGreaterThan(3);
    expect(monitorGlowAt(1000, 700)).not.toBe(monitorGlowAt(1000, 0));
  });
});

describe('character animation data', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'src/data/sprites.json'), 'utf8'),
  ) as Array<{ name: string }>;
  const spriteNames = new Set(manifest.map((m) => m.name));

  it('has a frame set for every roster entry', () => {
    expect(ROSTER).toHaveLength(10);
    for (const roster of ROSTER) {
      const anim = CHARACTER_ANIMATIONS[roster];
      expect(anim, `missing animation for ${roster}`).toBeTruthy();
      expect(anim.idle).toBe(roster);
      expect(anim.seated.length).toBeGreaterThanOrEqual(2);
      expect(anim.intervalMs).toBeGreaterThanOrEqual(4000);
      expect(anim.intervalMs).toBeLessThanOrEqual(8000);
    }
  });

  it('only references seated sprites that exist in the atlas', () => {
    // Idle agents are baked into the lounge plate (office-new-chill.webp), so an
    // `anim.idle` name is only a marker label, not a sprite file we must ship.
    // Only the seated frames the renderer actually draws must exist.
    for (const anim of Object.values(CHARACTER_ANIMATIONS)) {
      for (const frame of anim.seated) {
        const { name } = parseFrame(frame);
        expect(spriteNames.has(name), `missing ${name}`).toBe(true);
      }
    }
  });

  it('maps desks to the roster and exposes a seat offset', () => {
    expect(rosterForDesk(1)).toBe('char-r0-00');
    expect(rosterForDesk(10)).toBe('char-r0-09');
    expect(rosterForDesk(11)).toBe('char-r0-00');
    expect(typeof SEAT_OFFSET_Y).toBe('number');
  });
});
