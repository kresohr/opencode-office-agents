import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PermissionToasts } from '../../../src/ui/PermissionToasts';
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

function permission(over: Partial<{ id: string; permission: string; patterns: string[] }> = {}) {
  return {
    id: over.id ?? 'per_1',
    sessionID: 'ses_1',
    permission: over.permission ?? 'bash',
    patterns: over.patterns ?? ['npm install'],
    metadata: {},
  };
}

beforeEach(() => {
  vi.mocked(office.replyPermission).mockReset();
  vi.mocked(office.replyPermission).mockResolvedValue(undefined);
  useStore.setState({
    office: { status: 'active', serverUrl: 'http://x', workspace: '/ws', port: 1 },
    sessions: [session],
    permissions: [],
    autoApprove: false,
    selectedSession: null,
    messages: {},
  });
});

describe('PermissionToasts', () => {
  it('renders the agent, permission and patterns', () => {
    useStore.setState({ permissions: [permission()] });
    render(<PermissionToasts />);

    expect(screen.getByText(/oracle needs PERMISSION:\s*bash/i)).toBeInTheDocument();
    expect(screen.getByText('npm install')).toBeInTheDocument();
    expect(screen.getByText(/1 \/ 1/)).toBeInTheDocument();
  });

  it('ALLOW replies once and removes the permission', async () => {
    useStore.setState({ permissions: [permission()] });
    const user = userEvent.setup();
    render(<PermissionToasts />);

    await user.click(screen.getByRole('button', { name: /allow once/i }));

    await waitFor(() => expect(office.replyPermission).toHaveBeenCalledWith('ses_1', 'per_1', 'once'));
    expect(useStore.getState().permissions).toHaveLength(0);
    expect(screen.queryByText(/needs PERMISSION/)).not.toBeInTheDocument();
  });

  it('DENY replies with reject', async () => {
    useStore.setState({ permissions: [permission()] });
    const user = userEvent.setup();
    render(<PermissionToasts />);

    await user.click(screen.getByRole('button', { name: /deny/i }));
    await waitFor(() => expect(office.replyPermission).toHaveBeenCalledWith('ses_1', 'per_1', 'reject'));
  });

  it('ALWAYS replies with always', async () => {
    useStore.setState({ permissions: [permission()] });
    const user = userEvent.setup();
    render(<PermissionToasts />);

    await user.click(screen.getByRole('button', { name: /always allow/i }));
    await waitFor(() => expect(office.replyPermission).toHaveBeenCalledWith('ses_1', 'per_1', 'always'));
  });

  it('shows the queue position for multiple requests', () => {
    useStore.setState({ permissions: [permission(), permission({ id: 'per_2' })] });
    render(<PermissionToasts />);
    expect(screen.getByText(/1 \/ 2/)).toBeInTheDocument();
  });

  it('renders nothing when the queue is empty', () => {
    const { container } = render(<PermissionToasts />);
    expect(container).toBeEmptyDOMElement();
  });
});
