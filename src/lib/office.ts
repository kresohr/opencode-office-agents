import type {
  BridgeResponse,
  ChatMessage,
  ConfigFileInfo,
  ConfigKind,
  ConfigWriteResult,
  EventEnvelope,
  GitBranches,
  GitBranchActionResult,
  HttpMethod,
  OfficeState,
  OpencodeSession,
  NotificationSettings,
  NotificationStatus,
  OrchestrationPluginStatus,
  OrchestrationStatusReport,
  PrerequisiteItem,
  PrerequisitesReport,
  SkillInfo,
  TaskNotification,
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
  GitBranches,
  GitBranchActionResult,
  OfficeState,
  OpencodeSession,
  NotificationSettings,
  NotificationStatus,
  OrchestrationPluginStatus,
  OrchestrationStatusReport,
  PermissionRequest,
  PrerequisiteItem,
  PrerequisitesReport,
  ProviderInfo,
  QuestionRequest,
  ProvidersResponse,
  SkillInfo,
  TaskNotification,
  UsageProvider,
  UsageResult,
  WorkspaceFileContent,
  WorkspaceFileSaveResult,
} from '../shared/types';

const bridge = () => window.office;

export const getState = (): Promise<OfficeState> => bridge().getState();

export const onState = (cb: (state: OfficeState) => void): (() => void) => bridge().onState(cb);

export const getGitBranch = (workspace?: string): Promise<string | null> =>
  workspace ? bridge().getGitBranch(workspace) : bridge().getGitBranch();

/**
 * `/skill` returns a bare array, while `/api/skill` wraps the list in
 * `{ location, data: [...] }` on both v1 and v2. Normalize both shapes.
 */
function skillRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const data = (value as { data?: unknown }).data;
    if (Array.isArray(data)) return data;
  }
  return [];
}

/**
 * Every skill OpenCode knows about for a project.
 *
 * Two endpoints expose different slices and availability varies by version:
 * - `/skill` (v1) is project-aware: it includes project-local skills but can
 *   omit globally installed ones.
 * - `/api/skill` (also present on newer v1 builds) lists the full installed
 *   registry, including global skills `/skill` omits.
 * Query both, tolerate either failing, and merge by name so the panel shows
 * the union instead of whichever slice the detected API generation happens to
 * return.
 */
export async function listSkills(workspace?: string): Promise<SkillInfo[]> {
  const responses = await Promise.allSettled([
    apiGet<unknown>('/skill', workspace),
    apiGet<unknown>('/api/skill', workspace),
  ]);

  const byName = new Map<string, SkillInfo>();
  for (const response of responses) {
    if (response.status !== 'fulfilled') continue;
    for (const row of skillRows(response.value)) {
      if (!row || typeof row !== 'object') continue;
      const record = row as Record<string, unknown>;
      const name = typeof record.name === 'string' ? record.name.trim() : '';
      if (!name) continue;
      const description =
        typeof record.description === 'string' && record.description.trim()
          ? record.description.trim()
          : undefined;
      const location =
        typeof record.location === 'string' && record.location.trim()
          ? record.location.trim()
          : undefined;
      const existing = byName.get(name);
      byName.set(name, {
        name,
        description: existing?.description ?? description,
        location: existing?.location ?? location,
      });
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const listGitBranches = (workspace?: string): Promise<GitBranches> =>
  workspace ? bridge().listGitBranches(workspace) : bridge().listGitBranches();

export const checkoutGitBranch = (
  name: string,
  workspace?: string,
): Promise<GitBranchActionResult> =>
  workspace ? bridge().checkoutGitBranch(name, workspace) : bridge().checkoutGitBranch(name);

export const createGitBranch = (
  name: string,
  workspace?: string,
): Promise<GitBranchActionResult> =>
  workspace ? bridge().createGitBranch(name, workspace) : bridge().createGitBranch(name);

export const checkPrerequisites = (): Promise<PrerequisitesReport> => bridge().checkPrerequisites();

export const checkOrchestrationStatus = (): Promise<OrchestrationStatusReport> =>
  bridge().checkOrchestrationStatus();

export const setNotificationSettings = (settings: NotificationSettings): Promise<OfficeState> =>
  bridge().setNotificationSettings(settings);

export const showNotification = (payload: TaskNotification): Promise<boolean> =>
  bridge().showNotification(payload);

export const onNotificationClick = (
  cb: (payload: { workspace: string; sessionID?: string }) => void,
): (() => void) => bridge().onNotificationClick(cb);

export const openNotificationSettings = (): Promise<boolean> =>
  bridge().openNotificationSettings();

export const getNotificationStatus = (): Promise<NotificationStatus> =>
  bridge().getNotificationStatus();

export const checkNotificationPermission = (): Promise<NotificationStatus> =>
  bridge().checkNotificationPermission();

export const acknowledgePrerequisites = (): Promise<PrerequisitesReport> =>
  bridge().acknowledgePrerequisites();

export const openExternal = (url: string): Promise<boolean> => bridge().openExternal(url);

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
  await request(
    'POST',
    `/question/${encodeURIComponent(requestID)}/reply`,
    { answers, sessionID },
    workspace,
  );
}

export async function rejectQuestion(
  sessionID: string,
  requestID: string,
  workspace?: string,
): Promise<void> {
  await request(
    'POST',
    `/question/${encodeURIComponent(requestID)}/reject`,
    { sessionID },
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
