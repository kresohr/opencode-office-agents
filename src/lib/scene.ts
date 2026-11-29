import { DEFAULT_DESKS, OFFICE, ROOM_GAP } from '../data/desks';
import { SOFA_SPOTS } from '../data/sofas';
import type { OpencodeSession } from './office';
import { normalizeWorkspacePath, sessionInWorkspace } from './format';

export const DESKS_PER_ROOM = DEFAULT_DESKS.length;

/** Rectangle in base-room (office plate) pixel space. */
export interface SceneBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneItem {
  session: OpencodeSession;
  working: boolean;
  /** `desk` = seated at a desk; `sofa` = lounging in a baked-in sofa spot. */
  kind: 'desk' | 'sofa';
  room: number;
  deskId?: number;
  spotIndex?: number;
  /**
   * Bubble anchor in scene space (room offset applied). For desks this is the
   * seat base; for sofas it is the top-centre of the sofa crop.
   */
  x: number;
  y: number;
  /** Draw/hit rectangle in room-local plate space (sofa only). */
  box?: SceneBox;
}

export interface Scene {
  items: SceneItem[];
  rooms: number;
  workingCount: number;
  /**
   * Idle agents that could not fit the five sofa seats. They are intentionally
   * left out of the scene (no sprite, no bubble) but surfaced so the HUD can
   * show a "N waiting" badge instead of dropping them silently.
   */
  idleHidden: number;
}

export type BusySessions = Record<string, boolean>;

function liveTree(sessions: OpencodeSession[], workspace?: string | null): OpencodeSession[] {
  const ws = normalizeWorkspacePath(workspace);
  const live = sessions.filter(
    (s) => !s.time?.archived && (!ws || sessionInWorkspace(s, ws)),
  );
  const roots = live.filter((s) => !s.parentID);
  const orchestrators = roots
    .filter((s) => s.agent === 'orchestrator')
    .sort((a, b) => (b.time.created ?? 0) - (a.time.created ?? 0));
  const root =
    orchestrators[0] ??
    [...roots].sort((a, b) => (b.time.created ?? 0) - (a.time.created ?? 0))[0];
  if (!root) return [];

  const tree = new Set<string>([root.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of live) {
      if (s.parentID && tree.has(s.parentID) && !tree.has(s.id)) {
        tree.add(s.id);
        changed = true;
      }
    }
  }

  return [
    root,
    ...live
      .filter((s) => s.id !== root.id && tree.has(s.id))
      .sort((a, b) => (a.time.created ?? 0) - (b.time.created ?? 0)),
  ];
}

/**
 * Map the live agent tree into a physical scene.
 *
 * Working agents occupy desk slots across however many rooms are needed. Idle
 * agents never block a desk: they lounge in the baked-in sofa spots, so their
 * desk keeps a powered-off monitor and no standing sprite is ever drawn.
 */
export function buildScene(
  sessions: OpencodeSession[],
  workspace: string | null | undefined,
  busySessions: BusySessions,
): Scene {
  const tree = liveTree(sessions, workspace);
  if (tree.length === 0) return { items: [], rooms: 1, workingCount: 0, idleHidden: 0 };

  const working = tree
    .filter((s) => Boolean(busySessions[s.id]))
    .sort((a, b) => {
      if (!a.parentID && b.parentID) return -1;
      if (a.parentID && !b.parentID) return 1;
      return (a.time.created ?? 0) - (b.time.created ?? 0);
    });
  const idle = tree.filter((s) => !busySessions[s.id]);

  // Only working agents add rooms: one room per ten desks, and a second room
  // appears only once the first ten desks are full. Idle agents never open a
  // room of their own; extra idle sessions past the five sofa seats are simply
  // left out of the scene (and therefore have no bubble) rather than being
  // placed in an empty overflow room.
  const rooms = Math.max(1, Math.ceil(working.length / DESKS_PER_ROOM));

  const items: SceneItem[] = [];

  working.forEach((session, index) => {
    const room = Math.floor(index / DESKS_PER_ROOM);
    const slot = index % DESKS_PER_ROOM;
    const desk = DEFAULT_DESKS[slot];
    items.push({
      session,
      working: true,
      kind: 'desk',
      room,
      deskId: desk.id,
      x: desk.x + room * (OFFICE.width + ROOM_GAP),
      y: desk.y,
    });
  });

  // Idle agents always lounge in room 0, capped to the baked-in sofa seats.
  idle.slice(0, SOFA_SPOTS.length).forEach((session, spotIndex) => {
    const spot = SOFA_SPOTS[spotIndex];
    const topCenterX = spot.x + Math.round(spot.w / 2);
    items.push({
      session,
      working: false,
      kind: 'sofa',
      room: 0,
      spotIndex,
      x: topCenterX,
      y: spot.y,
      box: { x: spot.x, y: spot.y, w: spot.w, h: spot.h },
    });
  });

  items.sort((a, b) => a.y - b.y);
  const idleHidden = Math.max(0, idle.length - SOFA_SPOTS.length);
  return { items, rooms, workingCount: working.length, idleHidden };
}

/** True when the desk slot has a working agent in that room. */
export function deskIsWorking(
  scene: Scene,
  deskId: number,
  room: number,
): boolean {
  return scene.items.some(
    (item) => item.kind === 'desk' && item.deskId === deskId && item.room === room,
  );
}
