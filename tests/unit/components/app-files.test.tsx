import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import App from '../../../src/App';
import { useStore } from '../../../src/state/store';

vi.mock('../../../src/lib/office', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  abortSession: vi.fn(),
  getState: vi.fn(),
  listMessages: vi.fn(),
  listSessions: vi.fn(),
  onEvent: vi.fn(() => () => {}),
  onState: vi.fn(() => () => {}),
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

beforeEach(() => {
  vi.mocked(office.listWorkspaceFiles).mockReset();
  vi.mocked(office.searchWorkspaceFiles).mockReset();
  vi.mocked(office.readWorkspaceFile).mockReset();
  vi.mocked(office.writeWorkspaceFile).mockReset();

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
