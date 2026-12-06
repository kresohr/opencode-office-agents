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
  WorkspaceFileContent,
  WorkspaceFileSaveResult,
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
  WorkspaceFileContent,
  WorkspaceFileSaveResult,
} from '../shared/types';

const bridge = () => window.office;

export const getState = (): Promise<OfficeState> => bridge().getState();

export const onState = (cb: (state: OfficeState) => void): (() => void) => bridge().onState(cb);

export const onEvent = (cb: (event: EventEnvelope) => void): (() => void) => bridge().onEvent(cb);

export async function request<T = unknown>(
  method: HttpMethod,
  path: string,
  body?: unknown,
  workspace?: string,
): Promise<BridgeResponse<T>> {
  const send = bridge().request;
  // Keep the original 2/3-argument call shape when no project is targeted,
  // and add the workspace as a fourth argument only for explicit routing.
  if (workspace) return send<T>(method, path, body, workspace);
  return send<T>(method, path, body);
}

export async function apiGet<T = unknown>(path: string, workspace?: string): Promise<T> {
  const res = await request<T>('GET', path, undefined, workspace);
  if (!res.ok) throw new Error(res.error || `GET ${path} failed (${res.status})`);
  return res.data as T;
}

export async function apiPost<T = unknown>(
  path: string,
  body?: unknown,
  workspace?: string,
): Promise<T> {
  const res = await request<T>('POST', path, body, workspace);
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
export async function listSessions(workspace?: string): Promise<OpencodeSession[]> {
  return apiGet<OpencodeSession[]>('/session', workspace);
}

/** GET /session/:id/message (optionally the last `limit` messages). */
export async function listMessages(
  sessionID: string,
  limit?: number,
  workspace?: string,
): Promise<ChatMessage[]> {
  const qs = typeof limit === 'number' && limit > 0 ? `?limit=${limit}` : '';
  return apiGet<ChatMessage[]>(`/session/${encodeURIComponent(sessionID)}/message${qs}`, workspace);
}


export async function abortSession(sessionID: string, workspace?: string): Promise<void> {
  await request('POST', `/session/${encodeURIComponent(sessionID)}/abort`, undefined, workspace);
}

export async function replyPermission(
  sessionID: string,
  permissionID: string,
  response: 'once' | 'always' | 'reject',
  workspace?: string,
): Promise<void> {
  await request(
    'POST',
    `/session/${encodeURIComponent(sessionID)}/permissions/${encodeURIComponent(permissionID)}`,
    { response },
    workspace,
  );
}

export async function replyQuestion(
  sessionID: string,
  requestID: string,
  answers: string[][],
  workspace?: string,
): Promise<void> {
  void sessionID;
  await request(
    'POST',
    `/question/${encodeURIComponent(requestID)}/reply`,
    { answers },
    workspace,
  );
}

export async function rejectQuestion(
  sessionID: string,
  requestID: string,
  workspace?: string,
): Promise<void> {
  void sessionID;
  await request(
    'POST',
    `/question/${encodeURIComponent(requestID)}/reject`,
    undefined,
    workspace,
  );
}

export const pickWorkspace = (): Promise<string | null> => bridge().pickWorkspace();
export const openProject = (directory: string): Promise<OfficeState> => bridge().openProject(directory);
export const activateProject = (directory: string): Promise<OfficeState> =>
  bridge().activateProject(directory);
export const closeProject = (directory: string): Promise<OfficeState> => bridge().closeProject(directory);
/** Back-compat alias for opening/activating a project. */
export const setWorkspace = (directory: string): Promise<OfficeState> => bridge().setWorkspace(directory);
export const restartServer = (workspace?: string): Promise<OfficeState> =>
  workspace ? bridge().restartServer(workspace) : bridge().restartServer();

export const readWorkspaceFile = (path: string, workspace?: string): Promise<WorkspaceFileContent> =>
  workspace ? bridge().readWorkspaceFile(path, workspace) : bridge().readWorkspaceFile(path);

export const writeWorkspaceFile = (
  path: string,
  content: string,
  workspace?: string,
): Promise<WorkspaceFileSaveResult> =>
  workspace
    ? bridge().writeWorkspaceFile(path, content, workspace)
    : bridge().writeWorkspaceFile(path, content);

export const getUsage = (provider: UsageProvider): Promise<UsageResult> =>
  bridge().getUsage(provider);

export const readConfig = (kind: ConfigKind, workspace?: string): Promise<ConfigFileInfo> =>
  workspace ? bridge().readConfig(kind, workspace) : bridge().readConfig(kind);
export const writeConfig = (
  kind: ConfigKind,
  data: Record<string, unknown>,
  workspace?: string,
): Promise<ConfigWriteResult> =>
  workspace ? bridge().writeConfig(kind, data, workspace) : bridge().writeConfig(kind, data);
