import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import App from '../../../src/App';
import { useStore } from '../../../src/state/store';
import type { PrerequisitesReport } from '../../../src/shared/types';

vi.mock('../../../src/lib/office', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  abortSession: vi.fn(),
  getState: vi.fn(),
  listMessages: vi.fn(),
  listSessions: vi.fn(),
  onEvent: vi.fn(() => () => {}),
  onState: vi.fn(() => () => {}),
  onNotificationClick: vi.fn(() => () => {}),
  prompt: vi.fn(),
  replyPermission: vi.fn(),
  request: vi.fn(),
  restartServer: vi.fn(),
  pickWorkspace: vi.fn(),
  setWorkspace: vi.fn(),
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
  getUsage: vi.fn(),
  listWorkspaceFiles: vi.fn(),
  searchWorkspaceFiles: vi.fn(),
  readWorkspaceFile: vi.fn(),
  writeWorkspaceFile: vi.fn(),
  listSkills: vi.fn(),
  checkPrerequisites: vi.fn(),
  acknowledgePrerequisites: vi.fn(),
  openExternal: vi.fn(),
}));

vi.mock('../../../src/ui/TopBar', () => ({ TopBar: () => null }));
vi.mock('../../../src/ui/BottomConsole', () => ({ BottomConsole: () => null }));
vi.mock('../../../src/ui/Sidebar', () => ({ Sidebar: () => null }));
vi.mock('../../../src/ui/RoomPanel', () => ({
  RoomPanel: ({ children }: { children?: ReactNode }) => <div data-testid="room-panel">{children}</div>,
}));
vi.mock('../../../src/ui/OfficeCanvas', () => ({
  OfficeCanvas: () => null,
  sceneToScreen: () => ({ x: 0, y: 0 }),
  sceneView: { cw: 1000 },
}));

import * as office from '../../../src/lib/office';

function prerequisitesReport(over: Partial<PrerequisitesReport> = {}): PrerequisitesReport {
  return {
    checkedAt: 1,
    allRequiredInstalled: true,
    acknowledged: true,
    items: [
      {
        id: 'npm',
        label: 'npm',
        required: true,
        installed: true,
        version: '10.8.2',
        detail: 'Found at /usr/local/bin/npm.',
        installUrl: 'https://nodejs.org/en/download',
        installLabel: 'Get npm',
      },
      {
        id: 'opencode',
        label: 'OpenCode',
        required: true,
        installed: true,
        version: '1.4.0',
        detail: 'Found at /usr/local/bin/opencode.',
        installUrl: 'https://opencode.ai/docs',
        installLabel: 'Install OpenCode',
      },
    ],
    ...over,
  };
}

beforeEach(() => {
  vi.mocked(office.listWorkspaceFiles).mockReset();
  vi.mocked(office.searchWorkspaceFiles).mockReset();
  vi.mocked(office.readWorkspaceFile).mockReset();
  vi.mocked(office.writeWorkspaceFile).mockReset();
  vi.mocked(office.listSkills).mockReset();
  vi.mocked(office.checkPrerequisites).mockReset();
  vi.mocked(office.acknowledgePrerequisites).mockReset();
  vi.mocked(office.checkPrerequisites).mockResolvedValue(prerequisitesReport());

  vi.mocked(office.listWorkspaceFiles).mockResolvedValue([
    { name: 'README.md', path: 'README.md', absolute: '/ws/README.md', type: 'file', ignored: false },
  ]);
  vi.mocked(office.searchWorkspaceFiles).mockResolvedValue([]);
  vi.mocked(office.readWorkspaceFile).mockResolvedValue({
    path: 'README.md',
    content: '# Hello\n',
    size: 8,
  });
  vi.mocked(office.writeWorkspaceFile).mockResolvedValue({ path: 'README.md', size: 8 });
  vi.mocked(office.listSkills).mockResolvedValue([]);

  useStore.setState({
    office: { status: 'active', serverUrl: 'http://127.0.0.1:4096', workspace: '/ws', port: 4096 },
    ready: true,
    sessions: [],
    messages: {},
    permissions: [],
    busySessions: {},
    selectedSession: null,
    providers: null,
    agents: [],
    openTabs: [],
    logsOpen: false,
    toast: null,
  });
});

describe('App files wiring', () => {
  it('swaps the files listing for the editor and back again', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Files' }));
    expect(await screen.findByTestId('files-panel')).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Open actions for README.md' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit file' }));

    expect(await screen.findByTestId('file-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('files-panel')).not.toBeInTheDocument();
    expect(office.readWorkspaceFile).toHaveBeenCalledWith('README.md');
    await waitFor(() => expect(screen.getByTestId('editor-surface')).toBeInTheDocument());

    await user.click(screen.getByTestId('editor-back'));

    expect(await screen.findByTestId('files-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('file-editor')).not.toBeInTheDocument();
  });

  it('clears the editing path when the Files panel is closed', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Files' }));
    await user.click(await screen.findByRole('button', { name: 'Open actions for README.md' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit file' }));
    expect(await screen.findByTestId('file-editor')).toBeInTheDocument();

    // Toggle the Files rail entry closes the whole panel and drops the editor.
    await user.click(screen.getByRole('button', { name: 'Files' }));
    expect(await screen.findByTestId('room-panel')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Files' }));
    expect(await screen.findByTestId('files-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('file-editor')).not.toBeInTheDocument();
  });

  it('opens Skills from the rail and closes back to the room', async () => {
    vi.mocked(office.listSkills).mockResolvedValue([
      {
        name: 'commit',
        description: 'Write well-formed commit messages.',
        location: '/ws/.opencode/skills/commit/SKILL.md',
      },
    ]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Skills' }));
    expect(await screen.findByTestId('skills-panel')).toBeInTheDocument();
    expect(await screen.findByText('commit')).toBeInTheDocument();
    expect(office.listSkills).toHaveBeenCalledWith('/ws');

    // Toggling the rail entry again returns to the room.
    await user.click(screen.getByRole('button', { name: 'Skills' }));
    expect(await screen.findByTestId('room-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('skills-panel')).not.toBeInTheDocument();
  });

  it('confirms before rail navigation discards unsaved edits', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm');
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Files' }));
    await user.click(await screen.findByRole('button', { name: 'Open actions for README.md' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit file' }));
    await waitFor(() => expect(screen.getByTestId('editor-surface')).toBeInTheDocument());

    const view = EditorView.findFromDOM(screen.getByTestId('editor-surface'));
    if (!view) throw new Error('CodeMirror view was not mounted');
    act(() => {
      view.dispatch({ changes: { from: 0, insert: 'dirty\n' } });
    });
    expect(screen.getByTestId('editor-dirty')).toBeInTheDocument();

    confirm.mockReturnValueOnce(false);
    await user.click(screen.getByRole('button', { name: 'Sessions' }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(screen.getByTestId('file-editor')).toBeInTheDocument();

    confirm.mockReturnValueOnce(true);
    await user.click(screen.getByRole('button', { name: 'Sessions' }));
    await waitFor(() => expect(screen.queryByTestId('file-editor')).not.toBeInTheDocument());
    expect(await screen.findByTestId('room-panel')).toBeInTheDocument();
  });
});

describe('App notification click', () => {
  it('activates a background workspace before opening its session', async () => {
    let handler:
      | ((payload: { workspace: string; sessionID?: string }) => void)
      | null = null;
    vi.mocked(office.onNotificationClick).mockImplementation((cb) => {
      handler = cb;
      return () => {};
    });

    const activateProject = vi
      .spyOn(useStore.getState(), 'activateProject')
      .mockResolvedValue(undefined);
    const openSession = vi.spyOn(useStore.getState(), 'openSession').mockImplementation(() => {});

    render(<App />);
    await waitFor(() => expect(handler).not.toBeNull());

    act(() => handler!({ workspace: '/ws-b', sessionID: 'ses_b' }));

    await waitFor(() => expect(openSession).toHaveBeenCalledWith('ses_b'));
    expect(activateProject).toHaveBeenCalledWith('/ws-b');
    expect(activateProject.mock.invocationCallOrder[0]).toBeLessThan(
      openSession.mock.invocationCallOrder[0],
    );
  });

  it('ignores a click without a session id', async () => {
    let handler:
      | ((payload: { workspace: string; sessionID?: string }) => void)
      | null = null;
    vi.mocked(office.onNotificationClick).mockImplementation((cb) => {
      handler = cb;
      return () => {};
    });

    const activateProject = vi
      .spyOn(useStore.getState(), 'activateProject')
      .mockResolvedValue(undefined);
    const openSession = vi.spyOn(useStore.getState(), 'openSession').mockImplementation(() => {});

    render(<App />);
    await waitFor(() => expect(handler).not.toBeNull());

    act(() => handler!({ workspace: '/ws-b' }));
    await Promise.resolve();

    expect(activateProject).not.toHaveBeenCalled();
    expect(openSession).not.toHaveBeenCalled();
  });
});

describe('App prerequisite startup check', () => {
  it('opens the system check when the checklist has not been acknowledged', async () => {
    vi.mocked(office.checkPrerequisites).mockResolvedValue(
      prerequisitesReport({ acknowledged: false }),
    );
    render(<App />);

    expect(await screen.findByTestId('prerequisites-dialog')).toBeInTheDocument();
    expect(office.checkPrerequisites).toHaveBeenCalledOnce();
  });

  it('opens the system check when a required tool is missing', async () => {
    const report = prerequisitesReport({ allRequiredInstalled: false, acknowledged: true });
    report.items = report.items.map((item) =>
      item.id === 'opencode' ? { ...item, installed: false, version: undefined } : item,
    );
    vi.mocked(office.checkPrerequisites).mockResolvedValue(report);
    render(<App />);

    expect(await screen.findByTestId('prerequisites-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('prereq-warning')).toBeInTheDocument();
  });

  it('acknowledges the checklist when dismissed without pressing Continue', async () => {
    vi.mocked(office.checkPrerequisites).mockResolvedValue(
      prerequisitesReport({ acknowledged: false }),
    );
    vi.mocked(office.acknowledgePrerequisites).mockResolvedValue(
      prerequisitesReport({ acknowledged: true }),
    );
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId('prerequisites-dialog');
    await user.click(screen.getByTestId('prereq-close'));

    await waitFor(() => expect(office.acknowledgePrerequisites).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('prerequisites-dialog')).not.toBeInTheDocument();
  });

  it('stays closed when everything is installed and acknowledged', async () => {
    render(<App />);

    await waitFor(() => expect(office.checkPrerequisites).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('prerequisites-dialog')).not.toBeInTheDocument();
  });
});
