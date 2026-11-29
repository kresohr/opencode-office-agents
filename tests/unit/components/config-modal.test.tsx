import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigModal } from '../../../src/ui/ConfigModal';
import { useStore } from '../../../src/state/store';
import type { ConfigFileInfo, ProvidersResponse } from '../../../src/shared/types';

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

beforeEach(() => {
  useStore.setState({ providers, toast: null });
  vi.mocked(office.readConfig).mockReset();
  vi.mocked(office.writeConfig).mockReset();
  vi.mocked(office.readConfig).mockResolvedValue(slimConfig());
  vi.mocked(office.writeConfig).mockResolvedValue({
    ok: true,
    path: '/home/.config/opencode/oh-my-opencode-slim.json',
    backup: '/home/.config/opencode/oh-my-opencode-slim.json.bak-1',
  });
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
});
