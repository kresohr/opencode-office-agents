import { expect, test } from '../fixtures/fixtures';
import { mockControl } from '../fixtures/harness';
import { DEFAULT_DESKS } from '../../../src/data/desks';
import { SOFA_SPOTS } from '../../../src/data/sofas';

/**
 * Regression for "clicking the agent sometimes doesn't open the chat".
 * The old hit test only covered a small radius around the desk anchor (feet),
 * so clicks on the head/torso missed. We now hit-test the whole sprite.
 */
test('clicking a seated agent body/head opens its session terminal', async ({ office }) => {
  const { page } = office;
  const canvas = page.getByTestId('office-canvas');
  await expect(canvas).toBeVisible();

  // Make the root session busy so an agent is seated at desk 1.
  await mockControl(page, '/__control/event', {
    type: 'session.status',
    properties: { sessionID: 'ses_alpha_root', status: { type: 'busy' } },
  });
  await expect
    .poll(async () =>
      page.$$eval('[data-testid="agent-state"]', (els) =>
        els.some(
          (el) =>
            (el as HTMLElement).dataset.sessionId === 'ses_alpha_root' &&
            (el as HTMLElement).dataset.state === 'active',
        ),
      ),
    )
    .toBe(true);

  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const b = box as { x: number; y: number; width: number; height: number };
  const scale = Math.max(b.width / 2752, b.height / 1536);
  const ox = (b.width - 2752 * scale) / 2;
  const oy = (b.height - 1536 * scale) / 2;

  // Desk 1 anchor is the calibrated seat. Aim at the head/torso, ~70px above
  // the feet, following the taller seated sprite.
  const deskOne = DEFAULT_DESKS[0];
  const x = b.x + ox + deskOne.x * scale;
  const y = b.y + oy + deskOne.y * scale - 70;

  await page.mouse.click(x, y);

  const terminal = page.getByTestId('terminal');
  await expect(terminal).toBeVisible();
  await expect(terminal).toContainText(/active session/i);
  await expect(terminal).toContainText(/alpha is reviewing/i);
});

test('clicking a lounging sofa agent opens its session', async ({ office }) => {
  const { page } = office;
  const canvas = page.getByTestId('office-canvas');
  await expect(canvas).toBeVisible();

  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const b = box as { x: number; y: number; width: number; height: number };
  const scale = Math.max(b.width / 2752, b.height / 1536);
  const ox = (b.width - 2752 * scale) / 2;
  const oy = (b.height - 1536 * scale) / 2;

  // Sofa spot 0 (mummy, left sofa). The root orchestrator lounges there while
  // idle; click the centre of its calibrated crop.
  const spot = SOFA_SPOTS[0];
  const spotX = spot.x + spot.w / 2;
  const spotY = spot.y + spot.h / 2;
  await page.mouse.click(b.x + ox + spotX * scale, b.y + oy + spotY * scale);

  const terminal = page.getByTestId('terminal');
  await expect(terminal).toBeVisible();
  await expect(terminal).toContainText(/alpha is reviewing/i);
});

test('clicking an agent speech bubble opens its session terminal', async ({ office }) => {
  const { page } = office;
  const bubble = page.getByTestId('bubble').filter({ hasText: /orchestrator/i });
  await expect(bubble).toBeVisible();

  await bubble.click();

  const terminal = page.getByTestId('terminal');
  await expect(terminal).toBeVisible();
  await expect(terminal).toContainText(/alpha is reviewing/i);
});

test('clicking empty floor does not open a terminal', async ({ office }) => {
  const { page } = office;
  const canvas = page.getByTestId('office-canvas');
  await expect(canvas).toBeVisible();
  await expect(page.getByTestId('terminal')).toHaveCount(0);

  const box = (await canvas.boundingBox()) as { x: number; y: number; width: number; height: number };
  // Top-left corner of the office viewport is background, not an agent.
  await page.mouse.click(box.x + 12, box.y + 12);

  await expect(page.getByTestId('terminal')).toHaveCount(0);
});

test('closing the terminal and clicking the agent again re-opens it', async ({ office }) => {
  const { page } = office;
  const bubble = page.getByTestId('bubble').filter({ hasText: /orchestrator/i });
  await bubble.click();
  await expect(page.getByTestId('terminal')).toBeVisible();

  await page.getByTestId('terminal-close').click();
  await expect(page.getByTestId('terminal')).toHaveCount(0);

  await bubble.click();
  await expect(page.getByTestId('terminal')).toBeVisible();
});
