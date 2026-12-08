import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  abortSession,
  apiGet,
  apiPost,
  getState,
  listMessages,
  listSessions,
  listSkills,
  onEvent,
  onState,
  readConfig,
  rejectQuestion,
  replyPermission,
  replyQuestion,
  request,
  setWorkspace,
  writeConfig,
} from '../../src/lib/office';
import type { BridgeResponse, OfficeBridge } from '../../src/shared/types';

function bridge(over: Partial<OfficeBridge> = {}): OfficeBridge {
  const ok = <T>(data: T): Promise<BridgeResponse<T>> => Promise.resolve({ ok: true, status: 200, data });
  return {
    getState: vi.fn(() => Promise.resolve({ status: 'active', serverUrl: 'http://127.0.0.1:1', workspace: '/w', port: 1 })),
    onState: vi.fn(() => () => {}),
    onEvent: vi.fn(() => () => {}),
    request: vi.fn(<T>(_m: string, _p: string, _b?: unknown) => ok<T>({} as T)),
    pickWorkspace: vi.fn(() => Promise.resolve(null)),
    setWorkspace: vi.fn(() => Promise.resolve({ status: 'active', serverUrl: null, workspace: '/w', port: null })),
    restartServer: vi.fn(() => Promise.resolve({ status: 'active', serverUrl: null, workspace: '/w', port: null })),
    readConfig: vi.fn(() => Promise.resolve({ kind: 'slim', path: '/p', exists: false, data: null })),
    writeConfig: vi.fn(() => Promise.resolve({ ok: true, path: '/p' })),
    ...over,
  } as OfficeBridge;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('renderer bridge helpers', () => {
  it('delegates getState/onState/onEvent', async () => {
    const b = bridge();
    (window as unknown as { office: OfficeBridge }).office = b;
    expect((await getState()).status).toBe('active');
    const offState = vi.fn();
    const offEvent = vi.fn();
    (b.onState as unknown as ReturnType<typeof vi.fn>).mockReturnValue(offState);
    (b.onEvent as unknown as ReturnType<typeof vi.fn>).mockReturnValue(offEvent);
    const unsubState = onState(() => {});
    const unsubEvent = onEvent(() => {});
    unsubState();
    unsubEvent();
    expect(offState).toHaveBeenCalledOnce();
    expect(offEvent).toHaveBeenCalledOnce();
  });

  it('request passes method/path/body through', async () => {
    const b = bridge();
    (window as unknown as { office: OfficeBridge }).office = b;
    await request('POST', '/x', { a: 1 });
    expect(b.request).toHaveBeenCalledWith('POST', '/x', { a: 1 });
  });

  it('apiGet returns data and throws a useful error on failure', async () => {
    const b = bridge({
      request: vi.fn(() => Promise.resolve({ ok: false, status: 500, data: null, error: 'boom' })) as OfficeBridge['request'],
    });
    (window as unknown as { office: OfficeBridge }).office = b;
    await expect(apiGet('/x')).rejects.toThrow('boom');
  });

  it('apiGet falls back to a status message when no error is provided', async () => {
    const b = bridge({
      request: vi.fn(() => Promise.resolve({ ok: false, status: 404, data: null })) as OfficeBridge['request'],
    });
    (window as unknown as { office: OfficeBridge }).office = b;
    await expect(apiGet('/missing')).rejects.toThrow('GET /missing failed (404)');
  });

  it('apiPost returns data and encodes failures', async () => {
    const ok = bridge({
      request: vi.fn(() => Promise.resolve({ ok: true, status: 200, data: { id: 'x' } })) as OfficeBridge['request'],
    });
    (window as unknown as { office: OfficeBridge }).office = ok;
    await expect(apiPost('/x', {})).resolves.toEqual({ id: 'x' });

    const bad = bridge({
      request: vi.fn(() => Promise.resolve({ ok: false, status: 500, data: null })) as OfficeBridge['request'],
    });
    (window as unknown as { office: OfficeBridge }).office = bad;
    await expect(apiPost('/y')).rejects.toThrow('POST /y failed (500)');
  });

  it('builds listSessions / listMessages paths with encoding and limits', async () => {
    const b = bridge();
    (window as unknown as { office: OfficeBridge }).office = b;
    await listSessions();
    expect(b.request).toHaveBeenCalledWith('GET', '/session', undefined);
    await listMessages('ses_a/b', 8);
    expect(b.request).toHaveBeenCalledWith('GET', '/session/ses_a%2Fb/message?limit=8', undefined);
    await listMessages('ses_plain');
    expect(b.request).toHaveBeenCalledWith('GET', '/session/ses_plain/message', undefined);
  });

  it('calls abort and permission reply endpoints', async () => {
    const b = bridge();
    (window as unknown as { office: OfficeBridge }).office = b;
    await abortSession('ses_1');
    expect(b.request).toHaveBeenCalledWith('POST', '/session/ses_1/abort', undefined);
    await replyPermission('ses_1', 'per_1', 'always');
    expect(b.request).toHaveBeenCalledWith('POST', '/session/ses_1/permissions/per_1', { response: 'always' });
  });

  it('uses the top-level question reply and reject endpoints', async () => {
    const b = bridge();
    (window as unknown as { office: OfficeBridge }).office = b;
    await replyQuestion('ses_1', 'que_1', [['A']]);
    expect(b.request).toHaveBeenCalledWith('POST', '/question/que_1/reply', {
      answers: [['A']],
      sessionID: 'ses_1',
    });
    await rejectQuestion('ses_1', 'que_1');
    expect(b.request).toHaveBeenCalledWith('POST', '/question/que_1/reject', { sessionID: 'ses_1' });
  });

  it('delegates config read/write and workspace switching', async () => {
    const b = bridge();
    (window as unknown as { office: OfficeBridge }).office = b;
    await readConfig('omo');
    expect(b.readConfig).toHaveBeenCalledWith('omo');
    await writeConfig('slim', { a: 1 });
    expect(b.writeConfig).toHaveBeenCalledWith('slim', { a: 1 });
    await setWorkspace('/next');
    expect(b.setWorkspace).toHaveBeenCalledWith('/next');
  });

  it('listSkills merges /skill and /api/skill, dedupes, and sorts', async () => {
    const b = bridge({
      request: vi.fn((_m: string, path: string) => {
        if (path === '/skill') {
          return Promise.resolve({
            ok: true,
            status: 200,
            data: [
              { name: 'zeta', description: 'Z skill' },
              { name: 'shared', location: '/skills/shared/SKILL.md' },
              { name: '   ' },
            ],
          });
        }
        if (path === '/api/skill') {
          // Real v1/v2 shape: wrapped in { location, data }.
          return Promise.resolve({
            ok: true,
            status: 200,
            data: {
              location: { directory: '/w' },
              data: [
                { name: 'alpha', description: 'A skill' },
                { name: 'shared', description: 'Merged description' },
                { name: 'satelitski-video-creator', description: 'Starlink video skill' },
                null,
              ],
            },
          });
        }
        return Promise.resolve({ ok: false, status: 404, data: null });
      }) as OfficeBridge['request'],
    });
    (window as unknown as { office: OfficeBridge }).office = b;

    const skills = await listSkills('/w');

    expect(b.request).toHaveBeenCalledWith('GET', '/skill', undefined, '/w');
    expect(b.request).toHaveBeenCalledWith('GET', '/api/skill', undefined, '/w');
    expect(skills.map((skill) => skill.name)).toEqual([
      'alpha',
      'satelitski-video-creator',
      'shared',
      'zeta',
    ]);
    expect(skills.find((skill) => skill.name === 'shared')).toEqual({
      name: 'shared',
      description: 'Merged description',
      location: '/skills/shared/SKILL.md',
    });
  });

  it('listSkills tolerates both endpoints failing', async () => {
    const b = bridge({
      request: vi.fn(() =>
        Promise.resolve({ ok: false, status: 404, data: null }),
      ) as OfficeBridge['request'],
    });
    (window as unknown as { office: OfficeBridge }).office = b;
    await expect(listSkills()).resolves.toEqual([]);
  });
});
