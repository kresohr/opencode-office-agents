import type {
  BridgeResponse,
  ChatMessage,
  ConfigFileInfo,
  ConfigKind,
  ConfigWriteResult,
  EventEnvelope,
  HttpMethod,
  OfficeState,
  OpencodeSession,
  PromptOptions,
  UsageProvider,
  UsageResult,
} from '../shared/types';

export type {
  AgentInfo,
  BridgeResponse,
  ChatMessage,
  EventEnvelope,
  OfficeState,
  OpencodeSession,
  PermissionRequest,
  ProviderInfo,
  ProvidersResponse,
  UsageProvider,
  UsageResult,
} from '../shared/types';

const bridge = () => window.office;

export const getState = (): Promise<OfficeState> => bridge().getState();

export const onState = (cb: (state: OfficeState) => void): (() => void) => bridge().onState(cb);

export const onEvent = (cb: (event: EventEnvelope) => void): (() => void) => bridge().onEvent(cb);

export async function request<T = unknown>(
  method: HttpMethod,
  path: string,
  body?: unknown,
): Promise<BridgeResponse<T>> {
  return bridge().request<T>(method, path, body);
}

export async function apiGet<T = unknown>(path: string): Promise<T> {
  const res = await request<T>('GET', path);
  if (!res.ok) throw new Error(res.error || `GET ${path} failed (${res.status})`);
  return res.data as T;
}

export async function apiPost<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await request<T>('POST', path, body);
  if (!res.ok) throw new Error(res.error || `POST ${path} failed (${res.status})`);
  return res.data as T;
}

/** GET /session, optionally filtered by parent. */
export async function listSessions(): Promise<OpencodeSession[]> {
  return apiGet<OpencodeSession[]>('/session');
}

/** GET /session/:id/message (optionally the last `limit` messages). */
export async function listMessages(sessionID: string, limit?: number): Promise<ChatMessage[]> {
  const qs = typeof limit === 'number' && limit > 0 ? `?limit=${limit}` : '';
  return apiGet<ChatMessage[]>(`/session/${encodeURIComponent(sessionID)}/message${qs}`);
}

/** POST /session/:id/prompt_async */
export async function prompt(sessionID: string, text: string, opts: PromptOptions = {}): Promise<void> {
  await request('POST', `/session/${encodeURIComponent(sessionID)}/prompt_async`, {
    parts: [{ type: 'text', text }],
    ...(opts.agent ? { agent: opts.agent } : {}),
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.variant ? { variant: opts.variant } : {}),
    ...(opts.noReply ? { noReply: true } : {}),
  });
}

export async function abortSession(sessionID: string): Promise<void> {
  await request('POST', `/session/${encodeURIComponent(sessionID)}/abort`);
}

export async function replyPermission(
  sessionID: string,
  permissionID: string,
  response: 'once' | 'always' | 'reject',
): Promise<void> {
  await request(
    'POST',
    `/session/${encodeURIComponent(sessionID)}/permissions/${encodeURIComponent(permissionID)}`,
    { response },
  );
}

export const pickWorkspace = (): Promise<string | null> => bridge().pickWorkspace();
export const setWorkspace = (directory: string): Promise<OfficeState> => bridge().setWorkspace(directory);
export const restartServer = (): Promise<OfficeState> => bridge().restartServer();

export const getUsage = (provider: UsageProvider): Promise<UsageResult> =>
  bridge().getUsage(provider);

export const readConfig = (kind: ConfigKind): Promise<ConfigFileInfo> => bridge().readConfig(kind);
export const writeConfig = (kind: ConfigKind, data: Record<string, unknown>): Promise<ConfigWriteResult> =>
  bridge().writeConfig(kind, data);
export const revealPath = (path: string): Promise<void> => bridge().revealPath(path);
