import { expect, test } from '../fixtures/fixtures';
import {
  ROBOT_FRAME_PATTERN,
  agentMarkers,
  robotBodyPoint,
  sceneDebug,
  setSessionStatus,
} from '../fixtures/scene';

/**
 * The root session is one of the humans baked into the room plate and is the
 * only HTML bubble. Busy descendants stand on the four base robot stands (two
 * extra stands appear once more than four descendants are working).
 */
test('idle room shows four base robots and a single orchestrator bubble', async ({ office }) => {
  const { page } = office;
  const canvas = page.getByTestId('office-canvas');
  await expect(canvas).toBeVisible();

  await expect.poll(async () => (await sceneDebug(page)).robots).toBe(4);
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(0);

  await expect.poll(async () => (await agentMarkers(page)).length).toBe(1);
  const markers = await agentMarkers(page);
  expect(markers[0]).toMatchObject({
    sessionId: 'ses_alpha_root',
    kind: 'orchestrator',
    state: 'idle',
  });
  expect(markers[0].facing).toMatch(/^(male|female)$/);

  const bubble = page.getByTestId('bubble');
  await expect(bubble).toHaveCount(1);
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveAttribute('data-working', 'false');
  await expect(bubble).toHaveAttribute('data-session-id', 'ses_alpha_root');
});

test('clicking a busy robot body opens that child session terminal', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('office-canvas')).toBeVisible();

  await setSessionStatus(page, 'ses_alpha_child', 'busy');
  await expect
    .poll(async () => {
      const marker = (await agentMarkers(page)).find(
        (candidate) => candidate.sessionId === 'ses_alpha_child',
      );
      return marker
        ? { kind: marker.kind, state: marker.state }
        : null;
    })
    .toEqual({ kind: 'robot', state: 'active' });
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(1);

  // Wait until the sprite has actually been drawn so its hit rectangle is
  // registered, then click the torso/head rather than the feet anchor.
  await expect
    .poll(async () => {
      const marker = (await agentMarkers(page)).find(
        (candidate) => candidate.sessionId === 'ses_alpha_child',
      );
      return marker?.frame ?? '';
    })
    .toMatch(ROBOT_FRAME_PATTERN);

  const point = await robotBodyPoint(page, 0);
  await page.mouse.click(point.x, point.y);

  const terminal = page.getByTestId('terminal');
  await expect(terminal).toBeVisible();
  await expect(terminal).toContainText(/Active session: Designer/i);
  await expect(terminal).toContainText(/Alpha designer is polishing/i);
});

test('clicking the orchestrator bubble opens the root session terminal', async ({ office }) => {
  const { page } = office;
  const bubble = page.getByTestId('bubble');
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveAttribute('data-session-id', 'ses_alpha_root');

  await bubble.click();

  const terminal = page.getByTestId('terminal');
  await expect(terminal).toBeVisible();
  await expect(terminal).toContainText(/Active session: Orchestrator/i);
  await expect(terminal).toContainText(/Alpha is reviewing/i);
});

test('idle base robots are not clickable', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('office-canvas')).toBeVisible();
  await expect(page.getByTestId('terminal')).toHaveCount(0);

  const point = await robotBodyPoint(page, 0);
  await page.mouse.click(point.x, point.y);

  await expect(page.getByTestId('terminal')).toHaveCount(0);
});
