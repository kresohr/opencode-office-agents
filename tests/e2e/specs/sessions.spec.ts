import { expect, test } from '../fixtures/fixtures';
import { mockState } from '../fixtures/harness';

test('history lists current and past sessions for the workspace only', async ({ office }) => {
  const { page } = office;

  await page.getByTestId('session-history-button').click();
  const panel = page.getByTestId('session-history-panel');
  await expect(panel).toBeVisible();

  await expect(panel.getByText('Alpha Orchestrator')).toBeVisible();
  await expect(panel.getByText('Alpha Designer')).toBeVisible();
  await expect(panel.getByText('Legacy Investigation')).toBeVisible();

  // Other workspaces must never appear.
  await expect(panel.getByText('Beta Orchestrator')).toHaveCount(0);
  await expect(panel.getByText('Beta Fixer')).toHaveCount(0);
});

test('history search filters and selecting a past session opens its terminal', async ({ office }) => {
  const { page } = office;

  await page.getByTestId('session-history-button').click();
  const panel = page.getByTestId('session-history-panel');
  await page.getByTestId('session-history-search').fill('legacy');

  const items = panel.getByTestId('session-history-item');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText(/legacy/i);

  await items.first().click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('terminal')).toBeVisible();
  await expect(page.getByTestId('terminal')).toContainText(/legacy/i);
});

test('creates a new session from history', async ({ office }) => {
  const { page } = office;
  const before = await mockState(page);

  await page.getByTestId('session-history-button').click();
  await page.getByTestId('session-history-new').click();

  await expect(page.getByTestId('session-history-panel')).toHaveCount(0);
  await expect(page.getByTestId('terminal')).toBeVisible();

  await expect
    .poll(async () => (await mockState(page)).sessions.length)
    .toBe(before.sessions.length + 1);

  const after = await mockState(page);
  const created = after.sessions.find((s) => !before.sessions.some((b) => b.id === s.id));
  expect(created?.directory).toBe(office.setup.wsA);
  expect(created?.agent).toBe('orchestrator');
});

test('history refresh re-reads sessions from the server', async ({ office }) => {
  const { page } = office;

  await page.getByTestId('session-history-button').click();
  await page.getByTestId('session-history-refresh').click();
  await expect(page.getByTestId('session-history-panel').getByText('Alpha Orchestrator')).toBeVisible();
});
