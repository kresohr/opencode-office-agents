import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TopBar } from '../../../src/ui/TopBar';
import { useStore } from '../../../src/state/store';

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
  getUsage: vi.fn(),
  pickWorkspace: vi.fn(),
  openProject: vi.fn(),
  activateProject: vi.fn(),
  closeProject: vi.fn(),
  setWorkspace: vi.fn(),
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
}));

import * as office from '../../../src/lib/office';

beforeEach(() => {
  vi.mocked(office.pickWorkspace).mockReset();
  vi.mocked(office.openProject).mockReset();
  vi.mocked(office.activateProject).mockReset();
  vi.mocked(office.closeProject).mockReset();
  vi.mocked(office.setWorkspace).mockReset();
  vi.mocked(office.restartServer).mockReset();
  vi.mocked(office.getUsage).mockReset();
  vi.mocked(office.getUsage).mockResolvedValue({
    provider: 'opencode-go',
    available: true,
    remainingPercent: 80,
    usedPercent: 20,
    updatedAt: Date.now(),
  });
  vi.mocked(office.apiGet).mockReset();
  vi.mocked(office.apiGet).mockResolvedValue([] as never);
  vi.mocked(office.listSessions).mockReset();
  vi.mocked(office.listSessions).mockResolvedValue([]);
  useStore.setState({
    office: {
      status: 'active',
      serverUrl: 'http://x',
      workspace: '/ws-alpha',
      port: 1,
      recentWorkspaces: ['/ws-alpha', '/ws-beta', '/ws-gamma'],
    },
    sessions: [],
    selectedSession: null,
    messages: {},
    permissions: [],
    mode: '',
    model: null,
    ready: true,
  });
});

describe('TopBar', () => {
  it('shows the brand, workspace and active status', () => {
    render(<TopBar onOpenConfig={() => {}} />);
    expect(screen.getByText(/OpenCode Office OS v1\.0/i)).toBeInTheDocument();
    expect(screen.getByTestId('workspace-button')).toHaveTextContent('/ws-alpha');
    expect(screen.getByTestId('topbar-status')).toHaveTextContent(/automatic active/i);
  });

  it('maps starting/error statuses to labels', () => {
    useStore.setState({ office: { status: 'starting', serverUrl: null, workspace: '/ws', port: null } });
    const { rerender } = render(<TopBar onOpenConfig={() => {}} />);
    expect(screen.getByTestId('topbar-status')).toHaveTextContent(/starting/i);

    useStore.setState({ office: { status: 'error', serverUrl: null, workspace: '/ws', port: null } });
    rerender(<TopBar onOpenConfig={() => {}} />);
    expect(screen.getByTestId('topbar-status')).toHaveTextContent(/server error/i);
  });

  it('opens the subagent config modal', async () => {
    const onOpenConfig = vi.fn();
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={onOpenConfig} />);
    await user.click(screen.getByTestId('config-button'));
    expect(onOpenConfig).toHaveBeenCalledOnce();
  });

  it('restarts the server when the status pill is clicked', async () => {
    vi.mocked(office.restartServer).mockResolvedValue({
      status: 'active',
      serverUrl: 'http://x',
      workspace: '/ws-alpha',
      port: 1,
    });
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} />);
    await user.click(screen.getByTestId('topbar-status'));
    await waitFor(() => expect(office.restartServer).toHaveBeenCalled());
  });

  it('opens the workspace dropdown instead of the native picker', async () => {
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} />);

    await user.click(screen.getByTestId('workspace-button'));

    expect(office.pickWorkspace).not.toHaveBeenCalled();
    const menu = screen.getByTestId('workspace-menu');
    expect(menu).toBeInTheDocument();
    expect(within(menu).getAllByTestId('workspace-item')).toHaveLength(3);
    expect(within(menu).getByTestId('workspace-browse')).toBeInTheDocument();
    expect(within(menu).getByTestId('workspace-current')).toHaveTextContent(/active/i);
  });

  it('switches through a recent workspace and keeps global caches', async () => {
    useStore.setState({
      activeWorkspace: '/ws-alpha',
      sessions: [
        {
          id: 'ses_old',
          title: 'Old',
          agent: 'orchestrator',
          version: 'test',
          directory: '/ws-alpha',
          time: { created: 1, updated: 1 },
        },
      ],
      selectedSession: 'ses_old',
      messages: { ses_old: [] },
    });
    vi.mocked(office.openProject).mockResolvedValue({
      status: 'active',
      serverUrl: 'http://y',
      workspace: '/ws-beta',
      activeWorkspace: '/ws-beta',
      projects: [{ workspace: '/ws-beta', status: 'active', serverUrl: 'http://y', port: 2 }],
      port: 2,
      recentWorkspaces: ['/ws-beta', '/ws-alpha', '/ws-gamma'],
    });

    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} />);
    await user.click(screen.getByTestId('workspace-button'));
    const menu = screen.getByTestId('workspace-menu');
    await user.click(within(menu).getAllByTestId('workspace-item')[1]);

    await waitFor(() => expect(office.openProject).toHaveBeenCalledWith('/ws-beta'));
    await waitFor(() => expect(useStore.getState().office?.workspace).toBe('/ws-beta'));
    expect(useStore.getState().sessions).toEqual([]);
    expect(useStore.getState().selectedSession).toBeNull();
    // Transcripts are keyed by session and survive a project switch.
    expect(useStore.getState().messages).toEqual({ ses_old: [] });
    expect(screen.queryByTestId('workspace-menu')).not.toBeInTheDocument();
  });

  it('only Browse launches the native folder picker', async () => {
    vi.mocked(office.pickWorkspace).mockResolvedValue('/ws-new');
    vi.mocked(office.openProject).mockResolvedValue({
      status: 'active',
      serverUrl: 'http://z',
      workspace: '/ws-new',
      activeWorkspace: '/ws-new',
      projects: [{ workspace: '/ws-new', status: 'active', serverUrl: 'http://z', port: 3 }],
      port: 3,
      recentWorkspaces: ['/ws-new', '/ws-alpha'],
    });

    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} />);
    await user.click(screen.getByTestId('workspace-button'));
    await user.click(screen.getByTestId('workspace-browse'));

    await waitFor(() => expect(office.pickWorkspace).toHaveBeenCalledOnce());
    await waitFor(() => expect(office.openProject).toHaveBeenCalledWith('/ws-new'));
  });

  it('does nothing when the folder picker is cancelled', async () => {
    vi.mocked(office.pickWorkspace).mockResolvedValue(null);
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} />);
    await user.click(screen.getByTestId('workspace-button'));
    await user.click(screen.getByTestId('workspace-browse'));

    await waitFor(() => expect(office.pickWorkspace).toHaveBeenCalled());
    expect(office.openProject).not.toHaveBeenCalled();
  });

  it('closes the workspace menu with Escape', async () => {
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} />);
    await user.click(screen.getByTestId('workspace-button'));
    expect(screen.getByTestId('workspace-menu')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('workspace-menu')).not.toBeInTheDocument();
    expect(office.pickWorkspace).not.toHaveBeenCalled();
  });

  it('shows the current workspace even when the recents list is empty', async () => {
    useStore.setState({
      office: { status: 'active', serverUrl: 'http://x', workspace: '/ws-alpha', port: 1, recentWorkspaces: [] },
    });
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} />);
    await user.click(screen.getByTestId('workspace-button'));

    const menu = screen.getByTestId('workspace-menu');
    const rows = within(menu).getAllByTestId('workspace-item');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(/ws-alpha/);
    expect(within(menu).getByTestId('workspace-browse')).toBeInTheDocument();
  });
});
