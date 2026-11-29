import { describe, expect, it } from 'vitest';
import { DEFAULT_DESKS, loadDeskAnchors, resetDeskAnchors, saveDeskAnchors } from '../../src/data/desks';

const STORAGE_KEY = 'office.desk-calibration.v1';

describe('desk calibration storage', () => {
  it('ships 10 calibrated anchors inside the office image bounds', () => {
    expect(DEFAULT_DESKS).toHaveLength(10);
    for (const desk of DEFAULT_DESKS) {
      expect(desk.x).toBeGreaterThan(0);
      expect(desk.x).toBeLessThan(2752);
      expect(desk.y).toBeGreaterThan(0);
      expect(desk.y).toBeLessThan(1536);
      expect(desk.scale).toBeGreaterThan(0);
    }
  });

  it('returns defaults when nothing is stored', () => {
    expect(loadDeskAnchors()).toEqual(DEFAULT_DESKS);
  });

  it('round-trips a saved calibration', () => {
    const moved = DEFAULT_DESKS.map((d) => ({ ...d, x: d.x + 10 }));
    saveDeskAnchors(moved);
    expect(loadDeskAnchors()).toEqual(moved);
  });

  it('falls back to defaults for corrupt JSON or wrong length', () => {
    localStorage.setItem(STORAGE_KEY, '{not json');
    expect(loadDeskAnchors()).toEqual(DEFAULT_DESKS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify([DEFAULT_DESKS[0]]));
    expect(loadDeskAnchors()).toEqual(DEFAULT_DESKS);
  });

  it('resets to defaults', () => {
    saveDeskAnchors(DEFAULT_DESKS.map((d) => ({ ...d, x: 1 })));
    resetDeskAnchors();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(loadDeskAnchors()).toEqual(DEFAULT_DESKS);
  });
});
