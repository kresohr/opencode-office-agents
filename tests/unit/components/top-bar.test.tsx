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
  getGitBranch: vi.fn(),
  listGitBranches: vi.fn(),
  checkoutGitBranch: vi.fn(),
  createGitBranch: vi.fn(),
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
  checkPrerequisites: vi.fn(),
  acknowledgePrerequisites: vi.fn(),
  openExternal: vi.fn(),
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
  vi.mocked(office.getGitBranch).mockReset();
  vi.mocked(office.getGitBranch).mockResolvedValue(null);
  vi.mocked(office.listGitBranches).mockReset();
  vi.mocked(office.listGitBranches).mockResolvedValue({ current: null, branches: [] });
  vi.mocked(office.checkoutGitBranch).mockReset();
  vi.mocked(office.checkoutGitBranch).mockResolvedValue({
    ok: false,
    error: 'No checkout stub configured',
  });
  vi.mocked(office.createGitBranch).mockReset();
  vi.mocked(office.createGitBranch).mockResolvedValue({
    ok: false,
    error: 'No create stub configured',
  });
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
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    expect(screen.getByText(/OpenCode Office OS v1\.0/i)).toBeInTheDocument();
    expect(screen.getByTestId('workspace-button')).toHaveTextContent('/ws-alpha');
    expect(screen.getByTestId('topbar-status')).toHaveTextContent(/automatic active/i);
  });

  it('shows the current git branch next to the environment chip', async () => {
    vi.mocked(office.getGitBranch).mockResolvedValue('feature/branch-chip');
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    expect(await screen.findByTestId('branch-chip')).toHaveTextContent('feature/branch-chip');
    expect(office.getGitBranch).toHaveBeenCalledWith('/ws-alpha');
  });

  it('hides the branch chip when the workspace is not a git repo', async () => {
    vi.mocked(office.getGitBranch).mockResolvedValue(null);
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    await waitFor(() => expect(office.getGitBranch).toHaveBeenCalledWith('/ws-alpha'));
    expect(screen.queryByTestId('branch-chip')).not.toBeInTheDocument();
  });

  it('maps starting/error statuses to labels', () => {
    useStore.setState({ office: { status: 'starting', serverUrl: null, workspace: '/ws', port: null } });
    const { rerender } = render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    expect(screen.getByTestId('topbar-status')).toHaveTextContent(/starting/i);

    useStore.setState({ office: { status: 'error', serverUrl: null, workspace: '/ws', port: null } });
    rerender(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    expect(screen.getByTestId('topbar-status')).toHaveTextContent(/server error/i);
  });

  it('opens the subagent config modal', async () => {
    const onOpenConfig = vi.fn();
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={onOpenConfig} onOpenSystemCheck={() => {}} />);
    await user.click(screen.getByTestId('config-button'));
    expect(onOpenConfig).toHaveBeenCalledOnce();
  });

  it('opens the system check from the shield button', async () => {
    const onOpenSystemCheck = vi.fn();
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={onOpenSystemCheck} />);

    const button = screen.getByTestId('system-check-button');
    expect(button).toHaveAttribute('aria-label', 'System check');
    expect(button).toHaveAttribute('title', 'System check');

    await user.click(button);
    expect(onOpenSystemCheck).toHaveBeenCalledOnce();
  });

  it('restarts the server when the status pill is clicked', async () => {
    vi.mocked(office.restartServer).mockResolvedValue({
      status: 'active',
      serverUrl: 'http://x',
      workspace: '/ws-alpha',
      port: 1,
    });
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    await user.click(screen.getByTestId('topbar-status'));
    await waitFor(() => expect(office.restartServer).toHaveBeenCalled());
  });

  it('opens the workspace dropdown instead of the native picker', async () => {
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);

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
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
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
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    await user.click(screen.getByTestId('workspace-button'));
    await user.click(screen.getByTestId('workspace-browse'));

    await waitFor(() => expect(office.pickWorkspace).toHaveBeenCalledOnce());
    await waitFor(() => expect(office.openProject).toHaveBeenCalledWith('/ws-new'));
  });

  it('does nothing when the folder picker is cancelled', async () => {
    vi.mocked(office.pickWorkspace).mockResolvedValue(null);
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    await user.click(screen.getByTestId('workspace-button'));
    await user.click(screen.getByTestId('workspace-browse'));

    await waitFor(() => expect(office.pickWorkspace).toHaveBeenCalled());
    expect(office.openProject).not.toHaveBeenCalled();
  });

  it('closes the workspace menu with Escape', async () => {
    const user = userEvent.setup();
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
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
    render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
    await user.click(screen.getByTestId('workspace-button'));

    const menu = screen.getByTestId('workspace-menu');
    const rows = within(menu).getAllByTestId('workspace-item');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(/ws-alpha/);
    expect(within(menu).getByTestId('workspace-browse')).toBeInTheDocument();
  });

  describe('branch picker', () => {
    async function openBranchMenu() {
      const user = userEvent.setup();
      render(<TopBar onOpenConfig={() => {}} onOpenSystemCheck={() => {}} />);
      const chip = await screen.findByTestId('branch-chip');
      await user.click(chip);
      const menu = await screen.findByTestId('branch-menu');
      return { user, chip, menu };
    }

    it('opens from the branch chip and marks the current branch', async () => {
      vi.mocked(office.getGitBranch).mockResolvedValue('main');
      vi.mocked(office.listGitBranches).mockResolvedValue({
        current: 'main',
        branches: ['develop', 'feature/login', 'main'],
      });

      const { chip, menu } = await openBranchMenu();

      expect(chip).toHaveAttribute('aria-haspopup', 'menu');
      expect(chip).toHaveAttribute('aria-expanded', 'true');
      expect(office.listGitBranches).toHaveBeenCalledWith('/ws-alpha');

      const rows = within(menu).getAllByTestId('branch-item');
      expect(rows.map((row) => row.getAttribute('data-branch'))).toEqual([
        'develop',
        'feature/login',
        'main',
      ]);

      const mainRow = rows.find((row) => row.getAttribute('data-branch') === 'main');
      expect(mainRow).toHaveAttribute('aria-current', 'true');
      expect(within(menu).getByTestId('branch-current')).toHaveTextContent(/current/i);
    });

    it('checks out another branch and updates the chip', async () => {
      vi.mocked(office.getGitBranch).mockResolvedValue('main');
      vi.mocked(office.listGitBranches).mockResolvedValue({
        current: 'main',
        branches: ['develop', 'main'],
      });
      vi.mocked(office.checkoutGitBranch).mockResolvedValue({ ok: true, branch: 'develop' });

      const { user, menu, chip } = await openBranchMenu();
      const develop = within(menu)
        .getAllByTestId('branch-item')
        .find((row) => row.getAttribute('data-branch') === 'develop');

      await user.click(develop!);

      await waitFor(() =>
        expect(office.checkoutGitBranch).toHaveBeenCalledWith('develop', '/ws-alpha'),
      );
      await waitFor(() => expect(screen.queryByTestId('branch-menu')).not.toBeInTheDocument());
      expect(chip).toHaveTextContent('develop');
    });

    it('creates a new branch from the input', async () => {
      vi.mocked(office.getGitBranch).mockResolvedValue('main');
      vi.mocked(office.listGitBranches).mockResolvedValue({
        current: 'main',
        branches: ['main'],
      });
      vi.mocked(office.createGitBranch).mockResolvedValue({ ok: true, branch: 'feature/new' });

      const { user, chip } = await openBranchMenu();
      await user.type(screen.getByTestId('branch-new-input'), 'feature/new{Enter}');

      await waitFor(() =>
        expect(office.createGitBranch).toHaveBeenCalledWith('feature/new', '/ws-alpha'),
      );
      await waitFor(() => expect(screen.queryByTestId('branch-menu')).not.toBeInTheDocument());
      expect(chip).toHaveTextContent('feature/new');
    });

    it('shows an inline error and keeps the menu open when checkout fails', async () => {
      vi.mocked(office.getGitBranch).mockResolvedValue('main');
      vi.mocked(office.listGitBranches).mockResolvedValue({
        current: 'main',
        branches: ['develop', 'main'],
      });
      vi.mocked(office.checkoutGitBranch).mockResolvedValue({
        ok: false,
        error: 'Your local changes would be overwritten by checkout.',
      });

      const { user, menu, chip } = await openBranchMenu();
      const develop = within(menu)
        .getAllByTestId('branch-item')
        .find((row) => row.getAttribute('data-branch') === 'develop');

      await user.click(develop!);

      const error = await screen.findByTestId('branch-error');
      expect(error).toHaveTextContent(/local changes would be overwritten/i);
      expect(screen.getByTestId('branch-menu')).toBeInTheDocument();
      expect(chip).toHaveTextContent('main');
    });
  });
});
