import { expect, test } from '@playwright/test';
import { createSetup, destroySetup, launchOffice } from '../fixtures/harness';

test('shows the disconnected state and disables sending when the server cannot start', async () => {
  const setup = createSetup();
  let launched: Awaited<ReturnType<typeof launchOffice>> | null = null;
  try {
    launched = await launchOffice(setup, {
      extraEnv: { OFFICE_OPENCODE_BIN: '/usr/bin/false' },
      waitForActive: false,
    });
    const { page } = launched;

    await expect(page.getByTestId('boot-overlay')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('retry-button')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('boot-overlay')).toContainText(/server disconnected/i);
    await expect(page.getByTestId('console-send')).toBeDisabled();

    await page.getByTestId('retry-button').click();
    await expect(page.getByTestId('boot-overlay')).toBeVisible();
  } finally {
    if (launched) await launched.app.close().catch(() => {});
    destroySetup(setup);
  }
});
