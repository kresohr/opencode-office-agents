import { expect, test } from '../fixtures/fixtures';
import {
  ROBOT_FRAME_PATTERN,
  agentMarkers,
  createChild,
  sceneDebug,
  setSessionStatus,
} from '../fixtures/scene';
import type { Page } from '@playwright/test';

/** The canvas debug contract only describes robots, work and canvas geometry. */
async function expectRobotRoomOnly(page: Page): Promise<void> {
  expect(Object.keys(await sceneDebug(page)).sort()).toEqual([
    'ch',
    'cw',
    'robots',
    'scale',
    'working',
  ]);
}

test('idle robot room exposes four stands, one orchestrator marker and one bubble', async ({
  office,
}) => {
  const { page } = office;
  await expect(page.getByTestId('office-canvas')).toBeVisible();

  await expect.poll(async () => (await sceneDebug(page)).robots).toBe(4);
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(0);
  await expect.poll(async () => (await agentMarkers(page)).length).toBe(1);

  const markers = await agentMarkers(page);
  expect(markers[0]).toMatchObject({
    sessionId: 'ses_alpha_root',
    kind: 'orchestrator',
    state: 'idle',
  });

  await expect(page.getByTestId('bubble')).toHaveCount(1);
  await expect(page.getByTestId('bubble')).toHaveAttribute('data-session-id', 'ses_alpha_root');
  await expectRobotRoomOnly(page);
});

test('one busy child adds one robot marker but no extra bubble', async ({ office }) => {
  const { page } = office;

  await setSessionStatus(page, 'ses_alpha_child', 'busy');
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(1);
  await expect.poll(async () => (await sceneDebug(page)).robots).toBe(4);
  await expect.poll(async () => (await agentMarkers(page)).length).toBe(2);

  await expect(page.getByTestId('bubble')).toHaveCount(1);

  await expect
    .poll(async () => {
      const marker = (await agentMarkers(page)).find(
        (candidate) => candidate.sessionId === 'ses_alpha_child',
      );
      return marker ? { kind: marker.kind, state: marker.state } : null;
    })
    .toEqual({ kind: 'robot', state: 'active' });
  await expect
    .poll(async () => {
      const marker = (await agentMarkers(page)).find(
        (candidate) => candidate.sessionId === 'ses_alpha_child',
      );
      return marker?.frame ?? '';
    })
    .toMatch(ROBOT_FRAME_PATTERN);
  const child = (await agentMarkers(page)).find(
    (marker) => marker.sessionId === 'ses_alpha_child',
  );
  expect(child?.role).toBeTruthy();

  await expectRobotRoomOnly(page);
});

test('six busy descendants fill every robot stand without extra bubbles', async ({ office }) => {
  const { page } = office;

  // The seeded designer plus five persisted children: six busy descendants
  // occupy all six robot stands (the last two stands appear on demand).
  const workers = ['ses_alpha_child'];
  for (let i = 0; i < 5; i++) workers.push(await createChild(page, `stand-worker-${i}`));
  for (const id of workers) await setSessionStatus(page, id, 'busy');

  await expect.poll(async () => (await sceneDebug(page)).working).toBe(6);
  await expect.poll(async () => (await sceneDebug(page)).robots).toBe(6);
  await expect.poll(async () => (await agentMarkers(page)).length).toBe(7);
  await expect(page.getByTestId('bubble')).toHaveCount(1);

  await expect
    .poll(
      async () => {
        const robots = (await agentMarkers(page)).filter((marker) => marker.kind === 'robot');
        return (
          robots.length === 6 &&
          robots.every(
            (marker) =>
              marker.state === 'active' &&
              ROBOT_FRAME_PATTERN.test(marker.frame) &&
              marker.role.length > 0,
          )
        );
      },
      { timeout: 15_000 },
    )
    .toBe(true);

  const markers = await agentMarkers(page);
  const robots = markers.filter((marker) => marker.kind === 'robot');
  expect(robots).toHaveLength(6);
  for (const robot of robots) {
    expect(robot.kind).toBe('robot');
    expect(robot.state).toBe('active');
    expect(robot.frame).toMatch(ROBOT_FRAME_PATTERN);
    expect(robot.role).not.toBe('');
  }
  expect(markers.filter((marker) => marker.kind === 'orchestrator')).toHaveLength(1);

  await expectRobotRoomOnly(page);
});
