import { parseFrame } from '../lib/animation';
import chairsData from './chairs.json';
import { DEFAULT_DESKS } from './desks';

/**
 * Character animation metadata.
 *
 * The seated frames were verified visually against the character sheet
 * (`.preview/characters-grid.jpg`) and enlarged per-sprite crops. Some of the
 * labels suggested by the art sheet are misleading (for example `char-r2-06` is
 * a standing ninja, while `char-r2-08` is the seated one), so the sets below
 * are what the pixels actually show.
 *
 * Frame flags (parsed by `src/lib/animation.ts`):
 *   `#flip` – draw mirrored horizontally (used when the desk's monitor is on the
 *             opposite side from the sprite's native pose).
 *   `#alt`  – procedural secondary pose: a 1–2 px lean/compress applied at draw
 *             time. Used where an archetype only has one sprite that faces the
 *             right way; this gives the ~5 s frame change something to show
 *             without introducing a 180° turn.
 */

export interface CharacterAnimation {
  idle: string;
  seated: string[];
  intervalMs: number;
}

export type Facing = 'left' | 'right';

export const ROSTER = Array.from({ length: 10 }, (_, i) => `char-r0-${String(i).padStart(2, '0')}`);

/**
 * Roster entry -> seated frame set.
 *
 * Roster mapping is fixed by desk id (desk 1 -> r0-00 ... desk 10 -> r0-09).
 * The `#flip` flags below are only a serialised hint; the renderer derives the
 * effective orientation from `flipForDesk()` so a stale flag can never turn a
 * character away from its monitor. Desk 2/3 mummies are the only frames whose
 * native pose points at the opposite side to their monitor.
 */
export const CHARACTER_ANIMATIONS: Record<string, CharacterAnimation> = {
  // Desk 1: back-view "typing at the PC" pose (we see the mummy's back + chair,
  // body turned toward the monitor).
  'char-r0-00': { idle: 'char-r0-00', seated: ['char-r1-00', 'char-r1-00#alt'], intervalMs: 5600 },
  'char-r0-01': { idle: 'char-r0-01', seated: ['char-r2-00#flip', 'char-r2-00#flip#alt'], intervalMs: 6100 },
  'char-r0-02': { idle: 'char-r0-02', seated: ['char-r3-00#flip', 'char-r3-00#flip#alt'], intervalMs: 5200 },
  'char-r0-03': { idle: 'char-r0-03', seated: ['char-r2-00', 'char-r2-00#alt'], intervalMs: 5800 },
  'char-r0-04': { idle: 'char-r0-04', seated: ['char-r2-02', 'char-r2-03'], intervalMs: 5400 },
  'char-r0-05': { idle: 'char-r0-05', seated: ['char-r1-05', 'char-r1-06'], intervalMs: 5900 },
  'char-r0-06': { idle: 'char-r0-06', seated: ['char-r1-06', 'char-r1-05'], intervalMs: 5300 },
  'char-r0-07': { idle: 'char-r0-07', seated: ['char-r2-08', 'char-r2-08#alt'], intervalMs: 5700 },
  'char-r0-08': { idle: 'char-r0-08', seated: ['char-r2-08#alt', 'char-r2-08'], intervalMs: 6200 },
  'char-r0-09': { idle: 'char-r0-09', seated: ['char-r2-09', 'char-r2-09#alt'], intervalMs: 5500 },
};

/**
 * Seated sprites are bottom-centre anchored at the seat, so the chair base sits
 * exactly on the desk's floor point. No extra vertical bias is applied; the
 * sprite height (DESK_SCALE * SPRITE_BOOST) is what lifts the head above the
 * monitor.
 */
export const SEAT_OFFSET_Y = 0;

export function rosterForDesk(deskId: number): string {
  return ROSTER[(deskId - 1) % ROSTER.length];
}

interface ChairGeometry {
  id: number;
  monitor: { x: number; y: number; w: number; h: number };
}

/**
 * Native facing of each seated sprite, verified by reading the atlas sprites
 * directly (`public/sprites/*.png`). The chair backrest sits behind the body,
 * so a left-facing pose has its backrest on the RIGHT and its face to the left.
 *
 *   r3-00 mummy      → right      r2-02 cyborg → left
 *   r2-00 mummy      → right      r2-03 cyborg → left
 *   r1-05 Jason      → right      r2-08 ninja  → left
 *   r1-06 Jason      → right      r2-09 fiery  → left
 *
 * `flipForDesk` mirrors each frame per desk so the body always turns toward its
 * monitor, regardless of the sprite's native orientation.
 */
export const SEAT_NATIVE_FACING: Record<string, Facing> = {
  'char-r1-00': 'right',
  'char-r3-00': 'right',
  'char-r2-00': 'right',
  'char-r2-02': 'left',
  'char-r2-03': 'left',
  'char-r1-05': 'right',
  'char-r1-06': 'right',
  'char-r2-08': 'left',
  'char-r2-09': 'left',
};

/**
 * Which way the monitor sits from a desk's seat anchor. Derived from the
 * calibrated monitor/chairs boxes (`src/data/chairs.json`) against the desk
 * anchors in `DEFAULT_DESKS`: desks 3 and 4 have their monitor to the right,
 * every other desk has it to the left.
 */
export function seatFacingFor(deskId: number): Facing {
  const desk = DEFAULT_DESKS.find((entry) => entry.id === deskId);
  const chair = (chairsData as ChairGeometry[]).find((entry) => entry.id === deskId);
  if (!desk || !chair) return 'left';
  const monitorCenterX = chair.monitor.x + chair.monitor.w / 2;
  return monitorCenterX < desk.x ? 'left' : 'right';
}

/**
 * True when a seated frame must be mirrored so the character faces the desk's
 * monitor. Works per frame, so an animation can mix natively left- and
 * right-facing sprites without ever turning its back on the desk.
 */
export function flipForDesk(frame: string, deskId: number): boolean {
  const { name } = parseFrame(frame);
  const native = SEAT_NATIVE_FACING[name] ?? 'left';
  return native !== seatFacingFor(deskId);
}

/** Direction the body actually points after the flip is applied. */
export function facingForFrameAtDesk(frame: string, deskId: number): Facing {
  const { name } = parseFrame(frame);
  const native = SEAT_NATIVE_FACING[name] ?? 'left';
  return flipForDesk(frame, deskId)
    ? native === 'left'
      ? 'right'
      : 'left'
    : native;
}
