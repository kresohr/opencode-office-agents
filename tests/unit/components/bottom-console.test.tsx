import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BottomConsole } from '../../../src/ui/BottomConsole';
import { useStore } from '../../../src/state/store';
import type { OpencodeSession, ProvidersResponse } from '../../../src/shared/types';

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
import { insertComposerText } from '../../../src/lib/composer';

const providers: ProvidersResponse = {
  providers: [
    { id: 'opencode-go', name: 'OpenCode Go', models: { 'model-a': { id: 'model-a', name: 'Go Model A' } } },
    { id: 'opencode', name: 'OpenCode', models: { 'zen-a': { id: 'zen-a', name: 'Zen Model A' } } },
    { id: 'openrouter', name: 'OpenRouter', models: { 'or-a': { id: 'or-a', name: 'Router A' } } },
  ],
  default: { 'opencode-go': 'model-a' },
};

const session: OpencodeSession = {
  id: 'ses_1',
  title: 'Session',
  version: 'test',
  directory: '/ws',
  agent: 'orchestrator',
  time: { created: 1, updated: 1 },
};

beforeEach(() => {
  vi.mocked(office.apiGet).mockReset();
  vi.mocked(office.apiGet).mockResolvedValue([] as never);
  useStore.setState({
    office: { status: 'active', serverUrl: 'http://x', workspace: '/ws', port: 1 },
    agents: [
      { name: 'orchestrator', mode: 'primary' },
      { name: 'build', mode: 'primary' },
      { name: 'plan', mode: 'primary' },
      { name: 'fixer', mode: 'subagent' },
    ],
    providers,
    sessions: [session],
    selectedSession: null,
    messages: {},
    permissions: [],
    autoApprove: false,
    mode: '',
    model: null,
    variant: 'high',
    logsOpen: false,
    toast: null,
    composerDrafts: {},
    sendingWorkspaces: {},
  });
});

describe('BottomConsole', () => {
  it('populates mode, model and effort controls', async () => {
    render(<BottomConsole />);

    await waitFor(() => expect(screen.getByTestId('mode-select')).toHaveValue('orchestrator'));
    const modes = await screen.getByTestId('mode-select').querySelectorAll('option');
    expect([...modes].map((o) => o.value)).toEqual(['orchestrator', 'build', 'plan']);

    const groups = await screen.getByTestId('model-select').querySelectorAll('optgroup');
    expect([...groups].map((g) => g.getAttribute('label'))).toEqual([
      'OpenCode Go',
      'OpenCode Zen',
      'openrouter',
    ]);
    expect(screen.getByTestId('model-select')).toHaveValue('opencode-go/model-a');

    const efforts = [...screen.getByTestId('effort-select').querySelectorAll('option')].map((o) => o.value);
    expect(efforts).toEqual(['low', 'high', 'max']);
  });

  it('changes selections through the store', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    await waitFor(() => expect(screen.getByTestId('mode-select')).toHaveValue('orchestrator'));

    await user.selectOptions(screen.getByTestId('mode-select'), 'build');
    await user.selectOptions(screen.getByTestId('model-select'), 'opencode/zen-a');
    await user.selectOptions(screen.getByTestId('effort-select'), 'max');

    expect(useStore.getState().mode).toBe('build');
    expect(useStore.getState().model).toEqual({ providerID: 'opencode', modelID: 'zen-a' });
    expect(useStore.getState().variant).toBe('max');
  });

  it('allows the model to change while orchestrator mode is active', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    await waitFor(() => expect(screen.getByTestId('mode-select')).toHaveValue('orchestrator'));

    expect(screen.getByTestId('model-select')).not.toBeDisabled();
    await user.selectOptions(screen.getByTestId('model-select'), 'opencode/zen-a');
    expect(useStore.getState().model).toEqual({ providerID: 'opencode', modelID: 'zen-a' });
  });

  it('toggles the docked terminal logs', async () => {
    useStore.setState({ selectedSession: 'ses_1', logsOpen: false });
    const user = userEvent.setup();
    render(<BottomConsole />);

    const toggle = screen.getByTestId('terminal-toggle');
    expect(toggle).not.toBeDisabled();
    await user.click(toggle);
    expect(useStore.getState().logsOpen).toBe(true);
  });

  it('opens the newest session terminal when none is selected', async () => {
    useStore.setState({ selectedSession: null, logsOpen: false });
    const user = userEvent.setup();
    render(<BottomConsole />);

    const toggle = screen.getByTestId('terminal-toggle');
    expect(toggle).not.toBeDisabled();
    await user.click(toggle);
    expect(useStore.getState().selectedSession).toBe('ses_1');
    expect(useStore.getState().logsOpen).toBe(true);
  });

  it('sends a prompt and clears the composer', async () => {
    const sendPrompt = vi.fn().mockResolvedValue(undefined);
    useStore.setState({ sendPrompt });
    const user = userEvent.setup();
    render(<BottomConsole />);

    await user.type(screen.getByTestId('console-input'), 'hello agents');
    await user.click(screen.getByTestId('console-send'));

    await waitFor(() => expect(sendPrompt).toHaveBeenCalledWith('hello agents', []));
    expect(screen.getByTestId('console-input')).toHaveValue('');
  });

  it('keeps composer drafts per project', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = () => screen.getByTestId('console-input');

    await user.type(input(), 'alpha draft');
    expect(input()).toHaveValue('alpha draft');

    act(() => {
      useStore.setState({
        office: { status: 'active', serverUrl: 'http://y', workspace: '/ws-b', port: 2 },
        activeWorkspace: '/ws-b',
      });
    });
    expect(input()).toHaveValue('');

    await user.type(input(), 'beta draft');
    act(() => {
      useStore.setState({
        office: { status: 'active', serverUrl: 'http://x', workspace: '/ws', port: 1 },
        activeWorkspace: '/ws',
      });
    });
    await waitFor(() => expect(input()).toHaveValue('alpha draft'));
  });

  it('appends text inserted from the files panel and focuses the composer', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input') as HTMLTextAreaElement;

    await user.type(input, 'draft');
    act(() => insertComposerText('@notes.txt'));
    await waitFor(() => expect(input).toHaveValue('draft @notes.txt'));
    expect(document.activeElement).toBe(input);

    await user.clear(input);
    act(() => insertComposerText('@src/app.ts'));
    await waitFor(() => expect(input).toHaveValue('@src/app.ts'));
  });

  it('sends on Enter but not Shift+Enter', async () => {
    const sendPrompt = vi.fn().mockResolvedValue(undefined);
    useStore.setState({ sendPrompt });
    const user = userEvent.setup();
    render(<BottomConsole />);

    const input = screen.getByTestId('console-input');
    await user.type(input, 'line one{Shift>}{Enter}{/Shift}line two');
    expect(sendPrompt).not.toHaveBeenCalled();

    await user.type(input, '{Enter}');
    await waitFor(() => expect(sendPrompt).toHaveBeenCalledWith('line one\nline two', []));
  });

  it('toggles Allow All Permissions', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    const box = screen.getByTestId('autoapprove');
    expect(box).toHaveAttribute('aria-checked', 'false');
    await user.click(box);
    expect(box).toHaveAttribute('aria-checked', 'true');
    expect(useStore.getState().autoApprove).toBe(true);
  });

  it('disables the controls while the server is switching', () => {
    useStore.setState({ office: { status: 'starting', serverUrl: null, workspace: '/ws', port: null } });
    render(<BottomConsole />);

    expect(screen.getByTestId('console-send')).toBeDisabled();
    expect(screen.getByTestId('mode-select')).toBeDisabled();
    expect(screen.getByTestId('model-select')).toBeDisabled();
    expect(screen.getByTestId('effort-select')).toBeDisabled();
    expect(screen.getByTestId('console-attach')).toBeDisabled();
  });

  it('searches files with @ and inserts the chosen path', async () => {
    vi.mocked(office.apiGet).mockResolvedValue(['src/app.ts', 'notes.txt'] as never);
    const user = userEvent.setup();
    render(<BottomConsole />);

    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '@app');

    const menu = await screen.findByTestId('file-autocomplete');
    const option = await waitFor(() => {
      const el = [...menu.querySelectorAll('[role="option"]')].find((n) =>
        n.textContent?.includes('src/app.ts'),
      );
      expect(el).toBeTruthy();
      return el as HTMLElement;
    });
    await user.click(option);

    expect(screen.getByTestId('console-input')).toHaveValue('@src/app.ts ');
  });

  it('adds and removes an attachment', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);

    const file = new File(['hello'], 'note.txt', { type: 'text/plain' });
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);

    expect(await screen.findByText('note.txt')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /remove note\.txt/i }));
    expect(screen.queryByText('note.txt')).not.toBeInTheDocument();
  });

  it('adds an attachment when an image is pasted', async () => {
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    const file = new File(['img'], 'pasted.png', { type: 'image/png' });
    const clipboardData = {
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
      files: [file],
    };

    const notPrevented = fireEvent.paste(input, { clipboardData });

    expect(notPrevented).toBe(false);
    expect(await screen.findByText('pasted.png')).toBeInTheDocument();
  });

  it('adds an attachment when an image is dropped on the input', async () => {
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    const file = new File(['img'], 'dropped.png', { type: 'image/png' });

    fireEvent.drop(input, { dataTransfer: { files: [file] } });

    expect(await screen.findByText('dropped.png')).toBeInTheDocument();
  });

  it('does not intercept plain text paste', () => {
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    const clipboardData = {
      items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }],
      files: [],
    };

    const notPrevented = fireEvent.paste(input, { clipboardData });

    expect(notPrevented).toBe(true);
    expect(screen.queryByLabelText('Attachments')).not.toBeInTheDocument();
  });

  it('renders the session history button in the console', () => {
    render(<BottomConsole />);
    expect(screen.getByTestId('session-history-button')).toBeInTheDocument();
  });
});
