import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SessionTerminal } from '../../../src/ui/SessionTerminal';
import { useStore } from '../../../src/state/store';
import type { ChatMessage, OpencodeSession } from '../../../src/shared/types';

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
  replyQuestion: vi.fn(),
  rejectQuestion: vi.fn(),
  request: vi.fn(),
  restartServer: vi.fn(),
  pickWorkspace: vi.fn(),
  setWorkspace: vi.fn(),
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
}));

import * as office from '../../../src/lib/office';

const session: OpencodeSession = {
  id: 'ses_1',
  title: 'Oracle session',
  agent: 'oracle',
  version: 'test',
  directory: '/ws',
  time: { created: 1, updated: 1 },
};

const messages: ChatMessage[] = [
  {
    id: 'msg_1',
    sessionID: 'ses_1',
    role: 'assistant',
    time: { created: 1 },
    parts: [
      { id: 'p1', messageID: 'msg_1', sessionID: 'ses_1', type: 'text', text: 'Streamed output' },
      {
        id: 'p2',
        messageID: 'msg_1',
        sessionID: 'ses_1',
        type: 'tool',
        tool: 'bash',
        state: { status: 'completed', output: 'ok', title: 'Ran tests' },
      },
    ],
  },
];

beforeEach(() => {
  vi.mocked(office.abortSession).mockReset();
  vi.mocked(office.listMessages).mockReset();
  vi.mocked(office.listMessages).mockResolvedValue([]);
  vi.mocked(office.abortSession).mockResolvedValue(undefined);
  vi.mocked(office.replyQuestion).mockReset();
  vi.mocked(office.replyQuestion).mockResolvedValue(undefined);
  vi.mocked(office.rejectQuestion).mockReset();
  vi.mocked(office.rejectQuestion).mockResolvedValue(undefined);
  window.localStorage.clear();
  useStore.setState({
    office: { status: 'active', serverUrl: 'http://x', workspace: '/ws', port: 1 },
    sessions: [session],
    selectedSession: 'ses_1',
    messages: { ses_1: messages },
    busySessions: {},
    permissions: [],
    questions: [],
    logsOpen: true,
    toast: null,
  });
});

describe('SessionTerminal', () => {
  it('renders the active session transcript', () => {
    render(<SessionTerminal />);
    expect(screen.getByLabelText(/active session: oracle/i)).toBeInTheDocument();
    expect(screen.getByText('Streamed output')).toBeInTheDocument();
    expect(screen.getByText(/\$ bash \[completed\] Ran tests/)).toBeInTheDocument();
    expect(screen.getByText('ok')).toBeInTheDocument();
  });

  it('renders injected synthetic agent reports as Markdown', () => {
    useStore.setState({
      messages: {
        ses_1: [
          {
            id: 'msg_report',
            sessionID: 'ses_1',
            role: 'user',
            parts: [
              {
                id: 'p_report',
                messageID: 'msg_report',
                sessionID: 'ses_1',
                type: 'text',
                synthetic: true,
                text: '<task_result>\n\n## Report\n\n**Done** — touched `src/a.ts`\n</task_result>',
              },
            ],
          },
        ],
      },
    });
    const { container } = render(<SessionTerminal />);
    expect(screen.getByRole('heading', { name: 'Report' })).toBeInTheDocument();
    expect(container.querySelector('strong')?.textContent).toBe('Done');
    expect(screen.getByText('src/a.ts').tagName).toBe('CODE');
  });

  it('keeps typed user text literal', () => {
    useStore.setState({
      messages: {
        ses_1: [
          {
            id: 'msg_user',
            sessionID: 'ses_1',
            role: 'user',
            parts: [
              {
                id: 'p_user',
                messageID: 'msg_user',
                sessionID: 'ses_1',
                type: 'text',
                text: '## not a heading and **not bold**',
              },
            ],
          },
        ],
      },
    });
    render(<SessionTerminal />);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('## not a heading and **not bold**')).toBeInTheDocument();
  });

  it('uses a 16px default transcript font size', () => {
    render(<SessionTerminal />);
    expect(screen.getByRole('log')).toHaveStyle({ fontSize: '16px' });
  });

  it('persists transcript font size changes and restores them on remount', async () => {
    const user = userEvent.setup();
    const first = render(<SessionTerminal />);
    expect(screen.getByRole('log')).toHaveStyle({ fontSize: '16px' });

    await user.click(screen.getByTestId('terminal-font-inc'));
    expect(screen.getByRole('log')).toHaveStyle({ fontSize: '17px' });
    expect(window.localStorage.getItem('opencode-office.terminal.fontSize')).toBe('17');

    first.unmount();
    render(<SessionTerminal />);
    expect(screen.getByRole('log')).toHaveStyle({ fontSize: '17px' });
  });

  it('validates stored transcript font sizes', () => {
    window.localStorage.setItem('opencode-office.terminal.fontSize', 'not-a-number');
    const first = render(<SessionTerminal />);
    expect(screen.getByRole('log')).toHaveStyle({ fontSize: '16px' });
    first.unmount();

    window.localStorage.setItem('opencode-office.terminal.fontSize', '99');
    render(<SessionTerminal />);
    expect(screen.getByRole('log')).toHaveStyle({ fontSize: '24px' });
  });

  it('closes on the X button', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal />);
    await user.click(screen.getByRole('button', { name: /close session terminal/i }));
    expect(useStore.getState().selectedSession).toBeNull();
  });

  it('closes on Escape when it is the top layer', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal isTop />);
    await user.keyboard('{Escape}');
    expect(useStore.getState().selectedSession).toBeNull();
  });

  it('hides the abort button while the session is idle', () => {
    render(<SessionTerminal />);
    expect(screen.queryByTestId('terminal-abort')).not.toBeInTheDocument();
  });

  it('shows the abort button while the session is busy', () => {
    useStore.setState({ busySessions: { ses_1: true } });
    render(<SessionTerminal />);
    expect(screen.getByTestId('terminal-abort')).toBeInTheDocument();
  });

  it('does not treat a stale running tool as busy when the session is idle', () => {
    const stale: ChatMessage[] = [
      {
        id: 'msg_stale',
        sessionID: 'ses_1',
        role: 'assistant',
        time: { created: 1 },
        parts: [
          {
            id: 'p_stale',
            messageID: 'msg_stale',
            sessionID: 'ses_1',
            type: 'tool',
            tool: 'bash',
            state: { status: 'running' },
          },
        ],
      },
    ];
    useStore.setState({ busySessions: { ses_1: false }, messages: { ses_1: stale } });
    render(<SessionTerminal />);
    expect(screen.queryByTestId('terminal-abort')).not.toBeInTheDocument();
  });

  it('aborts the selected session', async () => {
    useStore.setState({ busySessions: { ses_1: true } });
    const user = userEvent.setup();
    render(<SessionTerminal />);
    await user.click(screen.getByRole('button', { name: /abort this session/i }));
    await waitFor(() => expect(office.abortSession).toHaveBeenCalledWith('ses_1'));
  });

  it('collapses the docked logs', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal />);

    await user.click(screen.getByRole('button', { name: /collapse terminal/i }));
    expect(useStore.getState().logsOpen).toBe(false);
  });

  it('toggles auto-scroll', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal />);
    const toggle = screen.getByRole('button', { name: /auto-scroll/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('only auto-scrolls while the session is busy', () => {
    useStore.setState({ busySessions: { ses_1: true } });
    render(<SessionTerminal />);
    const body = screen.getByRole('log') as HTMLDivElement;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 800 });

    act(() => {
      useStore.setState({ busySessions: { ses_1: false } });
    });
    body.scrollTop = 0;
    act(() => {
      useStore.setState({
        messages: {
          ses_1: [
            ...messages,
            {
              id: 'msg_after',
              sessionID: 'ses_1',
              role: 'assistant',
              time: { created: 2 },
              parts: [
                {
                  id: 'p_after',
                  messageID: 'msg_after',
                  sessionID: 'ses_1',
                  type: 'text',
                  text: 'Answer delivered',
                },
              ],
            },
          ],
        },
      });
    });
    expect(body.scrollTop).toBe(0);

    act(() => {
      useStore.setState({ busySessions: { ses_1: true } });
    });
    expect(body.scrollTop).toBe(800);
  });

  it('renders a pending question inline with a strong highlight', () => {
    useStore.setState({
      questions: [
        {
          id: 'que_1',
          sessionID: 'ses_1',
          questions: [
            {
              question: 'What is 1 + 1?',
              header: 'Math',
              options: [
                { label: '1', description: 'One' },
                { label: '2', description: 'Two' },
              ],
              custom: true,
            },
          ],
        },
      ],
    });
    render(<SessionTerminal />);

    const card = screen.getByTestId('inline-question');
    expect(card).toBeInTheDocument();
    expect(screen.getByText('Question from Oracle')).toBeInTheDocument();
    expect(screen.getByText('Needs your answer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/type your own answer/i)).toBeInTheDocument();
    expect(screen.getByTestId('terminal-question-pill')).toBeInTheDocument();
    expect(screen.queryByTestId(['question', 'toast'].join('-'))).not.toBeInTheDocument();
  });

  it('submits the selected inline answer and removes the question', async () => {
    useStore.setState({
      questions: [
        {
          id: 'que_1',
          sessionID: 'ses_1',
          questions: [
            {
              question: 'What is 1 + 1?',
              header: 'Math',
              options: [
                { label: '1', description: 'One' },
                { label: '2', description: 'Two' },
              ],
              custom: false,
            },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    render(<SessionTerminal />);

    await user.click(screen.getByRole('button', { name: '2' }));
    await user.click(screen.getByTestId('inline-question-submit'));

    await waitFor(() =>
      expect(office.replyQuestion).toHaveBeenCalledWith('ses_1', 'que_1', [['2']]),
    );
    expect(useStore.getState().questions).toHaveLength(0);
    expect(screen.queryByTestId('inline-question')).not.toBeInTheDocument();
    expect(screen.queryByTestId('terminal-question-pill')).not.toBeInTheDocument();
  });

  it('skips the inline question and removes it', async () => {
    useStore.setState({
      questions: [
        {
          id: 'que_1',
          sessionID: 'ses_1',
          questions: [
            {
              question: 'What is 1 + 1?',
              header: 'Math',
              options: [
                { label: '1', description: 'One' },
                { label: '2', description: 'Two' },
              ],
              custom: false,
            },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    render(<SessionTerminal />);

    await user.click(screen.getByTestId('inline-question-reject'));

    await waitFor(() => expect(office.rejectQuestion).toHaveBeenCalledWith('ses_1', 'que_1'));
    expect(useStore.getState().questions).toHaveLength(0);
    expect(screen.queryByTestId('inline-question')).not.toBeInTheDocument();
  });

  it('maximizes and restores the terminal', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal />);
    const button = screen.getByTestId('terminal-maximize');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('terminal-resize')).toBeInTheDocument();

    await user.click(button);
    expect(screen.getByTestId('terminal')).toHaveClass('is-maximized');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAccessibleName(/restore terminal/i);
    expect(screen.queryByTestId('terminal-resize')).not.toBeInTheDocument();

    await user.click(button);
    expect(screen.getByTestId('terminal')).not.toHaveClass('is-maximized');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('terminal-resize')).toBeInTheDocument();
  });

  it('resizes the terminal from the keyboard handle', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal />);
    const handle = screen.getByTestId('terminal-resize');
    expect(handle).toHaveAttribute('role', 'separator');
    expect(handle).toHaveAttribute('aria-orientation', 'horizontal');

    handle.focus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByTestId('terminal')).toHaveStyle({ height: '204px' });
  });

  it('drops maximized state when collapsed', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal />);
    await user.click(screen.getByTestId('terminal-maximize'));
    expect(screen.getByTestId('terminal')).toHaveClass('is-maximized');

    await user.click(screen.getByRole('button', { name: /collapse terminal/i }));
    expect(useStore.getState().logsOpen).toBe(false);

    await act(async () => {
      useStore.setState({ logsOpen: true });
    });
    expect(screen.getByTestId('terminal')).not.toHaveClass('is-maximized');
  });

  it('renders nothing while collapsed', () => {
    useStore.setState({ logsOpen: false });
    const { container } = render(<SessionTerminal />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing without a selected session', () => {
    useStore.setState({ selectedSession: null });
    const { container } = render(<SessionTerminal />);
    expect(container).toBeEmptyDOMElement();
  });
});
