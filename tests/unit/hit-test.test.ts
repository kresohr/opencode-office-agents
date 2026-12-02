import { describe, expect, it } from 'vitest';
import { pickSpriteAt, type SpriteRect } from '../../src/lib/hit-test';

const rect = (id: number, x: number, y: number, w = 40, h = 100): SpriteRect => ({ id, x, y, w, h });

describe('pickSpriteAt', () => {
  it('returns null for an empty scene or a click on empty floor', () => {
    expect(pickSpriteAt(10, 10, [])).toBeNull();
    expect(pickSpriteAt(500, 500, [rect(1, 100, 100)])).toBeNull();
  });

  it('hits the whole sprite, including the head and torso', () => {
    const sprite = rect(3, 100, 100); // x 100..140, y 100..200
    expect(pickSpriteAt(120, 195, [sprite])).toBe(3); // feet
    expect(pickSpriteAt(120, 140, [sprite])).toBe(3); // torso
    expect(pickSpriteAt(120, 105, [sprite])).toBe(3); // head (this used to miss)
    expect(pickSpriteAt(102, 102, [sprite])).toBe(3);
  });

  it('applies a small padding around the sprite', () => {
    const sprite = rect(2, 100, 100);
    expect(pickSpriteAt(95, 150, [sprite], 8)).toBe(2);
    // 50px from the sprite centre: outside the 44px near-miss radius.
    expect(pickSpriteAt(70, 150, [sprite], 8)).toBeNull();
  });

  it('picks the frontmost (lowest) sprite when hit boxes overlap', () => {
    const back = rect(1, 100, 50); // bottom 150
    const front = rect(2, 110, 90); // bottom 190
    expect(pickSpriteAt(120, 120, [back, front])).toBe(2);
    expect(pickSpriteAt(120, 120, [front, back])).toBe(2);
  });

  it('falls back to the nearest sprite center for near misses', () => {
    const sprite = rect(4, 100, 100, 40, 100); // center 120,150
    expect(pickSpriteAt(160, 150, [sprite])).toBe(4); // 40px from center
    expect(pickSpriteAt(170, 150, [sprite])).toBeNull(); // 50px from center
  });

  it('does not treat the feet anchor as the only target', () => {
    // Regression: a point far above the feet but inside the sprite must hit.
    const sprite = rect(7, 0, 0, 30, 120);
    expect(pickSpriteAt(15, 10, [sprite])).toBe(7);
  });
});
