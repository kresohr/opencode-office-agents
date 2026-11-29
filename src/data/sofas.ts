export interface SofaSpot {
  /** Seat box in office plate space (idle-agent bubble anchor + click hit-rect). */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Five sofa seat boxes in office plate space, used to anchor an idle agent's
 * bubble and its click hit-rect.
 *
 * The lounging characters themselves are **baked into** `office-new-chill.webp`,
 * which is shown when no agent is working (the "full room" look). While anyone is
 * working, the plain plate (empty sofas) is shown and idle agents are hidden — so
 * we never composite characters onto the couches.
 *   [0] mummy  [1] robot  [2] Jason  [3] ninja  [4] ghost rider
 */
export const SOFA_SPOTS: ReadonlyArray<SofaSpot> = [
  { x: 1130, y: 1126, w: 116, h: 206 }, // mummy, left sofa
  { x: 1250, y: 1160, w: 150, h: 260 }, // robot, left sofa
  { x: 1560, y: 883, w: 192, h: 252 }, // Jason, back sofa
  { x: 1638, y: 1152, w: 116, h: 176 }, // ninja, right sofa front
  { x: 1756, y: 1058, w: 104, h: 224 }, // ghost rider, right sofa back
];

export function sofaBubblePoint(spot: SofaSpot): { x: number; y: number } {
  return { x: spot.x + Math.round(spot.w / 2), y: spot.y };
}
