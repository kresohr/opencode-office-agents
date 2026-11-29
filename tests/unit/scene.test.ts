import { describe, expect, it } from 'vitest';
import { buildScene } from '../../src/lib/scene';
import { DEFAULT_DESKS, OFFICE, ROOM_GAP } from '../../src/data/desks';
import { SOFA_SPOTS } from '../../src/data/sofas';
import type { OpencodeSession } from '../../src/shared/types';

const session = (
  id: string,
  created: number,
  opts: { parentID?: string; agent?: string } = {},
): OpencodeSession => ({
  id,
  title: id,
  agent: opts.agent ?? 'fixer',
  parentID: opts.parentID,
  time: { created, updated: created },
});

const root = session('root', 1, { agent: 'orchestrator' });
const child = session('child', 2, { parentID: 'root' });

describe('buildScene', () => {
  it('sits working agents at desk slots and puts idle agents on sofa spots', () => {
    const scene = buildScene([root, child], null, { root: true });

    expect(scene.workingCount).toBe(1);
    expect(scene.rooms).toBe(1);

    const working = scene.items.find((item) => item.session.id === 'root');
    expect(working?.kind).toBe('desk');
    expect(working?.working).toBe(true);
    expect(working?.deskId).toBe(1);
    expect(working?.x).toBe(DEFAULT_DESKS[0].x);
    expect(working?.y).toBe(DEFAULT_DESKS[0].y);

    const idle = scene.items.find((item) => item.session.id === 'child');
    expect(idle?.kind).toBe('sofa');
    expect(idle?.working).toBe(false);
    expect(idle?.deskId).toBeUndefined();
    expect(idle?.spotIndex).toBe(0);
    // Sofa items are anchored at the spot's top-centre for bubbles and carry
    // a room-local box for drawing / hit-testing.
    expect(idle?.x).toBe(SOFA_SPOTS[0].x + Math.round(SOFA_SPOTS[0].w / 2));
    expect(idle?.y).toBe(SOFA_SPOTS[0].y);
    expect(idle?.box).toEqual({
      x: SOFA_SPOTS[0].x,
      y: SOFA_SPOTS[0].y,
      w: SOFA_SPOTS[0].w,
      h: SOFA_SPOTS[0].h,
    });
  });

  it('never assigns an idle agent to a desk', () => {
    const scene = buildScene([root, child], null, {});
    expect(scene.workingCount).toBe(0);
    for (const item of scene.items) {
      expect(item.kind).toBe('sofa');
      expect(item.deskId).toBeUndefined();
      expect(item.spotIndex).toBeGreaterThanOrEqual(0);
      expect(item.spotIndex).toBeLessThan(SOFA_SPOTS.length);
      expect(item.box).toBeTruthy();
    }
    expect(scene.items.map((item) => item.session.id).sort()).toEqual(['child', 'root']);
  });

  it('adds rooms for more than ten working agents and offsets their desks', () => {
    const sessions = [root];
    const busy: Record<string, boolean> = { root: true };
    for (let i = 0; i < 10; i++) {
      const id = `worker-${i}`;
      sessions.push(session(id, 10 + i, { parentID: 'root' }));
      busy[id] = true;
    }

    const scene = buildScene(sessions, null, busy);
    expect(scene.workingCount).toBe(11);
    expect(scene.rooms).toBe(2);

    const secondRoom = scene.items.filter((item) => item.room === 1);
    expect(secondRoom).toHaveLength(1);
    expect(secondRoom[0].kind).toBe('desk');
    expect(secondRoom[0].deskId).toBe(1);
    expect(secondRoom[0].x).toBe(DEFAULT_DESKS[0].x + OFFICE.width + ROOM_GAP);
  });

  it('caps six idle agents at five sofa seats and keeps a single room', () => {
    const sessions = [root];
    for (let i = 0; i < 5; i++) {
      sessions.push(session(`idle-${i}`, 100 + i, { parentID: 'root' }));
    }
    const scene = buildScene(sessions, null, {});
    expect(scene.workingCount).toBe(0);
    expect(scene.rooms).toBe(1);
    // Six idle agents, but only the five baked-in sofa seats exist; the
    // overflow agent is not a scene item (so it also gets no bubble).
    expect(scene.items).toHaveLength(SOFA_SPOTS.length);
    for (const item of scene.items) {
      expect(item.kind).toBe('sofa');
      expect(item.room).toBe(0);
      expect(item.spotIndex).toBeGreaterThanOrEqual(0);
      expect(item.spotIndex).toBeLessThan(SOFA_SPOTS.length);
      expect(item.deskId).toBeUndefined();
    }
    const spotIndexes = scene.items.map((item) => item.spotIndex);
    expect(new Set(spotIndexes)).toEqual(new Set([0, 1, 2, 3, 4]));
  });

  it('keeps idle agents in room 0 when a second working room opens', () => {
    const sessions = [root];
    const busy: Record<string, boolean> = { root: true };
    // Ten worker children plus the working root = eleven at desks.
    for (let i = 0; i < 10; i++) {
      const id = `worker-${i}`;
      sessions.push(session(id, 10 + i, { parentID: 'root' }));
      busy[id] = true;
    }
    for (let i = 0; i < 3; i++) {
      sessions.push(session(`idle-${i}`, 100 + i, { parentID: 'root' }));
    }

    const scene = buildScene(sessions, null, busy);
    expect(scene.workingCount).toBe(11);
    expect(scene.rooms).toBe(2);

    const idleItems = scene.items.filter((item) => !item.working);
    expect(idleItems).toHaveLength(3);
    for (const item of idleItems) {
      expect(item.kind).toBe('sofa');
      expect(item.room).toBe(0);
      expect(item.spotIndex).toBeLessThan(SOFA_SPOTS.length);
      // No room offset: idle bubbles/boxes stay in the first room.
      expect(item.x).toBe(
        SOFA_SPOTS[item.spotIndex!].x + Math.round(SOFA_SPOTS[item.spotIndex!].w / 2),
      );
    }
  });

  it('does not open a second room for exactly ten working agents', () => {
    const sessions = [root];
    const busy: Record<string, boolean> = { root: true };
    for (let i = 0; i < 9; i++) {
      const id = `worker-${i}`;
      sessions.push(session(id, 10 + i, { parentID: 'root' }));
      busy[id] = true;
    }
    const scene = buildScene(sessions, null, busy);
    expect(scene.workingCount).toBe(10);
    expect(scene.rooms).toBe(1);
    expect(scene.items.every((item) => item.room === 0)).toBe(true);
  });

  it('sorts items back-to-front by y', () => {
    const scene = buildScene([root, child], null, { root: true });
    for (let i = 1; i < scene.items.length; i++) {
      expect(scene.items[i].y).toBeGreaterThanOrEqual(scene.items[i - 1].y);
    }
  });
});

/**
 * Working count -> room count is a pure ceiling over DESKS_PER_ROOM (ten).
 * These are the precise boundaries the pixel/e2e suites depend on.
 */
describe('buildScene room thresholds', () => {
  function sceneForWorkingCount(count: number) {
    const sessions = [root];
    const busy: Record<string, boolean> = { root: true };
    for (let i = 1; i < count; i++) {
      const id = `worker-${i}`;
      sessions.push(session(id, 10 + i, { parentID: 'root' }));
      busy[id] = true;
    }
    return buildScene(sessions, null, busy);
  }

  it.each([
    [1, 1],
    [9, 1],
    [10, 1],
    [11, 2],
    [19, 2],
    [20, 2],
    [21, 3],
  ])('%i working agents -> %i room(s)', (count, rooms) => {
    const scene = sceneForWorkingCount(count);
    expect(scene.workingCount).toBe(count);
    expect(scene.rooms).toBe(rooms);
  });

  it('recomputes the room count when the busy set shrinks (collapse)', () => {
    const sessions = [root];
    const busy: Record<string, boolean> = { root: true };
    for (let i = 0; i < 10; i++) {
      const id = `worker-${i}`;
      sessions.push(session(id, 10 + i, { parentID: 'root' }));
      busy[id] = true;
    }

    expect(buildScene(sessions, null, busy).rooms).toBe(2);

    // Same sessions, fewer busy flags: the scene is derived, so it collapses
    // back to a single room with no stale room offset left behind.
    const drained = buildScene(sessions, null, { root: true });
    expect(drained.workingCount).toBe(1);
    expect(drained.rooms).toBe(1);
    const rootItem = drained.items.find((item) => item.session.id === 'root');
    expect(rootItem?.room).toBe(0);
    expect(rootItem?.x).toBe(DEFAULT_DESKS[0].x);
    expect(drained.items.every((item) => item.room === 0)).toBe(true);
  });

  it('drops idle overflow past the five sofa seats (no sixth item)', () => {
    const sessions = [root];
    for (let i = 0; i < 5; i++) {
      sessions.push(session(`idle-${i}`, 100 + i, { parentID: 'root' }));
    }
    const scene = buildScene(sessions, null, {});
    expect(scene.workingCount).toBe(0);
    expect(scene.rooms).toBe(1);
    expect(scene.items).toHaveLength(SOFA_SPOTS.length);

    // Idle order is tree order (root first, then created-ascending), so the
    // newest idle session is the one left out — not an arbitrary victim.
    const ids = new Set(scene.items.map((item) => item.session.id));
    expect(ids.has('idle-4')).toBe(false);
    expect(ids.has('idle-3')).toBe(true);
    expect(ids.has('root')).toBe(true);
    // Note: buildScene does not expose an overflow count today. The cap is
    // observable only as "the extra session is not a scene item"; no overflow
    // contract is asserted here (see the task report).
  });
});
