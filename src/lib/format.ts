import type { ChatMessage, MessagePart, OpencodeSession } from '../shared/types';
import type { DeskAnchor } from '../data/desks';

export function firstLine(text: string | undefined | null, max = 48): string {
  if (!text) return '';
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  // Agent output often starts with structural tags (<summary>, <task>); skip
  // pure-markup lines so bubbles show real content.
  const raw = lines.find((l) => !/^<\/?[a-z][^>]*>$/i.test(l)) ?? '';
  const line = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const TOOL_VERBS: Record<string, string> = {
  read: 'Reading',
  write: 'Writing',
  edit: 'Editing',
  bash: 'Running',
  shell: 'Running',
  grep: 'Searching',
  glob: 'Finding',
  list: 'Listing',
  webfetch: 'Fetching web content',
  websearch: 'Searching the web',
  task: 'Delegating',
  todowrite: 'Updating todos',
  todoread: 'Reading todos',
  patch: 'Applying patch',
  lsp: 'Inspecting symbols',
};

/** Human-friendly one-liner describing a tool call. */
export function humanizeTool(tool: string | undefined, input?: Record<string, unknown>): string {
  const name = (tool || 'tool').toLowerCase();
  const verb = TOOL_VERBS[name] ?? `Using ${name}`;
  const inp = input ?? {};
  const target =
    (inp.filePath as string) ??
    (inp.path as string) ??
    (inp.pattern as string) ??
    (inp.command as string) ??
    (inp.url as string) ??
    (inp.query as string) ??
    (inp.description as string) ??
    (inp.file_path as string) ??
    '';

  const base = target ? `${verb} ${target}` : verb;
  return firstLine(base, 80);
}

/** Condensed text for the agent status bubbles. */
export function summarizePart(part: MessagePart | undefined): string {
  if (!part) return 'Waiting…';
  switch (part.type) {
    case 'text': {
      const t = firstLine(part.text, 48);
      return t || 'Waiting…';
    }
    case 'reasoning':
    case 'thinking':
      return 'Thinking…';
    case 'tool': {
      const state = part.state;
      if (state?.status === 'pending') return `${humanizeTool(part.tool, state.input)}…`;
      if (state?.status === 'running') return humanizeTool(part.tool, state.input);
      if (state?.status === 'error') return `Failed: ${firstLine(state.title || state.output, 40)}`;
      const out = firstLine(state?.output, 48);
      if (out) return out;
      if (state?.title) return firstLine(state.title, 48);
      return humanizeTool(part.tool, state?.input);
    }
    case 'step-start':
      return 'Thinking…';
    case 'step-finish':
      return 'Thinking…';
    case 'file':
      return 'Attaching file…';
    default:
      if (typeof part.text === 'string' && part.text.trim()) return firstLine(part.text, 48);
      return 'Waiting…';
  }
}

/** Newest meaningful part in a message list, walking backwards. */
export function newestPart(messages: ChatMessage[] | undefined): MessagePart | undefined {
  if (!messages?.length) return undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i].parts;
    if (!parts?.length) continue;
    for (let j = parts.length - 1; j >= 0; j--) {
      const p = parts[j];
      if (p.type === 'step-start' || p.type === 'step-finish' || p.type === 'snapshot') continue;
      return p;
    }
  }
  return undefined;
}

/** Role/agent label shown in bubbles and terminal titles. */
export function agentLabel(session: OpencodeSession | undefined | null): string {
  if (!session) return 'Agent';
  const raw = session.agent || session.title || 'Agent';
  const clean = raw.replace(/^@/, '').replace(/[-_]+/g, ' ').trim();
  if (!clean) return 'Agent';
  return clean
    .split(' ')
    .map((w) => (w.length ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/** Strip trailing path separators so workspace comparisons are stable. */
export function normalizeWorkspacePath(path?: string | null): string {
  return (path ?? '').replace(/[/\\]+$/, '');
}

/**
 * `/session` is a global list: it contains sessions from every project the
 * local server has ever seen. A session belongs to a workspace when its
 * `directory` is empty (legacy / server default) or matches the active one.
 */
export function sessionInWorkspace(
  session: Pick<OpencodeSession, 'directory'> | null | undefined,
  workspace?: string | null,
): boolean {
  if (!session) return false;
  const dir = normalizeWorkspacePath(session.directory);
  if (!dir) return true;
  return dir === normalizeWorkspacePath(workspace);
}

export interface DeskAssignment {
  deskId: number;
  session: OpencodeSession;
}

export interface DeskMap {
  byDesk: Record<number, OpencodeSession>;
  deskForSession: Record<string, number>;
}

/**
 * Deterministic desk assignment.
 * Desk 1 hosts the newest root session (preferring the orchestrator agent);
 * its live subagent descendants fill desks 2..10 in creation order.
 *
 * `/session` returns sessions across every workspace, so we scope to the
 * active workspace first. We also stay within the newest root's tree: stale
 * sessions from earlier runs should not occupy desks.
 */
export function projectDeskMap(sessions: OpencodeSession[], workspace?: string | null): DeskMap {
  const byDesk: Record<number, OpencodeSession> = {};
  const deskForSession: Record<string, number> = {};
  const ws = normalizeWorkspacePath(workspace);

  const live = sessions.filter(
    (s) => !s.time?.archived && (!ws || sessionInWorkspace(s, ws)),
  );
  const byId = new Map(live.map((s) => [s.id, s]));

  const roots = live.filter((s) => !s.parentID);
  const orchestrator = roots
    .filter((s) => s.agent === 'orchestrator')
    .sort((a, b) => (b.time.created ?? 0) - (a.time.created ?? 0));
  const newestRoot = orchestrator[0] ?? [...roots].sort((a, b) => (b.time.created ?? 0) - (a.time.created ?? 0))[0];

  if (!newestRoot) return { byDesk, deskForSession };

  byDesk[1] = newestRoot;
  deskForSession[newestRoot.id] = 1;

  // Collect the live descendants of the head session.
  const tree = new Set<string>([newestRoot.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of live) {
      if (s.parentID && tree.has(s.parentID) && !tree.has(s.id)) {
        tree.add(s.id);
        changed = true;
      }
    }
  }

  const children = live
    .filter((s) => s.id !== newestRoot.id && tree.has(s.id))
    .sort((a, b) => (a.time.created ?? 0) - (b.time.created ?? 0));

  let desk = 2;
  for (const child of children) {
    if (desk > 10) break;
    byDesk[desk] = child;
    deskForSession[child.id] = desk;
    desk++;
  }

  // If a child references a parent outside the returned page, keep it off desks.
  void byId;
  return { byDesk, deskForSession };
}

export function deskForSessionId(map: DeskMap, sessionId: string | null | undefined): DeskAnchor | undefined {
  if (!sessionId) return undefined;
  const id = map.deskForSession[sessionId];
  return id ? { id, x: 0, y: 0, scale: 0.4 } : undefined;
}

export function relativeTime(ms?: number): string {
  if (!ms) return '';
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}
