import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigModal } from '../../../src/ui/ConfigModal';
import { useStore } from '../../../src/state/store';
import type {
  ConfigFileInfo,
  NotificationPermissionStatus,
  NotificationSettings,
  NotificationStatus,
  OfficeState,
  OrchestrationStatusReport,
  ProvidersResponse,
} from '../../../src/shared/types';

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
  checkOrchestrationStatus: vi.fn(),
  openExternal: vi.fn(),
  setNotificationSettings: vi.fn(),
  showNotification: vi.fn(),
  openNotificationSettings: vi.fn(),
  getNotificationStatus: vi.fn(),
  checkNotificationPermission: vi.fn(),
}));

import * as office from '../../../src/lib/office';

const providers: ProvidersResponse = {
  providers: [
    {
      id: 'opencode-go',
      name: 'OpenCode Go',
      models: {
        'model-a': { id: 'model-a', name: 'Go Model A' },
        'model-b': { id: 'model-b', name: 'Go Model B' },
      },
    },
    { id: 'opencode', name: 'OpenCode', models: { 'zen-a': { id: 'zen-a', name: 'Zen Model A' } } },
  ],
  default: { 'opencode-go': 'model-a' },
};

function slimConfig(over: Record<string, unknown> = {}): ConfigFileInfo {
  return {
    kind: 'slim',
    path: '/home/.config/opencode/oh-my-opencode-slim.json',
    exists: true,
    data: {
      preset: 'opencode-go',
      presets: {
        'opencode-go': {
          orchestrator: { model: 'opencode-go/model-a', variant: 'high', temperature: 0.4 },
          designer: { model: 'opencode-go/model-b', variant: 'medium', temperature: 0.3 },
        },
        openai: {
          orchestrator: { model: 'opencode/zen-a', variant: 'low', temperature: 0.2 },
        },
      },
      ...over,
    },
  };
}

function omoInfo(exists = true): ConfigFileInfo {
  return {
    kind: 'omo',
    path: '/ws/.opencode/oh-my-opencode.json',
    exists,
    data: exists ? { agents: { writer: { model: 'opencode/zen-a', variant: 'low', temperature: 0.1 } } } : null,
  };
}

const SLIM_REPO = 'https://github.com/code-yeongyu/oh-my-opencode-slim';
const OMO_REPO = 'https://github.com/code-yeongyu/oh-my-opencode';

function pluginReport(slimInstalled = true, omoInstalled = true): OrchestrationStatusReport {
  return {
    checkedAt: 1,
    plugins: [
      {
        id: 'oh-my-opencode-slim',
        label: 'oh-my-opencode-slim',
        installed: slimInstalled,
        version: slimInstalled ? '2.1.0' : undefined,
        detail: slimInstalled ? 'Found in ~/.config/opencode/plugins.' : 'Not configured.',
        installUrl: SLIM_REPO,
      },
      {
        id: 'oh-my-opencode',
        label: 'oh-my-opencode',
        installed: omoInstalled,
        version: omoInstalled ? '1.3.2' : undefined,
        detail: omoInstalled ? 'Found in ~/.config/opencode/plugins.' : 'Not configured.',
        installUrl: OMO_REPO,
      },
    ],
  };
}

function officeWithNotifications(settings: NotificationSettings): OfficeState {
  return {
    status: 'active',
    serverUrl: null,
    workspace: '/ws',
    port: null,
    notifications: settings,
  };
}

function notificationStatus(
  status: NotificationPermissionStatus,
  over: Partial<NotificationStatus> = {},
): NotificationStatus {
  return {
    supported: status !== 'unsupported',
    status,
    checkedAt: 1,
    ...over,
  };
}

beforeEach(() => {
  useStore.setState({
    providers,
    toast: null,
    office: officeWithNotifications({ enabled: true, sound: true }),
    activeWorkspace: '/ws',
    projectViews: {},
    selectedSession: null,
  });
  vi.mocked(office.readConfig).mockReset();
  vi.mocked(office.writeConfig).mockReset();
  vi.mocked(office.checkOrchestrationStatus).mockReset();
  vi.mocked(office.openExternal).mockReset();
  vi.mocked(office.setNotificationSettings).mockReset();
  vi.mocked(office.showNotification).mockReset();
  vi.mocked(office.openNotificationSettings).mockReset();
  vi.mocked(office.getNotificationStatus).mockReset();
  vi.mocked(office.checkNotificationPermission).mockReset();
  vi.mocked(office.readConfig).mockResolvedValue(slimConfig());
  vi.mocked(office.writeConfig).mockResolvedValue({
    ok: true,
    path: '/home/.config/opencode/oh-my-opencode-slim.json',
    backup: '/home/.config/opencode/oh-my-opencode-slim.json.bak-1',
  });
  vi.mocked(office.checkOrchestrationStatus).mockResolvedValue(pluginReport());
  vi.mocked(office.openExternal).mockResolvedValue(true);
  vi.mocked(office.setNotificationSettings).mockImplementation((settings) =>
    Promise.resolve(officeWithNotifications(settings)),
  );
  vi.mocked(office.showNotification).mockResolvedValue(true);
  vi.mocked(office.openNotificationSettings).mockResolvedValue(true);
  vi.mocked(office.getNotificationStatus).mockResolvedValue(notificationStatus('granted'));
  vi.mocked(office.checkNotificationPermission).mockResolvedValue(notificationStatus('granted'));
});

describe('ConfigModal', () => {
  it('loads the slim file and lists the active preset agents', async () => {
    render(<ConfigModal onClose={() => {}} />);

    expect(await screen.findByText('orchestrator')).toBeInTheDocument();
    expect(screen.getByText('designer')).toBeInTheDocument();
    expect(screen.getByLabelText('Config preset')).toHaveValue('opencode-go');
    expect(screen.getByLabelText('Model for orchestrator')).toHaveValue('opencode-go/model-a');
    expect(screen.getByLabelText('Variant for orchestrator')).toHaveValue('high');
    expect(screen.getByLabelText('Temperature for orchestrator')).toHaveValue(0.4);
  });

  it('switches presets and shows only that preset’s agents', async () => {
    const user = userEvent.setup();
    render(<ConfigModal onClose={() => {}} />);
    await screen.findByText('designer');

    await user.selectOptions(screen.getByLabelText('Config preset'), 'openai');
    await waitFor(() => expect(screen.queryByText('designer')).not.toBeInTheDocument());
    expect(screen.getByText('orchestrator')).toBeInTheDocument();
  });

  it('saves edited agents back into presets[preset] and preserves string models', async () => {
    const user = userEvent.setup();
    render(<ConfigModal onClose={() => {}} />);
    await screen.findByText('orchestrator');

    await user.selectOptions(screen.getByLabelText('Variant for orchestrator'), 'max');
    await user.selectOptions(screen.getByLabelText('Model for orchestrator'), 'opencode-go/model-b');
    await user.click(screen.getByRole('button', { name: /save config/i }));

    await waitFor(() => expect(office.writeConfig).toHaveBeenCalledOnce());
    const [kind, payload] = vi.mocked(office.writeConfig).mock.calls[0] as unknown as [
      string,
      { presets: Record<string, Record<string, { model: unknown; variant: string }>> },
    ];
    expect(kind).toBe('slim');
    expect(payload.presets['opencode-go'].orchestrator).toMatchObject({
      model: 'opencode-go/model-b',
      variant: 'max',
    });
    expect(typeof payload.presets['opencode-go'].orchestrator.model).toBe('string');
    expect(await screen.findByText(/bak-1/)).toBeInTheDocument();
  });

  it('reads the OMO override and edits a top-level agents map', async () => {
    vi.mocked(office.readConfig).mockImplementation((kind) =>
      Promise.resolve(kind === 'omo' ? omoInfo(true) : slimConfig()),
    );
    const user = userEvent.setup();
    render(<ConfigModal onClose={() => {}} />);
    await screen.findByText('orchestrator');

    await user.click(screen.getByTestId('config-tab-omo'));
    expect(await screen.findByText('writer')).toBeInTheDocument();
    expect(screen.getByLabelText('Model for writer')).toHaveValue('opencode/zen-a');

    await user.selectOptions(screen.getByLabelText('Variant for writer'), 'high');
    await user.click(screen.getByRole('button', { name: /save config/i }));

    await waitFor(() => expect(office.writeConfig).toHaveBeenCalledWith('omo', expect.anything()));
    const payload = vi.mocked(office.writeConfig).mock.calls[0][1] as {
      agents: { writer: { variant: string; model: string } };
    };
    expect(payload.agents.writer.variant).toBe('high');
    expect(payload.agents.writer.model).toBe('opencode/zen-a');
  });

  it('shows a create-on-save state when the file is missing', async () => {
    vi.mocked(office.readConfig).mockImplementation((kind) =>
      Promise.resolve(kind === 'omo' ? omoInfo(false) : slimConfig()),
    );
    const user = userEvent.setup();
    render(<ConfigModal onClose={() => {}} />);
    await screen.findByText('orchestrator');

    await user.click(screen.getByTestId('config-tab-omo'));
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
  });

  it('rejects invalid raw JSON without calling the bridge', async () => {
    const user = userEvent.setup();
    render(<ConfigModal onClose={() => {}} />);
    await screen.findByText('orchestrator');

    await user.click(screen.getByRole('tab', { name: /raw json/i }));
    fireEvent.change(screen.getByLabelText('Raw JSON config'), { target: { value: '{ nope' } });
    await user.click(screen.getByRole('button', { name: /save config/i }));

    expect(await screen.findByText(/expected property|unexpected|invalid json/i)).toBeInTheDocument();
    expect(office.writeConfig).not.toHaveBeenCalled();
  });

  it('saves valid raw JSON payloads', async () => {
    const user = userEvent.setup();
    render(<ConfigModal onClose={() => {}} />);
    await screen.findByText('orchestrator');

    await user.click(screen.getByRole('tab', { name: /raw json/i }));
    fireEvent.change(screen.getByLabelText('Raw JSON config'), {
      target: { value: JSON.stringify({ preset: 'raw', presets: { raw: {} } }, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: /save config/i }));

    await waitFor(() => expect(office.writeConfig).toHaveBeenCalledWith('slim', { preset: 'raw', presets: { raw: {} } }));
  });

  it('closes on Escape and on the X button', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ConfigModal onClose={onClose} />);
    await screen.findByText('orchestrator');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /close configuration/i }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('reloads from disk on RESET', async () => {
    const user = userEvent.setup();
    render(<ConfigModal onClose={() => {}} />);
    await screen.findByText('orchestrator');

    await user.click(screen.getByRole('button', { name: /reload config from disk/i }));
    await waitFor(() => expect(office.readConfig).toHaveBeenCalledTimes(2));
  });

  describe('orchestration plugin status', () => {
    it('checks once and shows green dots for installed plugins', async () => {
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('plugin-status-oh-my-opencode-slim')).toHaveAttribute(
          'data-state',
          'installed',
        ),
      );
      const slim = screen.getByTestId('plugin-status-oh-my-opencode-slim');
      const omo = screen.getByTestId('plugin-status-oh-my-opencode');

      expect(omo).toHaveAttribute('data-state', 'installed');
      expect(slim.getAttribute('title')).toContain('oh-my-opencode-slim installed');
      expect(slim.getAttribute('title')).toContain('2.1.0');
      expect(omo.getAttribute('title')).toContain('oh-my-opencode installed');
      expect(office.checkOrchestrationStatus).toHaveBeenCalledOnce();
    });

    it('shows a red dot for a missing plugin and opens its install steps', async () => {
      vi.mocked(office.checkOrchestrationStatus).mockResolvedValue(pluginReport(true, false));
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('plugin-status-oh-my-opencode')).toHaveAttribute(
          'data-state',
          'missing',
        ),
      );
      const omo = screen.getByTestId('plugin-status-oh-my-opencode');
      expect(omo.getAttribute('title')).toContain('oh-my-opencode not installed');
      expect(screen.getByTestId('plugin-status-oh-my-opencode-slim')).toHaveAttribute(
        'data-state',
        'installed',
      );

      await user.click(omo);

      const dialog = screen.getByTestId('plugin-install-dialog');
      expect(dialog.querySelector('#plugin-install-desc')).toHaveTextContent(
        'oh-my-opencode is not installed',
      );
      expect(within(dialog).getByTestId('plugin-install-url')).toHaveTextContent(OMO_REPO);
      expect(within(dialog).getByRole('button', { name: /open the official github repository/i })).toBeInTheDocument();
    });

    it('opens the official repository from the install dialog', async () => {
      vi.mocked(office.checkOrchestrationStatus).mockResolvedValue(pluginReport(true, false));
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('plugin-status-oh-my-opencode')).toHaveAttribute(
          'data-state',
          'missing',
        ),
      );
      await user.click(screen.getByTestId('plugin-status-oh-my-opencode'));
      await user.click(screen.getByTestId('plugin-install-open'));

      await waitFor(() => expect(office.openExternal).toHaveBeenCalledWith(OMO_REPO));
    });

    it('does not open install steps from a green dot', async () => {
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('plugin-status-oh-my-opencode-slim')).toHaveAttribute(
          'data-state',
          'installed',
        ),
      );
      const slim = screen.getByTestId('plugin-status-oh-my-opencode-slim');
      expect(slim.tagName).toBe('SPAN');
      await user.click(slim);

      expect(screen.queryByTestId('plugin-install-dialog')).not.toBeInTheDocument();
    });

    it('closes the install dialog without closing the Sub-agents dialog', async () => {
      vi.mocked(office.checkOrchestrationStatus).mockResolvedValue(pluginReport(false, false));
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(<ConfigModal onClose={onClose} />);

      await waitFor(() =>
        expect(screen.getByTestId('plugin-status-oh-my-opencode-slim')).toHaveAttribute(
          'data-state',
          'missing',
        ),
      );
      await user.click(screen.getByTestId('plugin-status-oh-my-opencode-slim'));
      expect(screen.getByTestId('plugin-install-dialog')).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'Escape' });

      await waitFor(() =>
        expect(screen.queryByTestId('plugin-install-dialog')).not.toBeInTheDocument(),
      );
      expect(screen.getByTestId('config-modal')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('shows a neutral pulsing dot while the status check is running', () => {
      vi.mocked(office.checkOrchestrationStatus).mockReturnValue(
        new Promise<OrchestrationStatusReport>(() => {}),
      );
      render(<ConfigModal onClose={() => {}} />);

      expect(screen.getByTestId('plugin-status-oh-my-opencode-slim')).toHaveAttribute(
        'data-state',
        'checking',
      );
      expect(screen.getByTestId('plugin-status-oh-my-opencode')).toHaveAttribute(
        'data-state',
        'checking',
      );
    });

    it('shows a red dot explaining the status could not be checked', async () => {
      vi.mocked(office.checkOrchestrationStatus).mockRejectedValue(new Error('bridge unavailable'));
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('plugin-status-oh-my-opencode-slim')).toHaveAttribute(
          'data-state',
          'error',
        ),
      );
      const slim = screen.getByTestId('plugin-status-oh-my-opencode-slim');
      expect(slim.getAttribute('title')).toContain('could not be checked');
      expect(slim.getAttribute('title')).toContain('bridge unavailable');
    });
  });

  describe('notification preferences', () => {
    it('reflects the current notification settings', async () => {
      useStore.setState({
        office: officeWithNotifications({ enabled: true, sound: false }),
      });
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      expect(screen.getByRole('switch', { name: 'Task notifications' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(screen.getByRole('switch', { name: 'Notification sound' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(screen.getByTestId('notification-test')).toBeEnabled();
    });

    it('saves both settings when task notifications are toggled off', async () => {
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      await user.click(screen.getByRole('switch', { name: 'Task notifications' }));

      await waitFor(() =>
        expect(office.setNotificationSettings).toHaveBeenCalledWith({
          enabled: false,
          sound: true,
        }),
      );
      await waitFor(() =>
        expect(screen.getByRole('switch', { name: 'Task notifications' })).toHaveAttribute(
          'aria-checked',
          'false',
        ),
      );
      expect(screen.getByRole('switch', { name: 'Notification sound' })).toBeDisabled();
    });

    it('saves the sound preference without changing notifications', async () => {
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      await user.click(screen.getByRole('switch', { name: 'Notification sound' }));

      await waitFor(() =>
        expect(office.setNotificationSettings).toHaveBeenCalledWith({
          enabled: true,
          sound: false,
        }),
      );
    });

    it('disables sound and the test button when notifications are off', async () => {
      useStore.setState({ office: officeWithNotifications({ enabled: false, sound: true }) });
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      expect(screen.getByRole('switch', { name: 'Task notifications' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(screen.getByRole('switch', { name: 'Notification sound' })).toBeDisabled();
      expect(screen.getByTestId('notification-test')).toBeDisabled();
    });

    it('sends a test notification for the active workspace and session', async () => {
      useStore.setState({ selectedSession: 'ses_test' });
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      await user.click(screen.getByTestId('notification-test'));

      await waitFor(() =>
        expect(office.showNotification).toHaveBeenCalledWith({
          title: 'OpenCode Office',
          body: 'Notifications are working.',
          workspace: '/ws',
          sessionID: 'ses_test',
        }),
      );
      expect(await screen.findByTestId('notification-note')).toHaveTextContent(
        /Test requested\. If you don't see it, open system notification settings\./i,
      );
      expect(screen.queryByText(/Test notification sent/i)).not.toBeInTheDocument();
    });

    it('opens the system notification settings', async () => {
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      await user.click(screen.getByTestId('notification-open-settings'));

      await waitFor(() => expect(office.openNotificationSettings).toHaveBeenCalledOnce());
    });

    it('explains the macOS notification list when the platform is darwin', async () => {
      useStore.setState({
        office: { ...officeWithNotifications({ enabled: true, sound: true }), platform: 'darwin' },
      });
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      const help = screen.getByTestId('notification-system-help');
      expect(help).toHaveTextContent(/macOS requires you to allow notifications/i);
      expect(help).toHaveTextContent(/listed as Electron/i);
      expect(help).toHaveTextContent(/OpenCode Office OS/);
      expect(help).toHaveTextContent(/Send a test first/i);
    });

    it('points Windows users to Settings → System → Notifications', async () => {
      useStore.setState({
        office: { ...officeWithNotifications({ enabled: true, sound: true }), platform: 'win32' },
      });
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      expect(screen.getByTestId('notification-system-help')).toHaveTextContent(
        /Windows Settings → System → Notifications/i,
      );
    });

    it('shows generic guidance when the platform is unknown', async () => {
      useStore.setState({
        office: { ...officeWithNotifications({ enabled: true, sound: true }), platform: 'linux' },
      });
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      expect(screen.getByTestId('notification-system-help')).toHaveTextContent(
        /Check your OS notification settings/i,
      );
    });

    it('shows blocked guidance instead of success when showNotification fails', async () => {
      vi.mocked(office.showNotification).mockResolvedValue(false);
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      await user.click(screen.getByTestId('notification-test'));

      expect(await screen.findByTestId('notification-error')).toHaveTextContent(
        /blocked or unsupported/i,
      );
      expect(screen.getByTestId('notification-error')).toHaveTextContent(
        /open your system notification settings/i,
      );
      expect(screen.queryByTestId('notification-note')).not.toBeInTheDocument();
      expect(screen.queryByText(/Test requested/i)).not.toBeInTheDocument();
    });

    it('shows an inline error when saving settings fails', async () => {
      vi.mocked(office.setNotificationSettings).mockRejectedValue(new Error('write failed'));
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);
      await screen.findByText('orchestrator');

      await user.click(screen.getByRole('switch', { name: 'Task notifications' }));

      expect(await screen.findByTestId('notification-error')).toHaveTextContent('write failed');
    });

    it.each<[NotificationPermissionStatus, boolean, string]>([
      ['granted', true, 'Allowed by the system'],
      ['denied', true, 'Blocked by the system'],
      ['unsupported', false, 'Not supported on this OS'],
      ['unknown', true, 'Not checked yet'],
    ])('shows the %s system permission state', async (status, supported, text) => {
      vi.mocked(office.getNotificationStatus).mockResolvedValue({
        supported,
        status,
        checkedAt: 1,
      });
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          status,
        ),
      );
      const row = screen.getByTestId('notification-permission');
      expect(row).toHaveTextContent(text);
      expect(within(row).getByTestId('notification-permission-dot')).toBeInTheDocument();
    });

    it('shows the denial detail when the system blocks notifications', async () => {
      vi.mocked(office.getNotificationStatus).mockResolvedValue(
        notificationStatus('denied', { error: 'User denied notifications.' }),
      );
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          'denied',
        ),
      );
      expect(screen.getByTestId('notification-permission')).toHaveTextContent(
        'Blocked by the system',
      );
      expect(screen.getByTestId('notification-permission')).toHaveTextContent(
        'User denied notifications.',
      );
    });

    it('checks permissions and updates the status row', async () => {
      vi.mocked(office.checkNotificationPermission).mockResolvedValue(
        notificationStatus('denied', { error: 'User denied notifications.' }),
      );
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          'granted',
        ),
      );
      await user.click(screen.getByTestId('notification-check-permission'));

      await waitFor(() =>
        expect(office.checkNotificationPermission).toHaveBeenCalledOnce(),
      );
      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          'denied',
        ),
      );
      expect(screen.getByTestId('notification-permission')).toHaveTextContent(
        'Blocked by the system',
      );
    });

    it('shows a checking state while probing the system', async () => {
      let resolveCheck!: (status: NotificationStatus) => void;
      vi.mocked(office.checkNotificationPermission).mockReturnValue(
        new Promise<NotificationStatus>((resolve) => {
          resolveCheck = resolve;
        }),
      );
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          'granted',
        ),
      );
      await user.click(screen.getByTestId('notification-check-permission'));

      expect(screen.getByTestId('notification-check-permission')).toHaveTextContent('Checking…');
      expect(screen.getByTestId('notification-check-permission')).toBeDisabled();

      resolveCheck(notificationStatus('denied'));
      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          'denied',
        ),
      );
    });

    it('shows an inline error and unknown status when the permission probe fails', async () => {
      vi.mocked(office.checkNotificationPermission).mockRejectedValue(
        new Error('Permission probe failed'),
      );
      const user = userEvent.setup();
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          'granted',
        ),
      );
      await user.click(screen.getByTestId('notification-check-permission'));

      expect(await screen.findByTestId('notification-error')).toHaveTextContent(
        'Permission probe failed',
      );
      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          'unknown',
        ),
      );
      expect(screen.getByTestId('notification-permission')).toHaveTextContent('Could not confirm');
    });

    it('keeps system permission visible and independent when task notifications are off', async () => {
      useStore.setState({ office: officeWithNotifications({ enabled: false, sound: true }) });
      render(<ConfigModal onClose={() => {}} />);

      await waitFor(() =>
        expect(screen.getByTestId('notification-permission')).toHaveAttribute(
          'data-status',
          'granted',
        ),
      );
      expect(screen.getByTestId('notification-permission')).toHaveTextContent(
        /separate from the Task notifications toggle/i,
      );
      expect(screen.getByTestId('notification-check-permission')).toBeEnabled();
    });
  });
});
