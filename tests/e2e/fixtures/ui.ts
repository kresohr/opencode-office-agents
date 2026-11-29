import { expect, type Page } from '@playwright/test';

/** Open a session from the history dropdown by its visible title. */
export async function openSession(page: Page, title: string) {
  await page.getByTestId('session-history-button').click();
  const panel = page.getByTestId('session-history-panel');
  await expect(panel).toBeVisible();
  await panel.getByTestId('session-history-item').filter({ hasText: title }).click();
  await expect(page.getByTestId('terminal')).toBeVisible();
}

/** Wait until the history dropdown contains at least one workspace session. */
export async function waitForSessions(page: Page) {
  await page.getByTestId('session-history-button').click();
  await expect
    .poll(async () => page.getByTestId('session-history-panel').getByTestId('session-history-item').count())
    .toBeGreaterThan(0);
}
