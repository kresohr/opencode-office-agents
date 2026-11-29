import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, test } from '../fixtures/fixtures';
import { mockControl, officeState } from '../fixtures/harness';
import type { Page } from '@playwright/test';

/**
 * Pixel-level visual verification.
 *
 * DOM assertions alone can stay green while the canvas draws the wrong room,
 * lights the wrong monitor, or drops a seated sprite. Each test below drives a
 * deterministic scenario, captures a real Electron screenshot, and then runs
 * `scripts/verify-scene.mjs` against the canvas pixels.
 *
 * Two screenshots are written per scenario:
 *   test-results/visual/<scenario>.png         full page (human artifact)
 *   test-results/visual/<scenario>.canvas.png  canvas clip (analyzer input)
 *
 * The canvas capture hides the HTML bubbles so the analyzer measures the
 * canvas scene only. Bubbles are still asserted structurally via the DOM.
 */

const OUT = path.join('test-results', 'visual');

test.beforeAll(() => {
  fs.mkdirSync(OUT, { recursive: true });
});

interface AgentState {
  session: string;
  kind: string;
  room: number;
  desk: number | null;
  spot: number | null;
  state: string;
}

interface SceneDebug {
  rooms: number;
  items: number;
  working: number;
  cw?: number;
  ch?: number;
}

async function agentStates(page: Page): Promise<AgentState[]> {
  return page.$$eval('[data-testid="agent-state"]', (els) =>
    els.map((el) => {
      const node = el as HTMLElement;
      return {
        session: node.dataset.sessionId ?? '',
        kind: node.dataset.kind ?? '',
        room: Number(node.dataset.room ?? 0),
        desk: node.dataset.deskId ? Number(node.dataset.deskId) : null,
        spot: node.dataset.spotIndex ? Number(node.dataset.spotIndex) : null,
        state: node.dataset.state ?? '',
      };
    }),
  );
}

async function bubbleSessions(page: Page): Promise<string[]> {
  return page.$$eval('[data-testid="bubble"]', (els) =>
    els.map((el) => (el as HTMLElement).dataset.sessionId ?? ''),
  );
}

async function sceneDebug(page: Page): Promise<SceneDebug> {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="office-canvas"]') as HTMLElement | null;
    return JSON.parse(canvas?.dataset.debug ?? '{}') as SceneDebug;
  });
}

async function setStatus(page: Page, sessionID: string, type: 'busy' | 'idle'): Promise<void> {
  await mockControl(page, '/__control/event', {
    type: 'session.status',
    properties: { sessionID, status: { type } },
  });
}

/** Persist a real child session so a background refetch cannot drop it. */
async function createChild(page: Page, title: string): Promise<string> {
  const state = await officeState(page);
  if (!state.port) throw new Error('mock server port unavailable');
  const res = await fetch(`http://127.0.0.1:${state.port}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, agent: 'fixer', parentID: 'ses_alpha_root' }),
  });
  if (!res.ok) throw new Error(`create session failed: ${res.status}`);
  return ((await res.json()) as { id: string }).id;
}

async function waitForActive(page: Page, count: number): Promise<void> {
  await expect
    .poll(async () => (await agentStates(page)).filter((s) => s.state === 'active').length)
    .toBe(count);
}

async function waitForRooms(page: Page, rooms: number): Promise<void> {
  await expect.poll(async () => (await sceneDebug(page)).rooms).toBe(rooms);
}

/** Bubbles are a 1:1 mirror of the rendered scene markers. */
async function expectBubblesMatchMarkers(page: Page): Promise<void> {
  const markers = (await agentStates(page)).map((s) => s.session).sort();
  const bubbles = (await bubbleSessions(page)).sort();
  expect(bubbles).toEqual(markers);
}

/** Hide the HTML bubble overlay for the canvas-only screenshot. */
async function hideBubbles(page: Page): Promise<void> {
  await page.evaluate(() => {
    let style = document.getElementById('__visual-hide-bubbles');
    if (!style) {
      style = document.createElement('style');
      style.id = '__visual-hide-bubbles';
      style.textContent = '[data-testid="bubble"]{display:none !important;}';
      document.head.appendChild(style);
    }
  });
}

async function showBubbles(page: Page): Promise<void> {
  await page.evaluate(() => document.getElementById('__visual-hide-bubbles')?.remove());
}

/**
 * Capture the scenario, run the sharp analyzer, and assert it exits cleanly.
 * `analyzerScenario` matches the CLI scenario contract in
 * scripts/verify-scene.mjs.
 */
async function captureAndVerify(
  page: Page,
  scenario: string,
  expectedRooms: number,
): Promise<void> {
  // Wait for the canvas to know its size and the scene to settle before the
  // screenshot. Plate/sprite images are local assets; one short beat is enough.
  await expect.poll(async () => (await sceneDebug(page)).cw ?? 0).toBeGreaterThan(0);
  await page.waitForTimeout(700);

  await expectBubblesMatchMarkers(page);
  await waitForRooms(page, expectedRooms);

  await page.screenshot({ path: path.join(OUT, `${scenario}.png`) });

  const canvas = page.getByTestId('office-canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('office canvas has no bounding box');

  const canvasPath = path.join(OUT, `${scenario}.canvas.png`);
  await hideBubbles(page);
  try {
    await page.screenshot({
      path: canvasPath,
      clip: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
  } finally {
    await showBubbles(page);
  }

  const result = spawnSync(
    process.execPath,
    [
      'scripts/verify-scene.mjs',
      canvasPath,
      scenario,
      `--cw=${box.width}`,
      `--ch=${box.height}`,
    ],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
  if (result.stdout) console.log(result.stdout);
  if (result.stderr) console.log(result.stderr);
  expect(
    result.status,
    `pixel verification failed for "${scenario}"\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
  ).toBe(0);
}

test('working: desk 1 is lit with a seated sprite and every sofa is empty', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('office-canvas')).toBeVisible();

  // The fixture seeds an orchestrator + designer. Mark both busy so the scene
  // has no idle agent: desk 1 (root) and desk 2 are working and the sofa crops
  // must stay empty.
  await setStatus(page, 'ses_alpha_root', 'busy');
  await setStatus(page, 'ses_alpha_child', 'busy');
  await waitForActive(page, 2);

  const states = await agentStates(page);
  const root = states.find((s) => s.session === 'ses_alpha_root');
  expect(root?.kind).toBe('desk');
  expect(root?.desk).toBe(1);
  expect(states.every((s) => s.kind === 'desk')).toBe(true);

  await captureAndVerify(page, 'working', 1);
});

test('idle: agents lounge on sofas and desk 1 stays dark', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('agent-state')).toHaveCount(2);
  await expect.poll(async () => (await agentStates(page)).filter((s) => s.state === 'idle').length).toBe(2);

  const states = await agentStates(page);
  expect(states.every((s) => s.kind === 'sofa' && s.room === 0)).toBe(true);
  await expect(page.getByTestId('zoom-controls')).toHaveCount(0);

  await captureAndVerify(page, 'idle', 1);
});

test('ten-working: ten seated agents stay in a single room', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('agent-state')).toHaveCount(2);

  // Seed child + eight new children + root = ten working agents. They are all
  // idle (and therefore capped at five sofa items) until the busy events land.
  const workers: string[] = [];
  for (let i = 0; i < 8; i++) workers.push(await createChild(page, `ten-worker-${i}`));

  for (const id of ['ses_alpha_root', 'ses_alpha_child', ...workers]) {
    await setStatus(page, id, 'busy');
  }
  await waitForActive(page, 10);
  await expect(page.getByTestId('agent-state')).toHaveCount(10);

  expect((await sceneDebug(page)).rooms).toBe(1);
  expect((await sceneDebug(page)).working).toBe(10);
  await expect(page.getByTestId('zoom-controls')).toHaveCount(0);

  await captureAndVerify(page, 'ten-working', 1);
});

test('eleven-working: eleven agents spill into two fitted rooms', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('agent-state')).toHaveCount(2);

  // Root + ten new children = eleven workers; the seeded designer stays idle
  // on a sofa in room 0. Idle-only sessions are sofa-capped until busy lands.
  const workers: string[] = [];
  for (let i = 0; i < 10; i++) workers.push(await createChild(page, `eleven-worker-${i}`));

  for (const id of ['ses_alpha_root', ...workers]) {
    await setStatus(page, id, 'busy');
  }
  await waitForActive(page, 11);
  await expect(page.getByTestId('agent-state')).toHaveCount(12);

  const debug = await sceneDebug(page);
  expect(debug.rooms).toBe(2);
  expect(debug.working).toBe(11);

  const secondRoom = (await agentStates(page)).filter((s) => s.room > 0);
  expect(secondRoom).toHaveLength(1);

  const controls = page.getByTestId('zoom-controls');
  await expect(controls).toBeVisible();
  await expect(controls.getByRole('button')).toHaveCount(3);

  await captureAndVerify(page, 'eleven-working', 2);
});

test('idle-overflow: six idle agents cap at five sofa seats and one room', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('agent-state')).toHaveCount(2);

  // Root + seeded child + four more = six idle sessions (> five seats).
  for (let i = 0; i < 4; i++) await createChild(page, `overflow-idle-${i}`);

  // The extra idle agents do not become scene items.
  await expect(page.getByTestId('agent-state')).toHaveCount(5);
  await expect(page.getByTestId('bubble')).toHaveCount(5);
  await expectBubblesMatchMarkers(page);

  const states = await agentStates(page);
  expect(states.every((s) => s.kind === 'sofa' && s.room === 0 && s.state === 'idle')).toBe(true);
  expect(new Set(states.map((s) => s.spot)).size).toBe(5);
  expect((await sceneDebug(page)).rooms).toBe(1);
  await expect(page.getByTestId('zoom-controls')).toHaveCount(0);

  await captureAndVerify(page, 'idle-overflow', 1);
});
