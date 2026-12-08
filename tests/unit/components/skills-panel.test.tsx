import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SkillsPanel } from '../../../src/ui/SkillsPanel';
import { useStore } from '../../../src/state/store';

vi.mock('../../../src/lib/office', () => ({
  listSkills: vi.fn(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  abortSession: vi.fn(),
  closeProject: vi.fn(),
  getState: vi.fn(),
  listMessages: vi.fn(),
  listSessions: vi.fn(),
  onEvent: vi.fn(),
  onState: vi.fn(),
  openProject: vi.fn(),
  activateProject: vi.fn(),
  replyPermission: vi.fn(),
  replyQuestion: vi.fn(),
  rejectQuestion: vi.fn(),
  request: vi.fn(),
  restartServer: vi.fn(),
}));

import * as office from '../../../src/lib/office';

const skills = [
  {
    name: 'commit',
    description: 'Write well-formed commit messages from a staged diff.',
    location: '/ws/.opencode/skills/commit/SKILL.md',
  },
  {
    name: 'pdf-tools',
    description: 'Fill, flatten and extract PDF forms.',
    location: '/ws/.opencode/skills/pdf-tools/SKILL.md',
  },
];

beforeEach(() => {
  vi.mocked(office.listSkills).mockReset();
  vi.mocked(office.listSkills).mockResolvedValue(skills);
  useStore.setState({
    office: {
      status: 'active',
      serverUrl: 'http://127.0.0.1:4096',
      workspace: '/ws',
      port: 4096,
    },
    toast: null,
  });
});

describe('SkillsPanel', () => {
  it('renders each skill with its name, description and location', async () => {
    render(<SkillsPanel onClose={() => {}} />);

    expect(await screen.findByText('commit')).toBeInTheDocument();
    expect(screen.getByText(/well-formed commit messages/i)).toBeInTheDocument();
    expect(
      screen.getByText('/ws/.opencode/skills/commit/SKILL.md'),
    ).toBeInTheDocument();

    expect(screen.getByText('pdf-tools')).toBeInTheDocument();
    expect(screen.getByText(/extract PDF forms/i)).toBeInTheDocument();

    expect(screen.getAllByTestId('skills-row')).toHaveLength(2);
    expect(screen.getByTestId('skills-count')).toHaveTextContent('2 skills');
    expect(office.listSkills).toHaveBeenCalledWith('/ws');
  });

  it('shows the empty state when no skills are loaded', async () => {
    vi.mocked(office.listSkills).mockResolvedValue([]);

    render(<SkillsPanel onClose={() => {}} />);

    expect(
      await screen.findByText('No skills loaded for this project.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('skills-row')).not.toBeInTheDocument();
  });

  it('shows an error state and retries the load', async () => {
    vi.mocked(office.listSkills).mockRejectedValueOnce(new Error('registry offline'));
    const user = userEvent.setup();

    render(<SkillsPanel onClose={() => {}} />);

    const error = await screen.findByTestId('skills-error');
    expect(error).toHaveTextContent(/could not load skills/i);
    expect(within(error).getByText('registry offline')).toBeInTheDocument();

    await user.click(within(error).getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('commit')).toBeInTheDocument();
    expect(office.listSkills).toHaveBeenCalledTimes(2);
  });

  it('filters skills by name, description and location', async () => {
    const user = userEvent.setup();
    render(<SkillsPanel onClose={() => {}} />);
    await screen.findByText('commit');

    await user.type(screen.getByTestId('skills-search'), 'pdf');

    await waitFor(() => expect(screen.queryByText('commit')).not.toBeInTheDocument());
    expect(screen.getByText('pdf-tools')).toBeInTheDocument();
    expect(screen.getByTestId('skills-count')).toHaveTextContent('1 of 2');
  });

  it('copies a skill path to the clipboard and toasts', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(<SkillsPanel onClose={() => {}} />);
    const row = (await screen.findAllByTestId('skills-row')).find(
      (node) => node.getAttribute('data-skill') === 'commit',
    );
    await user.click(within(row!).getByTestId('skills-copy'));

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('/ws/.opencode/skills/commit/SKILL.md'),
    );
    expect(useStore.getState().toast?.text).toMatch(/copied/i);
  });

  it('calls onClose from the Close action', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SkillsPanel onClose={onClose} />);
    await screen.findByText('commit');

    await user.click(screen.getByTestId('skills-close'));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('reports an inactive server without fetching', async () => {
    useStore.setState({
      office: { status: 'starting', serverUrl: null, workspace: '/ws', port: null },
    });

    render(<SkillsPanel onClose={() => {}} />);

    expect(await screen.findByText('Server unavailable')).toBeInTheDocument();
    expect(office.listSkills).not.toHaveBeenCalled();
  });
});
