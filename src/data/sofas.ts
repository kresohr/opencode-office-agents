export interface SofaSpot {
  /** Character/sofa crop in office plate space. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Five sofa seat boxes, one per character, in office plate space. These are the
 * anchor regions for the split seating sprites (`src/data/seating.json`):
 * each idle agent's transparent `seat-*.png` is contained to its box and
 * bottom-anchored on the box bottom.
 *   [0] mummy        (left sofa, left seat)
 *   [1] robot        (left sofa, right seat)
 *   [2] Jason        (back sofa)
 *   [3] ninja        (right sofa, front seat)
 *   [4] ghost rider  (right sofa, back seat)
 *
 * Idle agents are assigned here; a working agent leaves its spot empty because
 * the base plate (office-new-off-screens.webp) has empty sofas.
 */
export const SOFA_SPOTS: ReadonlyArray<SofaSpot> = [
  { x: 1130, y: 1126, w: 116, h: 206 }, // mummy, left sofa
  { x: 1250, y: 1160, w: 150, h: 260 }, // robot, left sofa
  { x: 1560, y: 883, w: 192, h: 252 }, // Jason, back sofa
  { x: 1638, y: 1070, w: 116, h: 170 }, // ninja, right sofa front
  { x: 1756, y: 956, w: 104, h: 224 }, // ghost rider, right sofa back
];

/** Rectangle in base-room (office plate) pixel space. */
export interface SofaOccluder {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Couch-front occluder rects (plate space), one list per sofa spot. After a
 * seating sprite is drawn, these base-plate regions are re-stamped over its
 * lower body so the couch front covers the lap/legs and the character reads as
 * sitting IN the couch instead of floating on top. Tuned against
 * scripts/dev/sofa-probe.mjs so each seam lands on a couch edge.
 */
export const SOFA_OCCLUDER: Record<number, SofaOccluder[]> = {
  0: [{ x: 1090, y: 1278, w: 165, h: 200 }], // left sofa backrest
  1: [{ x: 1245, y: 1333, w: 175, h: 110 }], // left sofa backrest (right seat)
  2: [{ x: 1560, y: 1065, w: 190, h: 90 }], // back sofa seat front
  3: [{ x: 1620, y: 1190, w: 150, h: 80 }], // right sofa front armrest
  4: [{ x: 1730, y: 1135, w: 150, h: 70 }], // right sofa near armrest
};

export function sofaBubblePoint(spot: SofaSpot): { x: number; y: number } {
  return { x: spot.x + Math.round(spot.w / 2), y: spot.y };
}
