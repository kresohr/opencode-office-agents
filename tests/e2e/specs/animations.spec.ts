import { expect, test } from '../fixtures/fixtures';
import {
  ROBOT_FRAME_PATTERN,
  agentMarkers,
  sceneDebug,
  setSessionStatus,
} from '../fixtures/scene';

/** The four base robots always stand in the room and idle without markers. */
test('idle room keeps four base robots and no robot session markers', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('office-canvas')).toBeVisible();

  await expect.poll(async () => (await sceneDebug(page)).robots).toBe(4);
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(0);

  const markers = await agentMarkers(page);
  expect(markers).toHaveLength(1);
  expect(markers[0]).toMatchObject({
    sessionId: 'ses_alpha_root',
    kind: 'orchestrator',
    state: 'idle',
  });

  await expect(page.getByTestId('bubble')).toHaveAttribute('data-working', 'false');
});

/**
 * Idle robots have no session marker, so their frame animation is not exposed
 * through the DOM. Once a child is busy its marker carries the drawn frame.
 */
test('a busy child robot cycles through working frames', async ({ office }) => {
  const { page } = office;
  await setSessionStatus(page, 'ses_alpha_child', 'busy');
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(1);

  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        const marker = (await agentMarkers(page)).find(
          (candidate) => candidate.sessionId === 'ses_alpha_child',
        );
        const frame = marker?.frame ?? '';
        if (frame) {
          expect(frame).toMatch(ROBOT_FRAME_PATTERN);
          seen.add(frame);
        }
        return seen.size;
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(2);
});

test('returning to idle removes the robot marker and keeps the base robots', async ({ office }) => {
  const { page } = office;

  await setSessionStatus(page, 'ses_alpha_child', 'busy');
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(1);
  await expect
    .poll(async () =>
      (await agentMarkers(page)).some(
        (marker) => marker.sessionId === 'ses_alpha_child' && marker.kind === 'robot',
      ),
    )
    .toBe(true);

  await setSessionStatus(page, 'ses_alpha_child', 'idle');
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(0);
  await expect.poll(async () => (await sceneDebug(page)).robots).toBe(4);

  const markers = await agentMarkers(page);
  expect(markers).toHaveLength(1);
  expect(markers[0]).toMatchObject({ sessionId: 'ses_alpha_root', kind: 'orchestrator' });
  expect(markers.some((marker) => marker.sessionId === 'ses_alpha_child')).toBe(false);
});

test('root busy toggles the orchestrator bubble without taking a robot stand', async ({
  office,
}) => {
  const { page } = office;
  const bubble = page.getByTestId('bubble');

  await expect(bubble).toHaveAttribute('data-working', 'false');
  await setSessionStatus(page, 'ses_alpha_root', 'busy');

  await expect(bubble).toHaveAttribute('data-working', 'true');
  await expect(bubble.getByTestId('bubble-spinner')).toBeVisible();

  // The root is the orchestrator human, not a robot stand.
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(0);
  await expect.poll(async () => (await sceneDebug(page)).robots).toBe(4);
  const markers = await agentMarkers(page);
  expect(markers).toHaveLength(1);
  expect(markers[0]).toMatchObject({ sessionId: 'ses_alpha_root', kind: 'orchestrator' });

  await setSessionStatus(page, 'ses_alpha_root', 'idle');
  await expect(bubble).toHaveAttribute('data-working', 'false');
  await expect(bubble.getByTestId('bubble-spinner')).toHaveCount(0);
});
