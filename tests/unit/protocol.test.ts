import { describe, expect, it } from 'vitest';
import {
  adaptV2Event,
  contentToText,
  createV2EventState,
  mapV2Agents,
  mapV2FsEntries,
  mapV2FsPaths,
  mapV2Messages,
  mapV2PromptBody,
  mapV2Providers,
  mapV2Session,
  mapV2Sessions,
  mapV2Skills,
} from '../../electron/lib/protocol';

const session = {
  id: 'ses_1',
  projectID: 'proj_1',
  agent: 'build',
  model: { id: 'big-pickle', providerID: 'opencode' },
  cost: 0,
  tokens: { input: 10, output: 2 },
  time: { created: 100, updated: 200 },
  title: 'V2 Test',
  location: { directory: '/tmp/project' },
};

describe('v2 session mapping', () => {
  it('maps a session into the v1 shape and injects the project directory', () => {
    const mapped = mapV2Session(session, '/ws');
    expect(mapped.id).toBe('ses_1');
    expect(mapped.directory).toBe('/ws');
    expect(mapped.title).toBe('V2 Test');
    expect(mapped.agent).toBe('build');
    expect(mapped.model).toEqual({ id: 'big-pickle', providerID: 'opencode', variant: undefined });
    expect(mapped.time.created).toBe(100);
    expect(mapped.time.updated).toBe(200);
  });

  it('maps a list envelope payload', () => {
    expect(mapV2Sessions([session], '/ws').map((s) => s.id)).toEqual(['ses_1']);
    expect(mapV2Sessions(undefined, '/ws')).toEqual([]);
  });
});

describe('v2 agents / providers / files', () => {
  it('maps agents', () => {
    const agents = mapV2Agents([
      {
        id: 'build',
        name: 'Build',
        description: 'Default agent',
        mode: 'primary',
        hidden: false,
        model: { id: 'm', providerID: 'p' },
      },
    ]);
    expect(agents[0]).toMatchObject({
      name: 'build',
      description: 'Default agent',
      mode: 'primary',
      hidden: false,
      model: { providerID: 'p', modelID: 'm' },
    });
  });

  it('combines provider and model catalogs', () => {
    const providers = mapV2Providers(
      [{ id: 'opencode', name: 'OpenCode' }],
      [
        { id: 'm', modelID: 'm', providerID: 'opencode', name: 'Model M', enabled: true, limit: { context: 1000, output: 100 } },
        { id: 'off', modelID: 'off', providerID: 'opencode', name: 'Disabled', enabled: false },
      ],
    );
    expect(providers.providers[0].id).toBe('opencode');
    expect(providers.providers[0].models.m).toMatchObject({ id: 'm', name: 'Model M' });
    expect(providers.providers[0].models.off).toBeUndefined();
    expect(providers.default.opencode).toBe('m');
  });

  it('maps filesystem entries and search paths', () => {
    const entries = mapV2FsEntries([
      { path: 'src/', type: 'directory' },
      { path: 'src/app.ts', type: 'file' },
    ]);
    expect(entries[0]).toMatchObject({ name: 'src', path: 'src/', type: 'directory' });
    expect(entries[1]).toMatchObject({ name: 'app.ts', path: 'src/app.ts', type: 'file' });
    expect(mapV2FsPaths([{ path: 'src/app.ts', type: 'file' }, { path: 'src/', type: 'directory' }])).toEqual([
      'src/app.ts',
    ]);
  });
});

describe('v2 skills', () => {
  it('maps valid skill rows and strips content', () => {
    const skills = mapV2Skills([
      {
        name: 'commit',
        description: 'Create a commit',
        location: '/skills/commit/SKILL.md',
        content: '# Commit\nDo the thing.',
      },
    ]);
    expect(skills).toEqual([
      {
        name: 'commit',
        description: 'Create a commit',
        location: '/skills/commit/SKILL.md',
      },
    ]);
    expect(skills[0]).not.toHaveProperty('content');
  });

  it('keeps optional fields only when they are non-empty strings', () => {
    const skills = mapV2Skills([
      { name: 'bare', description: '', location: '' },
      { name: 'partial', description: 'Has a description', location: '' },
    ]);
    expect(skills).toEqual([
      { name: 'bare' },
      { name: 'partial', description: 'Has a description' },
    ]);
  });

  it('filters malformed rows and non-array input', () => {
    expect(mapV2Skills(undefined)).toEqual([]);
    expect(mapV2Skills({ data: [] })).toEqual([]);
    expect(
      mapV2Skills([
        null,
        'nope',
        42,
        { description: 'missing name' },
        { name: '' },
        { name: 'valid', content: 'ignored' },
      ]),
    ).toEqual([{ name: 'valid' }]);
  });
});

describe('v2 messages', () => {
  const messages = [
    { id: 'msg_idle', time: { created: 3 }, type: 'idle', outcome: 'succeeded' },
    {
      id: 'msg_a',
      time: { created: 2 },
      type: 'assistant',
      agent: 'build',
      model: { id: 'm', providerID: 'p' },
      cost: 0,
      tokens: { input: 1, output: 2 },
      content: [
        { type: 'reasoning', text: 'thinking' },
        { type: 'text', text: 'Hello' },
        { type: 'tool', id: 't1', name: 'bash', state: { status: 'completed', input: { command: 'ls' }, content: [{ type: 'text', text: 'ok' }] } },
      ],
    },
    { id: 'msg_u', time: { created: 1 }, type: 'user', text: 'hello' },
  ];

  it('maps user/assistant messages and reverses newest-first lists', () => {
    const mapped = mapV2Messages(messages, 'ses_1');
    expect(mapped.map((m) => m.id)).toEqual(['msg_u', 'msg_a']);
    expect(mapped[0]).toMatchObject({ role: 'user', sessionID: 'ses_1' });
    expect(mapped[0].parts?.[0]).toMatchObject({ type: 'text', text: 'hello' });
    expect(mapped[1]).toMatchObject({ role: 'assistant', tokens: { input: 1, output: 2 } });
    expect(mapped[1].parts?.map((p) => p.type)).toEqual(['reasoning', 'text', 'tool']);
    expect(mapped[1].parts?.[0].id).toBe('msg_a:0:reasoning');
    expect(mapped[1].parts?.[1].id).toBe('msg_a:0:text');
    expect(mapped[1].parts?.[2]).toMatchObject({ type: 'tool', tool: 'bash' });
    expect(mapped[1].parts?.[2].state).toMatchObject({ status: 'completed', output: 'ok' });
  });

  it('maps prompt parts to the v2 text/files payload', () => {
    expect(
      mapV2PromptBody({
        parts: [
          { type: 'text', text: 'line one' },
          { type: 'file', url: 'data:image/png;base64,abc', filename: 'a.png' },
        ],
      }),
    ).toEqual({ text: 'line one', files: [{ uri: 'data:image/png;base64,abc', name: 'a.png' }] });
  });

  it('flattens tool content', () => {
    expect(contentToText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])).toBe('a\nb');
  });
});

describe('v2 event normalization', () => {
  it('accumulates text deltas and creates the assistant message', () => {
    const state = createV2EventState();
    const started = adaptV2Event(
      { type: 'session.text.started', created: 1, data: { sessionID: 's', assistantMessageID: 'm', ordinal: 0 } },
      '/ws',
      state,
    );
    expect(started.map((e) => e.type)).toEqual(['message.updated', 'message.part.updated']);

    const first = adaptV2Event(
      { type: 'session.text.delta', data: { sessionID: 's', assistantMessageID: 'm', ordinal: 0, delta: 'Hel' } },
      '/ws',
      state,
    );
    expect((first[0].properties.part as { text: string }).text).toBe('Hel');

    const second = adaptV2Event(
      { type: 'session.text.delta', data: { sessionID: 's', assistantMessageID: 'm', ordinal: 0, delta: 'lo' } },
      '/ws',
      state,
    );
    expect((second[0].properties.part as { text: string }).text).toBe('Hello');

    const ended = adaptV2Event(
      { type: 'session.text.ended', data: { sessionID: 's', assistantMessageID: 'm', ordinal: 0, text: 'Hello!' } },
      '/ws',
      state,
    );
    expect((ended[0].properties.part as { text: string }).text).toBe('Hello!');
  });

  it('maps execution status, tools, permissions and forms', () => {
    const state = createV2EventState();
    const busy = adaptV2Event({ type: 'session.execution.started', data: { sessionID: 's' } }, '/ws', state);
    expect(busy[0]).toMatchObject({ type: 'session.status', properties: { sessionID: 's', status: { type: 'busy' } } });

    const idle = adaptV2Event({ type: 'session.execution.succeeded', data: { sessionID: 's' } }, '/ws', state);
    expect(idle[0]).toMatchObject({ type: 'session.status', properties: { status: { type: 'idle' } } });

    adaptV2Event(
      { type: 'session.tool.input.started', data: { sessionID: 's', assistantMessageID: 'm', id: 't1', name: 'bash' } },
      '/ws',
      state,
    );
    const completed = adaptV2Event(
      { type: 'session.tool.success', data: { sessionID: 's', assistantMessageID: 'm', id: 't1', content: [{ type: 'text', text: 'ok' }] } },
      '/ws',
      state,
    );
    expect((completed[0].properties.part as { tool: string; state: { status: string; output: string } })).toMatchObject({
      tool: 'bash',
      state: { status: 'completed', output: 'ok' },
    });

    const permission = adaptV2Event(
      { type: 'permission.asked', data: { id: 'per', sessionID: 's', action: 'bash', resources: ['ls'], save: ['ls'] } },
      '/ws',
      state,
    );
    expect(permission[0].type).toBe('permission.asked');
    expect(permission[0].properties.permission).toMatchObject({
      id: 'per',
      sessionID: 's',
      permission: 'bash',
      patterns: ['ls'],
      always: ['ls'],
    });

    const form = adaptV2Event(
      {
        type: 'form.created',
        data: {
          form: {
            id: 'frm_1',
            sessionID: 's',
            title: 'Need input',
            fields: [
              {
                key: 'q0',
                type: 'multiselect',
                title: 'Pick one',
                options: [{ value: 'a', label: 'A', description: 'Option A' }],
              },
            ],
          },
        },
      },
      '/ws',
      state,
    );
    expect(form[0].type).toBe('question.asked');
    expect((form[0].properties.question as { questions: Array<{ multiple: boolean; options: unknown[] }> }).questions[0]).toMatchObject({
      multiple: true,
      options: [{ label: 'A', description: 'Option A' }],
    });
  });

  it('signals catalog refreshes', () => {
    const state = createV2EventState();
    const event = adaptV2Event({ type: 'model.updated', data: {} }, '/ws', state);
    expect(event[0].type).toBe('catalog.updated');
  });

  it('emits the user prompt immediately', () => {
    const state = createV2EventState();
    const user = adaptV2Event(
      {
        type: 'session.inbox.enqueued',
        created: 1,
        data: { sessionID: 's', inboxID: 'msg_u', item: { type: 'user', payload: { text: 'hi' } } },
      },
      '/ws',
      state,
    );
    expect(user[0].type).toBe('message.updated');
    expect((user[0].properties.info as { role: string; parts: Array<{ text: string }> })).toMatchObject({
      role: 'user',
      parts: [{ text: 'hi' }],
    });
  });
});
