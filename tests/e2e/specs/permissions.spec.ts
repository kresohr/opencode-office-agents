import { expect, test } from '../fixtures/fixtures';
import { mockControl, mockState } from '../fixtures/harness';
import { openSession } from '../fixtures/ui';

type Reply = { sessionID?: string; permissionID?: string; response?: string };

test.describe('permission requests', () => {
  test('ALLOW replies once and dismisses the toast', async ({ office }) => {
    const { page } = office;
    await openSession(page, 'Alpha Orchestrator');

    await mockControl(page, '/__control/permission', {
      sessionID: 'ses_alpha_root',
      permission: 'bash',
      patterns: ['npm install'],
    });

    const toast = page.getByTestId('permission-toast');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(/needs PERMISSION:\s*bash/i);
    await expect(toast).toContainText('npm install');

    await page.getByTestId('permission-allow').click();
    await expect(toast).toHaveCount(0);
    await expect
      .poll(async () => ((await mockState(page)).replies.at(-1) as Reply | undefined)?.response)
      .toBe('once');
  });

  test('DENY replies with reject', async ({ office }) => {
    const { page } = office;
    await openSession(page, 'Alpha Orchestrator');

    await mockControl(page, '/__control/permission', {
      sessionID: 'ses_alpha_root',
      permission: 'edit',
      patterns: ['src/App.tsx'],
    });
    await expect(page.getByTestId('permission-toast')).toBeVisible();

    await page.getByTestId('permission-deny').click();
    await expect(page.getByTestId('permission-toast')).toHaveCount(0);
    await expect
      .poll(async () => ((await mockState(page)).replies.at(-1) as Reply | undefined)?.response)
      .toBe('reject');
  });

  test('ALWAYS replies with always', async ({ office }) => {
    const { page } = office;
    await openSession(page, 'Alpha Orchestrator');

    await mockControl(page, '/__control/permission', {
      sessionID: 'ses_alpha_root',
      permission: 'webfetch',
      patterns: ['https://example.com'],
    });
    await expect(page.getByTestId('permission-toast')).toBeVisible();

    await page.getByTestId('permission-always').click();
    await expect
      .poll(async () => ((await mockState(page)).replies.at(-1) as Reply | undefined)?.response)
      .toBe('always');
  });

  test('Allow All Permissions auto-approves without showing a toast', async ({ office }) => {
    const { page } = office;
    await openSession(page, 'Alpha Orchestrator');

    const checkbox = page.getByTestId('autoapprove');
    await checkbox.click();
    await expect(checkbox).toHaveAttribute('aria-checked', 'true');

    await mockControl(page, '/__control/permission', {
      sessionID: 'ses_alpha_root',
      permission: 'bash',
      patterns: ['rm -rf dist'],
    });

    await expect(page.getByTestId('permission-toast')).toHaveCount(0);
    await expect
      .poll(async () => ((await mockState(page)).replies.at(-1) as Reply | undefined)?.response)
      .toBe('always');
  });
});
