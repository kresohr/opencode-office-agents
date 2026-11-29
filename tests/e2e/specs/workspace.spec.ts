import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '../fixtures/fixtures';
import { mockState, switchWorkspace } from '../fixtures/harness';
import { openSession, waitForSessions } from '../fixtures/ui';

type Prompt = {
  text?: string;
  sessionID?: string;
  directory?: string;
};

test('switching workspace clears stale sessions and prompts the new project', async ({ office }) => {
  const { page, setup } = office;

  // Establish a selected session in workspace A.
  await openSession(page, 'Alpha Orchestrator');
  await expect(page.getByTestId('terminal')).toBeVisible();

  await switchWorkspace(page, setup.wsB);

  // A's terminal/selection must be dropped.
  await expect(page.getByTestId('terminal')).toHaveCount(0);
  await expect(page.getByTestId('topbar-status')).toContainText(/active/i);
  await expect(page.getByTestId('workspace-button')).toContainText(/ws-beta/);

  // Desk bubbles and history are scoped to B.
  await expect(page.getByTestId('bubble').first()).toHaveAttribute('data-session-id', /^ses_beta_/);
  await waitForSessions(page);
  const panel = page.getByTestId('session-history-panel');
  await expect(panel.getByText('Beta Orchestrator')).toBeVisible();
  await expect(panel.getByText('Alpha Orchestrator')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Sending with no explicit selection must use B's root session.
  await page.getByTestId('console-input').fill('beta request');
  await page.getByTestId('console-send').click();

  await expect
    .poll(async () => ((await mockState(page)).prompts.at(-1) as Prompt | undefined)?.text)
    .toBe('beta request');

  const state = await mockState(page);
  const prompt = state.prompts.at(-1) as Prompt;
  expect(prompt.sessionID).toBe('ses_beta_root');
  expect(prompt.directory).toBe(setup.wsB);
  expect(state.prompts.some((p) => (p as Prompt).sessionID === 'ses_alpha_root')).toBe(false);
  await expect(page.getByTestId('terminal')).toContainText('Echo (orchestrator): beta request');
});

test('prompting an empty workspace creates a session in that workspace', async ({ office }) => {
  const { page, setup } = office;
  const empty = path.join(setup.root, 'ws-empty');
  fs.mkdirSync(empty, { recursive: true });

  await switchWorkspace(page, empty);
  await expect(page.getByTestId('topbar-status')).toContainText(/active/i);

  await page.getByTestId('console-input').fill('first prompt here');
  await page.getByTestId('console-send').click();

  await expect
    .poll(async () => ((await mockState(page)).prompts.at(-1) as Prompt | undefined)?.text)
    .toBe('first prompt here');

  const state = await mockState(page);
  const prompt = state.prompts.at(-1) as Prompt;
  expect(prompt.directory).toBe(empty);
  expect(prompt.sessionID).not.toBe('ses_alpha_root');
  expect(prompt.sessionID).not.toBe('ses_beta_root');

  const created = state.sessions.find((s) => s.id === prompt.sessionID) as { directory?: string } | undefined;
  expect(created?.directory).toBe(empty);
  await expect(page.getByTestId('terminal')).toContainText('Echo (orchestrator): first prompt here');
});

test('switching back to the original workspace restores its sessions', async ({ office }) => {
  const { page, setup } = office;

  await switchWorkspace(page, setup.wsB);
  await expect(page.getByTestId('workspace-button')).toContainText(/ws-beta/);

  await switchWorkspace(page, setup.wsA);
  await expect(page.getByTestId('workspace-button')).toContainText(/ws-alpha/);

  await waitForSessions(page);
  const panel = page.getByTestId('session-history-panel');
  await expect(panel.getByText('Alpha Orchestrator')).toBeVisible();
  await expect(panel.getByText('Beta Orchestrator')).toHaveCount(0);
});
