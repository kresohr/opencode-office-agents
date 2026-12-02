import { describe, expect, it } from 'vitest';
import { buildScene, sceneSessionIds } from '../../src/lib/scene';
import { ORCHESTRATOR_SPOTS, ROBOT_SLOTS, orchestratorVariantFor } from '../../src/data/room';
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
  it('always shows four stationary robots in the fixed floor slots', () => {
    const scene = buildScene([], null, {});
    expect(scene.orchestrator).toBeNull();
    expect(scene.workingCount).toBe(0);
    expect(scene.robots).toHaveLength(4);
    scene.robots.forEach((robot, index) => {
      expect(robot.id).toBe(`robot-${index + 1}`);
      expect(robot.slot).toBe(index);
      expect(robot.x).toBe(ROBOT_SLOTS[index].x);
      expect(robot.y).toBe(ROBOT_SLOTS[index].y);
      expect(robot.session).toBeUndefined();
      expect(robot.working).toBe(false);
    });
  });

  it('turns the root session into the male/female orchestrator on a sofa', () => {
    const scene = buildScene([root, child], null, {});
    const variant = orchestratorVariantFor(root.id);
    expect(scene.orchestrator?.session.id).toBe('root');
    expect(scene.orchestrator?.variant).toBe(variant);
    expect(scene.orchestrator?.x).toBe(ORCHESTRATOR_SPOTS[variant].x);
    expect(scene.orchestrator?.y).toBe(ORCHESTRATOR_SPOTS[variant].y);
    expect(scene.robots.every((robot) => !robot.working)).toBe(true);
  });

  it('assigns a busy child to a robot stand and exposes its role', () => {
    const scene = buildScene([root, child], null, { child: true });
    expect(scene.workingCount).toBe(1);
    const worker = scene.robots[0];
    expect(worker.id).toBe('robot-1');
    expect(worker.session?.id).toBe('child');
    expect(worker.role).toBe('fixer');
    expect(worker.working).toBe(true);
    expect(scene.robots.slice(1).every((robot) => !robot.working)).toBe(true);
  });

  it('ignores idle children (no name, robot keeps idling)', () => {
    const scene = buildScene([root, child], null, {});
    expect(scene.robots.every((robot) => !robot.working && !robot.session)).toBe(true);
    expect(scene.workingCount).toBe(0);
  });

  it('shows extra stands for >4 busy children and removes them when idle', () => {
    const sessions = [root];
    const busy: Record<string, boolean> = {};
    for (let i = 1; i <= 7; i++) {
      const id = `worker-${i}`;
      sessions.push(session(id, 10 + i, { parentID: 'root', agent: i % 2 ? 'designer' : 'fixer' }));
      busy[id] = true;
    }

    const six = buildScene(sessions, null, { ...busy, 'worker-7': false });
    expect(six.workingCount).toBe(6);
    expect(six.robots).toHaveLength(6);
    expect(six.robots.map((robot) => robot.session?.id)).toEqual([
      'worker-1',
      'worker-2',
      'worker-3',
      'worker-4',
      'worker-5',
      'worker-6',
    ]);

    // A seventh busy session is capped at the six available stands.
    const seven = buildScene(sessions, null, busy);
    expect(seven.workingCount).toBe(6);
    expect(seven.robots).toHaveLength(6);
    expect(seven.robots.some((robot) => robot.session?.id === 'worker-7')).toBe(false);

    // Dropping back to one busy session removes the two extra stands.
    const drained = buildScene(sessions, null, { 'worker-1': true });
    expect(drained.robots).toHaveLength(4);
    expect(drained.robots.map((robot) => robot.session?.id)).toEqual([
      'worker-1',
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('roots the tree at the selected session instead of the newest root', () => {
    const rootA = session('root-a', 100, { agent: 'orchestrator' });
    const rootB = session('root-b', 200, { agent: 'orchestrator' });
    const childB = session('child-b', 210, { parentID: 'root-b' });
    const scene = buildScene([rootA, rootB, childB], null, { 'child-b': true }, 'child-b');
    expect(scene.orchestrator?.session.id).toBe('root-b');
    expect(scene.robots[0].session?.id).toBe('child-b');
  });

  it('prefers the orchestrator root over a newer non-orchestrator root', () => {
    const newer = session('newer', 500, { agent: 'build' });
    const scene = buildScene([root, newer], null, {});
    expect(scene.orchestrator?.session.id).toBe('root');
  });

  it('exposes every on-screen session for message prefetch', () => {
    const scene = buildScene([root, child], null, { child: true });
    expect(sceneSessionIds(scene).sort()).toEqual(['child', 'root']);
    const idle = buildScene([root, child], null, {});
    expect(sceneSessionIds(idle)).toEqual(['root']);
  });

  it('is deterministic for the same session id', () => {
    const a = buildScene([root, child], null, { child: true });
    const b = buildScene([root, child], null, { child: true });
    expect(a.orchestrator?.variant).toBe(b.orchestrator?.variant);
    expect(a.robots.map((robot) => [robot.id, robot.x, robot.y])).toEqual(
      b.robots.map((robot) => [robot.id, robot.x, robot.y]),
    );
  });
});
