import { expect, test } from '../fixtures/fixtures';
import { mockState } from '../fixtures/harness';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

test('@ autocomplete searches the workspace and inserts a path', async ({ office }) => {
  const { page } = office;
  const input = page.getByTestId('console-input');

  await input.click();
  await input.fill('@app');

  const menu = page.getByTestId('file-autocomplete');
  await expect(menu).toBeVisible();
  const option = menu.getByRole('option').filter({ hasText: 'src/app.ts' });
  await expect(option).toBeVisible();
  await option.click();

  await expect(input).toHaveValue(/@src\/app\.ts/);
});

test('attaching a file sends a file part with the prompt', async ({ office }) => {
  const { page } = office;

  await page.locator('input[type="file"]').setInputFiles({
    name: 'tiny.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });

  await expect(page.getByText('tiny.png', { exact: true })).toBeVisible();

  await page.getByTestId('console-input').fill('see attached');
  await page.getByTestId('console-send').click();

  await expect
    .poll(async () => ((await mockState(page)).prompts.at(-1) as { text?: string } | undefined)?.text)
    .toBe('see attached');

  const prompt = (await mockState(page)).prompts.at(-1) as {
    parts: Array<{ type: string; mime?: string; filename?: string; url?: string }>;
  };
  const filePart = prompt.parts.find((p) => p.type === 'file');
  expect(filePart).toBeTruthy();
  expect(filePart?.mime).toBe('image/png');
  expect(filePart?.filename).toBe('tiny.png');
  expect(filePart?.url?.startsWith('data:image/png')).toBe(true);
});

test('attachments can be removed before sending', async ({ office }) => {
  const { page } = office;

  await page.locator('input[type="file"]').setInputFiles({
    name: 'tiny.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
  await expect(page.getByText('tiny.png', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /remove tiny\.png/i }).click();
  await expect(page.getByText('tiny.png', { exact: true })).toHaveCount(0);
});
