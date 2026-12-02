import type { Page } from '@playwright/test';
import { ROBOT_SLOTS, ROBOT_TARGET_HEIGHT, ROOM } from '../../../src/data/room';
import { mockControl, officeState } from './harness';

export interface SceneDebug {
  robots: number;
  working: number;
  scale: number;
  cw: number;
  ch: number;
}

export interface AgentMarker {
  sessionId: string;
  kind: string;
  state: string;
  frame: string;
  role: string;
  facing: string;
}

export interface CoverTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Cover scale from plate pixels to canvas CSS pixels. */
  scale: number;
  ox: number;
  oy: number;
}

export const ROBOT_FRAME_PATTERN = /^robot-00[1-8]$/;

/** Read the JSON debug snapshot published by the room canvas. */
export async function sceneDebug(page: Page): Promise<Partial<SceneDebug>> {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="office-canvas"]') as HTMLElement | null;
    return JSON.parse(canvas?.dataset.debug ?? '{}') as Partial<SceneDebug>;
  });
}

/** Session markers rendered for the orchestrator and busy robots only. */
export async function agentMarkers(page: Page): Promise<AgentMarker[]> {
  return page.$$eval('[data-testid="agent-state"]', (els) =>
    els.map((el) => {
      const node = el as HTMLElement;
      return {
        sessionId: node.dataset.sessionId ?? '',
        kind: node.dataset.kind ?? '',
        state: node.dataset.state ?? '',
        frame: node.dataset.frame ?? '',
        role: node.dataset.role ?? '',
        facing: node.dataset.facing ?? '',
      };
    }),
  );
}

/** The sole HTML bubble belongs to the root orchestrator session. */
export async function bubbleSessionIds(page: Page): Promise<string[]> {
  return page.$$eval('[data-testid="bubble"]', (els) =>
    els.map((el) => (el as HTMLElement).dataset.sessionId ?? ''),
  );
}

/** Emit a `session.status` event through the mock server's SSE control. */
export async function setSessionStatus(
  page: Page,
  sessionID: string,
  type: 'busy' | 'idle',
): Promise<void> {
  await mockControl(page, '/__control/event', {
    type: 'session.status',
    properties: { sessionID, status: { type } },
  });
}

/**
 * Create a real session through the mock server's POST /session endpoint.
 * Persisting it means a background refetch cannot silently drop the robot
 * mid-test the way a raw `session.created` event would.
 */
export async function createChild(
  page: Page,
  title: string,
  opts: { agent?: string; parentID?: string } = {},
): Promise<string> {
  const state = await officeState(page);
  if (!state.port) throw new Error('mock server port unavailable');
  const res = await fetch(`http://127.0.0.1:${state.port}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title,
      agent: opts.agent ?? 'fixer',
      parentID: opts.parentID ?? 'ses_alpha_root',
    }),
  });
  if (!res.ok) throw new Error(`create session failed: ${res.status}`);
  return ((await res.json()) as { id: string }).id;
}

/** Same cover-scale transform used by the canvas layout. */
export async function coverTransform(page: Page): Promise<CoverTransform> {
  const box = await page.getByTestId('office-canvas').boundingBox();
  if (!box) throw new Error('office canvas is not visible');
  const scale = Math.max(box.width / ROOM.width, box.height / ROOM.height);
  return {
    ...box,
    scale,
    ox: (box.width - ROOM.width * scale) / 2,
    oy: (box.height - ROOM.height * scale) / 2,
  };
}

/**
 * Screen point at the centre of a robot sprite's body. Robot sprites are feet
 * anchored, so aiming half the rendered height above the stand hits the torso
 * rather than the feet.
 */
export async function robotBodyPoint(
  page: Page,
  slot: number,
): Promise<{ x: number; y: number }> {
  const stand = ROBOT_SLOTS[slot];
  if (!stand) throw new Error(`unknown robot slot ${slot}`);
  const view = await coverTransform(page);
  const bodyOffset = ROBOT_TARGET_HEIGHT / 2;
  return {
    x: view.x + view.ox + stand.x * view.scale,
    y: view.y + view.oy + (stand.y - bodyOffset) * view.scale,
  };
}
