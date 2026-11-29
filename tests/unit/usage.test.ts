import { describe, expect, it } from 'vitest';
import { batteryBars } from '../../src/lib/usage';

describe('batteryBars', () => {
  it('maps remaining subscription usage to four visual states', () => {
    expect(batteryBars(null)).toBe(0);
    expect(batteryBars(undefined)).toBe(0);
    expect(batteryBars(0)).toBe(0);
    expect(batteryBars(1)).toBe(1);
    expect(batteryBars(19)).toBe(1);
    expect(batteryBars(20)).toBe(2);
    expect(batteryBars(59)).toBe(2);
    expect(batteryBars(60)).toBe(2);
    expect(batteryBars(61)).toBe(3);
    expect(batteryBars(100)).toBe(3);
  });
});
