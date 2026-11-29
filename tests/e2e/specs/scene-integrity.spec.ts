import { expect, test } from '../fixtures/fixtures';
import { mockControl, officeState } from '../fixtures/harness';

interface AgentState {
  session: string;
  kind: string;
  room: number;
  desk: number | null;
  spot: number | null;
  state: string;
  facing: string;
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
        facing: node.dataset.facing ?? '',
      };
    }),
  );
}

async function bubbleSessions(page: import('@playwright/test').Page): Promise<string[]> {
  return page.$$eval('[data-testid="bubble"]', (els) =>
    els.map((el) => (el as HTMLElement).dataset.sessionId ?? ''),
  );
}

async function sceneDebug(
  page: import('@playwright/test').Page,
): Promise<{ rooms: number; items: number; working: number }> {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="office-canvas"]') as HTMLElement | null;
    return JSON.parse(canvas?.dataset.debug ?? '{}');
  });
}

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

/**
 * Create a real session through the mock server's POST /session endpoint.
 * Unlike a raw `session.created` event this persists in the server's session
 * list, so a subsequent refetch does not silently drop the agent mid-test.
 */
async function createChild(
  page: import('@playwright/test').Page,
  title: string,
): Promise<string> {
  const state = await officeState(page);
  if (!state.port) throw new Error('mock server port unavailable');
  const res = await fetch(`http://127.0.0.1:${state.port}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, agent: 'fixer', parentID: 'ses_alpha_root' }),
  });
  if (!res.ok) throw new Error(`create session failed: ${res.status}`);
  const session = (await res.json()) as { id: string };
  return session.id;
}

/** Every bubble must correspond to a rendered agent-state marker and vice versa. */
async function expectBubblesMatchMarkers(page: import('@playwright/test').Page): Promise<void> {
  const markers = (await agentStates(page)).map((s) => s.session).sort();
  const bubbles = (await bubbleSessions(page)).sort();
  expect(bubbles).toEqual(markers);
}

test('idle agents use one sofa item each and never open a room', async ({ office }) => {
  const { page } = office;

  await expect(page.getByTestId('agent-state')).toHaveCount(2);
  let states = await agentStates(page);
  expect(states).toHaveLength(2);
  for (const s of states) {
    expect(s.kind).toBe('sofa');
    expect(s.room).toBe(0);
    expect(s.desk).toBeNull();
    expect(s.spot).not.toBeNull();
    expect(s.state).toBe('idle');
  }
  await expect(page.getByTestId('bubble')).toHaveCount(2);
  await expectBubblesMatchMarkers(page);
  expect((await sceneDebug(page)).rooms).toBe(1);
  await expect(page.getByTestId('zoom-controls')).toHaveCount(0);

  // Five more idle agents would previously have spilled into an invisible
  // second room and produced orphan bubbles. They are now capped at the five
  // baked-in sofa seats: no extra scene items and no extra room.
  for (let i = 0; i < 5; i++) {
    await createChild(page, `idle-extra-${i}`);
  }
  await expect(page.getByTestId('agent-state')).toHaveCount(5);
  await expect(page.getByTestId('bubble')).toHaveCount(5);
  await expectBubblesMatchMarkers(page);

  states = await agentStates(page);
  expect(states.every((s) => s.kind === 'sofa' && s.room === 0)).toBe(true);
  expect(new Set(states.map((s) => s.spot)).size).toBe(5);
  expect((await sceneDebug(page)).rooms).toBe(1);
  await expect(page.getByTestId('zoom-controls')).toHaveCount(0);
});

test('working agents face their desk monitor on left and right desks', async ({ office }) => {
  const { page } = office;

  await expect(page.getByTestId('agent-state')).toHaveCount(2);
  const workerId = await createChild(page, 'worker-two');

  for (const id of ['ses_alpha_root', 'ses_alpha_child', workerId]) {
    await setSessionStatus(page, id, 'busy');
  }

  await expect
    .poll(async () => (await agentStates(page)).filter((s) => s.state === 'active').length)
    .toBe(3);

  const states = await agentStates(page);
  const bySession = new Map(states.map((s) => [s.session, s]));

  const desk1 = bySession.get('ses_alpha_root');
  expect(desk1?.kind).toBe('desk');
  expect(desk1?.desk).toBe(1);
  expect(desk1?.facing).toBe('left');

  const desk2 = bySession.get('ses_alpha_child');
  expect(desk2?.kind).toBe('desk');
  expect(desk2?.desk).toBe(2);
  expect(desk2?.facing).toBe('left');

  const desk3 = bySession.get(workerId);
  expect(desk3?.kind).toBe('desk');
  expect(desk3?.desk).toBe(3);
  expect(desk3?.facing).toBe('right');

  await expectBubblesMatchMarkers(page);
  expect((await sceneDebug(page)).rooms).toBe(1);
});
