import { expect, test } from '../fixtures/fixtures';
import { mockState } from '../fixtures/harness';

async function openAlphaSession(page: import('@playwright/test').Page) {
  await page.getByTestId('session-history-button').click();
  await page
    .getByTestId('session-history-panel')
    .getByTestId('session-history-item')
    .filter({ hasText: 'Alpha Orchestrator' })
    .click();
  await expect(page.getByTestId('terminal')).toBeVisible();
}

test('sends a prompt to the selected session and streams the reply', async ({ office }) => {
  const { page } = office;
  await openAlphaSession(page);

  await page.getByTestId('console-input').fill('Ship the menu');
  await page.getByTestId('console-send').click();

  await expect
    .poll(async () => {
      const state = await mockState(page);
      return (state.prompts.at(-1) as { text?: string } | undefined)?.text;
    })
    .toBe('Ship the menu');

  const prompt = (await mockState(page)).prompts.at(-1) as {
    sessionID: string;
    agent: string;
    directory: string;
  };
  expect(prompt.sessionID).toBe('ses_alpha_root');
  expect(prompt.agent).toBe('orchestrator');

  await expect(page.getByTestId('terminal')).toContainText('Echo (orchestrator): Ship the menu');
  // Idle bubbles show only the agent name + chat icon; the transcript tail is
  // reserved for working agents.
  const bubble = page.getByTestId('bubble').filter({ hasText: /orchestrator/i });
  await expect(bubble).toHaveAttribute('data-session-id', 'ses_alpha_root');
  await expect(bubble).toHaveAttribute('data-working', 'false');
  await expect(bubble).not.toContainText(/echo|ship the menu/i);
});

test('sends the selected mode, model and reasoning variant', async ({ office }) => {
  const { page } = office;

  await page.getByTestId('mode-select').selectOption('build');
  await page.getByTestId('model-select').selectOption('opencode-go/model-b');
  await page.getByTestId('effort-select').selectOption('max');

  await page.getByTestId('console-input').fill('Options check');
  await page.getByTestId('console-send').click();

  await expect
    .poll(async () => {
      const state = await mockState(page);
      return (state.prompts.at(-1) as { text?: string } | undefined)?.text;
    })
    .toBe('Options check');

  const prompt = (await mockState(page)).prompts.at(-1) as {
    agent: string;
    variant: string;
    model: { providerID: string; modelID: string };
  };
  expect(prompt.agent).toBe('build');
  expect(prompt.variant).toBe('max');
  expect(prompt.model).toEqual({ providerID: 'opencode-go', modelID: 'model-b' });
});

test('aborts a running session from the terminal', async ({ office }) => {
  const { page } = office;
  await openAlphaSession(page);

  await page.getByTestId('terminal-abort').click();

  await expect
    .poll(async () => {
      const state = await mockState(page);
      return state.aborts.some((a) => (a as { sessionID?: string }).sessionID === 'ses_alpha_root');
    })
    .toBe(true);
});

test('terminal close returns to the office', async ({ office }) => {
  const { page } = office;
  await openAlphaSession(page);

  await page.getByTestId('terminal-close').click();
  await expect(page.getByTestId('terminal')).toHaveCount(0);
});

test('auto-scroll toggle and the unified console input are available', async ({ office }) => {
  const { page } = office;
  await openAlphaSession(page);

  await expect(page.getByTestId('terminal-autoscroll')).toBeVisible();
  await expect(page.getByTestId('console-input')).toBeVisible();
  await page.getByTestId('terminal-autoscroll').click();
});

test('mode, model and effort selects are populated from the server', async ({ office }) => {
  const { page } = office;

  await expect(page.getByTestId('mode-select')).toHaveValue('orchestrator', { timeout: 15_000 });
  const modes = await page.getByTestId('mode-select').locator('option').allTextContents();
  expect(modes).toEqual(expect.arrayContaining(['orchestrator', 'build', 'plan']));

  const groups = await page.getByTestId('model-select').locator('optgroup').evaluateAll((els) =>
    els.map((el) => el.getAttribute('label')),
  );
  expect(groups).toEqual(expect.arrayContaining(['OpenCode Go', 'OpenCode Zen']));

  const efforts = await page.getByTestId('effort-select').locator('option').allTextContents();
  expect(efforts).toEqual(expect.arrayContaining(['Low', 'High', 'Max']));
});
