import { expect, test } from '../fixtures/fixtures';
import { mockControl, officeState } from '../fixtures/harness';
import type { Page } from '@playwright/test';

/** Persist a real child session so a background refetch cannot drop it. */
async function createChild(page: Page, title: string): Promise<string> {
  const state = await officeState(page);
  if (!state.port) throw new Error('mock server port unavailable');
  const res = await fetch(`http://127.0.0.1:${state.port}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, agent: 'fixer', parentID: 'ses_alpha_root' }),
  });
  if (!res.ok) throw new Error(`create session failed: ${res.status}`);
  return ((await res.json()) as { id: string }).id;
}

async function setStatus(page: Page, sessionID: string, type: 'busy' | 'idle'): Promise<void> {
  await mockControl(page, '/__control/event', {
    type: 'session.status',
    properties: { sessionID, status: { type } },
  });
}

async function activeCount(page: Page): Promise<number> {
  return page.$$eval('[data-testid="agent-state"]', (els) =>
    els.filter((el) => (el as HTMLElement).dataset.state === 'active').length,
  );
}

async function debugValue<T = number>(page: Page, key: string): Promise<T> {
  return page.evaluate((k) => {
    const canvas = document.querySelector('[data-testid="office-canvas"]') as HTMLElement | null;
    const debug = JSON.parse(canvas?.dataset.debug ?? '{}') as Record<string, unknown>;
    return debug[k] as T;
  }, key);
}

async function expectBubblesMatchMarkers(page: Page): Promise<void> {
  // While any agent is working the sofas are empty and idle agents are hidden,
  // so only working ("active") markers should have a bubble.
  const activeIds = (
    await page.$$eval('[data-testid="agent-state"]', (els) =>
      els
        .filter((el) => (el as HTMLElement).dataset.state === 'active')
        .map((el) => (el as HTMLElement).dataset.sessionId ?? ''),
    )
  ).sort();
  const bubbleIds = (
    await page.$$eval('[data-testid="bubble"]', (els) =>
      els.map((el) => (el as HTMLElement).dataset.sessionId ?? ''),
    )
  ).sort();
  expect(bubbleIds).toEqual(activeIds);
}

/**
 * The physical office only has ten desks. When more than ten agents work at
 * once buildScene must spill into a second room, fit both rooms in the
 * viewport, and expose the zoom controls.
 */
test('more than ten working agents open a second fitted room', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('office-canvas')).toBeVisible();

  // Persist the workers through POST /session (not just an SSE event) so a
  // background session refetch cannot drop them while the test polls.
  const state = await officeState(page);
  if (!state.port) throw new Error('mock server port unavailable');
  const workers: string[] = [];
  for (let i = 0; i < 10; i++) {
    const res = await fetch(`http://127.0.0.1:${state.port}/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: `Multi Worker ${i}`,
        agent: 'fixer',
        parentID: 'ses_alpha_root',
      }),
    });
    if (!res.ok) throw new Error(`create session failed: ${res.status}`);
    workers.push(((await res.json()) as { id: string }).id);
  }
  for (const sessionID of [...workers, 'ses_alpha_root']) {
    await mockControl(page, '/__control/event', {
      type: 'session.status',
      properties: { sessionID, status: { type: 'busy' } },
    });
  }

  // Root + ten children are working; the original child stays idle on a spot.
  await expect
    .poll(async () =>
      page.$$eval('[data-testid="agent-state"]', (els) =>
        els.filter((el) => (el as HTMLElement).dataset.state === 'active').length,
      ),
    )
    .toBe(11);
  await expect(page.getByTestId('agent-state')).toHaveCount(12);

  const nonBaseRooms = await page.$$eval('[data-testid="agent-state"]', (els) =>
    els.filter((el) => Number((el as HTMLElement).dataset.room) > 0).length,
  );
  expect(nonBaseRooms).toBe(1);

  await expect
    .poll(async () =>
      page.evaluate(() => {
        const canvas = document.querySelector('[data-testid="office-canvas"]') as HTMLElement | null;
        return JSON.parse(canvas?.dataset.debug ?? '{}').rooms;
      }),
    )
    .toBe(2);

  // While agents are working, idle agents are hidden (empty sofas → no bubble),
  // so bubbles are a 1:1 mirror of the working ("active") markers only.
  const activeIds = (
    await page.$$eval('[data-testid="agent-state"]', (els) =>
      els
        .filter((el) => (el as HTMLElement).dataset.state === 'active')
        .map((el) => (el as HTMLElement).dataset.sessionId ?? ''),
    )
  ).sort();
  const bubbleIds = (
    await page.$$eval('[data-testid="bubble"]', (els) =>
      els.map((el) => (el as HTMLElement).dataset.sessionId ?? ''),
    )
  ).sort();
  expect(bubbleIds).toEqual(activeIds);

  const controls = page.getByTestId('zoom-controls');
  await expect(controls).toBeVisible();
  await expect(controls.getByRole('button')).toHaveCount(3);
  await controls.getByRole('button', { name: 'Zoom in' }).click();
  await controls.getByRole('button', { name: 'Fit rooms' }).click();
});

test('few agents never open a second room', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('agent-state')).toHaveCount(2);

  // Root + seeded designer + two more = four working agents.
  const extra = [await createChild(page, 'few-1'), await createChild(page, 'few-2')];
  await expect(page.getByTestId('agent-state')).toHaveCount(4);

  for (const id of ['ses_alpha_root', 'ses_alpha_child', ...extra]) {
    await setStatus(page, id, 'busy');
  }
  await expect.poll(() => activeCount(page)).toBe(4);

  expect(await debugValue(page, 'rooms')).toBe(1);
  expect(await debugValue(page, 'working')).toBe(4);
  await expect(page.getByTestId('zoom-controls')).toHaveCount(0);
  await expectBubblesMatchMarkers(page);
});

test('exactly ten working agents keep a single room', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('agent-state')).toHaveCount(2);

  // Seeded designer + eight new children + root = ten working agents. They
  // are idle (sofa-capped) until the busy events land.
  const workers: string[] = [];
  for (let i = 0; i < 8; i++) workers.push(await createChild(page, `ten-${i}`));

  for (const id of ['ses_alpha_root', 'ses_alpha_child', ...workers]) {
    await setStatus(page, id, 'busy');
  }
  await expect.poll(() => activeCount(page)).toBe(10);
  await expect(page.getByTestId('agent-state')).toHaveCount(10);

  expect(await debugValue(page, 'rooms')).toBe(1);
  expect(await debugValue(page, 'working')).toBe(10);
  await expect(page.getByTestId('zoom-controls')).toHaveCount(0);
  await expectBubblesMatchMarkers(page);
});

test('collapses back to one room when work drains below eleven', async ({ office }) => {
  const { page } = office;
  await expect(page.getByTestId('agent-state')).toHaveCount(2);

  // Reach eleven working agents => two fitted rooms. Idle sessions are
  // sofa-capped until the busy events land.
  const workers: string[] = [];
  for (let i = 0; i < 10; i++) workers.push(await createChild(page, `collapse-${i}`));

  for (const id of ['ses_alpha_root', ...workers]) {
    await setStatus(page, id, 'busy');
  }
  await expect.poll(() => activeCount(page)).toBe(11);
  await expect.poll(() => debugValue(page, 'rooms')).toBe(2);
  await expect(page.getByTestId('zoom-controls')).toBeVisible();

  // Most agents stop working: the room count must collapse back to one, the
  // fit must reset, and the zoom controls must disappear.
  for (const id of workers) await setStatus(page, id, 'idle');
  await expect.poll(() => activeCount(page)).toBe(1);
  await expect.poll(() => debugValue(page, 'rooms')).toBe(1);
  await expect.poll(() => debugValue(page, 'working')).toBe(1);
  await expect(page.getByTestId('zoom-controls')).toHaveCount(0);

  // One desk (root) + five capped sofa seats, and every bubble mirrors a item.
  await expect(page.getByTestId('agent-state')).toHaveCount(6);
  await expect(page.getByTestId('bubble')).toHaveCount(6);
  await expectBubblesMatchMarkers(page);
});
