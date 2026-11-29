import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import type { OpenDialogOptions } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { pushRecent } from './lib/recent';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BridgeResponse,
  ConfigFileInfo,
  ConfigKind,
  ConfigWriteResult,
  EventEnvelope,
  HttpMethod,
  OfficeState,
  ServerStatus,
  UsageProvider,
} from '../src/shared/types';
import { buildBasicAuthHeader, withAuth } from './lib/auth';
import { getUsage } from './lib/usage';
import { extractSseFrames, parseSseFrame } from './lib/sse';
import { configPath as resolveConfigPath, readConfigFile, writeConfigFile } from './lib/config';
import { findFreePort, sleep } from './lib/port';

/* ------------------------------ constants ------------------------------ */

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const IS_DARWIN = process.platform === 'darwin';

const READY_TIMEOUT_MS = 20_000;
const READY_POLL_MS = 300;
const REQUEST_TIMEOUT_MS = 30_000;
const STOP_GRACE_MS = 3_000;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 10_000;
const LOG_CHAR_LIMIT = 200_000;

const ALLOWED_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/* -------------------------------- auth --------------------------------- */

const authUsername = process.env.OPENCODE_SERVER_USERNAME || 'opencode';
const authPassword = process.env.OPENCODE_SERVER_PASSWORD || '';
/** Base64 basic-auth header; never logged. */
const authHeader: string | undefined = buildBasicAuthHeader(authUsername, authPassword);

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
      try {
        proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish();
    }, STOP_GRACE_MS);
    timer.unref?.();
    try {
      proc.kill('SIGTERM');
    } catch {
      finish();
    }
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
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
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

  ipcMain.handle('office:get-state', () => currentState());
  ipcMain.handle('office:get-usage', (_event, provider: UsageProvider) => getUsage(provider));

  ipcMain.handle(
    'office:request',
    async (_event, method: HttpMethod, reqPath: string, body?: unknown): Promise<BridgeResponse> => {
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
            payload = JSON.stringify(body);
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

  ipcMain.handle('office:pick-workspace', async (): Promise<string | null> => {
    try {
      const options: OpenDialogOptions = {
        title: 'Choose workspace',
        properties: ['openDirectory', 'createDirectory'],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) return null;
      return result.filePaths[0];
    } catch {
      return null;
    }
  });

  ipcMain.handle('office:set-workspace', async (_event, directory: string): Promise<OfficeState> => {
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

  ipcMain.handle('office:restart-server', async (): Promise<OfficeState> => {
    try {
      return await startServer();
    } catch (err) {
      setStatus('error', errorMessage(err));
      return currentState();
    }
  });

  ipcMain.handle('office:read-config', async (_event, kind: ConfigKind): Promise<ConfigFileInfo> => {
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
    async (_event, kind: ConfigKind, data: Record<string, unknown>): Promise<ConfigWriteResult> => {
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

  ipcMain.handle('office:reveal-path', (_event, target: string): void => {
    try {
      if (typeof target === 'string' && target.length > 0) shell.showItemInFolder(target);
    } catch {
      /* ignore */
    }
  });
}

/* -------------------------------- window -------------------------------- */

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

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(APP_DIR, '../dist/index.html'));
  }
}

/* -------------------------------- lifecycle ----------------------------- */

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

app.on('window-all-closed', () => {
  if (!IS_DARWIN) app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.whenReady().then(async () => {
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
  try {
    child?.kill('SIGKILL');
  } catch {
    /* ignore */
  }
});
