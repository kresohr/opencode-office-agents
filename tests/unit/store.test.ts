import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventEnvelope, OfficeState, OpencodeSession, ProvidersResponse } from '../../src/shared/types';

vi.mock('../../src/lib/office', () => ({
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
  showNotification: vi.fn(),
}));

type StoreModule = typeof import('../../src/state/store');
type OfficeLib = typeof import('../../src/lib/office');

let mod: StoreModule;
let store: StoreModule['useStore'];
let office: OfficeLib;

const WS_A = '/tmp/ws-a';
const WS_B = '/tmp/ws-b';

function session(id: string, over: Partial<OpencodeSession> = {}): OpencodeSession {
  return {
    id,
    title: id,
    version: 'test',
    directory: WS_A,
    agent: 'orchestrator',
    time: { created: 1, updated: 1 },
    ...over,
  };
}

function active(workspace = WS_A): OfficeState {
  return { status: 'active', serverUrl: 'http://x', workspace, port: 1 };
}

/** A multi-project snapshot with the given active workspace and open projects. */
function withProjects(activeWorkspace: string, workspaces: string[]): OfficeState {
  return {
    ...active(activeWorkspace),
    activeWorkspace,
    projects: workspaces.map((workspace) => ({
      workspace,
      status: 'active' as const,
      serverUrl: 'http://x',
      port: 1,
    })),
  };
}

const providers: ProvidersResponse = {
  providers: [{ id: 'opencode-go', name: 'Go', models: { m: { id: 'm', name: 'M' } } }],
  default: { 'opencode-go': 'm' },
};

function stubWorkspaceData(agents = [{ name: 'orchestrator', mode: 'primary' }], sessions: OpencodeSession[] = []) {
  vi.mocked(office.apiGet).mockImplementation((path: string) =>
    path === '/agent'
      ? (Promise.resolve(agents) as never)
      : (Promise.resolve(providers) as never),
  );
  vi.mocked(office.listSessions).mockResolvedValue(sessions as never);
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  office = await import('../../src/lib/office');
  mod = await import('../../src/state/store');
  store = mod.useStore;
  store.setState({
    office: null,
    agents: [],
    providers: null,
    sessions: [],
    selectedSession: null,
    messages: {},
    busySessions: {},
    permissions: [],
    questions: [],
    autoApprove: false,
    mode: '',
    model: null,
    variant: 'high',
    toast: null,
    ready: false,
    historyOpen: false,
  });
  vi.mocked(office.request).mockResolvedValue({ ok: true, status: 204, data: null } as never);
  vi.mocked(office.replyPermission).mockResolvedValue(undefined as never);
  vi.mocked(office.listSessions).mockResolvedValue([] as never);
  vi.mocked(office.showNotification).mockResolvedValue(true as never);
});

describe('syncOffice / workspace switching', () => {
  it('keeps other projects and global caches while switching the active view', async () => {
    store.setState({
      office: active(WS_A),
      activeWorkspace: WS_A,
      sessions: [session('ses_a')],
      selectedSession: 'ses_a',
      openTabs: ['ses_a'],
      messages: { ses_a: [] },
      permissions: [{ id: 'per_1', sessionID: 'ses_a', permission: 'bash', patterns: [], metadata: {} }],
      mode: 'orchestrator',
      model: { providerID: 'opencode-go', modelID: 'm' },
      historyOpen: true,
      ready: true,
    });
    stubWorkspaceData([{ name: 'orchestrator', mode: 'primary' }], [session('ses_b', { directory: WS_B })]);

    store.getState().syncOffice(withProjects(WS_B, [WS_A, WS_B]));

    const s = store.getState();
    expect(s.office?.workspace).toBe(WS_B);
    expect(s.activeWorkspace).toBe(WS_B);
    // The active view starts empty until its own data loads.
    expect(s.sessions).toEqual([]);
    expect(s.selectedSession).toBeNull();
    // Global caches survive and the previous project's view is retained.
    expect(s.messages).toEqual({ ses_a: [] });
    expect(s.permissions).toHaveLength(1);
    expect(s.historyOpen).toBe(true);
    expect(s.projectViews[WS_A].sessions.map((x) => x.id)).toEqual(['ses_a']);
    expect(s.projectViews[WS_B].sessions).toEqual([]);
    expect(s.mode).toBe('');
    expect(s.model).toBeNull();
    expect(s.ready).toBe(false);
  });

  it('loads agents/providers/sessions scoped to the new workspace', async () => {
    store.setState({ office: active(WS_A) });
    stubWorkspaceData(
      [{ name: 'orchestrator', mode: 'primary' }],
      [session('ses_a'), session('ses_b', { directory: WS_B })],
    );

    store.getState().syncOffice(active(WS_B));

    await vi.waitFor(() => expect(store.getState().ready).toBe(true));
    const s = store.getState();
    expect(s.agents.map((a) => a.name)).toEqual(['orchestrator']);
    expect(s.sessions.map((x) => x.id)).toEqual(['ses_b']);
    expect(s.providers?.providers[0].id).toBe('opencode-go');
  });

  it('does not re-fetch while the workspace is unchanged and already active', async () => {
    store.setState({ office: active(WS_A), ready: true });
    store.getState().syncOffice(active(WS_A));
    await Promise.resolve();
    expect(office.listSessions).not.toHaveBeenCalled();
  });

  it('re-fetches when the status flips to active or force is set', async () => {
    store.setState({ office: { ...active(WS_A), status: 'starting' } });
    stubWorkspaceData();
    store.getState().syncOffice(active(WS_A));
    await vi.waitFor(() => expect(store.getState().ready).toBe(true));
    expect(office.listSessions).toHaveBeenCalled();

    vi.mocked(office.listSessions).mockClear();
    store.getState().syncOffice(active(WS_A), true);
    await vi.waitFor(() => expect(office.listSessions).toHaveBeenCalled());
  });
});

describe('setSessions / upsertSession', () => {
  it('scopes sessions to the workspace and clears a stale selection', () => {
    store.setState({ office: active(WS_B), selectedSession: 'ses_a' });
    store.getState().setSessions([
      session('ses_a', { directory: WS_A }),
      session('ses_b', { directory: WS_B }),
      session('ses_c', { directory: WS_B, time: { created: 9, updated: 9 } }),
    ]);

    expect(store.getState().sessions.map((s) => s.id)).toEqual(['ses_c', 'ses_b']);
    expect(store.getState().selectedSession).toBeNull();
  });

  it('derives default mode and model from an in-workspace root', () => {
    store.setState({ office: active(WS_B) });
    store.getState().setSessions([
      session('ses_b', {
        directory: WS_B,
        agent: 'orchestrator',
        model: { id: 'm', providerID: 'opencode-go' },
      }),
    ]);
    expect(store.getState().mode).toBe('orchestrator');
    expect(store.getState().model).toEqual({ providerID: 'opencode-go', modelID: 'm' });
  });

  it('ignores session events from another workspace', () => {
    store.setState({ office: active(WS_B) });
    store.getState().upsertSession(session('ses_a', { directory: WS_A }));
    expect(store.getState().sessions).toEqual([]);

    store.getState().upsertSession(session('ses_b', { directory: WS_B }));
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['ses_b']);
  });
});

describe('sendPrompt', () => {
  it('refuses to send before the server is active', async () => {
    store.setState({ office: { ...active(WS_A), status: 'starting' } });
    await store.getState().sendPrompt('hi');
    expect(office.request).not.toHaveBeenCalled();
    expect(store.getState().toast?.text).toMatch(/switching/i);
  });

  it('routes a prompt to an in-workspace root, never to a stale selection', async () => {
    store.setState({
      office: active(WS_B),
      sessions: [
        session('ses_a', { directory: WS_A }),
        session('ses_b', { directory: WS_B, agent: 'orchestrator' }),
      ],
      selectedSession: 'ses_a',
      mode: 'build',
      model: { providerID: 'opencode-go', modelID: 'm' },
      variant: 'max',
    });

    await store.getState().sendPrompt('hello');

    expect(office.request).toHaveBeenCalledWith('POST', '/session/ses_b/prompt_async', {
      parts: [{ type: 'text', text: 'hello' }],
      agent: 'build',
      model: { providerID: 'opencode-go', modelID: 'm' },
      variant: 'max',
    });
    expect(store.getState().selectedSession).toBe('ses_b');
  });

  it('creates a session when the workspace has none', async () => {
    const created = session('ses_new', { directory: WS_B });
    vi.mocked(office.apiPost).mockResolvedValue(created as never);
    store.setState({ office: active(WS_B), sessions: [], mode: 'orchestrator' });

    await store.getState().sendPrompt('first');

    expect(office.apiPost).toHaveBeenCalledWith('/session', {
      title: 'Office Session',
      agent: 'orchestrator',
    });
    expect(office.request).toHaveBeenCalledWith('POST', '/session/ses_new/prompt_async', {
      parts: [{ type: 'text', text: 'first' }],
      agent: 'orchestrator',
      variant: 'high',
    });
    expect(store.getState().selectedSession).toBe('ses_new');
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['ses_new']);
  });

  it('includes attachments as file parts', async () => {
    store.setState({ office: active(WS_A), sessions: [session('ses_a')] });
    await store.getState().sendPrompt('see file', [
      { filename: 'a.png', mime: 'image/png', url: 'data:image/png;base64,AAA' },
    ]);

    const body = vi.mocked(office.request).mock.calls[0][2] as { parts: unknown[] };
    expect(body.parts).toEqual([
      { type: 'text', text: 'see file' },
      { type: 'file', mime: 'image/png', filename: 'a.png', url: 'data:image/png;base64,AAA' },
    ]);
  });

  it('surfaces request failures and keeps the selection unchanged', async () => {
    store.setState({ office: active(WS_A), sessions: [session('ses_a')] });
    vi.mocked(office.request).mockResolvedValue({ ok: false, status: 409, data: null, error: 'nope' } as never);

    await store.getState().sendPrompt('hi');
    expect(store.getState().toast).toMatchObject({ text: 'nope', tone: 'err' });
    expect(store.getState().selectedSession).toBeNull();
  });

  it('ignores empty prompts', async () => {
    store.setState({ office: active(WS_A), sessions: [session('ses_a')] });
    await store.getState().sendPrompt('   ');
    expect(office.request).not.toHaveBeenCalled();
  });
});

describe('busySessions', () => {
  /** Boot the event bridge and return a dispatcher for synthetic SSE events. */
  async function bootEvents(): Promise<(event: EventEnvelope) => void> {
    const handlers: Array<(event: EventEnvelope) => void> = [];
    vi.mocked(office.getState).mockResolvedValue(active() as never);
    vi.mocked(office.onState).mockImplementation(() => () => {});
    vi.mocked(office.onEvent).mockImplementation((cb) => {
      handlers.push(cb);
      return () => {};
    });
    store.getState().init();
    await vi.waitFor(() => expect(store.getState().ready).toBe(true));
    expect(handlers).toHaveLength(1);
    return (event) => handlers[0](event);
  }

  it('stores explicit busy transitions', () => {
    store.getState().setSessionBusy('ses_a', true);
    expect(store.getState().busySessions.ses_a).toBe(true);
    store.getState().setSessionBusy('ses_a', false);
    expect(store.getState().busySessions.ses_a).toBe(false);
  });

  it('marks the target session busy on send prompt', async () => {
    store.setState({ office: active(WS_A), sessions: [session('ses_a')] });

    await store.getState().sendPrompt('hello');

    expect(store.getState().busySessions.ses_a).toBe(true);
  });

  it('clears the optimistic busy flag when the prompt request fails', async () => {
    store.setState({ office: active(WS_A), sessions: [session('ses_a')] });
    vi.mocked(office.request).mockResolvedValue({ ok: false, status: 409, data: null, error: 'nope' } as never);

    await store.getState().sendPrompt('hello');

    expect(store.getState().busySessions.ses_a).toBe(false);
  });

  it('maps session.status payloads (string and object) to busy/idle', async () => {
    const send = await bootEvents();

    send({ type: 'session.status', properties: { sessionID: 'ses_a', status: 'busy' } });
    expect(store.getState().busySessions.ses_a).toBe(true);

    send({ type: 'session.status', properties: { sessionID: 'ses_a', status: { type: 'idle' } } });
    expect(store.getState().busySessions.ses_a).toBe(false);

    send({ type: 'session.status', properties: { sessionID: 'ses_a', status: { type: 'working' } } });
    expect(store.getState().busySessions.ses_a).toBe(true);

    send({
      type: 'session.status',
      properties: { info: { id: 'ses_a', status: { type: 'running' } } },
    });
    expect(store.getState().busySessions.ses_a).toBe(true);

    send({
      type: 'session.status',
      properties: { info: { id: 'ses_a', status: { type: 'done' } } },
    });
    expect(store.getState().busySessions.ses_a).toBe(false);
  });

  it('safely ignores unknown status shapes', async () => {
    const send = await bootEvents();
    store.getState().setSessionBusy('ses_a', true);

    send({ type: 'session.status', properties: { sessionID: 'ses_a' } });
    send({ type: 'session.status', properties: { sessionID: 'ses_a', status: 'mystery' } });
    send({ type: 'session.status', properties: { status: { type: 'busy' } } });

    expect(store.getState().busySessions.ses_a).toBe(true);
  });

  it('clears busy on session.idle and session.error', async () => {
    const send = await bootEvents();

    store.getState().setSessionBusy('ses_a', true);
    send({ type: 'session.idle', properties: { sessionID: 'ses_a' } });
    expect(store.getState().busySessions.ses_a).toBe(false);

    store.getState().setSessionBusy('ses_a', true);
    send({ type: 'session.error', properties: { sessionID: 'ses_a', error: { message: 'boom' } } });
    expect(store.getState().busySessions.ses_a).toBe(false);
    expect(store.getState().toast?.text).toBe('boom');
  });

  it('notifies once when a busy root session goes idle', async () => {
    const send = await bootEvents();
    store.setState({ sessions: [session('ses_a')] });

    store.getState().setSessionBusy('ses_a', true);
    send({ type: 'session.idle', properties: { sessionID: 'ses_a' } });

    expect(office.showNotification).toHaveBeenCalledTimes(1);
    expect(office.showNotification).toHaveBeenCalledWith({
      title: 'Task complete',
      body: 'ses_a · ws-a',
      workspace: WS_A,
      sessionID: 'ses_a',
    });
  });

  it('does not notify for a subagent session', async () => {
    const send = await bootEvents();
    store.setState({ sessions: [session('ses_sub', { parentID: 'ses_a' })] });

    store.getState().setSessionBusy('ses_sub', true);
    send({ type: 'session.idle', properties: { sessionID: 'ses_sub' } });

    expect(office.showNotification).not.toHaveBeenCalled();
  });

  it('does not notify when notifications are disabled', async () => {
    const send = await bootEvents();
    store.setState({
      office: { ...active(WS_A), notifications: { enabled: false, sound: false } },
      sessions: [session('ses_a')],
    });

    store.getState().setSessionBusy('ses_a', true);
    send({ type: 'session.idle', properties: { sessionID: 'ses_a' } });

    expect(office.showNotification).not.toHaveBeenCalled();
  });

  it('does not notify when the session was never busy', async () => {
    const send = await bootEvents();
    store.setState({ sessions: [session('ses_a')] });

    send({ type: 'session.idle', properties: { sessionID: 'ses_a' } });

    expect(office.showNotification).not.toHaveBeenCalled();
  });

  it('uses the failure title on session.error', async () => {
    const send = await bootEvents();
    store.setState({ sessions: [session('ses_a')] });

    store.getState().setSessionBusy('ses_a', true);
    send({
      type: 'session.error',
      properties: { sessionID: 'ses_a', error: { message: 'boom' } },
    });

    expect(office.showNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Task failed',
        workspace: WS_A,
        sessionID: 'ses_a',
      }),
    );
  });

  it('marks busy while streaming message parts arrive', async () => {
    const send = await bootEvents();

    send({
      type: 'message.part.updated',
      properties: { part: { id: 'p1', messageID: 'm1', sessionID: 'ses_a', type: 'text', text: 'hi' } },
    });
    expect(store.getState().busySessions.ses_a).toBe(true);

    store.getState().setSessionBusy('ses_a', false);
    send({
      type: 'message.part.updated',
      properties: {
        part: {
          id: 'p2',
          messageID: 'm1',
          sessionID: 'ses_a',
          type: 'tool',
          tool: 'bash',
          state: { status: 'running' },
        },
      },
    });
    expect(store.getState().busySessions.ses_a).toBe(true);

    store.getState().setSessionBusy('ses_a', false);
    send({
      type: 'message.part.updated',
      properties: {
        part: {
          id: 'p3',
          messageID: 'm1',
          sessionID: 'ses_a',
          type: 'tool',
          tool: 'bash',
          state: { status: 'completed' },
        },
      },
    });
    expect(store.getState().busySessions.ses_a).toBe(false);
  });

  it('marks busy for an assistant message that is still streaming', async () => {
    const send = await bootEvents();

    send({
      type: 'message.updated',
      properties: { info: { id: 'm1', sessionID: 'ses_a', role: 'assistant', time: { created: 1 } } },
    });
    expect(store.getState().busySessions.ses_a).toBe(true);

    store.getState().setSessionBusy('ses_a', false);
    send({
      type: 'message.updated',
      properties: {
        info: { id: 'm1', sessionID: 'ses_a', role: 'assistant', time: { created: 1, completed: 2 } },
      },
    });
    expect(store.getState().busySessions.ses_a).toBe(false);
  });

  it('keeps busy state across project switches and force syncs', () => {
    store.setState({ office: active(WS_A), activeWorkspace: WS_A, busySessions: { ses_a: true } });
    stubWorkspaceData();
    store.getState().syncOffice(withProjects(WS_B, [WS_A, WS_B]));
    expect(store.getState().busySessions).toEqual({ ses_a: true });

    store.getState().syncOffice(withProjects(WS_A, [WS_A, WS_B]), true);
    expect(store.getState().busySessions).toEqual({ ses_a: true });
  });
});

describe('openSession / loadMessages / prefetch', () => {
  it('refuses sessions from another workspace', async () => {
    store.setState({ office: active(WS_B), sessions: [session('ses_a', { directory: WS_A })] });
    store.getState().openSession('ses_a');
    expect(store.getState().selectedSession).toBeNull();
    expect(office.listMessages).not.toHaveBeenCalled();
  });

  it('opens an in-workspace session and loads its transcript', async () => {
    store.setState({ office: active(WS_A), sessions: [session('ses_a')] });
    vi.mocked(office.listMessages).mockResolvedValue([{ id: 'm1', sessionID: 'ses_a', role: 'assistant' }] as never);

    store.getState().openSession('ses_a');
    await vi.waitFor(() => expect(store.getState().messages.ses_a).toHaveLength(1));
    expect(store.getState().selectedSession).toBe('ses_a');
  });

  it('keeps a transcript fetch that resolves after a project switch', async () => {
    let resolve!: (v: unknown) => void;
    const pending = new Promise((r) => {
      resolve = r;
    });
    vi.mocked(office.listMessages).mockReturnValue(pending as never);
    stubWorkspaceData();
    store.setState({ office: active(WS_A), activeWorkspace: WS_A, sessions: [session('ses_a')] });

    const loading = store.getState().loadMessages('ses_a');
    store.getState().syncOffice(withProjects(WS_B, [WS_A, WS_B]));
    resolve([{ id: 'm1', sessionID: 'ses_a', role: 'assistant' }]);
    await loading;

    expect(store.getState().messages.ses_a).toHaveLength(1);
  });

  it('prefetches only missing transcripts with a tail limit', async () => {
    store.setState({ messages: { ses_a: [] } });
    vi.mocked(office.listMessages).mockResolvedValue([]);
    await store.getState().prefetchMessages(['ses_a', 'ses_b']);
    expect(office.listMessages).toHaveBeenCalledTimes(1);
    expect(office.listMessages).toHaveBeenCalledWith('ses_b', 8);
  });

  it('tolerates prefetch failures', async () => {
    vi.mocked(office.listMessages).mockRejectedValue(new Error('no'));
    await expect(store.getState().prefetchMessages(['ses_x'])).resolves.toBeUndefined();
    expect(store.getState().messages.ses_x).toBeUndefined();
  });
});

describe('newSession / refreshSessions / history', () => {
  it('creates, selects and loads a new session', async () => {
    const created = session('ses_new');
    vi.mocked(office.apiPost).mockResolvedValue(created as never);
    vi.mocked(office.listMessages).mockResolvedValue([]);
    store.setState({ office: active(WS_A), historyOpen: true, mode: 'build' });

    const id = await store.getState().newSession();
    expect(id).toBe('ses_new');
    expect(office.apiPost).toHaveBeenCalledWith('/session', { title: 'Office Session', agent: 'build' });
    expect(store.getState().selectedSession).toBe('ses_new');
    expect(store.getState().historyOpen).toBe(false);
    expect(office.listMessages).toHaveBeenCalledWith('ses_new');
  });

  it('rejects a session created in the wrong workspace', async () => {
    vi.mocked(office.apiPost).mockResolvedValue(session('ses_a', { directory: WS_A }) as never);
    store.setState({ office: active(WS_B) });

    await expect(store.getState().newSession()).resolves.toBeNull();
    expect(store.getState().toast?.tone).toBe('err');
  });

  it('refuses to create a session while the server is switching', async () => {
    store.setState({ office: { ...active(WS_A), status: 'starting' } });
    await expect(store.getState().newSession()).resolves.toBeNull();
    expect(office.apiPost).not.toHaveBeenCalled();
  });

  it('refreshes sessions scoped to the workspace', async () => {
    store.setState({ office: active(WS_A) });
    vi.mocked(office.listSessions).mockResolvedValue([
      session('ses_a'),
      session('ses_b', { directory: WS_B }),
    ] as never);

    await store.getState().refreshSessions();
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['ses_a']);
  });

  it('opens and closes the history dropdown', () => {
    store.getState().toggleHistory();
    expect(store.getState().historyOpen).toBe(true);
    store.getState().closeHistory();
    expect(store.getState().historyOpen).toBe(false);
  });
});

describe('permissions', () => {
  const perm = (id = 'per_1', sessionID = 'ses_a') => ({
    id,
    sessionID,
    permission: 'bash',
    patterns: ['npm i'],
    metadata: {},
  });

  it('dedupes queued permissions', () => {
    store.getState().setPermission(perm());
    store.getState().setPermission(perm());
    expect(store.getState().permissions).toHaveLength(1);
  });

  it('auto-approves when Allow All is enabled', () => {
    store.setState({ autoApprove: true });
    store.getState().setPermission(perm());
    expect(office.replyPermission).toHaveBeenCalledWith('ses_a', 'per_1', 'always');
    expect(store.getState().permissions).toHaveLength(0);
  });

  it('approves and removes the request', async () => {
    store.getState().setPermission(perm());
    await store.getState().approve('per_1', 'once');
    expect(office.replyPermission).toHaveBeenCalledWith('ses_a', 'per_1', 'once');
    expect(store.getState().permissions).toHaveLength(0);
  });

  it('restores the request when the reply fails', async () => {
    store.getState().setPermission(perm());
    vi.mocked(office.replyPermission).mockRejectedValue(new Error('offline'));
    await store.getState().approve('per_1', 'reject');
    expect(store.getState().permissions).toHaveLength(1);
    expect(store.getState().toast?.text).toBe('offline');
  });

  it('resolves queued requests when Allow All is toggled on', () => {
    store.getState().setPermission(perm('per_1'));
    store.getState().setPermission(perm('per_2'));
    store.getState().toggleAutoApprove();
    expect(office.replyPermission).toHaveBeenCalledWith('ses_a', 'per_1', 'always');
    expect(office.replyPermission).toHaveBeenCalledWith('ses_a', 'per_2', 'always');
    expect(store.getState().permissions).toHaveLength(0);
    expect(store.getState().autoApprove).toBe(true);
  });
});

describe('questions', () => {
  const question = (id = 'que_1', sessionID = 'ses_a') => ({
    id,
    sessionID,
    questions: [
      {
        question: 'Continue?',
        header: 'Confirm',
        options: [{ label: 'Yes', description: 'Continue' }],
      },
    ],
  });

  it('opens the question session when nothing is selected', () => {
    store.setState({
      office: active(WS_A),
      sessions: [session('ses_a')],
      selectedSession: null,
      openTabs: [],
      logsOpen: false,
    });

    store.getState().setQuestion(question());

    expect(store.getState().questions).toHaveLength(1);
    expect(store.getState().selectedSession).toBe('ses_a');
    expect(store.getState().openTabs).toContain('ses_a');
    expect(store.getState().logsOpen).toBe(true);
  });

  it('forces the terminal open when the question belongs to the selected session', () => {
    store.setState({
      office: active(WS_A),
      sessions: [session('ses_a')],
      selectedSession: 'ses_a',
      logsOpen: false,
    });

    store.getState().setQuestion(question());

    expect(store.getState().selectedSession).toBe('ses_a');
    expect(store.getState().logsOpen).toBe(true);
  });

  it('does not steal focus from a different selected session', () => {
    store.setState({
      office: active(WS_A),
      sessions: [session('ses_a'), session('ses_b')],
      selectedSession: 'ses_b',
      logsOpen: true,
    });

    store.getState().setQuestion(question('que_1', 'ses_a'));

    expect(store.getState().selectedSession).toBe('ses_b');
    expect(store.getState().questions).toHaveLength(1);
  });
});

describe('appendPart', () => {
  it('creates a message for an unknown part and merges updates by id', () => {
    store.getState().appendPart({
      id: 'p1',
      messageID: 'm1',
      sessionID: 'ses_a',
      type: 'text',
      text: 'one',
    } as never);
    expect(store.getState().messages.ses_a[0].parts?.[0].text).toBe('one');

    store.getState().appendPart({
      id: 'p1',
      messageID: 'm1',
      sessionID: 'ses_a',
      type: 'text',
      text: 'two',
    } as never);
    expect(store.getState().messages.ses_a[0].parts).toHaveLength(1);
    expect(store.getState().messages.ses_a[0].parts?.[0].text).toBe('two');
  });
});

describe('server actions', () => {
  it('restarts the server and resyncs', async () => {
    store.setState({ office: active(WS_A), sessions: [session('ses_a')], selectedSession: 'ses_a' });
    stubWorkspaceData([], [session('ses_b', { directory: WS_B })]);
    vi.mocked(office.restartServer).mockResolvedValue(active(WS_B) as never);

    await store.getState().retryServer();
    await vi.waitFor(() => expect(store.getState().ready).toBe(true));
    expect(store.getState().office?.workspace).toBe(WS_B);
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['ses_b']);
  });
});
