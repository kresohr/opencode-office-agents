import type {
  AgentInfo,
  ChatMessage,
  MessagePart,
  OpencodeSession,
  ProvidersResponse,
} from '../shared/types';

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

/**
 * Human-readable model name for a session. Prefers the agent's configured
 * model, then the session's own model, then the current UI selection.
 */
export function resolveModelName(
  session: OpencodeSession | undefined | null,
  agents: AgentInfo[] | undefined,
  providers: ProvidersResponse | null | undefined,
  fallback: { providerID: string; modelID: string } | null | undefined,
): string | null {
  if (!session) return null;
  const agentInfo = agents?.find((agent) => agent.name === session.agent);
  const modelId = agentInfo?.model?.modelID ?? session.model?.id ?? fallback?.modelID ?? null;
  const providerId =
    agentInfo?.model?.providerID ?? session.model?.providerID ?? fallback?.providerID ?? null;
  const provider = providers?.providers?.find((entry) => entry.id === providerId);
  return modelId ? (provider?.models?.[modelId]?.name ?? modelId) : null;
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

export function relativeTime(ms?: number): string {
  if (!ms) return '';
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}
