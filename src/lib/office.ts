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
  QuestionRequest,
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
/** One entry returned by GET /file. Read-only metadata; no file contents. */
export interface WorkspaceFileNode {
  name: string;
  path: string;
  absolute: string;
  type: 'file' | 'directory';
  ignored: boolean;
}

/** GET /file?path=<relative-dir>. Root is the empty string. */
export async function listWorkspaceFiles(path = ''): Promise<WorkspaceFileNode[]> {
  return apiGet<WorkspaceFileNode[]>(`/file?path=${encodeURIComponent(path)}`);
}

/** GET /find/file?query=<q>&limit=<n>. Returns workspace-relative paths. */
export async function searchWorkspaceFiles(query: string, limit = 100): Promise<string[]> {
  return apiGet<string[]>(
    `/find/file?query=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
  );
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

export async function replyQuestion(
  sessionID: string,
  requestID: string,
  answers: string[][],
): Promise<void> {
  void sessionID;
  await request(
    'POST',
    `/question/${encodeURIComponent(requestID)}/reply`,
    { answers },
  );
}

export async function rejectQuestion(sessionID: string, requestID: string): Promise<void> {
  void sessionID;
  await request(
    'POST',
    `/question/${encodeURIComponent(requestID)}/reject`,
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
