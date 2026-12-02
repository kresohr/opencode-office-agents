// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ROBOT_IDLE_FRAMES,
  ROBOT_IDLE_HOLD_MS,
  ROBOT_WORKING_FRAMES,
  ROBOT_WORKING_HOLD_MAX_MS,
  ROBOT_WORKING_HOLD_MIN_MS,
  randomWorkingHold,
} from '../../src/data/robots';

interface RobotFrameEntry {
  name: string;
  index: number;
  w: number;
  h: number;
  anchor: { x: number; y: number };
}

const root = process.cwd();
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'src/data/robots.json'), 'utf8'),
) as RobotFrameEntry[];

describe('stationary robot manifest', () => {
  it('contains exactly eight ordered frames', () => {
    expect(manifest).toHaveLength(8);
    expect(manifest.map((entry) => entry.name)).toEqual([
      'robot-001',
      'robot-002',
      'robot-003',
      'robot-004',
      'robot-005',
      'robot-006',
      'robot-007',
      'robot-008',
    ]);
    expect(manifest.map((entry) => entry.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('uses one shared canvas with a bottom-centre anchor', () => {
    const { w, h } = manifest[0];
    for (const entry of manifest) {
      expect(entry.w).toBe(w);
      expect(entry.h).toBe(h);
      expect(entry.anchor.y).toBe(h);
      expect(entry.anchor.x).toBe(Math.round(w / 2));
    }
  });

  it('splits idle (1-4) and working (1-8) ordered sets', () => {
    expect(ROBOT_IDLE_FRAMES).toEqual([
      'robot-001',
      'robot-002',
      'robot-003',
      'robot-004',
    ]);
    expect(ROBOT_WORKING_FRAMES).toEqual(manifest.map((entry) => entry.name));
    expect(ROBOT_IDLE_HOLD_MS).toBe(5000);
    expect(ROBOT_WORKING_HOLD_MIN_MS).toBe(4000);
    expect(ROBOT_WORKING_HOLD_MAX_MS).toBe(8000);
    for (let i = 0; i < 20; i++) {
      const hold = randomWorkingHold();
      expect(hold).toBeGreaterThanOrEqual(ROBOT_WORKING_HOLD_MIN_MS);
      expect(hold).toBeLessThanOrEqual(ROBOT_WORKING_HOLD_MAX_MS);
    }
  });

  it('matches the public robot PNGs one-to-one', () => {
    const dir = path.join(root, 'public/sprites/robots');
    for (const entry of manifest) {
      const file = path.join(dir, `${entry.name}.png`);
      expect(fs.existsSync(file), `missing ${entry.name}.png`).toBe(true);
      expect(fs.statSync(file).size).toBeGreaterThan(0);
    }
  });

  it('keeps the status icons the UI still uses', () => {
    const dir = path.join(root, 'public/sprites/icons');
    for (const icon of ['alert', 'chat', 'check', 'cross', 'dots', 'question']) {
      expect(fs.existsSync(path.join(dir, `${icon}.png`)), `missing ${icon}.png`).toBe(true);
    }
  });

  it('no longer ships legacy character sprites', () => {
    const dir = path.join(root, 'public/sprites');
    const legacy = fs.readdirSync(dir).filter((file) => file.startsWith('char-'));
    expect(legacy).toEqual([]);
  });
});
