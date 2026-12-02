import type { OpencodeSession } from './office';
import { normalizeWorkspacePath, sessionInWorkspace } from './format';
import {
  BASE_ROBOT_SLOTS,
  ORCHESTRATOR_SPOTS,
  ROBOT_SLOTS,
  orchestratorVariantFor,
  type OrchestratorVariant,
} from '../data/room';

export type BusySessions = Record<string, boolean>;

/** The orchestrator is one of the two humans baked into the room plate. */
export interface OrchestratorItem {
  session: OpencodeSession;
  variant: OrchestratorVariant;
  /** Bubble anchor above the chosen human's head, in plate space. */
  x: number;
  y: number;
}

/** One of the four stationary robot stands. */
export interface RobotItem {
  id: string;
  /** 0-based stand index. */
  slot: number;
  session?: OpencodeSession;
  role: string;
  working: boolean;
  /** Fixed stand position in plate space. */
  x: number;
  y: number;
}

export interface Scene {
  orchestrator: OrchestratorItem | null;
  robots: RobotItem[];
  workingCount: number;
}

/**
 * The live tree for the active workspace: the selected root (or the newest
 * orchestrator root) plus every live descendant.
 */
function liveTree(
  sessions: OpencodeSession[],
  workspace?: string | null,
  activeSessionId?: string | null,
): OpencodeSession[] {
  const ws = normalizeWorkspacePath(workspace);
  const live = sessions.filter(
    (session) => !session.time?.archived && (!ws || sessionInWorkspace(session, ws)),
  );
  const roots = live.filter((session) => !session.parentID);

  let root: OpencodeSession | undefined;
  if (activeSessionId) {
    let current = live.find((session) => session.id === activeSessionId);
    while (current?.parentID) {
      current = live.find((session) => session.id === current!.parentID);
    }
    if (current && !current.parentID) root = current;
  }
  if (!root) {
    const orchestrators = roots
      .filter((session) => session.agent === 'orchestrator')
      .toSorted((a, b) => (b.time.created ?? 0) - (a.time.created ?? 0));
    root =
      orchestrators[0] ??
      roots.toSorted((a, b) => (b.time.created ?? 0) - (a.time.created ?? 0))[0];
  }
  if (!root) return [];

  const tree = new Set<string>([root.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const session of live) {
      if (session.parentID && tree.has(session.parentID) && !tree.has(session.id)) {
        tree.add(session.id);
        changed = true;
      }
    }
  }

  return [
    root,
    ...live
      .filter((session) => session.id !== root.id && tree.has(session.id))
      .toSorted((a, b) => (a.time.created ?? 0) - (b.time.created ?? 0)),
  ];
}

function idleRobots(): RobotItem[] {
  return ROBOT_SLOTS.slice(0, BASE_ROBOT_SLOTS).map((slot, index) => ({
    id: `robot-${index + 1}`,
    slot: index,
    role: 'robot',
    working: false,
    x: slot.x,
    y: slot.y,
  }));
}

/**
 * Build the single-room scene:
 * - the root session becomes the orchestrator (male or female human on a sofa),
 * - four stationary robots always stand in the middle of the room,
 * - up to six busy subagent sessions take over the stands (name above the
 *   robot, click opens that terminal); idle stands keep animating without a
 *   name.
 */
export function buildScene(
  sessions: OpencodeSession[],
  workspace: string | null | undefined,
  busySessions: BusySessions,
  activeSessionId?: string | null,
): Scene {
  const tree = liveTree(sessions, workspace, activeSessionId);
  if (tree.length === 0) {
    return { orchestrator: null, robots: idleRobots(), workingCount: 0 };
  }

  const root = tree[0];
  const variant = orchestratorVariantFor(root.id);
  const spot = ORCHESTRATOR_SPOTS[variant];
  const orchestrator: OrchestratorItem = {
    session: root,
    variant,
    x: spot.x,
    y: spot.y,
  };

  const busy = tree
    .slice(1)
    .filter((session) => Boolean(busySessions[session.id]))
    .slice(0, ROBOT_SLOTS.length);

  const robots: RobotItem[] = ROBOT_SLOTS.map((slot, index) => {
    const session = busy[index];
    return {
      id: `robot-${index + 1}`,
      slot: index,
      session,
      role: session?.agent || 'agent',
      working: Boolean(session),
      x: slot.x,
      y: slot.y,
    };
  }).filter((robot, index) => index < BASE_ROBOT_SLOTS || Boolean(robot.session));

  return { orchestrator, robots, workingCount: busy.length };
}

/** Every session currently represented on screen (for message prefetch). */
export function sceneSessionIds(scene: Scene): string[] {
  const ids: string[] = [];
  if (scene.orchestrator) ids.push(scene.orchestrator.session.id);
  for (const robot of scene.robots) {
    if (robot.session) ids.push(robot.session.id);
  }
  return ids;
}
