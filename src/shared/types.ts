/**
 * Shared contract between the Electron main process, preload bridge and renderer.
 * Keep this file dependency-free (types only).
 */

export type ServerStatus = 'starting' | 'active' | 'disconnected' | 'error';

export interface OfficeState {
  status: ServerStatus;
  serverUrl: string | null;
  workspace: string;
  port: number | null;
  version?: string;
  error?: string;
  /** Most-recent workspaces, newest first (max 5). */
  recentWorkspaces?: string[];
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
  /** Authenticated proxy to the local OpenCode server (http://127.0.0.1:<port>). */
  request<T = unknown>(method: HttpMethod, path: string, body?: unknown): Promise<BridgeResponse<T>>;
  /** Native folder picker. */
  pickWorkspace(): Promise<string | null>;
  /** Switch the workspace and restart the OpenCode server in it. */
  setWorkspace(directory: string): Promise<OfficeState>;
  /** Restart the managed OpenCode server. */
  restartServer(): Promise<OfficeState>;
  /** Remaining subscription allowance for the selected OpenCode product. */
  getUsage(provider: UsageProvider): Promise<UsageResult>;
  readConfig(kind: ConfigKind): Promise<ConfigFileInfo>;
  writeConfig(kind: ConfigKind, data: Record<string, unknown>): Promise<ConfigWriteResult>;
}

declare global {
  interface Window {
    office: OfficeBridge;
  }
}
