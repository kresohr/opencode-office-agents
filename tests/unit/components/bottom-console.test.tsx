import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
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
  listSkills: vi.fn(),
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
  vi.mocked(office.listSkills).mockReset();
  vi.mocked(office.listSkills).mockResolvedValue([
    { name: 'simplify', description: 'Simplifies code' },
    { name: 'deepwork', description: 'Deep work' },
  ] as never);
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
 * jsdom has no layout: mock the composer wrapper + active menu boxes and the
 * viewport so the placement effect can measure. Keyed by class/testid so the
 * many other elements just report an empty box.
 */
function mockComposerGeometry(opts: {
  viewport: number;
  wrapTop: number;
  wrapHeight: number;
  menuHeight: number;
}) {
  vi.stubGlobal('innerHeight', opts.viewport);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList?.contains('os-composer-input-wrap')) {
      return rect(opts.wrapTop, opts.wrapHeight);
    }
    const id = this.getAttribute('data-testid');
    if (id === 'skill-autocomplete' || id === 'file-autocomplete') {
      return rect(opts.wrapTop - opts.menuHeight, opts.menuHeight);
    }
    return rect(0, 0);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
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

  it('opens a skill menu on / and lists skills', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '/');

    const menu = await screen.findByTestId('skill-autocomplete');
    expect(menu).toHaveAttribute('role', 'listbox');
    expect(menu).toHaveAttribute('aria-label', 'Skill suggestions');
    expect(await within(menu).findByText('simplify')).toBeInTheDocument();
    expect(within(menu).getByText('deepwork')).toBeInTheDocument();
    expect(office.listSkills).toHaveBeenCalledWith('/ws');
  });

  it('filters skills by name and description as you type', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '/sim');

    const menu = await screen.findByTestId('skill-autocomplete');
    expect(await within(menu).findByText('simplify')).toBeInTheDocument();
    expect(within(menu).queryByText('deepwork')).not.toBeInTheDocument();
  });

  it('inserts the highlighted skill with Enter without sending', async () => {
    const sendPrompt = vi.fn().mockResolvedValue(undefined);
    useStore.setState({ sendPrompt });
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, 'hello /sim');
    await screen.findByText('simplify');

    await user.type(input, '{Enter}');

    await waitFor(() => expect(input).toHaveValue('hello /simplify '));
    expect(sendPrompt).not.toHaveBeenCalled();
    expect(screen.queryByTestId('skill-autocomplete')).not.toBeInTheDocument();
  });

  it('selects a skill on mousedown without blurring the composer', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '/');

    const option = (await screen.findByText('simplify')).closest('[role="option"]') as HTMLElement;
    fireEvent.mouseDown(option);

    await waitFor(() => expect(input).toHaveValue('/simplify '));
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('navigates skills with arrows and closes with Escape', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '/');

    const menu = await screen.findByTestId('skill-autocomplete');
    await within(menu).findByText('simplify');
    const options = within(menu).getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(options[1]).toHaveAttribute('aria-selected', 'true'));

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('skill-autocomplete')).not.toBeInTheDocument();
  });

  it('keeps the @ file menu mutually exclusive with the skill menu', async () => {
    vi.mocked(office.apiGet).mockResolvedValue(['src/app.ts'] as never);
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '/');
    await screen.findByTestId('skill-autocomplete');

    await user.clear(input);
    await user.type(input, '@app');

    await screen.findByTestId('file-autocomplete');
    expect(screen.queryByTestId('skill-autocomplete')).not.toBeInTheDocument();
    expect(await screen.findByText('src/app.ts')).toBeInTheDocument();
  });

  it('closes the menu and clears the skill cache when the workspace changes', async () => {
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = () => screen.getByTestId('console-input');

    await user.click(input());
    await user.type(input(), '/');
    await waitFor(() => expect(office.listSkills).toHaveBeenCalledWith('/ws'));

    act(() => {
      useStore.setState({
        office: { status: 'active', serverUrl: 'http://y', workspace: '/ws-b', port: 2 },
        activeWorkspace: '/ws-b',
      });
    });
    expect(screen.queryByTestId('skill-autocomplete')).not.toBeInTheDocument();

    await user.click(input());
    await user.type(input(), '/');
    await waitFor(() => expect(office.listSkills).toHaveBeenCalledWith('/ws-b'));

    act(() => {
      useStore.setState({
        office: { status: 'active', serverUrl: 'http://x', workspace: '/ws', port: 1 },
        activeWorkspace: '/ws',
      });
    });
    // Back in /ws the cache was cleared, so it fetches again instead of reusing it.
    await user.clear(input());
    await user.click(input());
    await user.type(input(), '/');
    await waitFor(() => expect(office.listSkills).toHaveBeenLastCalledWith('/ws'));
    expect(office.listSkills).toHaveBeenCalledTimes(3);
  });

  it('places the skill menu upward when there is room above', async () => {
    mockComposerGeometry({ viewport: 900, wrapTop: 700, wrapHeight: 38, menuHeight: 200 });
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '/');

    const menu = await screen.findByTestId('skill-autocomplete');
    await waitFor(() => expect(menu.style.maxHeight).toBe('280px'));
    expect(menu).toHaveAttribute('data-placement', 'up');
  });

  it('flips the skill menu downward and caps its height near the top', async () => {
    mockComposerGeometry({ viewport: 350, wrapTop: 40, wrapHeight: 38, menuHeight: 280 });
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '/');

    const menu = await screen.findByTestId('skill-autocomplete');
    await waitFor(() => expect(menu).toHaveAttribute('data-placement', 'down'));
    // Capped to the 258px available below the input.
    expect(menu.style.maxHeight).toBe('258px');
  });

  it('places the file menu upward when there is room above', async () => {
    vi.mocked(office.apiGet).mockResolvedValue(['src/app.ts'] as never);
    mockComposerGeometry({ viewport: 900, wrapTop: 700, wrapHeight: 38, menuHeight: 200 });
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '@app');

    const menu = await screen.findByTestId('file-autocomplete');
    await waitFor(() => expect(menu.style.maxHeight).toBe('240px'));
    expect(menu).toHaveAttribute('data-placement', 'up');
  });

  it('flips the file menu downward and caps its height near the top', async () => {
    vi.mocked(office.apiGet).mockResolvedValue(['src/app.ts'] as never);
    mockComposerGeometry({ viewport: 300, wrapTop: 40, wrapHeight: 38, menuHeight: 240 });
    const user = userEvent.setup();
    render(<BottomConsole />);
    const input = screen.getByTestId('console-input');
    await user.click(input);
    await user.type(input, '@app');

    const menu = await screen.findByTestId('file-autocomplete');
    await waitFor(() => expect(menu).toHaveAttribute('data-placement', 'down'));
    // Capped to the 208px available below the input.
    expect(menu.style.maxHeight).toBe('208px');
  });
});
