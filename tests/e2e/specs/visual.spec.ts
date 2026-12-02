import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/fixtures';
import { ROBOT_FRAME_PATTERN, agentMarkers, sceneDebug, setSessionStatus } from '../fixtures/scene';

/**
 * Small visual smoke for the single-room robot scene. We capture an idle and a
 * working frame, then read a grid sample straight from the canvas backing store
 * to prove it is not a flat fill. No exact colours are asserted.
 */

const OUT = path.join('test-results', 'visual');
const MIN_SAMPLED_COLORS = 8;

test.beforeAll(() => {
  fs.mkdirSync(OUT, { recursive: true });
});

/** Count distinct RGB values across a sparse grid of backing-store pixels. */
async function sampledColors(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="office-canvas"]') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('office canvas missing');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d context missing');

    // The canvas may be DPR-scaled; sample the actual backing-store pixels.
    const width = canvas.width;
    const height = canvas.height;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const stepX = Math.max(1, Math.floor(width / 64));
    const stepY = Math.max(1, Math.floor(height / 64));

    const colors = new Set<number>();
    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const i = (y * width + x) * 4;
        colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
      }
    }
    return colors.size;
  });
}

async function expectRenderedCanvas(page: Page): Promise<void> {
  await expect.poll(async () => (await sceneDebug(page)).cw ?? 0).toBeGreaterThan(0);
  await expect.poll(async () => sampledColors(page)).toBeGreaterThan(MIN_SAMPLED_COLORS);
}

test('captures the idle robot room with non-uniform canvas pixels', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('office-canvas')).toBeVisible();
  await expect.poll(async () => (await sceneDebug(page)).robots).toBe(4);
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(0);

  await page.screenshot({ path: path.join(OUT, 'idle.png') });
  await expectRenderedCanvas(page);
});

test('captures a working robot with non-uniform canvas pixels', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('office-canvas')).toBeVisible();

  await setSessionStatus(page, 'ses_alpha_child', 'busy');
  await expect.poll(async () => (await sceneDebug(page)).working).toBe(1);
  await expect
    .poll(async () => {
      const marker = (await agentMarkers(page)).find(
        (candidate) => candidate.sessionId === 'ses_alpha_child',
      );
      return marker?.frame ?? '';
    })
    .toMatch(ROBOT_FRAME_PATTERN);

  await page.screenshot({ path: path.join(OUT, 'working.png') });
  await expectRenderedCanvas(page);
});
