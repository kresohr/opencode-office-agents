import { app, BrowserWindow, dialog, ipcMain, session } from 'electron';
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
  HttpMethod,
  OfficeState,
  ServerStatus,
} from '../src/shared/types';
import { buildBasicAuthHeader, withAuth } from './lib/auth';
import { getUsage } from './lib/usage';
import { extractSseFrames, parseSseFrame } from './lib/sse';
import { configPath as resolveConfigPath, readConfigFile, writeConfigFile } from './lib/config';
import { readWorkspaceFile, writeWorkspaceFile } from './lib/workspace-file';
import { findFreePort, sleep } from './lib/port';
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

const READY_TIMEOUT_MS = 20_000;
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

/* -------------------------------- auth --------------------------------- */

const authUsername = process.env.OPENCODE_SERVER_USERNAME || 'opencode';
/**
 * Always authenticate the local server. If the user did not supply a password
 * we generate a per-launch random secret and inject it into the child env so
 * the server and the client agree. Never logged.
 */
const authPassword =
  process.env.OPENCODE_SERVER_PASSWORD || randomBytes(32).toString('hex');
/** Base64 basic-auth header; never logged. */
const authHeader: string | undefined = buildBasicAuthHeader(authUsername, authPassword);

const childEnv: NodeJS.ProcessEnv = {
  ...process.env,
  OPENCODE_SERVER_USERNAME: authUsername,
  OPENCODE_SERVER_PASSWORD: authPassword,
};

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return withAuth(authHeader, extra);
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
  lastError?: string;
  generation: number;
  sseAbort: AbortController | null;
  reconnectTimer: NodeJS.Timeout | null;
}

const projects = new Map<string, ProjectRuntime>();
let activeWorkspace = '';
let openWorkspaces: string[] = [];

let recentWorkspaces: string[] = [];
/** Workspaces the user has explicitly approved (initial + recents + picker). */
const approvedWorkspaces = new Set<string>();

let quitting = false;
let handlersRegistered = false;

/** Ring-ish buffer of recent child output (diagnostics only). */
const logBuffer: string[] = [];
let logChars = 0;

/* ------------------------------- helpers ------------------------------- */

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
    await fs.writeFile(
      stateFile(),
      JSON.stringify(
        { workspace: activeWorkspace, recents: recentWorkspaces, projects: openWorkspaces },
        null,
        2,
      ),
      'utf8',
    );
  } catch (err) {
    appendLog(`[office] failed to persist workspace: ${errorMessage(err)}\n`);
  }
}

async function resolveInitialWorkspace(): Promise<void> {
  let candidate = process.env.OFFICE_WORKSPACE || '';
  let savedProjects: string[] = [];
  // Always load recents, even when OFFICE_WORKSPACE is provided. Otherwise a
  // launch with an explicit workspace silently wipes the saved recent list.
  try {
    const raw = await fs.readFile(stateFile(), 'utf8');
    const parsed = JSON.parse(raw) as {
      workspace?: unknown;
      recents?: unknown;
      projects?: unknown;
    };
    if (Array.isArray(parsed.recents)) {
      recentWorkspaces = parsed.recents.filter((w): w is string => typeof w === 'string').slice(0, 5);
    }
    if (Array.isArray(parsed.projects)) {
      savedProjects = parsed.projects.filter((w): w is string => typeof w === 'string');
    }
    if (!candidate && typeof parsed.workspace === 'string' && parsed.workspace.length > 0) {
      const stat = await fs.stat(parsed.workspace).catch(() => null);
      if (stat?.isDirectory()) candidate = parsed.workspace;
    }
  } catch {
    /* no saved state yet */
  }

  activeWorkspace = await normalizeWorkspace(candidate || process.cwd());

  const normalizedSaved: string[] = [];
  for (const ws of savedProjects) {
    if (!ws) continue;
    const normalized = await normalizeWorkspace(ws);
    // Drop saved projects that no longer exist on disk.
    const stat = await fs.stat(normalized).catch(() => null);
    if (stat?.isDirectory()) normalizedSaved.push(normalized);
  }
  openWorkspaces = [...new Set([activeWorkspace, ...normalizedSaved].filter((ws) => ws.length > 0))].slice(
    0,
    MAX_OPEN_PROJECTS,
  );

  // Seed the allowlist from the active workspace, every open project and every
  // saved recent so existing workspace switching keeps working without a fresh
  // picker grant.
  approvedWorkspaces.clear();
  approvedWorkspaces.add(activeWorkspace);
  for (const ws of [...openWorkspaces, ...recentWorkspaces]) {
    if (!ws) continue;
    approvedWorkspaces.add(ws);
    approvedWorkspaces.add(await normalizeWorkspace(ws));
  }

  rememberWorkspace(activeWorkspace);

  // Create idle runtimes for every open project; servers are started lazily.
  for (const ws of openWorkspaces) runtimeFor(ws);

  await persistWorkspace();
}

/**
 * OpenCode reports `session.directory` as a real path. Resolve symlinks up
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

/** Stop one project's server and invalidate any in-flight async work for it. */
async function stopProject(runtime: ProjectRuntime, remove: boolean): Promise<void> {
  runtime.generation += 1;

  if (runtime.reconnectTimer) {
    clearTimeout(runtime.reconnectTimer);
    runtime.reconnectTimer = null;
  }
  if (runtime.sseAbort) {
    try {
      runtime.sseAbort.abort();
    } catch {
      /* ignore */
    }
    runtime.sseAbort = null;
  }

  const proc = runtime.child;
  runtime.child = null;
  if (proc && proc.exitCode === null) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      proc.once('exit', finish);
      const timer = setTimeout(() => {
        killChildTree(proc, true);
        finish();
      }, STOP_GRACE_MS);
      timer.unref?.();
      killChildTree(proc, false);
    });
  }

  runtime.serverUrl = null;
  runtime.serverPort = null;
  runtime.version = undefined;
  runtime.lastError = undefined;
  runtime.status = 'idle';

  if (remove) {
    projects.delete(runtime.workspace);
  }

  broadcastState();
}

interface HealthInfo {
  healthy?: boolean;
  version?: string;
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
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2_000);
      try {
        const res = await fetch(`${baseUrl}/global/health`, {
          headers: authHeaders({ Accept: 'application/json' }),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as HealthInfo;
          if (data?.healthy === true) return data;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      /* not ready yet */
    }
    await sleep(READY_POLL_MS);
  }
  throw new Error(`OpenCode server did not become ready within ${READY_TIMEOUT_MS / 1000}s`);
}

async function startProject(ws: string): Promise<OfficeState> {
  const runtime = runtimeFor(ws);
  await stopProject(runtime, false);
  const gen = ++runtime.generation;

  runtime.version = undefined;
  runtime.lastError = undefined;
  runtime.serverUrl = null;
  runtime.serverPort = null;
  setProjectStatus(runtime, 'starting');

  let spawnError: string | null = null;

  try {
    const port = await findFreePort();
    if (runtime.generation !== gen) return currentState();

    const baseUrl = `http://127.0.0.1:${port}`;
    runtime.serverPort = port;
    runtime.serverUrl = baseUrl;

    const bin = process.env.OFFICE_OPENCODE_BIN || 'opencode';
    const proc = spawn(bin, ['serve', '--port', String(port), '--print-logs'], {
      cwd: ws,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    runtime.child = proc;

    proc.stdout?.on('data', appendLog);
    proc.stderr?.on('data', appendLog);

    proc.once('error', (err) => {
      spawnError = `Failed to start "${bin}": ${errorMessage(err)}`;
      appendLog(`[office] ${spawnError}\n`);
      if (runtime.generation === gen) setProjectStatus(runtime, 'error', spawnError);
    });

    proc.once('exit', (code, signal) => {
      if (runtime.child === proc) runtime.child = null;
      if (runtime.generation !== gen || quitting) return;
      if (spawnError) return;
      // Server is gone: stop the SSE loop so it does not spin in reconnect mode.
      if (runtime.sseAbort) {
        try {
          runtime.sseAbort.abort();
        } catch {
          /* ignore */
        }
        runtime.sseAbort = null;
      }
      if (runtime.reconnectTimer) {
        clearTimeout(runtime.reconnectTimer);
        runtime.reconnectTimer = null;
      }
      const detail = signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`;
      setProjectStatus(runtime, 'error', `OpenCode server exited (${detail})`);
    });

    const health = await waitForReady(baseUrl, runtime, gen);
    if (runtime.generation !== gen || quitting) return currentState();

    if (typeof health.version === 'string') runtime.version = health.version;
    setProjectStatus(runtime, 'active');
    connectEvents(runtime, gen);

    return currentState();
  } catch (err) {
    if (runtime.generation === gen) {
      setProjectStatus(runtime, 'error', errorMessage(err));
    }
    return currentState();
  }
}

/* -------------------------------- SSE ---------------------------------- */

function forwardEvent(workspace: string, envelope: EventEnvelope): void {
  broadcast('office:event', { ...envelope, workspace });
}

function handleSseFrame(workspace: string, frame: string): void {
  const parsed = parseSseFrame(frame);
  if (parsed && typeof parsed === 'object' && typeof (parsed as EventEnvelope).type === 'string') {
    forwardEvent(workspace, parsed as EventEnvelope);
  }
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
      const res = await fetch(`${baseUrl}/event`, {
        headers: authHeaders({ Accept: 'text/event-stream', 'Cache-Control': 'no-cache' }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`SSE connection failed (HTTP ${res.status})`);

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
        for (const frame of frames) handleSseFrame(runtime.workspace, frame);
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

/** Resolve a workspace argument to an open project directory (or active). */
async function resolveProjectDir(workspace?: string): Promise<string | null> {
  const dir =
    typeof workspace === 'string' && workspace.length > 0
      ? await normalizeWorkspace(workspace)
      : activeWorkspace;
  if (!dir || !openWorkspaces.includes(dir)) return null;
  return dir;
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

function registerIpc(): void {
  if (handlersRegistered) return;
  handlersRegistered = true;

  ipcMain.handle('office:get-state', (event) => {
    assertTrustedSender(event);
    return currentState();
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
    return startProject(target.workspace);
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
  configureSessionSecurity();
  await resolveInitialWorkspace();
  registerIpc();
  createWindow();
  void startActive();
});

app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  void Promise.all([...projects.values()].map((runtime) => stopProject(runtime, false)))
    .finally(() => app.quit());
});

process.on('exit', () => {
  for (const runtime of projects.values()) {
    if (runtime.child) killChildTree(runtime.child, true);
  }
});
