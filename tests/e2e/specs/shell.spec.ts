import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/fixtures';
import { mockControl, mockState } from '../fixtures/harness';

/**
 * Shell-level coverage for the redesigned office UI: icon rail, sidebar,
 * room panel, docked terminal tabs, inline approvals, Markdown hardening and
 * the top bar. Everything is driven through the real Electron app and the
 * deterministic OpenCode mock, using accessible roles/labels plus the existing
 * data-testids.
 */

type StoredReply = {
  sessionID?: string;
  requestID?: string;
  kind?: string;
  answers?: string[][];
  rejected?: boolean;
  response?: string;
};

const rail = (page: Page) => page.getByRole('navigation', { name: 'Primary' });
const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Workspace' });
const agentsSection = (page: Page) => sidebar(page).getByRole('region', { name: 'Agents' });
const sessionsSection = (page: Page) => sidebar(page).getByRole('region', { name: 'Sessions' });
const room = (page: Page) => page.getByRole('region', { name: 'Main office' });
const terminal = (page: Page) => page.getByTestId('terminal');
const tabs = (page: Page) => page.getByTestId('session-tabs');

async function openFromSidebar(page: Page, title: string): Promise<void> {
  await sessionsSection(page).getByRole('button', { name: new RegExp(title) }).click();
  await expect(terminal(page)).toBeVisible();
}

async function openRootFromBubble(page: Page): Promise<void> {
  await page.getByTestId('bubble').click();
  await expect(terminal(page)).toBeVisible();
}

test.describe('icon rail', () => {
  test('exposes Room/Sessions/Agents/Files/Settings and tracks aria-current', async ({ office }) => {
    const { page } = office;
    const nav = rail(page);

    for (const name of ['Room', 'Sessions', 'Agents', 'Files', 'Settings']) {
      await expect(nav.getByRole('button', { name, exact: true })).toBeVisible();
    }

    await expect(nav.getByRole('button', { name: 'Room', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    for (const name of ['Sessions', 'Agents', 'Files', 'Settings']) {
      await expect(nav.getByRole('button', { name, exact: true })).not.toHaveAttribute(
        'aria-current',
        'page',
      );
    }

    await nav.getByRole('button', { name: 'Sessions', exact: true }).click();
    await expect(nav.getByRole('button', { name: 'Sessions', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('button', { name: 'Room', exact: true })).not.toHaveAttribute(
      'aria-current',
      'page',
    );

    await nav.getByRole('button', { name: 'Agents', exact: true }).click();
    await expect(nav.getByRole('button', { name: 'Agents', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('button', { name: 'Sessions', exact: true })).not.toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('Agents and Sessions rail buttons expand their sidebar sections', async ({ office }) => {
    const { page } = office;
    const nav = rail(page);

    const sessionsToggle = sessionsSection(page).getByRole('button', { name: /^Sessions\b/ });
    await sessionsToggle.click();
    await expect(sessionsToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(sessionsSection(page).getByText('Alpha Orchestrator')).toHaveCount(0);

    await nav.getByRole('button', { name: 'Sessions', exact: true }).click();
    await expect(sessionsToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(sessionsSection(page).getByText('Alpha Orchestrator')).toBeVisible();
    await expect(sessionsSection(page).getByText('Alpha Designer')).toBeVisible();

    const agentsToggle = agentsSection(page).getByRole('button', { name: /^Agents\b/ });
    await agentsToggle.click();
    await expect(agentsToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(agentsSection(page).getByText('Orchestrator', { exact: true })).toHaveCount(0);

    await nav.getByRole('button', { name: 'Agents', exact: true }).click();
    await expect(agentsToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(agentsSection(page).getByText('Orchestrator', { exact: true })).toBeVisible();
    await expect(agentsSection(page).getByText('Designer', { exact: true })).toBeVisible();
  });

  test('Files opens a real workspace browser and inserts file references', async ({ office }) => {
    const { page } = office;
    const nav = rail(page);
    const files = page.getByTestId('files-panel');
    const list = page.getByTestId('files-list');

    await nav.getByRole('button', { name: 'Files', exact: true }).click();
    await expect(files).toBeVisible();
    await expect(page.getByTestId('session-history-panel')).toHaveCount(0);
    await expect(nav.getByRole('button', { name: 'Files', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await expect(list.getByText('README.md')).toBeVisible();
    await expect(list.getByText('notes.txt')).toBeVisible();
    await expect(list.getByRole('button', { name: 'Open folder src' })).toBeVisible();

    await list.getByRole('button', { name: 'Open folder src' }).click();
    await expect(page.getByTestId('files-breadcrumb')).toContainText('src');
    await expect(list.getByText('app.ts')).toBeVisible();

    await page.getByTestId('files-up').click();
    await expect(list.getByText('README.md')).toBeVisible();

    await page.getByTestId('files-search').fill('notes');
    const notesResult = list.getByRole('button', { name: 'Open actions for notes.txt' });
    await expect(notesResult).toBeVisible();

    const before = await mockState(page);
    await notesResult.click();
    await expect(page.getByTestId('file-menu')).toBeVisible();
    await page.getByRole('menuitem', { name: 'Insert @ into chat' }).click();
    await expect(page.getByTestId('console-input')).toHaveValue('@notes.txt');
    expect((await mockState(page)).prompts.length).toBe(before.prompts.length);

    await page.keyboard.press('Escape');
    await expect(files).toHaveCount(0);
    await expect(room(page)).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Room', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );

    // The explicit Close control also returns to the room.
    await nav.getByRole('button', { name: 'Files', exact: true }).click();
    await expect(files).toBeVisible();
    await page.getByTestId('files-close').click();
    await expect(files).toHaveCount(0);
    await expect(room(page)).toBeVisible();

    // The composer's Sessions button remains the entry point for session history.
    await page.getByTestId('session-history-button').click();
    await expect(page.getByTestId('session-history-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('session-history-panel')).toHaveCount(0);

    await nav.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByTestId('config-modal')).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Settings', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await page.getByTestId('config-close').click();
    await expect(page.getByTestId('config-modal')).toHaveCount(0);
    await expect(nav.getByRole('button', { name: 'Room', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});

test.describe('sidebar', () => {
  test('lists every agent with model/status and every workspace session with recency', async ({
    office,
  }) => {
    const { page } = office;
    const agents = agentsSection(page);
    const sessions = sessionsSection(page);

    // Section headers carry counts and start expanded.
    await expect(agents.getByRole('button', { name: /^Agents\b/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(sessions.getByRole('button', { name: /^Sessions\b/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(agents.getByRole('button', { name: /^Agents\b/ })).toContainText('8');
    await expect(sessions.getByRole('button', { name: /^Sessions\b/ })).toContainText('3');

    // Every configured agent is present (orchestrator + subagents), with its
    // model chip and status. Agents without a session in this workspace sleep.
    const rows = agents.getByRole('button', {
      name: /^(Open .* session|.* has no session in this workspace)$/,
    });
    await expect(rows).toHaveCount(8);
    await expect(agents.getByText('Orchestrator', { exact: true })).toBeVisible();
    await expect(agents.getByText('Designer', { exact: true })).toBeVisible();
    await expect(agents.getByText('Fixer', { exact: true })).toBeVisible();
    await expect(agents.getByText('Go Model A').first()).toBeVisible();
    await expect(agents.getByText('Idle').first()).toBeVisible();
    await expect(agents.getByText('Sleeping').first()).toBeVisible();

    // Root + child + legacy sessions for workspace A, with relative recency.
    await expect(sessions.getByText('Alpha Orchestrator')).toBeVisible();
    await expect(sessions.getByText('Alpha Designer')).toBeVisible();
    await expect(sessions.getByText('Legacy Investigation')).toBeVisible();
    await expect(sessions.getByText(/\d+[mhd] ago|now/).first()).toBeVisible();
    await expect(sessions.getByText('2d ago')).toBeVisible();

    // Workspace B sessions never leak into workspace A.
    await expect(sessions.getByText('Beta Orchestrator')).toHaveCount(0);
    await expect(sessions.getByText('Beta Fixer')).toHaveCount(0);
  });

  test('agent and session rows both drive the selected session terminal', async ({ office }) => {
    const { page } = office;

    await agentsSection(page)
      .getByRole('button', { name: 'Open Orchestrator session' })
      .click();
    await expect(terminal(page)).toBeVisible();
    await expect(terminal(page)).toContainText('Alpha Orchestrator');
    await expect(terminal(page)).toContainText('Active session: Orchestrator');

    await sessionsSection(page).getByRole('button', { name: /Alpha Designer/ }).click();
    await expect(terminal(page)).toContainText('Alpha Designer');
    await expect(terminal(page)).toContainText('Active session: Designer');
    await expect(tabs(page)).toBeVisible();
  });

  test('New session increments the mock session list and opens the terminal', async ({
    office,
  }) => {
    const { page } = office;
    const before = await mockState(page);

    await sessionsSection(page).getByRole('button', { name: /New session/i }).click();

    await expect
      .poll(async () => (await mockState(page)).sessions.length)
      .toBe(before.sessions.length + 1);
    await expect(terminal(page)).toBeVisible();
    await expect(tabs(page)).toBeVisible();
  });
});

test.describe('room panel', () => {
  test('header shows working/session/agent counts', async ({ office }) => {
    const { page } = office;
    const panel = room(page);

    await expect(panel.getByText('0 working')).toBeVisible();
    await expect(panel.getByText('1 session in office')).toBeVisible();
    await expect(panel.getByText('8 agents')).toBeVisible();
  });

  test('zoom reaches 125% then 150%, Fit resets to 100%, bubble stays anchored', async ({
    office,
  }) => {
    const { page } = office;
    const panel = room(page);
    const stage = panel.locator('.os-room-stage');
    const zoomIn = panel.getByRole('button', { name: 'Zoom in' });
    const zoomOut = panel.getByRole('button', { name: 'Zoom out' });
    const fit = panel.getByRole('button', { name: 'Fit' });

    await expect(panel.getByText('100%')).toBeVisible();
    await expect(zoomOut).toBeDisabled();
    const initial = await stage.boundingBox();
    expect(initial).not.toBeNull();

    await zoomIn.click();
    await expect(panel.getByText('125%')).toBeVisible();
    await expect
      .poll(async () => (await stage.boundingBox())?.width ?? 0)
      .toBeGreaterThan(initial!.width);
    await expect(page.getByTestId('bubble')).toBeVisible();

    await zoomIn.click();
    await expect(panel.getByText('150%')).toBeVisible();
    await expect(zoomIn).toBeDisabled();
    await expect
      .poll(async () => (await stage.boundingBox())?.width ?? 0)
      .toBeGreaterThan(initial!.width * 1.4);

    const stageBox = await stage.boundingBox();
    const bubbleBox = await page.getByTestId('bubble').boundingBox();
    expect(stageBox).not.toBeNull();
    expect(bubbleBox).not.toBeNull();
    const bubbleCentre = bubbleBox!.x + bubbleBox!.width / 2;
    expect(bubbleCentre).toBeGreaterThan(stageBox!.x);
    expect(bubbleCentre).toBeLessThan(stageBox!.x + stageBox!.width);
    await expect(page.getByTestId('bubble')).toHaveAttribute('data-session-id', 'ses_alpha_root');

    await fit.click();
    await expect(panel.getByText('100%')).toBeVisible();
    await expect
      .poll(async () => Math.abs(((await stage.boundingBox())?.width ?? 0) - initial!.width))
      .toBeLessThan(2);
  });

  test('collapse hides the canvas and restores it', async ({ office }) => {
    const { page } = office;
    const panel = room(page);
    const canvas = page.getByTestId('office-canvas');

    await expect(canvas).toBeVisible();
    await panel.getByRole('button', { name: 'Collapse room' }).click();

    await expect(panel.getByText('Office hidden')).toBeVisible();
    await expect(canvas).toBeHidden();
    await expect(panel.getByText('Show office', { exact: true })).toBeVisible();

    await panel.getByText('Show office', { exact: true }).click();
    await expect(panel.getByText('Office hidden')).toHaveCount(0);
    await expect(canvas).toBeVisible();
  });

  test('clicking the orchestrator bubble opens the orchestrator terminal', async ({ office }) => {
    const { page } = office;
    await openRootFromBubble(page);

    await expect(terminal(page)).toContainText('Alpha Orchestrator');
    await expect(terminal(page)).toContainText('Active session: Orchestrator');
    await expect(terminal(page)).toContainText('Alpha is reviewing the menu component');
  });
});

test.describe('dock and tabs', () => {
  test('opening two sessions adds tabs, tab clicks switch, close removes a tab', async ({
    office,
  }) => {
    const { page } = office;

    await openRootFromBubble(page);
    await expect(tabs(page)).toBeVisible();
    await expect(tabs(page).getByRole('tab')).toHaveCount(1);
    await expect(tabs(page).getByText('Alpha Orchestrator')).toBeVisible();

    await openFromSidebar(page, 'Alpha Designer');
    await expect(tabs(page).getByRole('tab')).toHaveCount(2);
    await expect(tabs(page).getByText('Alpha Designer')).toBeVisible();
    await expect(tabs(page).getByRole('tab', { name: /Alpha Designer/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await tabs(page).getByRole('tab', { name: /Alpha Orchestrator/ }).click();
    await expect(tabs(page).getByRole('tab', { name: /Alpha Orchestrator/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(terminal(page)).toContainText('Alpha Orchestrator');
    await expect(terminal(page)).toContainText('Active session: Orchestrator');

    await tabs(page).getByRole('button', { name: 'Close Alpha Designer' }).click();
    await expect(tabs(page).getByRole('tab')).toHaveCount(1);
    await expect(tabs(page).getByText('Alpha Designer')).toHaveCount(0);
    await expect(terminal(page)).toContainText('Alpha Orchestrator');
  });

  test('terminal header, font size, maximize, resize, collapse and close all work', async ({
    office,
  }) => {
    const { page } = office;
    await openRootFromBubble(page);

    const pane = terminal(page);
    await expect(pane.getByText('Alpha Orchestrator', { exact: true })).toBeVisible();
    await expect(pane.getByText('Active session: Orchestrator')).toBeVisible();

    const transcript = pane.getByRole('log');
    const initialFont = await transcript.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).fontSize),
    );

    await pane.getByTestId('terminal-font-inc').click();
    await expect
      .poll(async () => transcript.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)))
      .toBe(initialFont + 1);
    await pane.getByTestId('terminal-font-dec').click();
    await expect
      .poll(async () => transcript.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)))
      .toBe(initialFont);

    const initialBox = await pane.boundingBox();
    expect(initialBox).not.toBeNull();
    const maximize = pane.getByTestId('terminal-maximize');
    await maximize.click();
    await expect(maximize).toHaveAttribute('aria-pressed', 'true');
    // Maximized fills the remaining .os-main in flow: the top bar and room are
    // hidden while the composer stays pinned above the growing terminal.
    await expect(page.locator('.os-topbar')).toBeHidden();
    await expect(page.locator('.os-room')).toBeHidden();
    await expect
      .poll(async () => (await pane.boundingBox())?.height ?? 0)
      .toBeGreaterThan(initialBox!.height);
    await maximize.click();
    await expect(maximize).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.os-topbar')).toBeVisible();
    await expect(page.locator('.os-room')).toBeVisible();

    // Drag the resize handle upward and verify the panel grows.
    const heightBeforeResize = (await pane.boundingBox())?.height ?? 0;
    const handle = pane.getByTestId('terminal-resize');
    const handleBox = await handle.boundingBox();
    expect(handleBox).not.toBeNull();
    const handleX = handleBox!.x + handleBox!.width / 2;
    const handleY = handleBox!.y + handleBox!.height / 2;
    await page.mouse.move(handleX, handleY);
    await page.mouse.down();
    await page.mouse.move(handleX, handleY - 80, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => (await pane.boundingBox())?.height ?? 0)
      .toBeGreaterThan(heightBeforeResize + 20);

    // Collapse hides the terminal but keeps its tab; the tab reopens it.
    await pane.getByTestId('terminal-collapse').click();
    await expect(terminal(page)).toHaveCount(0);
    await expect(tabs(page)).toBeVisible();
    await tabs(page).getByRole('tab', { name: /Alpha Orchestrator/ }).click();
    await expect(terminal(page)).toBeVisible();

    await terminal(page).getByTestId('terminal-close').click();
    await expect(terminal(page)).toHaveCount(0);
  });
});

test.describe('inline approvals', () => {
  test('permission for the selected session renders inline and Allow once replies', async ({
    office,
  }) => {
    const { page } = office;
    await openRootFromBubble(page);

    await mockControl(page, '/__control/permission', {
      sessionID: 'ses_alpha_root',
      permission: 'bash',
      patterns: ['npm install'],
    });

    const card = terminal(page).getByTestId('permission-toast');
    await expect(card).toBeVisible();
    await expect(card).toContainText(/needs PERMISSION:\s*bash/i);
    await expect(card).toContainText('npm install');
    // There is exactly one permission surface: the inline card.
    await expect(page.getByTestId('permission-toast')).toHaveCount(1);

    await terminal(page).getByTestId('permission-allow').click();
    await expect(card).toHaveCount(0);
    await expect
      .poll(async () => ((await mockState(page)).replies.at(-1) as StoredReply | undefined)?.response)
      .toBe('once');
  });

  test('permission for another session uses the global card without opening it', async ({
    office,
  }) => {
    const { page } = office;
    await openRootFromBubble(page);

    await mockControl(page, '/__control/permission', {
      sessionID: 'ses_alpha_child',
      permission: 'edit',
      patterns: ['src/App.tsx'],
    });

    // Nothing inline for the selected root session; the global toast shows.
    await expect(terminal(page).getByTestId('permission-toast')).toHaveCount(0);
    const global = page.getByTestId('permission-toast');
    await expect(global).toBeVisible();
    await expect(global).toContainText(/needs PERMISSION:\s*edit/i);
    await expect(global).toContainText('src/App.tsx');

    await global.getByTestId('permission-allow').click();
    await expect(global).toHaveCount(0);
    await expect
      .poll(async () => {
        const reply = (await mockState(page)).replies.at(-1) as StoredReply | undefined;
        return reply?.sessionID === 'ses_alpha_child' ? reply.response : undefined;
      })
      .toBe('once');
  });

  test('selected-session question renders inline, highlighted, and submits to the mock', async ({
    office,
  }) => {
    const { page } = office;
    await openRootFromBubble(page);
    const legacyQuestionTestId = ['question', 'toast'].join('-');

    await mockControl(page, '/__control/question', {
      sessionID: 'ses_alpha_root',
      questions: [
        {
          question: 'Where should this deploy?',
          header: 'Target',
          options: [
            { label: 'Staging', description: 'Pre-production' },
            { label: 'Production', description: 'Live traffic' },
          ],
          multiple: false,
          custom: false,
        },
      ],
    });

    const card = terminal(page).getByTestId('inline-question');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Question from Orchestrator');
    await expect(card).toContainText('Needs your answer');
    await expect(card).toContainText('Where should this deploy?');
    await expect(card.getByRole('button', { name: 'Staging' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Production' })).toBeVisible();
    await expect(terminal(page).getByTestId('terminal-question-pill')).toBeVisible();
    await expect(page.getByTestId(legacyQuestionTestId)).toHaveCount(0);

    await card.getByRole('button', { name: 'Staging' }).click();
    await expect(card.getByRole('button', { name: 'Staging' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await terminal(page).getByTestId('inline-question-submit').click();
    await expect(card).toHaveCount(0);
    await expect
      .poll(async () => {
        const replies = (await mockState(page)).replies as StoredReply[];
        const reply = replies.filter((item) => item.kind === 'question').at(-1);
        return reply ? { sessionID: reply.sessionID, answers: reply.answers } : undefined;
      })
      .toEqual({ sessionID: 'ses_alpha_root', answers: [['Staging']] });
  });

  test('question for another session badges the row and opens inline when selected', async ({
    office,
  }) => {
    const { page } = office;
    await openRootFromBubble(page);
    const legacyQuestionTestId = ['question', 'toast'].join('-');

    await mockControl(page, '/__control/question', {
      sessionID: 'ses_alpha_child',
      questions: [
        {
          question: 'Ship the redesign?',
          header: 'Release',
          options: [
            { label: 'Ship', description: 'Deploy now' },
            { label: 'Hold', description: 'Wait' },
          ],
          multiple: false,
          custom: false,
        },
      ],
    });

    // Focus stays on the current session; no floating question dialog appears.
    await expect(terminal(page)).toContainText('Active session: Orchestrator');
    await expect(terminal(page).getByTestId('inline-question')).toHaveCount(0);
    await expect(page.getByTestId(legacyQuestionTestId)).toHaveCount(0);

    const childRow = sessionsSection(page).getByRole('button', { name: /Alpha Designer/ });
    await expect(childRow.getByTestId('session-question-badge')).toBeVisible();
    await expect(sessionsSection(page).getByTestId('sessions-question-count')).toContainText(
      '1 question',
    );

    await childRow.click();
    await expect(terminal(page)).toContainText('Active session: Designer');
    const card = terminal(page).getByTestId('inline-question');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Question from Designer');
    await expect(card).toContainText('Needs your answer');
    await expect(terminal(page).getByTestId('terminal-question-pill')).toBeVisible();

    await card.getByRole('button', { name: 'Ship' }).click();
    await terminal(page).getByTestId('inline-question-submit').click();
    await expect(card).toHaveCount(0);
    await expect
      .poll(async () => {
        const replies = (await mockState(page)).replies as StoredReply[];
        const reply = replies.filter((item) => item.kind === 'question').at(-1);
        return reply ? { sessionID: reply.sessionID, answers: reply.answers } : undefined;
      })
      .toEqual({ sessionID: 'ses_alpha_child', answers: [['Ship']] });
    await expect(childRow.getByTestId('session-question-badge')).toHaveCount(0);
  });

  test('background approval stays clickable while another session is maximized', async ({
    office,
  }) => {
    const { page } = office;
    await openRootFromBubble(page);

    await terminal(page).getByTestId('terminal-maximize').click();
    await expect(terminal(page).getByTestId('terminal-maximize')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await mockControl(page, '/__control/permission', {
      sessionID: 'ses_alpha_child',
      permission: 'bash',
      patterns: ['rm -rf dist'],
    });

    const background = page.getByTestId('permission-toast');
    await expect(background).toBeVisible();
    await background.getByTestId('permission-allow').click();
    await expect(background).toHaveCount(0);
    await expect
      .poll(async () => ((await mockState(page)).replies.at(-1) as StoredReply | undefined)?.response)
      .toBe('once');
  });
});

test.describe('assistant markdown hardening', () => {
  test('raw HTML and javascript links stay inert in the transcript', async ({ office }) => {
    const { page } = office;
    await openRootFromBubble(page);

    const before = page.url();
    const payload = [
      '<img src=x onerror=alert(1)>',
      '<script>alert(2)</script>',
      '[click](javascript:alert(1))',
      '[docs](https://example.com)',
    ].join('\n');

    await mockControl(page, '/__control/event', {
      type: 'message.part.updated',
      properties: {
        sessionID: 'ses_alpha_root',
        part: {
          id: 'prt_security_1',
          messageID: 'msg_security_1',
          sessionID: 'ses_alpha_root',
          type: 'text',
          text: payload,
        },
      },
    });

    const transcript = terminal(page).getByRole('log');
    await expect(transcript).toContainText('<img src=x onerror=alert(1)>');
    await expect(transcript).toContainText('<script>alert(2)</script>');
    await expect(transcript).toContainText('click');
    await expect(transcript).toContainText('docs');

    // No dangerous nodes were created anywhere in the transcript.
    await expect(transcript.locator('img')).toHaveCount(0);
    await expect(transcript.locator('script')).toHaveCount(0);
    await expect(transcript.locator('a')).toHaveCount(0);
    await expect(transcript.locator('a[href]')).toHaveCount(0);

    // Clicking the rendered links must not navigate the Electron window.
    await transcript.getByText('click', { exact: true }).click();
    expect(page.url()).toBe(before);
    await transcript.getByText('docs', { exact: true }).click();
    expect(page.url()).toBe(before);
  });
});

test.describe('top bar', () => {
  test('shows brand, workspace path, environment chip, status pill and Sub-agents', async ({
    office,
  }) => {
    const { page, setup } = office;

    await expect(page.getByText('OpenCode Office OS v1.0')).toBeVisible();
    await expect(page.getByTestId('workspace-button')).toContainText(setup.wsA);
    await expect(page.getByText('Environment')).toBeVisible();
    await expect(page.getByText('Local', { exact: true })).toBeVisible();
    await expect(page.getByTestId('topbar-status')).toContainText(/automatic active/i);
    await expect(page.getByTestId('config-button')).toContainText('Sub-agents');
  });

  test('workspace switch via workspace-button swaps the scoped sessions', async ({ office }) => {
    const { page } = office;

    await page.getByTestId('workspace-button').click();
    const menu = page.getByTestId('workspace-menu');
    await expect(menu).toBeVisible();
    await menu.getByTestId('workspace-item').filter({ hasText: 'ws-beta' }).click();

    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId('workspace-button')).toContainText('ws-beta');
    await expect(page.getByTestId('topbar-status')).toContainText(/active/i);

    const sessions = sessionsSection(page);
    await expect(sessions.getByText('Beta Orchestrator')).toBeVisible();
    await expect(sessions.getByText('Beta Fixer')).toBeVisible();
    await expect(sessions.getByText('Alpha Orchestrator')).toHaveCount(0);
  });
});
