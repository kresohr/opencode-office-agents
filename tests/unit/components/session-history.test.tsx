import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SessionHistory } from '../../../src/ui/SessionHistory';
import { useStore } from '../../../src/state/store';
import type { OpencodeSession } from '../../../src/shared/types';

vi.mock('../../../src/lib/office', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  abortSession: vi.fn(),
  getState: vi.fn(),
  listMessages: vi.fn(),
  listSessions: vi.fn(),
  onEvent: vi.fn(),
  onState: vi.fn(),
  prompt: vi.fn(),
  replyPermission: vi.fn(),
  request: vi.fn(),
  restartServer: vi.fn(),
  pickWorkspace: vi.fn(),
  setWorkspace: vi.fn(),
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
}));

import * as office from '../../../src/lib/office';

const WS = '/ws-alpha';

function session(id: string, over: Partial<OpencodeSession> = {}): OpencodeSession {
  return {
    id,
    title: id,
    version: 'test',
    directory: WS,
    agent: 'orchestrator',
    time: { created: 1, updated: 1 },
    ...over,
  };
}

const fixtures: OpencodeSession[] = [
  session('ses_root', { title: 'Alpha Orchestrator', created: undefined, time: { created: 100, updated: 500 } } as Partial<OpencodeSession>),
  session('ses_child', {
    title: 'Alpha Designer',
    parentID: 'ses_root',
    agent: 'designer',
    time: { created: 200, updated: 400 },
  }),
  session('ses_legacy', {
    title: 'Legacy Investigation',
    time: { created: 10, updated: 20 },
  }),
  session('ses_beta', {
    title: 'Beta Orchestrator',
    directory: '/ws-beta',
    time: { created: 300, updated: 300 },
  }),
];

beforeEach(() => {
  vi.mocked(office.listSessions).mockReset();
  vi.mocked(office.listSessions).mockResolvedValue(fixtures as never);
  vi.mocked(office.listMessages).mockReset();
  vi.mocked(office.listMessages).mockResolvedValue([]);
  vi.mocked(office.apiPost).mockReset();
  useStore.setState({
    office: { status: 'active', serverUrl: 'http://x', workspace: WS, port: 1 },
    sessions: fixtures,
    selectedSession: null,
    messages: {},
    historyOpen: false,
    mode: '',
    model: null,
  });
});

async function openPanel() {
  const user = userEvent.setup();
  render(<SessionHistory />);
  await user.click(screen.getByTestId('session-history-button'));
  await screen.findByTestId('session-history-panel');
  return user;
}

function rect(top: number, height: number, left = 0, width = 200): DOMRect {
  return {
    x: left,
    y: top,
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

/**
 * jsdom has no layout: mock the trigger + panel boxes and the viewport so the
 * placement effect can measure. Keyed by data-testid so unrelated elements
 * (inputs, rows) simply report an empty box.
 */
function mockHistoryGeometry(opts: {
  viewport: number;
  triggerTop: number;
  triggerHeight: number;
  panelHeight: number;
}) {
  vi.stubGlobal('innerHeight', opts.viewport);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const id = this.getAttribute('data-testid');
    if (id === 'session-history-button') return rect(opts.triggerTop, opts.triggerHeight);
    if (id === 'session-history-panel') return rect(opts.triggerTop - opts.panelHeight, opts.panelHeight);
    return rect(0, 0);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SessionHistory', () => {
  it('groups current and past sessions and hides other workspaces', async () => {
    await openPanel();
    const panel = screen.getByTestId('session-history-panel');

    expect(within(panel).getByText('CURRENT')).toBeInTheDocument();
    expect(within(panel).getByText('PAST SESSIONS')).toBeInTheDocument();
    expect(within(panel).getByText('Alpha Orchestrator')).toBeInTheDocument();
    expect(within(panel).getByText('Alpha Designer')).toBeInTheDocument();
    expect(within(panel).getByText('Legacy Investigation')).toBeInTheDocument();
    expect(within(panel).queryByText('Beta Orchestrator')).not.toBeInTheDocument();
  });

  it('refreshes sessions when opened', async () => {
    await openPanel();
    await waitFor(() => expect(office.listSessions).toHaveBeenCalled());
  });

  it('filters by title and agent', async () => {
    const user = await openPanel();
    const panel = screen.getByTestId('session-history-panel');

    await user.type(screen.getByTestId('session-history-search'), 'designer');
    await waitFor(() =>
      expect(within(panel).getAllByTestId('session-history-item')).toHaveLength(1),
    );
    expect(within(panel).getByText('Alpha Designer')).toBeInTheDocument();

    await user.clear(screen.getByTestId('session-history-search'));
    await user.type(screen.getByTestId('session-history-search'), 'zzz');
    expect(within(panel).queryByTestId('session-history-item')).not.toBeInTheDocument();
    expect(within(panel).getByText(/no matching sessions/i)).toBeInTheDocument();
  });

  it('opens a session and closes the panel', async () => {
    const user = await openPanel();
    await user.click(screen.getByText('Legacy Investigation'));

    expect(useStore.getState().historyOpen).toBe(false);
    expect(useStore.getState().selectedSession).toBe('ses_legacy');
    await waitFor(() => expect(office.listMessages).toHaveBeenCalledWith('ses_legacy'));
  });

  it('creates a new session from the panel', async () => {
    const created = session('ses_new', { title: 'Office Session', time: { created: 999, updated: 999 } });
    vi.mocked(office.apiPost).mockResolvedValue(created as never);
    const user = await openPanel();

    await user.click(screen.getByTestId('session-history-new'));

    await waitFor(() => expect(office.apiPost).toHaveBeenCalledWith('/session', expect.any(Object)));
    expect(useStore.getState().historyOpen).toBe(false);
    expect(useStore.getState().selectedSession).toBe('ses_new');
  });

  it('shows the empty state when the workspace has no sessions', async () => {
    vi.mocked(office.listSessions).mockResolvedValue([] as never);
    useStore.setState({ sessions: [] });
    await openPanel();
    expect(screen.getByTestId('session-history-empty')).toBeInTheDocument();
  });

  it('closes with Escape and the close button', async () => {
    const user = await openPanel();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useStore.getState().historyOpen).toBe(false);

    await user.click(screen.getByTestId('session-history-button'));
    await user.click(await screen.findByTestId('session-history-close'));
    expect(useStore.getState().historyOpen).toBe(false);
  });

  it('supports arrow navigation and Enter selection', async () => {
    await openPanel();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Enter' });

    await waitFor(() => expect(useStore.getState().selectedSession).not.toBeNull());
    expect(useStore.getState().selectedSession).toBe('ses_root');
  });

  it('renders each row as a plain text label without badges or new-tab buttons', async () => {
    await openPanel();
    const panel = screen.getByTestId('session-history-panel');

    expect(within(panel).queryByText('SUB')).not.toBeInTheDocument();
    expect(within(panel).queryByText('ACTIVE')).not.toBeInTheDocument();
    expect(within(panel).queryByText('NEW TAB')).not.toBeInTheDocument();
    expect(within(panel).queryByTestId('session-open-in-tab')).not.toBeInTheDocument();

    const items = within(panel).getAllByTestId('session-history-item');
    for (const item of items) {
      expect(item.className).toContain('session-history-item');
      expect(item.querySelector('.session-history-dot')).toBeNull();
      expect(item.querySelector('.session-history-row2')).toBeNull();
    }
    // Full titles are rendered as text, not tucked behind a tooltip.
    expect(within(panel).getByText('Alpha Designer')).toBeVisible();
  });

  it('falls back to the agent label when a session has no title', async () => {
    const untitled = session('ses_untitled', {
      title: '',
      agent: 'designer',
      time: { created: 50, updated: 60 },
    });
    const withUntitled = [...fixtures, untitled];
    vi.mocked(office.listSessions).mockResolvedValue(withUntitled as never);
    useStore.setState({ sessions: withUntitled });
    await openPanel();
    const panel = screen.getByTestId('session-history-panel');
    expect(within(panel).getByText('Designer')).toBeInTheDocument();
  });

  it('marks the selected session row as active', async () => {
    useStore.setState({ selectedSession: 'ses_root' });
    await openPanel();

    const item = screen
      .getAllByTestId('session-history-item')
      .find((el) => el.getAttribute('data-session-id') === 'ses_root');

    expect(item).toBeDefined();
    expect(item).toHaveAttribute('aria-selected', 'true');
    expect(item?.className).toContain('is-active');
  });

  it('refreshes on demand', async () => {
    const user = await openPanel();
    vi.mocked(office.listSessions).mockClear();
    await user.click(screen.getByTestId('session-history-refresh'));
    await waitFor(() => expect(office.listSessions).toHaveBeenCalled());
  });

  it('opens upward when there is room above the trigger', async () => {
    mockHistoryGeometry({ viewport: 900, triggerTop: 700, triggerHeight: 28, panelHeight: 300 });

    await openPanel();

    const panel = screen.getByTestId('session-history-panel');
    expect(panel).toHaveAttribute('data-placement', 'up');
    // min(380, round(900 * 0.36)) = 324, and 680px is available above.
    expect(panel.style.maxHeight).toBe('324px');
  });

  it('opens downward when the trigger is near the top of a short viewport', async () => {
    mockHistoryGeometry({ viewport: 500, triggerTop: 60, triggerHeight: 28, panelHeight: 300 });

    await openPanel();

    const panel = screen.getByTestId('session-history-panel');
    expect(panel).toHaveAttribute('data-placement', 'down');
    // min(380, round(500 * 0.36)) = 180, capped to the space below (392px).
    expect(panel.style.maxHeight).toBe('180px');
  });
});
