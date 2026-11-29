import { describe, expect, it } from 'vitest';
import {
  agentLabel,
  firstLine,
  humanizeTool,
  newestPart,
  projectDeskMap,
  relativeTime,
  summarizePart,
} from '../../src/lib/format';
import type { ChatMessage, MessagePart, OpencodeSession } from '../../src/shared/types';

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

describe('projectDeskMap', () => {
  const ws = '/tmp/ws-a';
  const mk = (id: string, over: Partial<OpencodeSession> = {}) =>
    session({ id, directory: ws, time: { created: 1, updated: 1 }, ...over });

  it('returns empty maps with no sessions', () => {
    expect(projectDeskMap([], ws).byDesk).toEqual({});
  });

  it('seats the newest orchestrator root on desk 1', () => {
    const sessions = [
      mk('ses_old', { agent: 'orchestrator', time: { created: 100, updated: 100 } }),
      mk('ses_new', { agent: 'orchestrator', time: { created: 200, updated: 200 } }),
    ];
    const map = projectDeskMap(sessions, ws);
    expect(map.byDesk[1].id).toBe('ses_new');
  });

  it('fills desks 2+ with descendants in creation order and excludes other trees', () => {
    const sessions = [
      mk('ses_root', { agent: 'orchestrator', time: { created: 100, updated: 100 } }),
      mk('ses_child_b', { parentID: 'ses_root', time: { created: 300, updated: 300 } }),
      mk('ses_child_a', { parentID: 'ses_root', time: { created: 200, updated: 200 } }),
      mk('ses_grand', { parentID: 'ses_child_b', time: { created: 400, updated: 400 } }),
      mk('ses_other_root', { time: { created: 500, updated: 500 } }),
    ];
    const map = projectDeskMap(sessions, ws);
    expect(map.byDesk[1].id).toBe('ses_root');
    expect(map.byDesk[2].id).toBe('ses_child_a');
    expect(map.byDesk[3].id).toBe('ses_child_b');
    expect(map.byDesk[4].id).toBe('ses_grand');
    expect(Object.values(map.byDesk).map((s) => s.id)).not.toContain('ses_other_root');
  });

  it('scopes sessions to the given workspace (including trailing slashes)', () => {
    const sessions = [
      mk('ses_a', { agent: 'orchestrator', time: { created: 100, updated: 100 } }),
      mk('ses_b', { directory: '/tmp/ws-b', time: { created: 200, updated: 200 } }),
    ];
    const map = projectDeskMap(sessions, `${ws}/`);
    expect(map.byDesk[1].id).toBe('ses_a');
    expect(Object.values(map.byDesk).map((s) => s.id)).not.toContain('ses_b');
  });

  it('ignores archived sessions', () => {
    const sessions = [
      mk('ses_live', { agent: 'orchestrator', time: { created: 100, updated: 100 } }),
      mk('ses_archived', { time: { created: 200, updated: 200, archived: 1 } }),
    ];
    const map = projectDeskMap(sessions, ws);
    expect(map.byDesk[1].id).toBe('ses_live');
    expect(Object.values(map.byDesk).map((s) => s.id)).not.toContain('ses_archived');
  });

  it('never seats more than 10 desks', () => {
    const root = mk('ses_root', { agent: 'orchestrator', time: { created: 1, updated: 1 } });
    const children = Array.from({ length: 15 }, (_, i) =>
      mk(`ses_c${i}`, { parentID: 'ses_root', time: { created: 10 + i, updated: 10 + i } }),
    );
    const map = projectDeskMap([root, ...children], ws);
    expect(Object.keys(map.byDesk)).toHaveLength(10);
    expect(map.byDesk[10].id).toBe('ses_c8');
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
