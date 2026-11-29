import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '../fixtures/fixtures';

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

test('config modal lists the active preset and its agents', async ({ office }) => {
  const { page, setup } = office;
  await page.getByTestId('config-button').click();

  const modal = page.getByTestId('config-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText(path.join(setup.home, '.config/opencode/oh-my-opencode-slim.json'));
  await expect(page.getByTestId('config-preset')).toHaveValue('opencode-go');
  await expect(page.getByTestId('config-agent-row')).toHaveCount(3);
  await expect(page.getByLabel('Model for orchestrator')).toHaveValue('opencode-go/model-a');
  await expect(page.getByLabel('Variant for orchestrator')).toHaveValue('high');
});

test('saving a variant writes the file and creates a backup', async ({ office }) => {
  const { page, setup } = office;
  const file = path.join(setup.home, '.config/opencode/oh-my-opencode-slim.json');

  await page.getByTestId('config-button').click();
  await page.getByLabel('Variant for orchestrator').selectOption('max');
  await page.getByTestId('config-save').click();

  await expect(page.getByTestId('toast')).toContainText(/saved/i);
  await expect
    .poll(() => readJson(file))
    .toMatchObject({ presets: { 'opencode-go': { orchestrator: { variant: 'max' } } } });

  const backups = fs.readdirSync(path.dirname(file)).filter((f) => f.includes('.bak-'));
  expect(backups.length).toBeGreaterThan(0);
});

test('OMO tab reads the workspace-local override and preserves string models', async ({ office }) => {
  const { page, setup } = office;
  const local = path.join(setup.wsA, '.opencode/oh-my-opencode.json');

  await page.getByTestId('config-button').click();
  await page.getByTestId('config-tab-omo').click();

  await expect(page.getByTestId('config-modal')).toContainText(local);
  await expect(page.getByText('writer')).toBeVisible();
  await expect(page.getByLabel('Model for writer')).toHaveValue('opencode/zen-a');

  await page.getByLabel('Variant for writer').selectOption('high');
  await page.getByTestId('config-save').click();
  await expect(page.getByTestId('toast')).toContainText(/saved/i);

  const saved = readJson(local) as { agents: { writer: { model: string; variant: string } } };
  expect(saved.agents.writer.model).toBe('opencode/zen-a');
  expect(saved.agents.writer.variant).toBe('high');
});

test('raw JSON editors reject invalid JSON without writing', async ({ office }) => {
  const { page, setup } = office;
  const file = path.join(setup.home, '.config/opencode/oh-my-opencode-slim.json');
  const before = fs.readFileSync(file, 'utf8');

  await page.getByTestId('config-button').click();
  await page.getByRole('tab', { name: /raw json/i }).click();
  await page.getByTestId('config-raw').fill('{ not valid json');
  await page.getByTestId('config-save').click();

  await expect(page.getByTestId('config-modal')).toContainText(/invalid|unexpected|json/i);
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
});

test('Escape closes the config modal', async ({ office }) => {
  const { page } = office;
  await page.getByTestId('config-button').click();
  await expect(page.getByTestId('config-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('config-modal')).toHaveCount(0);
});

test('missing OMO config shows a create-on-save state', async ({ office }) => {
  const { page, setup } = office;
  fs.rmSync(path.join(setup.wsA, '.opencode/oh-my-opencode.json'), { force: true });
  fs.rmSync(path.join(setup.home, '.config/opencode/oh-my-opencode.json'), { force: true });

  await page.getByTestId('config-button').click();
  await page.getByTestId('config-tab-omo').click();
  await expect(page.getByTestId('config-modal')).toContainText(/not found/i);
});
