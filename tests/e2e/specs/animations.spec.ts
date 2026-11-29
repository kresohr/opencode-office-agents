import { expect, test } from '../fixtures/fixtures';
import { mockControl } from '../fixtures/harness';

interface AgentState {
  session: string;
  kind: string;
  room: number;
  desk: number | null;
  spot: number | null;
  state: string;
  frame: string;
}

async function agentStates(page: import('@playwright/test').Page): Promise<AgentState[]> {
  return page.$$eval('[data-testid="agent-state"]', (els) =>
    els.map((el) => {
      const node = el as HTMLElement;
      return {
        session: node.dataset.sessionId ?? '',
        kind: node.dataset.kind ?? '',
        room: Number(node.dataset.room ?? 0),
        desk: node.dataset.deskId ? Number(node.dataset.deskId) : null,
        spot: node.dataset.spotIndex ? Number(node.dataset.spotIndex) : null,
        state: node.dataset.state ?? '',
        frame: node.dataset.frame ?? '',
      };
    }),
  );
}

async function sessionState(
  page: import('@playwright/test').Page,
  sessionID: string,
): Promise<AgentState> {
  const states = await agentStates(page);
  const found = states.find((s) => s.session === sessionID);
  if (!found) throw new Error(`session ${sessionID} not found`);
  return found;
}

/** Emit a `session.status` event through the mock server's SSE control. */
async function setSessionStatus(
  page: import('@playwright/test').Page,
  sessionID: string,
  type: 'busy' | 'idle',
): Promise<void> {
  await mockControl(page, '/__control/event', {
    type: 'session.status',
    properties: { sessionID, status: { type } },
  });
}

test('idle agents lounge on sofa spots, never at a desk', async ({ office }) => {
  const { page } = office;

  await expect(page.getByTestId('agent-state')).toHaveCount(2);
  await expect
    .poll(async () => (await agentStates(page)).filter((s) => s.state === 'active').length)
    .toBe(0);

  const states = await agentStates(page);
  expect(states.map((s) => s.session).sort()).toEqual(['ses_alpha_child', 'ses_alpha_root']);
  // Nothing is working yet: every agent lounges in a baked-in sofa spot and
  // no standing sprite is drawn anywhere.
  for (const s of states) {
    expect(s.kind).toBe('sofa');
    expect(s.desk).toBeNull();
    expect(s.spot).not.toBeNull();
    expect(s.state).toBe('idle');
    expect(s.frame).toMatch(/^char-r0-/);
  }
});

test('only busy agents sit at a desk, and they return to a sofa when the session goes idle', async ({
  office,
}) => {
  const { page } = office;

  await setSessionStatus(page, 'ses_alpha_root', 'busy');
  await expect.poll(async () => (await sessionState(page, 'ses_alpha_root')).state).toBe('active');
  const seated = await sessionState(page, 'ses_alpha_root');
  expect(seated.kind).toBe('desk');
  expect(seated.desk).toBe(1);
  expect(seated.spot).toBeNull();
  expect(seated.frame).toMatch(/^char-r[123]-/);

  // Working bubbles add the current summary, a status icon and a spinner.
  const workingBubble = page.getByTestId('bubble').filter({ hasText: /orchestrator/i });
  await expect(workingBubble).toHaveAttribute('data-working', 'true');
  await expect(workingBubble).toContainText(/reviewing/i);
  await expect(workingBubble.getByTestId('bubble-spinner')).toBeVisible();

  // The child session is still idle, so it keeps lounging on a sofa spot.
  const resting = await sessionState(page, 'ses_alpha_child');
  expect(resting.kind).toBe('sofa');
  expect(resting.desk).toBeNull();
  expect(resting.spot).not.toBeNull();
  expect(resting.state).toBe('idle');
  expect(resting.frame).toMatch(/^char-r0-/);

  await setSessionStatus(page, 'ses_alpha_root', 'idle');
  await expect.poll(async () => (await sessionState(page, 'ses_alpha_root')).state).toBe('idle');
  const lounging = await sessionState(page, 'ses_alpha_root');
  expect(lounging.kind).toBe('sofa');
  expect(lounging.desk).toBeNull();
  expect(lounging.spot).not.toBeNull();
  expect(lounging.frame).toMatch(/^char-r0-/);

  const idleBubble = page.getByTestId('bubble').filter({ hasText: /orchestrator/i });
  await expect(idleBubble).toHaveAttribute('data-working', 'false');
  await expect(idleBubble.getByTestId('bubble-spinner')).toHaveCount(0);
});

test('busy agents change pose on their interval, idle agents do not', async ({ office }) => {
  const { page } = office;

  await setSessionStatus(page, 'ses_alpha_root', 'busy');
  await expect
    .poll(async () => (await agentStates(page)).filter((s) => s.state === 'active').length)
    .toBe(1);

  const before = await agentStates(page);
  const activeBefore = new Map(
    before.filter((s) => s.state === 'active').map((s) => [s.session, s.frame]),
  );
  const idleBefore = new Map(
    before.filter((s) => s.state === 'idle').map((s) => [s.session, s.frame]),
  );

  // Character intervals are 5.2–6.2 s. Sample for ~8 s instead of taking a
  // single snapshot: a frame phase can cross two slots during the window and
  // land back on the initial pose, so sampling is the reliable check.
  let changed = false;
  for (let i = 0; i < 32 && !changed; i++) {
    await page.waitForTimeout(250);
    const current = await agentStates(page);
    for (const state of current) {
      if (state.state === 'active' && activeBefore.get(state.session) !== state.frame) {
        changed = true;
      }
      if (state.state === 'idle' && idleBefore.has(state.session)) {
        expect(state.frame).toBe(idleBefore.get(state.session));
      }
    }
  }
  expect(changed).toBe(true);
});

test('bubbles remain above resting agents and clicking still opens the session', async ({ office }) => {
  const { page } = office;

  const bubble = page.getByTestId('bubble').filter({ hasText: /orchestrator/i });
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveAttribute('data-working', 'false');
  await expect(bubble.getByTestId('bubble-spinner')).toHaveCount(0);
  await bubble.click();
  await expect(page.getByTestId('terminal')).toContainText(/active session/i);
});
