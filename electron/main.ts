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

let workspace = process.env.OFFICE_WORKSPACE || process.cwd();
let child: ChildProcess | null = null;
let serverUrl: string | null = null;
let serverPort: number | null = null;
let status: ServerStatus = 'starting';
let version: string | undefined;
let lastError: string | undefined;
let recentWorkspaces: string[] = [];
/** Workspaces the user has explicitly approved (initial + recents + picker). */
const approvedWorkspaces = new Set<string>();

/** Incremented on every (re)start so stale async work/SSE loops can bail out. */
let generation = 0;
let disposed = false;
let quitting = false;
let handlersRegistered = false;

let sseAbort: AbortController | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;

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

function currentState(): OfficeState {
  return {
    status,
    serverUrl,
    workspace,
    port: serverPort,
    version,
    error: lastError,
    recentWorkspaces,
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

function setStatus(next: ServerStatus, error?: string): void {
  status = next;
  if (next === 'active') {
    lastError = undefined;
  } else if (error !== undefined) {
    lastError = error;
  }
  broadcast('office:state', currentState());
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
      JSON.stringify({ workspace, recents: recentWorkspaces }, null, 2),
      'utf8',
    );
  } catch (err) {
    appendLog(`[office] failed to persist workspace: ${errorMessage(err)}\n`);
  }
}

async function resolveInitialWorkspace(): Promise<void> {
  let candidate = process.env.OFFICE_WORKSPACE || '';
  // Always load recents, even when OFFICE_WORKSPACE is provided. Otherwise a
  // launch with an explicit workspace silently wipes the saved recent list.
  try {
    const raw = await fs.readFile(stateFile(), 'utf8');
    const parsed = JSON.parse(raw) as { workspace?: unknown; recents?: unknown };
    if (Array.isArray(parsed.recents)) {
      recentWorkspaces = parsed.recents.filter((w): w is string => typeof w === 'string').slice(0, 5);
    }
    if (!candidate && typeof parsed.workspace === 'string' && parsed.workspace.length > 0) {
      const stat = await fs.stat(parsed.workspace).catch(() => null);
      if (stat?.isDirectory()) candidate = parsed.workspace;
    }
  } catch {
    /* no saved state yet */
  }
  workspace = await normalizeWorkspace(candidate || process.cwd());
  rememberWorkspace(workspace);

  // Seed the allowlist from the initial workspace and every saved recent so
  // existing workspace switching keeps working without a fresh picker grant.
  approvedWorkspaces.clear();
  approvedWorkspaces.add(workspace);
  for (const recent of recentWorkspaces) {
    if (!recent) continue;
    approvedWorkspaces.add(recent);
    approvedWorkspaces.add(await normalizeWorkspace(recent));
  }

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

async function stopServer(): Promise<void> {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (sseAbort) {
    try {
      sseAbort.abort();
    } catch {
      /* ignore */
    }
    sseAbort = null;
  }

  const proc = child;
  child = null;
  if (!proc || proc.exitCode !== null) return;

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

interface HealthInfo {
  healthy?: boolean;
  version?: string;
}

async function waitForReady(baseUrl: string, gen: number, spawnFailed: () => string | null): Promise<HealthInfo> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (disposed || gen !== generation) throw new Error('Startup superseded');
    const spawnError = spawnFailed();
    if (spawnError) throw new Error(spawnError);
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

async function startServer(): Promise<OfficeState> {
  const gen = ++generation;
  await stopServer();

  disposed = false;
  version = undefined;
  lastError = undefined;
  serverUrl = null;
  serverPort = null;
  setStatus('starting');

  let spawnError: string | null = null;

  try {
    const port = await findFreePort();
    if (gen !== generation || disposed) return currentState();

    const baseUrl = `http://127.0.0.1:${port}`;
    serverPort = port;
    serverUrl = baseUrl;

    const bin = process.env.OFFICE_OPENCODE_BIN || 'opencode';
    const proc = spawn(bin, ['serve', '--port', String(port), '--print-logs'], {
      cwd: workspace,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child = proc;

    proc.stdout?.on('data', appendLog);
    proc.stderr?.on('data', appendLog);

    proc.once('error', (err) => {
      spawnError = `Failed to start "${bin}": ${errorMessage(err)}`;
      appendLog(`[office] ${spawnError}\n`);
      if (gen === generation && !disposed) setStatus('error', spawnError);
    });

    proc.once('exit', (code, signal) => {
      if (child === proc) child = null;
      if (gen !== generation || disposed) return;
      if (spawnError) return;
      // Server is gone: stop the SSE loop so it does not spin in reconnect mode.
      if (sseAbort) {
        try {
          sseAbort.abort();
        } catch {
          /* ignore */
        }
        sseAbort = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const detail = signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`;
      setStatus('error', `OpenCode server exited (${detail})`);
    });

    const health = await waitForReady(baseUrl, gen, () => spawnError);
    if (gen !== generation || disposed) return currentState();

    if (typeof health.version === 'string') version = health.version;
    setStatus('active');
    connectEvents(baseUrl, gen);

    return currentState();
  } catch (err) {
    if (gen === generation && !disposed) {
      setStatus('error', errorMessage(err));
    }
    return currentState();
  }
}

/* -------------------------------- SSE ---------------------------------- */

function forwardEvent(envelope: EventEnvelope): void {
  broadcast('office:event', envelope);
}

function handleSseFrame(frame: string): void {
  const parsed = parseSseFrame(frame);
  if (parsed && typeof parsed === 'object' && typeof (parsed as EventEnvelope).type === 'string') {
    forwardEvent(parsed as EventEnvelope);
  }
}

function scheduleReconnect(baseUrl: string, gen: number, attempt: number): void {
  if (disposed || gen !== generation) return;
  const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** attempt);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectEvents(baseUrl, gen, attempt + 1);
  }, delay);
  reconnectTimer.unref?.();
}

function connectEvents(baseUrl: string, gen: number, attempt = 0): void {
  if (disposed || gen !== generation) return;

  const controller = new AbortController();
  sseAbort = controller;

  void (async () => {
    try {
      const res = await fetch(`${baseUrl}/event`, {
        headers: authHeaders({ Accept: 'text/event-stream', 'Cache-Control': 'no-cache' }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`SSE connection failed (HTTP ${res.status})`);

      if (gen === generation) setStatus('active');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { frames, rest } = extractSseFrames(buffer);
        buffer = rest;
        for (const frame of frames) handleSseFrame(frame);
      }

      throw new Error('SSE stream ended');
    } catch (err) {
      if (controller.signal.aborted || disposed || gen !== generation) return;
      setStatus('disconnected', errorMessage(err));
      scheduleReconnect(baseUrl, gen, attempt);
    } finally {
      if (sseAbort === controller) sseAbort = null;
    }
  })();
}

/* -------------------------------- config -------------------------------- */

function configPath(kind: ConfigKind): string {
  return resolveConfigPath(kind, workspace, os.homedir(), existsSync);
}

async function readConfig(kind: ConfigKind): Promise<ConfigFileInfo> {
  const filePath = configPath(kind);
  try {
    const info = await readConfigFile(filePath);
    return { kind, ...info };
  } catch (err) {
    return { kind, path: filePath, exists: false, data: null, error: errorMessage(err) };
  }
}

async function writeConfig(kind: ConfigKind, data: Record<string, unknown>): Promise<ConfigWriteResult> {
  return writeConfigFile(configPath(kind), data);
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
    async (event, method: HttpMethod, reqPath: string, body?: unknown): Promise<BridgeResponse> => {
      assertTrustedSender(event);
      const fail = (error: string, statusCode = 0): BridgeResponse => ({ ok: false, status: statusCode, data: null, error });
      try {
        if (typeof reqPath !== 'string' || !reqPath.startsWith('/')) {
          return fail('Invalid path: must start with "/"');
        }
        if (!ALLOWED_METHODS.includes(method)) {
          return fail(`Unsupported method: ${String(method)}`);
        }
        const baseUrl = serverUrl;
        if (!baseUrl) return fail('OpenCode server is not available');
        if (status === 'starting') return fail('OpenCode server is still starting');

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

  ipcMain.handle('office:set-workspace', async (event, directory: string): Promise<OfficeState> => {
    assertTrustedSender(event);
    try {
      if (typeof directory !== 'string' || directory.length === 0) {
        setStatus('error', 'Invalid workspace directory');
        return currentState();
      }
      const stat = await fs.stat(directory).catch(() => null);
      if (!stat?.isDirectory()) {
        setStatus('error', `Not a directory: ${directory}`);
        return currentState();
      }
      const resolved = await normalizeWorkspace(directory);
      if (!approvedWorkspaces.has(resolved)) {
        setStatus('error', `Workspace not approved: ${resolved}. Choose it with the folder picker first.`);
        return currentState();
      }
      if (resolved !== workspace) {
        workspace = resolved;
        rememberWorkspace(workspace);
        await persistWorkspace();
      } else {
        rememberWorkspace(workspace);
      }
      return await startServer();
    } catch (err) {
      setStatus('error', errorMessage(err));
      return currentState();
    }
  });

  ipcMain.handle('office:restart-server', async (event): Promise<OfficeState> => {
    assertTrustedSender(event);
    try {
      return await startServer();
    } catch (err) {
      setStatus('error', errorMessage(err));
      return currentState();
    }
  });

  ipcMain.handle('office:read-config', async (event, kind: ConfigKind): Promise<ConfigFileInfo> => {
    assertTrustedSender(event);
    if (kind !== 'slim' && kind !== 'omo') {
      return { kind: kind === 'omo' ? 'omo' : 'slim', path: '', exists: false, data: null, error: `Unknown config kind: ${String(kind)}` };
    }
    try {
      return await readConfig(kind);
    } catch (err) {
      return { kind, path: '', exists: false, data: null, error: errorMessage(err) };
    }
  });

  ipcMain.handle(
    'office:write-config',
    async (event, kind: ConfigKind, data: Record<string, unknown>): Promise<ConfigWriteResult> => {
      assertTrustedSender(event);
      if (kind !== 'slim' && kind !== 'omo') {
        return { ok: false, path: '', error: `Unknown config kind: ${String(kind)}` };
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, path: configPath(kind), error: 'Config data must be a JSON object' };
      }
      try {
        return await writeConfig(kind, data);
      } catch (err) {
        return { ok: false, path: configPath(kind), error: errorMessage(err) };
      }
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
  void startServer();
});

app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  disposed = true;
  event.preventDefault();
  void stopServer().finally(() => app.quit());
});

process.on('exit', () => {
  if (child) killChildTree(child, true);
});
