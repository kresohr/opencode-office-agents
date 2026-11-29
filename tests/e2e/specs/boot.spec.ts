import { expect, test } from '../fixtures/fixtures';
import { officeState } from '../fixtures/harness';

test('boots with an active managed server and renders the office', async ({ office }) => {
  const { page } = office;

  await expect(page.getByTestId('topbar-status')).toContainText(/automatic active/i);
  await expect(page.getByTestId('boot-overlay')).toHaveCount(0);
  await expect(page.getByTestId('office-canvas')).toBeVisible();
  await expect(page.getByTestId('session-history-button')).toBeVisible();
  await expect(page.getByTestId('console-input')).toBeVisible();

  const state = await officeState(page);
  expect(state.status).toBe('active');
  expect(state.workspace).toBe(office.setup.wsA);
  expect(state.port).toBeGreaterThan(0);
});

test('shows one live bubble per agent in the current workspace only', async ({ office }) => {
  const { page } = office;
  const bubbles = page.getByTestId('bubble');

  // alpha root + alpha child are the active tree; beta/legacy must not leak in.
  await expect(bubbles).toHaveCount(2);
  await expect(bubbles.first()).toBeVisible();
  await expect(bubbles.filter({ hasText: /orchestrator/i })).toHaveCount(1);
  await expect(bubbles.filter({ hasText: /designer/i })).toHaveCount(1);
  await expect(page.getByTestId('bubble').filter({ hasText: /beta/i })).toHaveCount(0);
});

test('workspace selector displays the active folder', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('workspace-button')).toContainText(/ws-alpha/);
});
