import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuestionToasts } from '../../../src/ui/QuestionToasts';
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

function question(over: Partial<{ id: string; questions: any[] }> = {}) {
  return {
    id: over.id ?? 'que_1',
    sessionID: 'ses_1',
    questions: over.questions ?? [
      {
        question: 'What is 1 + 1?',
        header: 'Math',
        options: [
          { label: '1', description: 'One' },
          { label: '2', description: 'Two' },
          { label: '3', description: 'Three' },
        ],
      },
    ],
  };
}

beforeEach(() => {
  vi.mocked(office.replyQuestion).mockReset();
  vi.mocked(office.replyQuestion).mockResolvedValue(undefined);
  vi.mocked(office.rejectQuestion).mockReset();
  vi.mocked(office.rejectQuestion).mockResolvedValue(undefined);
  useStore.setState({
    office: { status: 'active', serverUrl: 'http://x', workspace: '/ws', port: 1 },
    sessions: [session],
    questions: [],
    selectedSession: null,
    messages: {},
  });
});

describe('QuestionToasts', () => {
  it('renders the agent, question and options', () => {
    useStore.setState({ questions: [question()] });
    render(<QuestionToasts />);

    expect(screen.getByText(/oracle asks:/i)).toBeInTheDocument();
    expect(screen.getByText('What is 1 + 1?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2' })).toBeInTheDocument();
    expect(screen.getByText(/1 \/ 1/)).toBeInTheDocument();
  });

  it('SUBMIT sends selected answer and removes the question', async () => {
    useStore.setState({ questions: [question()] });
    const user = userEvent.setup();
    render(<QuestionToasts />);

    await user.click(screen.getByRole('button', { name: '2' }));
    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(office.replyQuestion).toHaveBeenCalledWith('ses_1', 'que_1', [['2']]));
    expect(useStore.getState().questions).toHaveLength(0);
  });

  it('custom text is included in the answer', async () => {
    useStore.setState({ questions: [question()] });
    const user = userEvent.setup();
    render(<QuestionToasts />);

    await user.type(screen.getByPlaceholderText(/type your own answer/i), 'four');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(office.replyQuestion).toHaveBeenCalledWith('ses_1', 'que_1', [['four']]));
  });

  it('clears selections and custom text when the active question changes', async () => {
    const user = userEvent.setup();
    useStore.setState({ questions: [question()] });
    render(<QuestionToasts />);

    // Answer question A with both a preset option and custom text.
    await user.click(screen.getByRole('button', { name: '2' }));
    await user.type(screen.getByPlaceholderText(/type your own answer/i), 'four');

    // Replace the active request with question B (multi-select so stale
    // selections would be appended to B's answer if they were not cleared).
    act(() => {
      useStore.setState({
        questions: [
          {
            id: 'que_2',
            sessionID: 'ses_1',
            questions: [
              {
                question: 'Second question',
                header: 'Again',
                options: [
                  { label: '4', description: 'Four' },
                  { label: '5', description: 'Five' },
                ],
                multiple: true,
              },
            ],
          },
        ],
      });
    });

    await waitFor(() => expect(screen.getByText('Second question')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '4' }));
    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() =>
      expect(office.replyQuestion).toHaveBeenCalledWith('ses_1', 'que_2', [['4']]),
    );
  });

  it('SKIP rejects the question', async () => {
    useStore.setState({ questions: [question()] });
    const user = userEvent.setup();
    render(<QuestionToasts />);

    await user.click(screen.getByTestId('question-reject'));

    await waitFor(() => expect(office.rejectQuestion).toHaveBeenCalledWith('ses_1', 'que_1'));
    expect(useStore.getState().questions).toHaveLength(0);
  });

  it('shows the queue position for multiple requests', () => {
    useStore.setState({ questions: [question(), question({ id: 'que_2' })] });
    render(<QuestionToasts />);
    expect(screen.getByText(/1 \/ 2/)).toBeInTheDocument();
  });

  it('renders nothing when the queue is empty', () => {
    const { container } = render(<QuestionToasts />);
    expect(container).toBeEmptyDOMElement();
  });
});
