import { expect, test } from '../fixtures/fixtures';
import { DEFAULT_DESKS } from '../../../src/data/desks';

const STORAGE_KEY = 'office.desk-calibration.v1';
const OFFICE_W = 2752;
const OFFICE_H = 1536;

test('calibration toggles with Cmd+Shift+D and persists a dragged desk', async ({ office }) => {
  const { page } = office;
  const canvas = page.getByTestId('office-canvas');
  await expect(canvas).toBeVisible();

  await page.keyboard.press('Meta+Shift+D');
  await expect(page.getByTestId('calibration-overlay')).toBeVisible();

  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const scale = Math.max((box as { width: number }).width / OFFICE_W, (box as { height: number }).height / OFFICE_H);
  const ox = ((box as { width: number }).width - OFFICE_W * scale) / 2;
  const oy = ((box as { height: number }).height - OFFICE_H * scale) / 2;
  const deskOne = DEFAULT_DESKS[0];
  const x = (box as { x: number }).x + ox + deskOne.x * scale;
  const y = (box as { y: number }).y + oy + deskOne.y * scale;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 20, { steps: 6 });
  await page.mouse.up();

  await page.getByTestId('calibration-save').click();
  await expect(page.getByTestId('calibration-overlay')).toHaveCount(0);

  const raw = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
  expect(raw).toBeTruthy();
  const desks = JSON.parse(raw as string) as Array<{ id: number; x: number; y: number }>;
  expect(desks).toHaveLength(10);
  expect(desks[0].id).toBe(1);
  expect(desks[0].x).toBeGreaterThan(deskOne.x + 10);
});

test('calibration reset clears persisted overrides', async ({ office }) => {
  const { page } = office;

  await page.keyboard.press('Meta+Shift+D');
  await expect(page.getByTestId('calibration-overlay')).toBeVisible();
  await page.getByTestId('calibration-reset').click();

  const raw = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
  expect(raw).toBeNull();
});
