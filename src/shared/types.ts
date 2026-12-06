/**
 * Shared contract between the Electron main process, preload bridge and renderer.
 * Keep this file dependency-free (types only).
 */

export type ServerStatus = 'idle' | 'starting' | 'active' | 'disconnected' | 'error';

/** One open project and the state of its own managed OpenCode server. */
export interface ProjectState {
  workspace: string;
  status: ServerStatus;
  serverUrl: string | null;
  port: number | null;
  version?: string;
  error?: string;
}

export interface OfficeState {
  /** The project currently shown in the office (its sessions/terminal). */
  activeWorkspace?: string;
  /** Every open project, whether or not it is currently displayed. */
  projects?: ProjectState[];
  /** Most-recent workspaces, newest first (max 5). */
  recentWorkspaces?: string[];
  /**
   * Mirrors of the active project's runtime state. Kept for compatibility so
   * existing renderer code can keep reading `office.status`/`office.workspace`.
   */
  status: ServerStatus;
  serverUrl: string | null;
  workspace: string;
  port: number | null;
  version?: string;
  error?: string;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface BridgeResponse<T = unknown> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

/* ------------------------------- OpenCode ------------------------------- */

export interface SessionModel {
  id: string;
  providerID: string;
  variant?: string;
}

export interface OpencodeSession {
  id: string;
  slug?: string;
  projectID?: string;
  parentID?: string;
  directory?: string;
  title: string;
  version?: string;
  agent?: string;
  model?: SessionModel;
  cost?: number;
  tokens?: {
    input?: number;
    output?: number;
    reasoning?: number;
    cache?: { read?: number; write?: number };
  };
  time: { created: number; updated: number; compacting?: number; archived?: number };
}

export interface ProviderModel {
  id: string;
  name: string;
  attachment?: boolean;
  reasoning?: boolean;
  tool_call?: boolean;
  limit?: { context?: number; output?: number };
  variants?: Record<string, unknown>;
}

export interface ProviderInfo {
  id: string;
  name: string;
  models: Record<string, ProviderModel>;
}

export interface ProvidersResponse {
  providers: ProviderInfo[];
  default: Record<string, string>;
}

export interface AgentInfo {
  name: string;
  description?: string;
  mode?: 'primary' | 'subagent' | 'all';
  model?: { providerID?: string; modelID?: string };
  variant?: string;
  hidden?: boolean;
}

export interface PermissionRequest {
  id: string;
  sessionID: string;
  permission: string;
  patterns: string[];
  metadata: Record<string, unknown>;
  always?: string[];
}

export interface QuestionOption {
  label: string;
  description: string;
}

export interface QuestionInfo {
  question: string;
  header: string;
  options: QuestionOption[];
  multiple?: boolean;
  custom?: boolean;
}

export interface QuestionRequest {
  id: string;
  sessionID: string;
  questions: QuestionInfo[];
}

export interface TextPart {
  id?: string;
  type: 'text';
  text: string;
  synthetic?: boolean;
}

export interface FilePartInput {
  id?: string;
  type: 'file';
  mime: string;
  filename?: string;
  url: string;
}

export interface ToolPartState {
  status: 'pending' | 'running' | 'completed' | 'error';
  input?: Record<string, unknown>;
  output?: string;
  title?: string;
  metadata?: Record<string, unknown>;
  time?: { start?: number; end?: number };
}

export interface MessagePart {
  id: string;
  sessionID?: string;
  messageID?: string;
  type: string;
  text?: string;
  tool?: string;
  state?: ToolPartState;
  time?: { start?: number; end?: number };
  [key: string]: unknown;
}

export interface ChatMessage {
  id: string;
  sessionID: string;
  role: 'user' | 'assistant';
  time?: { created?: number; completed?: number };
  parts?: MessagePart[];
  [key: string]: unknown;
}

export interface EventEnvelope<T = Record<string, unknown>> {
  id?: string;
  type: string;
  properties: T;
  /** Workspace of the project whose server emitted this event (set by main). */
  workspace?: string;
}


/* -------------------------------- Config -------------------------------- */

export type ConfigKind = 'slim' | 'omo';

export interface ConfigFileInfo {
  kind: ConfigKind;
  path: string;
  exists: boolean;
  data: Record<string, unknown> | null;
  error?: string;
}

export interface ConfigWriteResult {
  ok: boolean;
  path: string;
  backup?: string;
  error?: string;
}

/* ---------------------------- Workspace files --------------------------- */

export interface WorkspaceFileContent {
  path: string;
  content: string;
  size: number;
}

export interface WorkspaceFileSaveResult {
  path: string;
  size: number;
}

/* -------------------------------- Usage --------------------------------- */

export type UsageProvider = 'opencode' | 'opencode-go' | 'opencode-zen';

export interface UsageResult {
  provider: UsageProvider;
  available: boolean;
  /** Remaining headroom, 0–100. Null when the provider has no quota API. */
  remainingPercent: number | null;
  usedPercent: number | null;
  detail?: string;
  resetsAt?: string | null;
  updatedAt: number;
}

/* -------------------------------- Bridge -------------------------------- */

export interface OfficeBridge {
  /** Current server/workspace state. */
  getState(): Promise<OfficeState>;
  /** Subscribe to server state changes. Returns unsubscribe. */
  onState(cb: (state: OfficeState) => void): () => void;
  /** Subscribe to OpenCode SSE envelopes forwarded by the main process. */
  onEvent(cb: (event: EventEnvelope) => void): () => void;
  /**
   * Authenticated proxy to a project's OpenCode server. When `workspace` is
   * omitted the main process targets the currently active project.
   */
  request<T = unknown>(
    method: HttpMethod,
    path: string,
    body?: unknown,
    workspace?: string,
  ): Promise<BridgeResponse<T>>;
  /** Native folder picker. */
  pickWorkspace(): Promise<string | null>;
  /** Open a project (starts its server if needed) and make it active. */
  openProject(directory: string): Promise<OfficeState>;
  /** Show an already-open project without stopping any other project's server. */
  activateProject(directory: string): Promise<OfficeState>;
  /** Stop a project's server and remove it from the open list. */
  closeProject(directory: string): Promise<OfficeState>;
  /** Back-compat alias for `openProject` (used by tests/harness). */
  setWorkspace(directory: string): Promise<OfficeState>;
  /** Restart the active project's server (or the given project's server). */
  restartServer(workspace?: string): Promise<OfficeState>;
  /** Remaining subscription allowance for the selected OpenCode product. */
  getUsage(provider: UsageProvider): Promise<UsageResult>;
  readConfig(kind: ConfigKind, workspace?: string): Promise<ConfigFileInfo>;
  writeConfig(kind: ConfigKind, data: Record<string, unknown>, workspace?: string): Promise<ConfigWriteResult>;
  /** Read a UTF-8 text file from a workspace (active when omitted; max 2 MiB). */
  readWorkspaceFile(path: string, workspace?: string): Promise<WorkspaceFileContent>;
  /** Write a UTF-8 text file in a workspace (active when omitted; max 2 MiB). */
  writeWorkspaceFile(path: string, content: string, workspace?: string): Promise<WorkspaceFileSaveResult>;
}

declare global {
  interface Window {
    office: OfficeBridge;
  }
}
