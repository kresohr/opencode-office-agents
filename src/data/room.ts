/**
 * Single-room layout for the stationary robot office.
 *
 * The room art is a 2752x1536 isometric plate. The two humans baked into the
 * sofas are the orchestrator avatars (male/female); stationary robots stand on
 * the central checker floor and animate while idle or working.
 */

export const ROOM = {
  src: 'assets/office-room.webp',
  width: 2752,
  height: 1536,
} as const;

/** Rendered robot height roughly matches the seated humans on the sofas. */
export const ROBOT_TARGET_HEIGHT = 235;

export type OrchestratorVariant = 'male' | 'female';

/**
 * Bubble anchors above each baked-in orchestrator head. The orchestrator is not
 * a sprite; it is one of the two humans already in the room plate.
 */
export const ORCHESTRATOR_SPOTS: Record<OrchestratorVariant, { x: number; y: number }> = {
  male: { x: 1810, y: 800 },
  female: { x: 1160, y: 1085 },
};

export interface Point {
  x: number;
  y: number;
}

/**
 * Fixed robot stands. The first four are always visible; the last two appear
 * only while extra sessions are working.
 */
export const ROBOT_SLOTS: ReadonlyArray<Point> = [
  { x: 1500, y: 600 },
  { x: 1850, y: 600 },
  { x: 1250, y: 900 },
  { x: 1600, y: 900 },
  { x: 2200, y: 600 },
  { x: 900, y: 1250 },
];

/** Stands that are always present, even when no session is active. */
export const BASE_ROBOT_SLOTS = 4;

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable numeric seed derived from a session/robot id. */
export function seedFromString(value: string): number {
  return hashString(value) || 1;
}

/** Stable male/female choice for the orchestrator of a given root session. */
export function orchestratorVariantFor(seed: string): OrchestratorVariant {
  return hashString(seed) % 2 === 0 ? 'male' : 'female';
}
