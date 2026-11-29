import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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
  request: vi.fn(),
  restartServer: vi.fn(),
  pickWorkspace: vi.fn(),
  setWorkspace: vi.fn(),
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
  revealPath: vi.fn(),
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
  useStore.setState({
    office: { status: 'active', serverUrl: 'http://x', workspace: '/ws', port: 1 },
    sessions: [session],
    selectedSession: 'ses_1',
    messages: { ses_1: messages },
    permissions: [],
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

  it('aborts the selected session', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal />);
    await user.click(screen.getByRole('button', { name: /abort this session/i }));
    await waitFor(() => expect(office.abortSession).toHaveBeenCalledWith('ses_1'));
  });

  it('sends a follow-up prompt from the terminal input', async () => {
    const user = userEvent.setup();
    const sendPrompt = vi.fn().mockResolvedValue(undefined);
    useStore.setState({ sendPrompt });

    render(<SessionTerminal />);
    await user.type(screen.getByLabelText(/follow-up instruction/i), 'continue');
    await user.click(screen.getByRole('button', { name: /send follow-up/i }));

    await waitFor(() => expect(sendPrompt).toHaveBeenCalledWith('continue', []));
    expect(screen.getByLabelText(/follow-up instruction/i)).toHaveValue('');
  });

  it('toggles auto-scroll', async () => {
    const user = userEvent.setup();
    render(<SessionTerminal />);
    const toggle = screen.getByRole('button', { name: /auto-scroll/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('renders nothing without a selected session', () => {
    useStore.setState({ selectedSession: null });
    const { container } = render(<SessionTerminal />);
    expect(container).toBeEmptyDOMElement();
  });
});
