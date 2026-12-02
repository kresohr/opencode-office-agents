import { describe, expect, it } from 'vitest';
import { BASE_ROBOT_SLOTS, ROBOT_SLOTS, ROOM } from '../../src/data/room';

describe('robot stands', () => {
  it('keeps four base stands plus two overflow stands', () => {
    expect(ROBOT_SLOTS).toHaveLength(6);
    expect(BASE_ROBOT_SLOTS).toBe(4);
    expect(BASE_ROBOT_SLOTS).toBeLessThan(ROBOT_SLOTS.length);
  });

  it('places every stand inside the room plate', () => {
    for (const slot of ROBOT_SLOTS) {
      expect(slot.x).toBeGreaterThan(0);
      expect(slot.x).toBeLessThan(ROOM.width);
      expect(slot.y).toBeGreaterThan(0);
      expect(slot.y).toBeLessThan(ROOM.height);
    }
  });

  it('does not stack two stands on the same point', () => {
    const keys = new Set(ROBOT_SLOTS.map((slot) => `${slot.x},${slot.y}`));
    expect(keys.size).toBe(ROBOT_SLOTS.length);
  });
});
