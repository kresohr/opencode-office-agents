import { describe, expect, it } from 'vitest';
import {
  agentLabel,
  firstLine,
  humanizeTool,
  newestPart,
  relativeTime,
  resolveModelName,
  summarizePart,
} from '../../src/lib/format';
import type {
  AgentInfo,
  ChatMessage,
  MessagePart,
  OpencodeSession,
  ProvidersResponse,
} from '../../src/shared/types';

const part = (p: Partial<MessagePart> & { type: string; id: string }): MessagePart => p as MessagePart;

function session(over: Partial<OpencodeSession> & { id: string }): OpencodeSession {
  return {
    title: over.id,
    version: 'test',
    time: { created: 1, updated: 1 },
    ...over,
  } as OpencodeSession;
}

describe('firstLine', () => {
  it('returns empty for missing input', () => {
    expect(firstLine(undefined)).toBe('');
    expect(firstLine(null)).toBe('');
    expect(firstLine('')).toBe('');
  });

  it('returns the first non-empty line', () => {
    expect(firstLine('\n\n  hello world  \nsecond')).toBe('hello world');
  });

  it('skips pure markup lines and strips inline tags', () => {
    expect(firstLine('<summary>\nActual content here')).toBe('Actual content here');
    expect(firstLine('<task>Do the thing</task>')).toBe('Do the thing');
    expect(firstLine('<a><b></b></a>')).toBe('');
  });

  it('truncates with an ellipsis at max length', () => {
    const out = firstLine('abcdefghij', 5);
    expect(out).toHaveLength(5);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('humanizeTool', () => {
  it('maps known tools to verbs and targets', () => {
    expect(humanizeTool('read', { filePath: 'src/App.tsx' })).toBe('Reading src/App.tsx');
    expect(humanizeTool('edit', { path: 'a.ts' })).toBe('Editing a.ts');
    expect(humanizeTool('bash', { command: 'npm test' })).toBe('Running npm test');
    expect(humanizeTool('webfetch', { url: 'https://x.dev' })).toBe('Fetching web content https://x.dev');
    expect(humanizeTool('task', { description: 'review' })).toBe('Delegating review');
  });

  it('falls back for unknown tools and missing input', () => {
    expect(humanizeTool(undefined)).toBe('Using tool');
    expect(humanizeTool('mystery')).toBe('Using mystery');
  });
});

describe('summarizePart', () => {
  it('handles an absent part', () => {
    expect(summarizePart(undefined)).toBe('Waiting…');
  });

  it('summarizes text, reasoning and step parts', () => {
    expect(summarizePart(part({ id: 'p1', type: 'text', text: 'Doing things' }))).toBe('Doing things');
    expect(summarizePart(part({ id: 'p2', type: 'reasoning', text: 'x' }))).toBe('Thinking…');
    expect(summarizePart(part({ id: 'p3', type: 'thinking', text: 'x' }))).toBe('Thinking…');
    expect(summarizePart(part({ id: 'p4', type: 'step-start' }))).toBe('Thinking…');
    expect(summarizePart(part({ id: 'p5', type: 'step-finish' }))).toBe('Thinking…');
    expect(summarizePart(part({ id: 'p6', type: 'file' }))).toBe('Attaching file…');
  });

  it('summarizes tool states', () => {
    const base = { id: 't', type: 'tool', tool: 'bash' } as const;
    expect(summarizePart(part({ ...base, state: { status: 'pending', input: { command: 'ls' } } }))).toBe('Running ls…');
    expect(summarizePart(part({ ...base, state: { status: 'running', input: { command: 'ls' } } }))).toBe('Running ls');
    expect(summarizePart(part({ ...base, state: { status: 'error', title: 'Boom' } }))).toBe('Failed: Boom');
    expect(summarizePart(part({ ...base, state: { status: 'completed', output: 'done' } }))).toBe('done');
    expect(summarizePart(part({ ...base, state: { status: 'completed', title: 'Ran tests' } }))).toBe('Ran tests');
    expect(summarizePart(part({ ...base, state: { status: 'completed', input: { command: 'pwd' } } }))).toBe('Running pwd');
  });

  it('falls back to text for unknown part types', () => {
    expect(summarizePart(part({ id: 'u', type: 'snapshot', text: 'snap' }))).toBe('snap');
    expect(summarizePart(part({ id: 'v', type: 'snapshot' }))).toBe('Waiting…');
  });
});

describe('newestPart', () => {
  it('returns undefined for empty transcripts', () => {
    expect(newestPart(undefined)).toBeUndefined();
    expect(newestPart([])).toBeUndefined();
  });

  it('walks backwards across messages and skips structural parts', () => {
    const messages: ChatMessage[] = [
      { id: 'm1', sessionID: 's', role: 'assistant', parts: [part({ id: 'a', type: 'text', text: 'one' })] },
      {
        id: 'm2',
        sessionID: 's',
        role: 'assistant',
        parts: [
          part({ id: 'b', type: 'step-start' }),
          part({ id: 'c', type: 'tool', tool: 'bash' }),
          part({ id: 'd', type: 'step-finish' }),
          part({ id: 'e', type: 'snapshot' }),
        ],
      },
    ];
    expect(newestPart(messages)?.id).toBe('c');
  });
});

describe('agentLabel', () => {
  it('formats agent names and falls back to the title', () => {
    expect(agentLabel(session({ id: 's1', agent: 'frontend-ui-ux-engineer' }))).toBe('Frontend Ui Ux Engineer');
    expect(agentLabel(session({ id: 's2', agent: '@oracle' }))).toBe('Oracle');
    expect(agentLabel(session({ id: 's3', title: 'my session' }))).toBe('My Session');
    expect(agentLabel(null)).toBe('Agent');
  });
});

describe('relativeTime', () => {
  it('formats recent and older timestamps', () => {
    expect(relativeTime(undefined)).toBe('');
    expect(relativeTime(Date.now() - 10_000)).toBe('now');
    expect(relativeTime(Date.now() - 5 * 60_000)).toBe('5m ago');
    expect(relativeTime(Date.now() - 2 * 3_600_000)).toBe('2h ago');
    expect(relativeTime(Date.now() - 3 * 86_400_000)).toBe('3d ago');
  });
});

describe('normalizeWorkspacePath / sessionInWorkspace', () => {
  it('normalizes trailing slashes and backslashes', async () => {
    const { normalizeWorkspacePath } = await import('../../src/lib/format');
    expect(normalizeWorkspacePath('/a/b/')).toBe('/a/b');
    expect(normalizeWorkspacePath('/a/b\\')).toBe('/a/b');
    // Spaces are legal in paths; only trailing separators are normalized.
    expect(normalizeWorkspacePath('  /a/b  ')).toBe('  /a/b  ');
    expect(normalizeWorkspacePath(undefined)).toBe('');
    expect(normalizeWorkspacePath(null)).toBe('');
  });

  it('matches sessions by directory, tolerating slashes and legacy empties', async () => {
    const { sessionInWorkspace } = await import('../../src/lib/format');
    expect(sessionInWorkspace({ directory: '/a/b' }, '/a/b/')).toBe(true);
    expect(sessionInWorkspace({ directory: '/a/b/' }, '/a/b')).toBe(true);
    expect(sessionInWorkspace({ directory: '/a/c' }, '/a/b')).toBe(false);
    expect(sessionInWorkspace({ directory: undefined }, '/a/b')).toBe(true);
    expect(sessionInWorkspace({ directory: '' }, '/a/b')).toBe(true);
    expect(sessionInWorkspace(null, '/a/b')).toBe(false);
    expect(sessionInWorkspace({ directory: '/a/b' }, undefined)).toBe(false);
  });
});

describe('resolveModelName', () => {
  const providers = {
    providers: [
      { id: 'p1', name: 'P1', models: { m1: { id: 'm1', name: 'Model One' } } },
      { id: 'p2', name: 'P2', models: { m2: { id: 'm2', name: 'Model Two' } } },
    ],
    default: {},
  } as ProvidersResponse;
  const agents: AgentInfo[] = [
    { name: 'fixer', mode: 'subagent', model: { providerID: 'p1', modelID: 'm1' } },
  ];
  const s = session({ id: 's', agent: 'fixer', model: { id: 'm2', providerID: 'p2' } });

  it('prefers the agent-configured model', () => {
    expect(resolveModelName(s, agents, providers, null)).toBe('Model One');
  });

  it('falls back to the session model', () => {
    expect(resolveModelName(s, [], providers, null)).toBe('Model Two');
  });

  it('falls back to the UI model', () => {
    expect(
      resolveModelName({ ...s, model: undefined }, [], providers, {
        providerID: 'p2',
        modelID: 'm2',
      }),
    ).toBe('Model Two');
  });

  it('returns null when no model is known', () => {
    expect(resolveModelName(undefined, agents, providers, null)).toBeNull();
  });
});
