import { expect, test } from '../fixtures/fixtures';

test('workspace button opens a dropdown with five recents and a browse row', async ({ office }) => {
  const { page, setup } = office;

  await expect(page.getByTestId('workspace-menu')).toHaveCount(0);
  await page.getByTestId('workspace-button').click();

  const menu = page.getByTestId('workspace-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('workspace-item')).toHaveCount(5);
  await expect(menu.getByTestId('workspace-browse')).toBeVisible();

  // Current workspace is marked and present.
  await expect(menu.getByTestId('workspace-current')).toHaveText('ACTIVE');
  await expect(
    menu.getByTestId('workspace-item').filter({ hasText: 'ws-alpha' }),
  ).toHaveAttribute('aria-current', 'true');

  // Seeded recents (ws-beta + three extras) are all visible.
  const labels = await menu.getByTestId('workspace-item').allTextContents();
  expect(labels.some((t) => t.includes('ws-beta'))).toBe(true);
  for (const extra of setup.extras) {
    expect(labels.some((t) => t.includes(extra.split('/').pop() as string))).toBe(true);
  }
});

test('selecting a recent workspace switches to it and closes the menu', async ({ office }) => {
  const { page } = office;

  await page.getByTestId('workspace-button').click();
  const menu = page.getByTestId('workspace-menu');
  await expect(menu).toBeVisible();

  await menu.getByTestId('workspace-item').filter({ hasText: 'ws-beta' }).click();

  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('workspace-button')).toContainText(/ws-beta/);
  await expect(page.getByTestId('topbar-status')).toContainText(/active/i);
  await expect(page.getByTestId('bubble').first()).toHaveAttribute('data-session-id', /^ses_beta_/);
});

test('Escape closes the workspace menu without switching', async ({ office }) => {
  const { page } = office;
  await page.getByTestId('workspace-button').click();
  await expect(page.getByTestId('workspace-menu')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('workspace-menu')).toHaveCount(0);
  await expect(page.getByTestId('workspace-button')).toContainText(/ws-alpha/);
});

test('clicking outside closes the workspace menu', async ({ office }) => {
  const { page } = office;
  await page.getByTestId('workspace-button').click();
  await expect(page.getByTestId('workspace-menu')).toBeVisible();

  await page.mouse.click(700, 420);
  await expect(page.getByTestId('workspace-menu')).toHaveCount(0);
});
