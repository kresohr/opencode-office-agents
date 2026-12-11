import { app, BrowserWindow, dialog, ipcMain, Notification, session, shell } from 'electron';
import type { Event as ElectronEvent, IpcMainInvokeEvent, OpenDialogOptions, WebContents, WebFrameMain } from 'electron';
import { execFileSync, type ChildProcess } from 'node:child_process';
import spawn from 'cross-spawn';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { pushRecent } from './lib/recent';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type {
  BridgeResponse,
  ConfigFileInfo,
  ConfigKind,
  ConfigWriteResult,
  EventEnvelope,
  GitBranches,
  GitBranchActionResult,
  HttpMethod,
  NotificationSettings,
  NotificationStatus,
  OfficeState,
  OrchestrationStatusReport,
  PrerequisitesReport,
  ServerStatus,
  TaskNotification,
} from '../src/shared/types';
import { buildBasicAuthHeader, withAuth } from './lib/auth';
import { getUsage } from './lib/usage';
import { extractSseFrames, parseSseFrame } from './lib/sse';
import { configPath as resolveConfigPath, readConfigFile, writeConfigFile } from './lib/config';
import { checkoutGitBranch, createGitBranch, listGitBranches, readGitBranch } from './lib/git';
import { detectOrchestrationStatus, detectPrerequisites } from './lib/prerequisites';
import { applyShellPath } from './lib/shell-path';
import { readWorkspaceFile, writeWorkspaceFile } from './lib/workspace-file';
import { findFreePort, sleep } from './lib/port';
import {
  adaptV2Event,
  createV2EventState,
  isRecord,
  mapV2Agents,
  mapV2FsEntries,
  mapV2FsPaths,
  mapV2Messages,
  mapV2PromptBody,
  mapV2Providers,
  mapV2SessionResponse,
  mapV2Sessions,
  mapV2Skills,
  type V2EventState,
} from './lib/protocol';
import {
  buildContentSecurityPolicy,
  isAllowedNavigation,
  isTrustedDevServerUrl,
  isTrustedSender,
  isUsageProvider,
  sanitizeDetail,
} from './lib/security';

/* ------------------------------ constants ------------------------------ */

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const RENDERER_FILE = path.join(APP_DIR, '../dist/index.html');
const RENDERER_FILE_URL = pathToFileURL(RENDERER_FILE).href;
const IS_DARWIN = process.platform === 'darwin';

function originOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Only trust loopback Vite dev URLs; otherwise fall back to the built file. */
const DEV_SERVER_URL =
  process.env.VITE_DEV_SERVER_URL && isTrustedDevServerUrl(process.env.VITE_DEV_SERVER_URL)
    ? process.env.VITE_DEV_SERVER_URL
    : null;
const DEV_ORIGIN = originOf(DEV_SERVER_URL);
const IS_DEV = DEV_SERVER_URL !== null;

// Must run before the app is ready; BrowserWindows also request sandbox below.
app.enableSandbox();

const READY_TIMEOUT_MS = 30_000;
const READY_POLL_MS = 300;
const REQUEST_TIMEOUT_MS = 30_000;
const STOP_GRACE_MS = 3_000;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 10_000;
const LOG_CHAR_LIMIT = 200_000;
const MAX_OPEN_PROJECTS = 5;
// Allows one 8 MiB attachment (base64 is ~4/3 the raw size) plus prompt text,
// while still bounding the IPC payload against runaway renderer requests.
const MAX_REQUEST_BODY_CHARS = 12_000_000;

const ALLOWED_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/* ----------------------------- shell PATH ------------------------------ */

// Finder/Dock launches inherit launchd's minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin),
// so npm/opencode installed via Homebrew, nvm or ~/.opencode/bin look missing.
// Adopt the user's login-shell PATH once so probes, git and spawns see it too.
applyShellPath();

/* -------------------------------- auth --------------------------------- */

const authUsername = process.env.OPENCODE_SERVER_USERNAME || 'opencode';
/**
 * Always authenticate the local server. If the user did not supply a password
 * we generate a per-launch random secret and inject it into the child env so
 * the server and the client agree. Never logged.
 */
const envPassword =
  process.env.OPENCODE_PASSWORD || process.env.OPENCODE_SERVER_PASSWORD || '';
let authPassword = envPassword || randomBytes(32).toString('hex');
/** v1 Basic auth header (configurable username); never logged. */
let authHeader: string | undefined = buildBasicAuthHeader(authUsername, authPassword);
/** v2 hard-codes the Basic-auth username to `opencode`. */
let v2AuthHeader: string | undefined = buildBasicAuthHeader('opencode', authPassword);

function buildChildEnv(password: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    OPENCODE_SERVER_USERNAME: authUsername,
    OPENCODE_SERVER_PASSWORD: password,
    // v2 reads OPENCODE_PASSWORD; v1 keeps the *_SERVER_* names.
    OPENCODE_PASSWORD: password,
  };
}

let childEnv: NodeJS.ProcessEnv = buildChildEnv(authPassword);

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return withAuth(authHeader, extra);
}

function v2AuthHeaders(extra?: Record<string, string>): Record<string, string> {
  return withAuth(v2AuthHeader, extra);
}

/** Load/replace the persisted server password so restarts can reconnect. */
function configureAuth(password: string): void {
  if (!password) return;
  authPassword = password;
  authHeader = buildBasicAuthHeader(authUsername, authPassword);
  v2AuthHeader = buildBasicAuthHeader('opencode', authPassword);
  childEnv = buildChildEnv(authPassword);
}

/* -------------------------------- state -------------------------------- */

let mainWindow: BrowserWindow | null = null;

interface ProjectRuntime {
  workspace: string;
  child: ChildProcess | null;
  serverUrl: string | null;
  serverPort: number | null;
  status: ServerStatus;
  version?: string;
  /** Detected server generation. Null until the readiness probe succeeds. */
  api: 'v1' | 'v2' | null;
  /** Rolling tail of this project's child output (diagnostics on timeout). */
  output: string;
  /** PID of the (possibly detached) server process. */
  pid?: number;
  /** True when spawned detached / adopted from a previous run. */
  detached: boolean;
  /** v2 streaming part accumulators, per project. */
  stream: V2EventState;
  lastError?: string;
  generation: number;
  sseAbort: AbortController | null;
  reconnectTimer: NodeJS.Timeout | null;
}

interface PersistedRuntime {
  workspace: string;
  url: string;
  port: number;
  pid?: number;
  api: 'v1' | 'v2' | null;
  version?: string;
}

/** Detached servers keep running when the app quits (opt out with 0). */
const KEEP_SERVERS = process.env.OFFICE_KEEP_SERVERS !== '0';
const persistedRuntimes = new Map<string, PersistedRuntime>();

const projects = new Map<string, ProjectRuntime>();
let activeWorkspace = '';
let openWorkspaces: string[] = [];

let recentWorkspaces: string[] = [];
/** Workspaces the user has explicitly approved (initial + recents + picker). */
const approvedWorkspaces = new Set<string>();

let quitting = false;
let handlersRegistered = false;

let prerequisitesAcknowledged = false;
let lastPrerequisitesReport: PrerequisitesReport | null = null;

let notificationsEnabled = true;
let notificationsSound = true;
/** Keep live Notification instances reachable until they close. */
const liveNotifications = new Set<Notification>();
let lastNotificationStatus: NotificationStatus = {
  supported: Notification.isSupported(),
  status: Notification.isSupported() ? 'unknown' : 'unsupported',
};

/** Hosts allowed for openExternal; anything else is rejected. */
const OPEN_EXTERNAL_HOSTS = new Set([
  'opencode.ai',
  'docs.npmjs.com',
  'nodejs.org',
  'github.com',
  'www.npmjs.com',
  'npmjs.com',
]);

/** Ring-ish buffer of recent child output (diagnostics only). */
const logBuffer: string[] = [];
let logChars = 0;

/* ------------------------------- helpers ------------------------------- */

/** Turn Apple's UNErrorDomain permission error into actionable copy. */
function friendlyNotificationError(error: string): string {
  if (/UNErrorDomain|NotificationsNotAllowed|notifications? (?:are )?not allowed/i.test(error)) {
    return 'macOS has notifications disabled for this app. Allow it in System Settings → Notifications, then check again.';
  }
  return error;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function appendLog(chunk: Buffer | string): void {
  const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
  logBuffer.push(text);
  logChars += text.length;
  while (logChars > LOG_CHAR_LIMIT && logBuffer.length > 1) {
    const removed = logBuffer.shift();
    logChars -= removed ? removed.length : 0;
  }
}

function appendRuntimeOutput(runtime: ProjectRuntime, chunk: Buffer | string): void {
  const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
  runtime.output = `${runtime.output}${text}`.slice(-4000);
}

function frameTreeNodeId(frame: WebFrameMain | null | undefined): number | null {
  try {
    return frame ? frame.frameTreeNodeId : null;
  } catch {
    return null;
  }
}

function mainFrameIdOf(sender: WebContents | null | undefined): number | null {
  if (!sender) return null;
  try {
    return frameTreeNodeId(sender.mainFrame);
  } catch {
    return null;
  }
}

/**
 * Reject IPC that did not originate from the app window's own main frame.
 * Every `ipcMain.handle` must call this before doing any work.
 */
function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const sender = event.sender;
  const expectedSenderId =
    mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.id : null;
  const trusted = isTrustedSender({
    senderId: sender ? sender.id : null,
    expectedSenderId,
    mainFrameId: frameTreeNodeId(event.senderFrame),
    expectedMainFrameId: mainFrameIdOf(sender),
  });
  if (!trusted) {
    throw new Error('Rejected IPC from an untrusted sender');
  }
}

/** Get (or lazily create) the per-project runtime, defaulting to idle. */
function runtimeFor(ws: string): ProjectRuntime {
  let runtime = projects.get(ws);
  if (!runtime) {
    runtime = {
      workspace: ws,
      child: null,
      serverUrl: null,
      serverPort: null,
      status: 'idle',
      api: null,
      output: '',
      pid: undefined,
      detached: false,
      stream: createV2EventState(),
      generation: 0,
      sseAbort: null,
      reconnectTimer: null,
    };
    projects.set(ws, runtime);
  }
  return runtime;
}

function activeRuntime(): ProjectRuntime | undefined {
  return activeWorkspace ? projects.get(activeWorkspace) : undefined;
}

function currentState(): OfficeState {
  const active = activeRuntime();
  return {
    activeWorkspace,
    workspace: activeWorkspace,
    projects: openWorkspaces.map((ws) => {
      const runtime = projects.get(ws);
      return {
        workspace: ws,
        status: runtime?.status ?? 'idle',
        serverUrl: runtime?.serverUrl ?? null,
        port: runtime?.serverPort ?? null,
        version: runtime?.version,
        error: runtime?.lastError,
      };
    }),
    recentWorkspaces,
    status: active?.status ?? 'idle',
    serverUrl: active?.serverUrl ?? null,
    port: active?.serverPort ?? null,
    version: active?.version,
    error: active?.lastError,
    notifications: { enabled: notificationsEnabled, sound: notificationsSound },
    platform: process.platform,
  };
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      win.webContents.send(channel, payload);
    } catch {
      /* window may be closing */
    }
  }
}

function broadcastState(): void {
  broadcast('office:state', currentState());
}

function setProjectStatus(runtime: ProjectRuntime, next: ServerStatus, error?: string): void {
  runtime.status = next;
  if (next === 'active') {
    runtime.lastError = undefined;
  } else if (error !== undefined) {
    runtime.lastError = error;
  }
  broadcastState();
}

function stateFile(): string {
  const override = process.env.OFFICE_STATE_DIR;
  return override ? path.join(override, 'state.json') : path.join(app.getPath('userData'), 'state.json');
}

function rememberWorkspace(directory: string): void {
  recentWorkspaces = pushRecent(recentWorkspaces, directory, 5);
}

async function persistWorkspace(): Promise<void> {
  try {
    await fs.mkdir(path.dirname(stateFile()), { recursive: true });
    const runtimes: PersistedRuntime[] = [];
    for (const runtime of projects.values()) {
      if (!runtime.serverUrl || !runtime.serverPort) continue;
      runtimes.push({ workspace: runtime.workspace, url: runtime.serverUrl, port: runtime.serverPort, pid: runtime.pid ?? runtime.child?.pid, api: runtime.api, version: runtime.version });
    }
    // Keep runtimes loaded from disk that have not been adopted yet; startup
    // must not erase the detached servers it is about to reconnect to.
    const seen = new Set(runtimes.map((runtime) => runtime.workspace));
    for (const persisted of persistedRuntimes.values()) {
      if (!seen.has(persisted.workspace)) runtimes.push(persisted);
    }
    await fs.writeFile(stateFile(), JSON.stringify({ workspace: activeWorkspace, recents: recentWorkspaces, projects: openWorkspaces, serverPassword: authPassword, runtimes, prerequisitesAcknowledged, notificationsEnabled, notificationsSound }, null, 2), 'utf8');
    await fs.chmod(stateFile(), 0o600).catch(() => {});
  } catch (err) {
    appendLog(`[office] failed to persist workspace: ${errorMessage(err)}
`);
  }
}

async function resolveInitialWorkspace(): Promise<void> {
  let candidate = process.env.OFFICE_WORKSPACE || '';
  let savedProjects: string[] = [];
  try {
    const raw = await fs.readFile(stateFile(), 'utf8');
    const parsed = JSON.parse(raw) as { workspace?: unknown; recents?: unknown; projects?: unknown; serverPassword?: unknown; runtimes?: unknown; prerequisitesAcknowledged?: unknown; notificationsEnabled?: unknown; notificationsSound?: unknown };
    if (!envPassword && typeof parsed.serverPassword === 'string' && parsed.serverPassword.length > 0) configureAuth(parsed.serverPassword);
    if (parsed.prerequisitesAcknowledged === true) prerequisitesAcknowledged = true;
    if (typeof parsed.notificationsEnabled === 'boolean') notificationsEnabled = parsed.notificationsEnabled;
    if (typeof parsed.notificationsSound === 'boolean') notificationsSound = parsed.notificationsSound;
    if (Array.isArray(parsed.runtimes)) {
      for (const entry of parsed.runtimes) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Partial<PersistedRuntime>;
        if (typeof item.workspace !== 'string' || typeof item.url !== 'string' || typeof item.port !== 'number') continue;
        const ws = await normalizeWorkspace(item.workspace);
        persistedRuntimes.set(ws, { workspace: ws, url: item.url, port: item.port, pid: typeof item.pid === 'number' ? item.pid : undefined, api: item.api === 'v1' || item.api === 'v2' ? item.api : null, version: typeof item.version === 'string' ? item.version : undefined });
      }
    }
    if (Array.isArray(parsed.recents)) recentWorkspaces = parsed.recents.filter((w): w is string => typeof w === 'string').slice(0, 5);
    if (Array.isArray(parsed.projects)) savedProjects = parsed.projects.filter((w): w is string => typeof w === 'string');
    if (!candidate && typeof parsed.workspace === 'string' && parsed.workspace.length > 0) {
      const stat = await fs.stat(parsed.workspace).catch(() => null);
      if (stat?.isDirectory()) candidate = parsed.workspace;
    }
  } catch { /* no saved state yet */ }

  activeWorkspace = await normalizeWorkspace(candidate || process.cwd());
  const normalizedSaved: string[] = [];
  for (const ws of savedProjects) {
    if (!ws) continue;
    const normalized = await normalizeWorkspace(ws);
    const stat = await fs.stat(normalized).catch(() => null);
    if (stat?.isDirectory()) normalizedSaved.push(normalized);
  }
  openWorkspaces = [...new Set([activeWorkspace, ...normalizedSaved].filter((ws) => ws.length > 0))].slice(0, MAX_OPEN_PROJECTS);
  for (const ws of [...persistedRuntimes.keys()]) if (!openWorkspaces.includes(ws)) persistedRuntimes.delete(ws);
  approvedWorkspaces.clear();
  approvedWorkspaces.add(activeWorkspace);
  for (const ws of [...openWorkspaces, ...recentWorkspaces]) {
    if (!ws) continue;
    approvedWorkspaces.add(ws);
    approvedWorkspaces.add(await normalizeWorkspace(ws));
  }
  rememberWorkspace(activeWorkspace);
  for (const ws of openWorkspaces) runtimeFor(ws);
  await persistWorkspace();
}

/**
 * OpenCode reports `session.directory` as a real path `session.directory` as a real path. Resolve symlinks up
 * front (macOS `/tmp` -> `/private/tmp`) so workspace scoping compares like
 * with like.
 */
async function normalizeWorkspace(directory: string): Promise<string> {
  try {
    const real = await fs.realpath(directory);
    const stat = await fs.stat(real);
    return stat.isDirectory() ? real : directory;
  } catch {
    return directory;
  }
}

/* --------------------------- server lifecycle --------------------------- */

/**
 * Kill the managed server. On Windows the server may be a `.cmd` shim, so
 * `cross-spawn` launches it through `cmd.exe`; kill the whole process tree
 * instead of only the shell wrapper.
 */
function killChildTree(proc: ChildProcess, force: boolean): void {
  if (!proc.pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
    return;
  }
  try {
    proc.kill(force ? 'SIGKILL' : 'SIGTERM');
  } catch {
    /* already gone */
  }
}

function killPidTree(pid: number, force: boolean): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
    return;
  }
  try { process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM'); }
  catch { try { process.kill(pid, force ? 'SIGKILL' : 'SIGTERM'); } catch { /* already gone */ } }
}

/** Stop one project's server and invalidate any in-flight async work for it. */
async function stopProject(runtime: ProjectRuntime, remove: boolean): Promise<void> {
  runtime.generation += 1;
  if (runtime.reconnectTimer) { clearTimeout(runtime.reconnectTimer); runtime.reconnectTimer = null; }
  if (runtime.sseAbort) { try { runtime.sseAbort.abort(); } catch { /* ignore */ } runtime.sseAbort = null; }
  const proc = runtime.child;
  const pid = runtime.pid ?? proc?.pid;
  runtime.child = null; runtime.pid = undefined;
  if (runtime.detached && pid) {
    killPidTree(pid, false);
    await sleep(600);
    killPidTree(pid, true);
  } else if (proc && proc.exitCode === null) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
      proc.once('exit', finish);
      const timer = setTimeout(() => { killChildTree(proc, true); finish(); }, STOP_GRACE_MS);
      timer.unref?.();
      killChildTree(proc, false);
    });
  }
  runtime.serverUrl = null; runtime.serverPort = null; runtime.version = undefined;
  runtime.api = null; runtime.detached = false; runtime.output = '';
  runtime.lastError = undefined; runtime.status = 'idle';
  persistedRuntimes.delete(runtime.workspace);
  if (remove) projects.delete(runtime.workspace);
  await persistWorkspace().catch(() => {});
  broadcastState();
}

interface HealthInfo {
  healthy?: boolean;
  version?: string;
}

interface ProbeResult {
  ok: boolean;
  isJson: boolean;
  data: unknown;
}

async function probeJson(
  baseUrl: string,
  path: string,
  headers: Record<string, string>,
): Promise<ProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_000);
  try {
    const res = await fetch(`${baseUrl}${path}`, { headers, signal: controller.signal });
    if (!res.ok) return { ok: false, isJson: false, data: null };
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return { ok: true, isJson: false, data: null };
    const text = await res.text();
    if (!text) return { ok: true, isJson: true, data: null };
    try {
      return { ok: true, isJson: true, data: JSON.parse(text) };
    } catch {
      return { ok: true, isJson: false, data: null };
    }
  } catch {
    return { ok: false, isJson: false, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function waitForReady(
  baseUrl: string,
  runtime: ProjectRuntime,
  gen: number,
): Promise<HealthInfo> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (quitting || runtime.generation !== gen) throw new Error('Startup superseded');
    if (runtime.status === 'error') {
      throw new Error(runtime.lastError ?? 'OpenCode server failed to start');
    }

    // v2: /api/info is the JSON readiness endpoint. Non-/api paths on v2 return
    // the web UI as 200 text/html, so never accept HTML as ready.
    const v2 = await probeJson(baseUrl, '/api/info', v2AuthHeaders({ Accept: 'application/json' }));
    if (v2.ok && v2.isJson) {
      const info = v2.data as { version?: unknown } | null;
      if (info && typeof info.version === 'string') {
        runtime.api = 'v2';
        return { healthy: true, version: info.version };
      }
    }

    // v1: /global/health returns { healthy: true, version }.
    const v1 = await probeJson(
      baseUrl,
      '/global/health',
      authHeaders({ Accept: 'application/json' }),
    );
    if (v1.ok && v1.isJson) {
      const health = v1.data as HealthInfo | null;
      if (health?.healthy === true) {
        runtime.api = 'v1';
        return health;
      }
    }

    await sleep(READY_POLL_MS);
  }

  const tail = runtime.output.trim().slice(-2000);
  throw new Error(
    `OpenCode server did not become ready within ${READY_TIMEOUT_MS / 1000}s` +
      (tail ? `
${tail}` : ''),
  );
}

async function adoptProject(runtime: ProjectRuntime, persisted: PersistedRuntime): Promise<boolean> {
  let api: 'v1' | 'v2' | null = null;
  let version: string | undefined;
  for (let attempt = 0; attempt < 3 && !api; attempt += 1) {
    const v2 = await probeJson(persisted.url, '/api/info', v2AuthHeaders({ Accept: 'application/json' }));
    if (v2.ok && v2.isJson) {
      const info = v2.data as { version?: unknown } | null;
      if (info && typeof info.version === 'string') { api = 'v2'; version = info.version; break; }
    }
    const v1 = await probeJson(persisted.url, '/global/health', authHeaders({ Accept: 'application/json' }));
    if (v1.ok && v1.isJson) {
      const health = v1.data as HealthInfo | null;
      if (health?.healthy === true) { api = 'v1'; version = health.version; break; }
    }
    await sleep(300);
  }
  if (!api) return false;
  runtime.generation += 1;
  if (runtime.reconnectTimer) { clearTimeout(runtime.reconnectTimer); runtime.reconnectTimer = null; }
  if (runtime.sseAbort) { try { runtime.sseAbort.abort(); } catch { /* ignore */ } runtime.sseAbort = null; }
  runtime.child = null; runtime.pid = persisted.pid; runtime.serverUrl = persisted.url;
  runtime.serverPort = persisted.port; runtime.api = api; runtime.version = version ?? persisted.version;
  runtime.detached = true; runtime.output = ''; runtime.lastError = undefined; runtime.status = 'active';
  const gen = runtime.generation;
  connectEvents(runtime, gen);
  broadcastState();
  await persistWorkspace();
  return true;
}

async function startProject(ws: string, options: { restart?: boolean } = {}): Promise<OfficeState> {
  const runtime = runtimeFor(ws);
  if (!options.restart) {
    if (runtime.status === 'active' && runtime.serverUrl) return currentState();
    const persisted = persistedRuntimes.get(ws);
    if (persisted && (await adoptProject(runtime, persisted))) return currentState();
  }
  await stopProject(runtime, false);
  const gen = ++runtime.generation;
  runtime.version = undefined; runtime.api = null; runtime.output = '';
  runtime.lastError = undefined; runtime.serverUrl = null; runtime.serverPort = null;
  runtime.pid = undefined; runtime.detached = KEEP_SERVERS;
  setProjectStatus(runtime, 'starting');
  let spawnError: string | null = null;
  try {
    const port = await findFreePort();
    if (runtime.generation !== gen) return currentState();
    const baseUrl = `http://127.0.0.1:${port}`;
    runtime.serverPort = port; runtime.serverUrl = baseUrl;
    const bin = process.env.OFFICE_OPENCODE_BIN || 'opencode';
    const args = ['serve', '--hostname=127.0.0.1', '--port', String(port), '--print-logs'];
    let proc: ChildProcess;
    if (KEEP_SERVERS) {
      proc = spawn(bin, args, { cwd: ws, env: childEnv, stdio: ['ignore', 'ignore', 'ignore'], detached: true, windowsHide: true });
      proc.unref();
    } else {
      proc = spawn(bin, args, { cwd: ws, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const onOutput = (chunk: Buffer): void => { appendLog(chunk); appendRuntimeOutput(runtime, chunk); };
      proc.stdout?.on('data', onOutput); proc.stderr?.on('data', onOutput);
    }
    runtime.child = proc; runtime.pid = proc.pid;
    proc.once('error', (err) => {
      spawnError = `Failed to start "${bin}": ${errorMessage(err)}`;
      appendLog(`[office] ${spawnError}
`);
      if (runtime.generation === gen) setProjectStatus(runtime, 'error', spawnError);
    });
    proc.once('exit', (code, signal) => {
      if (runtime.child === proc) runtime.child = null;
      if (runtime.pid === proc.pid) runtime.pid = undefined;
      if (runtime.generation !== gen || quitting) return;
      if (spawnError) return;
      if (runtime.sseAbort) { try { runtime.sseAbort.abort(); } catch { /* ignore */ } runtime.sseAbort = null; }
      if (runtime.reconnectTimer) { clearTimeout(runtime.reconnectTimer); runtime.reconnectTimer = null; }
      persistedRuntimes.delete(runtime.workspace);
      void persistWorkspace();
      const detail = signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`;
      setProjectStatus(runtime, 'error', `OpenCode server exited (${detail})`);
    });
    const health = await waitForReady(baseUrl, runtime, gen);
    if (runtime.generation !== gen || quitting) return currentState();
    if (typeof health.version === 'string') runtime.version = health.version;
    setProjectStatus(runtime, 'active');
    connectEvents(runtime, gen);
    persistedRuntimes.set(ws, { workspace: ws, url: baseUrl, port, pid: runtime.pid ?? proc.pid, api: runtime.api, version: runtime.version });
    await persistWorkspace();
    return currentState();
  } catch (err) {
    if (runtime.generation === gen) setProjectStatus(runtime, 'error', errorMessage(err));
    return currentState();
  }
}

/* -------------------------------- SSE ---------------------------------- */

function forwardEvent(workspace: string, envelope: EventEnvelope): void {
  broadcast('office:event', { ...envelope, workspace });
}

function handleSseFrame(runtime: ProjectRuntime, frame: string): void {
  const parsed = parseSseFrame(frame);
  if (!parsed || typeof parsed !== 'object') return;
  const event = parsed as Record<string, unknown>;
  if (typeof event.type !== 'string') return;

  if (runtime.api === 'v2') {
    for (const envelope of adaptV2Event(event, runtime.workspace, runtime.stream)) {
      forwardEvent(runtime.workspace, envelope);
    }
    return;
  }

  forwardEvent(runtime.workspace, event as unknown as EventEnvelope);
}

function scheduleReconnect(runtime: ProjectRuntime, gen: number, attempt: number): void {
  if (quitting || runtime.generation !== gen) return;
  const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** attempt);
  if (runtime.reconnectTimer) clearTimeout(runtime.reconnectTimer);
  runtime.reconnectTimer = setTimeout(() => {
    runtime.reconnectTimer = null;
    connectEvents(runtime, gen, attempt + 1);
  }, delay);
  runtime.reconnectTimer.unref?.();
}

function connectEvents(runtime: ProjectRuntime, gen: number, attempt = 0): void {
  if (quitting || runtime.generation !== gen) return;

  const baseUrl = runtime.serverUrl;
  if (!baseUrl) return;

  const controller = new AbortController();
  runtime.sseAbort = controller;

  void (async () => {
    try {
      const eventPath = runtime.api === 'v2' ? '/api/event' : '/event';
      const eventHeaders =
        runtime.api === 'v2'
          ? v2AuthHeaders({ Accept: 'text/event-stream', 'Cache-Control': 'no-cache' })
          : authHeaders({ Accept: 'text/event-stream', 'Cache-Control': 'no-cache' });
      const res = await fetch(`${baseUrl}${eventPath}`, {
        headers: eventHeaders,
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`SSE connection failed (HTTP ${res.status})`);
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('text/event-stream')) {
        throw new Error(`SSE connection failed (expected event stream, got ${contentType || 'unknown'})`);
      }

      if (runtime.generation === gen) setProjectStatus(runtime, 'active');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { frames, rest } = extractSseFrames(buffer);
        buffer = rest;
        for (const frame of frames) handleSseFrame(runtime, frame);
      }

      throw new Error('SSE stream ended');
    } catch (err) {
      if (controller.signal.aborted || quitting || runtime.generation !== gen) return;
      setProjectStatus(runtime, 'disconnected', errorMessage(err));
      scheduleReconnect(runtime, gen, attempt);
    } finally {
      if (runtime.sseAbort === controller) runtime.sseAbort = null;
    }
  })();
}

/* ------------------------------ projects ------------------------------- */

async function validateProjectDir(directory: unknown): Promise<string> {
  if (typeof directory !== 'string' || directory.length === 0) {
    throw new Error('Invalid workspace directory');
  }
  const stat = await fs.stat(directory).catch(() => null);
  if (!stat?.isDirectory()) {
    throw new Error(`Not a directory: ${directory}`);
  }
  return normalizeWorkspace(directory);
}

async function openProject(directory: unknown): Promise<OfficeState> {
  const resolved = await validateProjectDir(directory);
  if (!approvedWorkspaces.has(resolved)) {
    throw new Error(`Workspace not approved: ${resolved}. Choose it with the folder picker first.`);
  }
  if (!openWorkspaces.includes(resolved)) {
    if (openWorkspaces.length >= MAX_OPEN_PROJECTS) {
      throw new Error(`At most ${MAX_OPEN_PROJECTS} projects can be open at once`);
    }
    openWorkspaces.push(resolved);
  }
  runtimeFor(resolved);
  activeWorkspace = resolved;
  rememberWorkspace(resolved);
  await persistWorkspace();
  await startProject(resolved);
  broadcastState();
  return currentState();
}

async function activateProject(directory: unknown): Promise<OfficeState> {
  const resolved = await validateProjectDir(directory);
  if (!openWorkspaces.includes(resolved)) {
    if (openWorkspaces.length >= MAX_OPEN_PROJECTS) {
      throw new Error(`At most ${MAX_OPEN_PROJECTS} projects can be open at once`);
    }
    openWorkspaces.push(resolved);
  }
  const runtime = runtimeFor(resolved);
  activeWorkspace = resolved;
  rememberWorkspace(resolved);
  await persistWorkspace();
  if (runtime.status !== 'active' && runtime.status !== 'starting') {
    await startProject(resolved);
  } else {
    broadcastState();
  }
  return currentState();
}

async function closeProject(directory: unknown): Promise<OfficeState> {
  const resolved = await normalizeWorkspace(typeof directory === 'string' ? directory : '');
  if (!openWorkspaces.includes(resolved)) return currentState();

  const runtime = projects.get(resolved) ?? runtimeFor(resolved);
  await stopProject(runtime, true);

  openWorkspaces = openWorkspaces.filter((ws) => ws !== resolved);
  if (activeWorkspace === resolved) {
    activeWorkspace = openWorkspaces[0] ?? '';
    if (activeWorkspace) await startProject(activeWorkspace);
  }

  await persistWorkspace();
  broadcastState();
  return currentState();
}

async function startActive(): Promise<void> {
  if (activeWorkspace) {
    await startProject(activeWorkspace);
  } else {
    broadcastState();
  }
}

/** Reconnect every open project that still has a live detached server. */
async function restoreProjects(): Promise<void> {
  for (const ws of openWorkspaces) {
    const persisted = persistedRuntimes.get(ws);
    if (!persisted) continue;
    const runtime = runtimeFor(ws);
    const adopted = await adoptProject(runtime, persisted);
    if (!adopted) persistedRuntimes.delete(ws);
  }
  await startActive();
}

/** Leave a detached server running while releasing our handles/timers. */
function detachRuntime(runtime: ProjectRuntime): void {
  runtime.generation += 1;
  if (runtime.reconnectTimer) { clearTimeout(runtime.reconnectTimer); runtime.reconnectTimer = null; }
  if (runtime.sseAbort) { try { runtime.sseAbort.abort(); } catch { /* ignore */ } runtime.sseAbort = null; }
  runtime.child = null;
}

/** Resolve a workspace argument to an open project directory (or active). */
async function resolveProjectDir(workspace?: string): Promise<string | null> {
  const dir =
    typeof workspace === 'string' && workspace.length > 0
      ? await normalizeWorkspace(workspace)
      : activeWorkspace;
  if (!dir || !openWorkspaces.includes(dir)) return null;
  return dir;
}

/* ----------------------------- prerequisites ---------------------------- */

async function checkPrerequisites(): Promise<PrerequisitesReport> {
  // E2E harness: never let the startup checklist block the mocked app.
  if (process.env.OFFICE_SKIP_PREREQUISITES === '1') {
    lastPrerequisitesReport = {
      checkedAt: Date.now(),
      items: [],
      allRequiredInstalled: true,
      acknowledged: true,
    };
    return lastPrerequisitesReport;
  }
  const items = await detectPrerequisites({
    home: os.homedir(),
    workspace: activeWorkspace || undefined,
    env: process.env,
    platform: process.platform,
  });
  const report: PrerequisitesReport = {
    checkedAt: Date.now(),
    items,
    allRequiredInstalled: items.filter((item) => item.required).every((item) => item.installed),
    acknowledged: prerequisitesAcknowledged,
  };
  lastPrerequisitesReport = report;
  return report;
}

async function acknowledgePrerequisites(): Promise<PrerequisitesReport> {
  prerequisitesAcknowledged = true;
  await persistWorkspace().catch(() => {});
  if (lastPrerequisitesReport) {
    lastPrerequisitesReport = { ...lastPrerequisitesReport, acknowledged: true };
    return lastPrerequisitesReport;
  }
  return checkPrerequisites();
}

function checkOrchestrationStatus(): Promise<OrchestrationStatusReport> {
  return detectOrchestrationStatus({
    home: os.homedir(),
    workspace: activeWorkspace || undefined,
    platform: process.platform,
  });
}

/**
 * Short, cross-platform probe of whether the OS will actually show
 * notifications. Shows a silent notification and waits for `show`/`failed`,
 * resolving `unknown` on timeout. Always resolves exactly once.
 */
function probeNotificationPermission(): Promise<NotificationStatus> {
  const supported = Notification.isSupported();
  if (!supported) {
    return Promise.resolve({
      supported: false,
      status: 'unsupported',
      checkedAt: Date.now(),
      error: 'Notifications are not supported on this OS',
    });
  }
  if (process.env.OFFICE_E2E_HEADLESS === '1' || process.env.OFFICE_SKIP_NOTIFICATIONS === '1') {
    return Promise.resolve({ supported: true, status: 'unknown', checkedAt: Date.now() });
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let notification: Notification | null = null;

    const finish = (result: NotificationStatus): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const final: NotificationStatus = { ...result, checkedAt: Date.now() };
      lastNotificationStatus = final;
      if (notification) {
        liveNotifications.delete(notification);
        try {
          notification.close();
        } catch {
          /* already gone */
        }
      }
      resolve(final);
    };

    timer = setTimeout(() => {
      finish({ supported: true, status: 'unknown', error: 'Notification permission check timed out' });
    }, 2500);

    try {
      notification = new Notification({
        title: 'OpenCode Office',
        body: 'Checking notification permission…',
        silent: true,
      });
      liveNotifications.add(notification);
      notification.once('close', () => {
        if (notification) liveNotifications.delete(notification);
      });
      notification.once('show', () => finish({ supported: true, status: 'granted' }));
      notification.once('failed', (_event, error) => {
        finish({
          supported: true,
          status: 'denied',
          error: friendlyNotificationError(typeof error === 'string' && error ? error : 'Notification failed'),
        });
      });
      notification.show();
    } catch (err) {
      finish({ supported: true, status: 'denied', error: errorMessage(err) });
    }
  });
}

/* -------------------------------- config -------------------------------- */

function configPath(kind: ConfigKind, workspace: string): string {
  return resolveConfigPath(kind, workspace, os.homedir(), existsSync);
}

async function readConfig(kind: ConfigKind, workspace: string): Promise<ConfigFileInfo> {
  const filePath = configPath(kind, workspace);
  try {
    const info = await readConfigFile(filePath);
    return { kind, ...info };
  } catch (err) {
    return { kind, path: filePath, exists: false, data: null, error: errorMessage(err) };
  }
}

async function writeConfig(
  kind: ConfigKind,
  data: Record<string, unknown>,
  workspace: string,
): Promise<ConfigWriteResult> {
  return writeConfigFile(configPath(kind, workspace), data);
}

/* --------------------------------- IPC ---------------------------------- */


async function v2Fetch(
  target: ProjectRuntime,
  method: HttpMethod,
  requestPath: string,
  body?: unknown,
): Promise<BridgeResponse> {
  const baseUrl = target.serverUrl;
  if (!baseUrl) return { ok: false, status: 0, data: null, error: 'OpenCode server is not available' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers = v2AuthHeaders({ Accept: 'application/json' });
    let payload: string | undefined;
    if (body !== undefined && method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
      if (payload.length > MAX_REQUEST_BODY_CHARS) {
        return { ok: false, status: 0, data: null, error: 'Request body too large' };
      }
    }
    const res = await fetch(`${baseUrl}${requestPath}`, {
      method,
      headers,
      body: payload,
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    const raw = await res.text();
    let data: unknown = null;
    if (raw.length > 0) {
      if (contentType.includes('application/json')) {
        try {
          data = JSON.parse(raw);
        } catch {
          data = raw;
        }
      } else {
        data = raw;
      }
    }
    if (!res.ok) {
      const message =
        isRecord(data) && typeof data.message === 'string'
          ? data.message
          : typeof data === 'string' && data.length > 0
            ? data
            : `HTTP ${res.status}`;
      return { ok: false, status: res.status, data, error: message };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: errorMessage(err) };
  } finally {
    clearTimeout(timer);
  }
}

function v2Data(response: BridgeResponse): unknown {
  return isRecord(response.data) && 'data' in response.data ? response.data.data : response.data;
}

async function handleV2Request(
  target: ProjectRuntime,
  method: HttpMethod,
  reqPath: string,
  body?: unknown,
): Promise<BridgeResponse> {
  const payload = isRecord(body) ? body : {};
  const fail = (error: string, statusCode = 0): BridgeResponse => ({ ok: false, status: statusCode, data: null, error });
  const url = new URL(reqPath, 'http://office.local');
  const path = url.pathname;
  const query = url.searchParams;

  if (method === 'GET' && path === '/session') {
    const res = await v2Fetch(target, 'GET', '/api/session');
    if (!res.ok) return res;
    return { ...res, data: mapV2Sessions(v2Data(res), target.workspace) };
  }
  if (method === 'POST' && path === '/session') {
    const res = await v2Fetch(target, 'POST', '/api/session', {
      title: typeof payload.title === 'string' ? payload.title : undefined,
      agent: typeof payload.agent === 'string' ? payload.agent : undefined,
    });
    if (!res.ok) return res;
    return { ...res, data: mapV2SessionResponse(v2Data(res), target.workspace) };
  }

  const sessionMatch = path.match(/^\/session\/([^/]+)(?:\/(.*))?$/);
  if (sessionMatch) {
    const sessionID = decodeURIComponent(sessionMatch[1]);
    const rest = sessionMatch[2] ?? '';
    if (method === 'GET' && rest === 'message') {
      const res = await v2Fetch(target, 'GET', `/api/session/${encodeURIComponent(sessionID)}/message`);
      if (!res.ok) return res;
      return { ...res, data: mapV2Messages(v2Data(res), sessionID) };
    }
    if (method === 'POST' && rest === 'prompt_async') {
      const agent = typeof payload.agent === 'string' ? payload.agent : undefined;
      if (agent) {
        const switched = await v2Fetch(target, 'POST', `/api/session/${encodeURIComponent(sessionID)}/agent`, { agent });
        if (!switched.ok) return switched;
      }
      const model = isRecord(payload.model) ? payload.model : undefined;
      if (model && typeof model.providerID === 'string' && typeof model.modelID === 'string') {
        const switched = await v2Fetch(target, 'POST', `/api/session/${encodeURIComponent(sessionID)}/model`, {
          model: { providerID: model.providerID, id: model.modelID },
        });
        if (!switched.ok) return switched;
      }
      const res = await v2Fetch(target, 'POST', `/api/session/${encodeURIComponent(sessionID)}/prompt`, mapV2PromptBody(payload));
      return { ...res, data: null };
    }
    if (method === 'POST' && rest === 'abort') {
      return v2Fetch(target, 'POST', `/api/session/${encodeURIComponent(sessionID)}/interrupt`, {});
    }
    const permissionMatch = rest.match(/^permissions\/([^/]+)$/);
    if (method === 'POST' && permissionMatch) {
      const permissionID = decodeURIComponent(permissionMatch[1]);
      const response = typeof payload.response === 'string' ? payload.response : 'reject';
      return v2Fetch(
        target,
        'POST',
        `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(permissionID)}/reply`,
        { decision: response },
      );
    }
  }

  const questionMatch = path.match(/^\/question\/([^/]+)\/(reply|reject)$/);
  if (method === 'POST' && questionMatch) {
    const requestID = decodeURIComponent(questionMatch[1]);
    const action = questionMatch[2];
    const sessionID = typeof payload.sessionID === 'string' ? payload.sessionID : '';
    if (!sessionID) return fail('Question reply is missing its session', 400);
    if (action === 'reject') {
      return v2Fetch(target, 'DELETE', `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(requestID)}`);
    }
    const answers = Array.isArray(payload.answers) ? payload.answers : [];
    const forms = await v2Fetch(target, 'GET', `/api/session/${encodeURIComponent(sessionID)}/form`);
    if (!forms.ok) return forms;
    const list = v2Data(forms);
    const form = Array.isArray(list)
      ? list.find((item) => isRecord(item) && item.id === requestID)
      : undefined;
    const fields = isRecord(form) && Array.isArray(form.fields) ? form.fields.filter(isRecord) : [];
    const answer: Record<string, unknown> = {};
    fields.forEach((field, index) => {
      const key = typeof field.key === 'string' ? field.key : `q${index}`;
      const selected = Array.isArray(answers[index]) ? (answers[index] as unknown[]).map(String) : [];
      if (field.type === 'multiselect') {
        const options = Array.isArray(field.options) ? field.options.filter(isRecord) : [];
        answer[key] = selected.map((label) => {
          const option = options.find((entry) => String(entry.label ?? '') === label);
          return option && typeof option.value === 'string' ? option.value : label;
        });
      } else if (Array.isArray(field.options) && field.options.length > 0) {
        const option = field.options.filter(isRecord).find((entry) => String(entry.label ?? '') === selected[0]);
        answer[key] = option && typeof option.value === 'string' ? option.value : selected[0] ?? '';
      } else if (field.type === 'boolean') {
        answer[key] = selected[0] === 'Yes' || selected[0] === 'true';
      } else if (field.type === 'number' || field.type === 'integer') {
        const value = Number(selected[0]);
        answer[key] = Number.isFinite(value) ? value : selected[0] ?? '';
      } else {
        answer[key] = selected[0] ?? '';
      }
    });
    if (fields.length === 0) {
      answers.forEach((value, index) => {
        answer[`q${index}`] = value;
      });
    }
    return v2Fetch(
      target,
      'POST',
      `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(requestID)}/reply`,
      { answer },
    );
  }

  if (method === 'GET' && path === '/agent') {
    const res = await v2Fetch(target, 'GET', '/api/agent');
    if (!res.ok) return res;
    return { ...res, data: mapV2Agents(v2Data(res)) };
  }
  if (method === 'GET' && (path === '/skill' || path === '/api/skill')) {
    const res = await v2Fetch(target, 'GET', '/api/skill');
    if (!res.ok) return res;
    return { ...res, data: mapV2Skills(v2Data(res)) };
  }
  if (method === 'GET' && path === '/config/providers') {
    const [providers, models] = await Promise.all([
      v2Fetch(target, 'GET', '/api/provider'),
      v2Fetch(target, 'GET', '/api/model'),
    ]);
    if (!providers.ok) return providers;
    if (!models.ok) return models;
    return { ok: true, status: 200, data: mapV2Providers(v2Data(providers), v2Data(models)) };
  }
  if (method === 'GET' && path === '/file') {
    const targetPath = query.get('path') ?? '';
    const suffix = targetPath ? `?path=${encodeURIComponent(targetPath)}` : '';
    const res = await v2Fetch(target, 'GET', `/api/fs/list${suffix}`);
    if (!res.ok) return res;
    return { ...res, data: mapV2FsEntries(v2Data(res)) };
  }
  if (method === 'GET' && path === '/find/file') {
    const search = query.get('query') ?? '';
    const limit = query.get('limit') ?? '100';
    const suffix = `?query=${encodeURIComponent(search)}&limit=${encodeURIComponent(limit)}`;
    const res = await v2Fetch(target, 'GET', `/api/fs/find${suffix}`);
    if (!res.ok) return res;
    return { ...res, data: mapV2FsPaths(v2Data(res)) };
  }

  return fail(`OpenCode v2 adapter does not handle ${method} ${path}`, 501);
}

function registerIpc(): void {
  if (handlersRegistered) return;
  handlersRegistered = true;

  ipcMain.handle('office:get-state', (event) => {
    assertTrustedSender(event);
    return currentState();
  });

  ipcMain.handle('office:git-branch', async (event, workspace?: string): Promise<string | null> => {
    assertTrustedSender(event);
    const dir = await resolveProjectDir(workspace);
    return dir ? readGitBranch(dir) : null;
  });

  ipcMain.handle('office:list-git-branches', async (event, workspace?: string): Promise<GitBranches> => {
    assertTrustedSender(event);
    const dir = await resolveProjectDir(workspace);
    if (!dir) return { current: null, branches: [] };
    return listGitBranches(dir);
  });

  ipcMain.handle(
    'office:checkout-git-branch',
    async (event, name: unknown, workspace?: string): Promise<GitBranchActionResult> => {
      assertTrustedSender(event);
      const dir = await resolveProjectDir(workspace);
      if (!dir) return { ok: false, error: 'No open project' };
      if (typeof name !== 'string') return { ok: false, error: 'Invalid branch name' };
      return checkoutGitBranch(dir, name);
    },
  );

  ipcMain.handle(
    'office:create-git-branch',
    async (event, name: unknown, workspace?: string): Promise<GitBranchActionResult> => {
      assertTrustedSender(event);
      const dir = await resolveProjectDir(workspace);
      if (!dir) return { ok: false, error: 'No open project' };
      if (typeof name !== 'string') return { ok: false, error: 'Invalid branch name' };
      return createGitBranch(dir, name);
    },
  );

  ipcMain.handle('office:check-prerequisites', (event): Promise<PrerequisitesReport> => {
    assertTrustedSender(event);
    return checkPrerequisites();
  });

  ipcMain.handle('office:acknowledge-prerequisites', (event): Promise<PrerequisitesReport> => {
    assertTrustedSender(event);
    return acknowledgePrerequisites();
  });

  ipcMain.handle('office:check-orchestration-status', (event): Promise<OrchestrationStatusReport> => {
    assertTrustedSender(event);
    return checkOrchestrationStatus();
  });

  ipcMain.handle('office:open-external', async (event, url: unknown): Promise<boolean> => {
    assertTrustedSender(event);
    if (typeof url !== 'string') return false;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return false;
    }
    if (parsedUrl.protocol !== 'https:') return false;
    if (!OPEN_EXTERNAL_HOSTS.has(parsedUrl.hostname)) return false;
    try {
      await shell.openExternal(parsedUrl.toString());
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('office:get-notification-status', (event): NotificationStatus => {
    assertTrustedSender(event);
    return lastNotificationStatus;
  });

  ipcMain.handle('office:check-notification-permission', (event): Promise<NotificationStatus> => {
    assertTrustedSender(event);
    return probeNotificationPermission();
  });

  ipcMain.handle('office:set-notification-settings', (event, settings: unknown): OfficeState => {
    assertTrustedSender(event);
    const parsed = isRecord(settings) ? (settings as Partial<NotificationSettings>) : null;
    if (!parsed || typeof parsed.enabled !== 'boolean' || typeof parsed.sound !== 'boolean') {
      return currentState();
    }
    notificationsEnabled = parsed.enabled;
    notificationsSound = parsed.sound;
    void persistWorkspace().catch(() => {});
    broadcastState();
    return currentState();
  });

  ipcMain.handle('office:show-notification', (event, payload: unknown): boolean => {
    assertTrustedSender(event);
    if (!notificationsEnabled) return false;
    if (process.env.OFFICE_E2E_HEADLESS === '1' || process.env.OFFICE_SKIP_NOTIFICATIONS === '1') return false;
    if (!Notification.isSupported()) return false;
    if (!isRecord(payload)) return false;

    const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 200) : '';
    const body = typeof payload.body === 'string' ? payload.body.trim().slice(0, 500) : '';
    const workspace = typeof payload.workspace === 'string' ? payload.workspace.trim() : '';
    if (!title || !body || !workspace) return false;
    const sessionID =
      typeof payload.sessionID === 'string' && payload.sessionID.length > 0 ? payload.sessionID : undefined;

    const task: TaskNotification = sessionID
      ? { title, body, workspace, sessionID }
      : { title, body, workspace };

    const notification = new Notification({ title: task.title, body: task.body, silent: !notificationsSound });
    liveNotifications.add(notification);
    notification.on('close', () => liveNotifications.delete(notification));
    notification.once('show', () => {
      lastNotificationStatus = { supported: true, status: 'granted', checkedAt: Date.now() };
    });
    notification.once('failed', (_event, error) => {
      lastNotificationStatus = {
        supported: true,
        status: 'denied',
        checkedAt: Date.now(),
        error: friendlyNotificationError(typeof error === 'string' && error ? error : 'Notification failed'),
      };
    });
    notification.on('click', () => {
      const win = mainWindow;
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        if (!win.isVisible()) win.show();
        win.focus();
      }
      broadcast(
        'office:notification-click',
        task.sessionID ? { workspace: task.workspace, sessionID: task.sessionID } : { workspace: task.workspace },
      );
    });
    notification.show();
    return true;
  });

  ipcMain.handle('office:open-notification-settings', async (event): Promise<boolean> => {
    assertTrustedSender(event);
    const targets =
      process.platform === 'darwin'
        ? [
            'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
            'x-apple.systempreferences:com.apple.preference.notifications',
          ]
        : process.platform === 'win32'
          ? ['ms-settings:notifications']
          : [];
    for (const target of targets) {
      try {
        await shell.openExternal(target);
        return true;
      } catch {
        /* try the next settings URL */
      }
    }
    return false;
  });

  ipcMain.handle('office:get-usage', (event, provider: unknown) => {
    assertTrustedSender(event);
    if (!isUsageProvider(provider)) {
      throw new Error(`Unsupported usage provider: ${sanitizeDetail(provider, 60)}`);
    }
    return getUsage(provider);
  });

  ipcMain.handle(
    'office:request',
    async (
      event,
      method: HttpMethod,
      reqPath: string,
      body?: unknown,
      workspace?: string,
    ): Promise<BridgeResponse> => {
      assertTrustedSender(event);
      const fail = (error: string, statusCode = 0): BridgeResponse => ({ ok: false, status: statusCode, data: null, error });
      try {
        if (typeof reqPath !== 'string' || !reqPath.startsWith('/')) {
          return fail('Invalid path: must start with "/"');
        }
        if (!ALLOWED_METHODS.includes(method)) {
          return fail(`Unsupported method: ${String(method)}`);
        }

        let target: ProjectRuntime | undefined;
        if (typeof workspace === 'string' && workspace.length > 0) {
          const resolved = await normalizeWorkspace(workspace);
          target = projects.get(resolved);
          if (!target || !openWorkspaces.includes(resolved)) {
            return fail('Project is not open');
          }
        } else {
          target = activeRuntime();
        }
        if (!target) return fail('OpenCode server is not available');

        const baseUrl = target.serverUrl;
        if (!baseUrl) return fail('OpenCode server is not available');
        if (target.status === 'starting') return fail('OpenCode server is still starting');
        if (target.api === 'v2') {
          return handleV2Request(target, method, reqPath, body);
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
          const headers = authHeaders({ Accept: 'application/json' });
          let payload: string | undefined;
          if (body !== undefined && method !== 'GET') {
            headers['Content-Type'] = 'application/json';
            const serialized = JSON.stringify(body);
            if (typeof serialized !== 'string') {
              return fail('Request body is not JSON-serializable');
            }
            if (serialized.length > MAX_REQUEST_BODY_CHARS) {
              return fail(
                `Request body too large (${serialized.length} chars; max ${MAX_REQUEST_BODY_CHARS})`,
              );
            }
            payload = serialized;
          }

          const res = await fetch(`${baseUrl}${reqPath}`, { method, headers, body: payload, signal: controller.signal });
          const contentType = res.headers.get('content-type') || '';
          let data: unknown = null;

          if (contentType.includes('application/json')) {
            const text = await res.text();
            if (text.length > 0) {
              try {
                data = JSON.parse(text);
              } catch {
                data = text;
              }
            }
          } else {
            const text = await res.text();
            data = text.length > 0 ? text : null;
          }

          return { ok: res.ok, status: res.status, data };
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        return fail(errorMessage(err));
      }
    },
  );

  ipcMain.handle('office:pick-workspace', async (event): Promise<string | null> => {
    assertTrustedSender(event);
    try {
      const options: OpenDialogOptions = {
        title: 'Choose workspace',
        properties: ['openDirectory', 'createDirectory'],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) return null;
      const picked = result.filePaths[0];
      // A path the user just chose through the native picker is approved.
      approvedWorkspaces.add(picked);
      approvedWorkspaces.add(await normalizeWorkspace(picked));
      return picked;
    } catch {
      return null;
    }
  });

  ipcMain.handle('office:open-project', async (event, directory: unknown): Promise<OfficeState> => {
    assertTrustedSender(event);
    return openProject(directory);
  });

  ipcMain.handle('office:activate-project', async (event, directory: unknown): Promise<OfficeState> => {
    assertTrustedSender(event);
    return activateProject(directory);
  });

  ipcMain.handle('office:close-project', async (event, directory: unknown): Promise<OfficeState> => {
    assertTrustedSender(event);
    return closeProject(directory);
  });

  // Back-compat alias: opening a workspace now opens a project and activates it.
  ipcMain.handle('office:set-workspace', async (event, directory: unknown): Promise<OfficeState> => {
    assertTrustedSender(event);
    return openProject(directory);
  });

  ipcMain.handle('office:restart-server', async (event, workspace?: string): Promise<OfficeState> => {
    assertTrustedSender(event);
    let target: ProjectRuntime | undefined;
    if (typeof workspace === 'string' && workspace.length > 0) {
      target = projects.get(await normalizeWorkspace(workspace));
    } else {
      target = activeRuntime();
    }
    if (!target) return currentState();
    return startProject(target.workspace, { restart: true });
  });

  ipcMain.handle(
    'office:read-config',
    async (event, kind: ConfigKind, workspace?: string): Promise<ConfigFileInfo> => {
      assertTrustedSender(event);
      if (kind !== 'slim' && kind !== 'omo') {
        return { kind: kind === 'omo' ? 'omo' : 'slim', path: '', exists: false, data: null, error: `Unknown config kind: ${String(kind)}` };
      }
      const dir = await resolveProjectDir(workspace);
      if (!dir) {
        return { kind, path: '', exists: false, data: null, error: 'Project is not open' };
      }
      try {
        return await readConfig(kind, dir);
      } catch (err) {
        return { kind, path: '', exists: false, data: null, error: errorMessage(err) };
      }
    },
  );

  ipcMain.handle(
    'office:write-config',
    async (
      event,
      kind: ConfigKind,
      data: Record<string, unknown>,
      workspace?: string,
    ): Promise<ConfigWriteResult> => {
      assertTrustedSender(event);
      if (kind !== 'slim' && kind !== 'omo') {
        return { ok: false, path: '', error: `Unknown config kind: ${String(kind)}` };
      }
      const dir = await resolveProjectDir(workspace);
      if (!dir) {
        return { ok: false, path: '', error: 'Project is not open' };
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, path: configPath(kind, dir), error: 'Config data must be a JSON object' };
      }
      try {
        return await writeConfig(kind, data, dir);
      } catch (err) {
        return { ok: false, path: configPath(kind, dir), error: errorMessage(err) };
      }
    },
  );

  // Workspace file read/write for the editor. Both are confined to the
  // target project by `workspace-file.ts` (realpath containment, size limits,
  // regular files only) and validated here before any I/O.
  ipcMain.handle('office:read-file', async (event, relPath: unknown, workspace?: string) => {
    assertTrustedSender(event);
    if (typeof relPath !== 'string' || relPath.length === 0) {
      throw new Error('Invalid file path');
    }
    const dir = await resolveProjectDir(workspace);
    if (!dir) throw new Error('Project is not open');
    return readWorkspaceFile(dir, relPath);
  });

  ipcMain.handle(
    'office:write-file',
    async (event, relPath: unknown, content: unknown, workspace?: string) => {
      assertTrustedSender(event);
      if (typeof relPath !== 'string' || relPath.length === 0) {
        throw new Error('Invalid file path');
      }
      if (typeof content !== 'string') {
        throw new Error('Invalid file content');
      }
      const dir = await resolveProjectDir(workspace);
      if (!dir) throw new Error('Project is not open');
      return writeWorkspaceFile(dir, relPath, content);
    },
  );
}

/* -------------------------------- window -------------------------------- */

function configureSessionSecurity(): void {
  // Deny every permission by default. `clipboard-sanitized-write` is the only
  // one the renderer needs (the terminal's copy-to-clipboard button).
  const allowedPermissions = new Set<string>(['clipboard-sanitized-write']);

  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(allowedPermissions.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
    allowedPermissions.has(permission),
  );

  // Enforce CSP on main-frame documents only, so API/fetch responses are left
  // untouched. The built HTML also carries the production meta tag.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== 'mainFrame') {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    const headers: Record<string, string[]> = { ...(details.responseHeaders ?? {}) };
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'content-security-policy') delete headers[key];
    }
    headers['Content-Security-Policy'] = [buildContentSecurityPolicy(IS_DEV)];
    callback({ responseHeaders: headers });
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 760,
    backgroundColor: '#14161a',
    title: 'OpenCode Office OS',
    show: false,
    ...(IS_DARWIN
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 16, y: 16 },
        }
      : {}),
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    // E2E runs headless: keep the window hidden so tests never steal focus.
    if (process.env.OFFICE_E2E_HEADLESS === '1') return;
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Packaged builds do not expose developer tools: block the shortcuts and
  // close DevTools if the default application menu opens it.
  if (app.isPackaged) {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = input.key.toLowerCase();
      const withCommand = input.control || input.meta;
      const toggleDevTools =
        key === 'f12' ||
        (withCommand && input.shift && key === 'i') ||
        (withCommand && input.alt && key === 'i');
      if (toggleDevTools) event.preventDefault();
    });
    mainWindow.webContents.on('devtools-opened', () => {
      mainWindow?.webContents.closeDevTools();
    });
  }

  if (DEV_SERVER_URL) {
    void mainWindow.loadURL(DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(RENDERER_FILE);
  }
}

/* -------------------------------- lifecycle ----------------------------- */

app.on('web-contents-created', (_event, contents) => {
  const allowlist = { fileUrl: RENDERER_FILE_URL, devOrigin: DEV_ORIGIN };
  const guardNavigation = (event: ElectronEvent, url: string): void => {
    if (!isAllowedNavigation(url, allowlist)) {
      event.preventDefault();
    }
  };
  contents.on('will-navigate', guardNavigation);
  contents.on('will-redirect', guardNavigation);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

app.on('window-all-closed', () => {
  if (!IS_DARWIN) app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId('ai.opencode.office');
  configureSessionSecurity();
  await resolveInitialWorkspace();
  registerIpc();
  createWindow();
  void restoreProjects();
});

app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  if (KEEP_SERVERS) {
    void (async () => {
      await persistWorkspace();
      for (const runtime of projects.values()) detachRuntime(runtime);
      app.quit();
    })();
    return;
  }
  void Promise.all([...projects.values()].map((runtime) => stopProject(runtime, false)))
    .finally(() => app.quit());
});

process.on('exit', () => {
  if (KEEP_SERVERS) return;
  for (const runtime of projects.values()) {
    if (runtime.child) killChildTree(runtime.child, true);
    else if (runtime.pid) killPidTree(runtime.pid, true);
  }
});
