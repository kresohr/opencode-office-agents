/**
 * Calibrated scene data for the isometric office.
 *
 * Coordinates are in `office-new-off-screens.webp` pixel space (2752 x 1536).
 * The anchors are the seat base (floor point where a seated sprite's
 * bottom-centre lands), re-derived against the current NEW plate: 7 of the
 * ten seats sit in front of a glass monitor that the ON plate can light, the
 * remaining 3 sit at the island desks whose monitors face away from the
 * camera (their screens are not visible, so they never need a glow crop).
 */

export const OFFICE = {
  src: '/assets/office-new-off-screens.webp',
  width: 2752,
  height: 1536,
} as const;

/** Horizontal gap between duplicated rooms, in office pixel space. */
export const ROOM_GAP = 280;

export interface DeskAnchor {
  id: number;
  x: number;
  y: number;
  /** Sprite scale relative to the native spritesheet resolution. */
  scale: number;
}

/**
 * Seat anchors, one per desk. `x`,`y` are integers so the offscreen pixel
 * verification script (scripts/verify-scene.mjs) can parse them directly.
 */
export const DEFAULT_DESKS: DeskAnchor[] = [
  { id: 1, x: 555, y: 875, scale: 0.4 }, // front-left desk (glass 458,491)
  { id: 2, x: 1300, y: 1175, scale: 0.4 }, // centre desk (glass 1250,805)
  { id: 3, x: 1835, y: 875, scale: 0.4 }, // C-island right (glass 1859,499)
  { id: 4, x: 1630, y: 940, scale: 0.4 }, // C-island left (glass 1650,620)
  { id: 5, x: 935, y: 665, scale: 0.4 }, // back-left desk (glass 876,268)
  { id: 6, x: 2265, y: 1185, scale: 0.4 }, // right desk (glass 2208,830)
  { id: 7, x: 985, y: 1280, scale: 0.4 }, // F-island front (glass 991,930)
  { id: 8, x: 865, y: 1230, scale: 0.4 }, // F-island left station
  { id: 9, x: 1120, y: 1330, scale: 0.4 }, // F-island right station
  { id: 10, x: 1045, y: 650, scale: 0.4 }, // back desk right station
];

const STORAGE_KEY = 'office.desk-calibration.v1';

export function loadDeskAnchors(): DeskAnchor[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DESKS;
    const parsed = JSON.parse(raw) as DeskAnchor[];
    if (!Array.isArray(parsed) || parsed.length !== DEFAULT_DESKS.length) return DEFAULT_DESKS;
    return parsed;
  } catch {
    return DEFAULT_DESKS;
  }
}

export function saveDeskAnchors(desks: DeskAnchor[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(desks));
}

export function resetDeskAnchors(): void {
  localStorage.removeItem(STORAGE_KEY);
}
