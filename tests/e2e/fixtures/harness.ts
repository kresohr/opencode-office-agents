import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const REPO_ROOT = process.cwd();
const FIXTURES = path.join(REPO_ROOT, 'tests', 'e2e', 'fixtures');
const MOCK_BIN = path.join(FIXTURES, 'opencode-mock');

export interface Setup {
  root: string;
  home: string;
  stateDir: string;
  userData: string;
  wsA: string;
  wsB: string;
  extras: string[];
}

export interface MockState {
  cwd: string;
  sessions: Array<Record<string, unknown>>;
  messages: Record<string, Array<Record<string, unknown>>>;
  prompts: Array<Record<string, unknown>>;
  replies: Array<Record<string, unknown>>;
  aborts: Array<Record<string, unknown>>;
  permissions: Array<Record<string, unknown>>;
}

const now = Date.now();

function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function slimConfig() {
  const agent = (model: string, variant: string, temperature: number) => ({
    model,
    variant,
    temperature,
    skills: [] as string[],
    mcps: [] as string[],
  });
  return {
    $schema: 'https://unpkg.com/oh-my-opencode-slim@latest/oh-my-opencode-slim.schema.json',
    preset: 'opencode-go',
    presets: {
      'opencode-go': {
        orchestrator: agent('opencode-go/model-a', 'high', 0.4),
        designer: agent('opencode-go/model-b', 'medium', 0.3),
        fixer: agent('opencode-go/model-a', 'high', 0.2),
      },
      openai: {
        orchestrator: agent('opencode/zen-a', 'high', 0.4),
      },
    },
  };
}

function omoConfig() {
  return {
    agents: {
      writer: { model: 'opencode/zen-a', variant: 'low', temperature: 0.1 },
    },
  };
}

function seedSession(
  id: string,
  directory: string,
  title: string,
  opts: { agent?: string; parentID?: string; createdAgoMs?: number; updatedAgoMs?: number } = {},
) {
  const created = now - (opts.createdAgoMs ?? 60 * 60 * 1000);
  const updated = now - (opts.updatedAgoMs ?? 5 * 60 * 1000);
  const session: Record<string, unknown> = {
    id,
    slug: id.replace(/^ses_/, ''),
    projectID: 'proj_mock',
    directory,
    path: directory,
    title,
    agent: opts.agent ?? 'orchestrator',
    model: { id: 'model-a', providerID: 'opencode-go' },
    version: 'mock',
    time: { created, updated },
  };
  if (opts.parentID) session.parentID = opts.parentID;
  return session;
}

function seedMessage(sessionID: string, text: string, index: number) {
  const messageID = `msg_seed_${index}`;
  return {
    id: messageID,
    sessionID,
    role: 'assistant',
    time: { created: now - 60_000 },
    parts: [
      {
        id: `prt_seed_${index}`,
        messageID,
        sessionID,
        type: 'text',
        text,
      },
    ],
  };
}

/** Creates a throwaway HOME + two workspaces + a seeded shared mock state file. */
export function createSetup(): Setup {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'omo-e2e-')));
  const home = path.join(root, 'home');
  const stateDir = path.join(root, 'state');
  const wsA = path.join(root, 'ws-alpha');
  const wsB = path.join(root, 'ws-beta');
  const userData = path.join(root, 'userdata');
  const extras = ['ws-gamma', 'ws-delta', 'ws-epsilon'].map((n) => path.join(root, n));

  write(path.join(home, '.config', 'opencode', 'oh-my-opencode-slim.json'), JSON.stringify(slimConfig(), null, 2));
  write(path.join(home, '.config', 'opencode', 'oh-my-opencode.json'), JSON.stringify(omoConfig(), null, 2));

  for (const [ws, label] of [
    [wsA, 'alpha'],
    [wsB, 'beta'],
  ] as const) {
    write(path.join(ws, 'README.md'), `# ${label} workspace\n`);
    write(path.join(ws, 'notes.txt'), `${label} notes\n`);
    write(path.join(ws, 'src', 'app.ts'), `export const project = '${label}';\n`);
    write(path.join(ws, '.opencode', 'oh-my-opencode.json'), JSON.stringify(omoConfig(), null, 2));
  }

  const sessions = [
    seedSession('ses_alpha_root', wsA, 'Alpha Orchestrator', { createdAgoMs: 3600_000, updatedAgoMs: 300_000 }),
    seedSession('ses_alpha_child', wsA, 'Alpha Designer', { parentID: 'ses_alpha_root', agent: 'designer', createdAgoMs: 3000_000, updatedAgoMs: 240_000 }),
    seedSession('ses_alpha_legacy', wsA, 'Legacy Investigation', { createdAgoMs: 2 * 86_400_000, updatedAgoMs: 2 * 86_400_000 }),
    seedSession('ses_beta_root', wsB, 'Beta Orchestrator', { createdAgoMs: 1800_000, updatedAgoMs: 120_000 }),
    seedSession('ses_beta_child', wsB, 'Beta Fixer', { parentID: 'ses_beta_root', agent: 'fixer', createdAgoMs: 1500_000, updatedAgoMs: 90_000 }),
  ];

  const messages: Record<string, unknown[]> = {
    ses_alpha_root: [seedMessage('ses_alpha_root', 'Alpha is reviewing the menu component', 1)],
    ses_alpha_child: [seedMessage('ses_alpha_child', 'Alpha designer is polishing the HUD', 2)],
    ses_alpha_legacy: [seedMessage('ses_alpha_legacy', 'Legacy session archived work', 3)],
    ses_beta_root: [seedMessage('ses_beta_root', 'Beta is wiring the workspace switch', 4)],
    ses_beta_child: [seedMessage('ses_beta_child', 'Beta fixer is running tests', 5)],
  };

  for (const extra of extras) fs.mkdirSync(extra, { recursive: true });

  // Isolate the app's userData/state.json so workspace recents never leak
  // between test runs (or into the developer's real app state).
  write(
    path.join(userData, 'state.json'),
    JSON.stringify({ workspace: wsA, recents: [wsA, wsB, ...extras] }, null, 2),
  );

  const state = {
    sessions,
    messages,
    prompts: [],
    replies: [],
    aborts: [],
    permissions: [],
    counters: { ses: 100, msg: 100, prt: 100, per: 10, evt: 1 },
  };
  write(path.join(stateDir, 'global.json'), JSON.stringify(state, null, 2));

  return { root, home, stateDir, userData, wsA, wsB, extras };
}

export function destroySetup(setup: Setup) {
  try {
    fs.rmSync(setup.root, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

export interface Launched {
  app: ElectronApplication;
  page: Page;
  setup: Setup;
}

export async function launchOffice(
  setup: Setup,
  opts: { workspace?: string; extraEnv?: Record<string, string>; waitForActive?: boolean } = {},
): Promise<Launched> {
  const env = {
    ...process.env,
    HOME: setup.home,
    OFFICE_STATE_DIR: setup.userData,
    OFFICE_WORKSPACE: opts.workspace ?? setup.wsA,
    OFFICE_OPENCODE_BIN: MOCK_BIN,
    MOCK_STATE_DIR: setup.stateDir,
    OFFICE_E2E_HEADLESS: '1',
    OFFICE_KEEP_SERVERS: '0',
    OFFICE_SKIP_PREREQUISITES: '1',
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    ...(opts.extraEnv ?? {}),
  };

  const app = await electron.launch({ args: ['.'], cwd: REPO_ROOT, env });
  const page = await app.firstWindow();
  if (opts.waitForActive !== false) await waitForActive(page);
  return { app, page, setup };
}

export async function waitForActive(page: Page, timeout = 30_000): Promise<void> {
  await page.waitForFunction(
    async () => {
      const state = await (window as unknown as { office?: { getState?: () => Promise<{ status?: string }> } }).office?.getState?.();
      return state?.status === 'active';
    },
    undefined,
    { timeout },
  );
  // The bridge can be active before the renderer store has processed the
  // state broadcast; the console is disabled until it has. Waiting here keeps
  // every test from racing the store.
  await page.waitForFunction(
    () => {
      const input = document.querySelector('[data-testid="console-input"]') as HTMLTextAreaElement | null;
      return !!input && !input.disabled;
    },
    undefined,
    { timeout },
  );
}

export async function officeState(page: Page): Promise<{ status: string; workspace: string; port: number | null }> {
  return page.evaluate(async () => {
    const bridge = (window as unknown as { office: { getState: () => Promise<{ status: string; workspace: string; port: number | null }> } }).office;
    return bridge.getState();
  });
}

async function mockUrl(page: Page, pathname: string): Promise<string> {
  const state = await officeState(page);
  if (!state.port) throw new Error('mock server port unavailable');
  return `http://127.0.0.1:${state.port}${pathname}`;
}

export async function mockState(page: Page): Promise<MockState> {
  const url = await mockUrl(page, '/__control/state');
  return (await fetch(url)).json() as Promise<MockState>;
}

export async function mockControl<T = unknown>(page: Page, pathname: string, body?: unknown): Promise<T> {
  const url = await mockUrl(page, pathname);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) throw new Error(`mock control ${pathname} failed: ${res.status}`);
  return (await res.json()) as T;
}

/** Ask the main process to switch workspace (equivalent to the folder picker). */
export async function switchWorkspace(page: Page, directory: string): Promise<void> {
  await page.evaluate(async (dir) => {
    const bridge = (window as unknown as { office: { setWorkspace: (d: string) => Promise<{ status: string }> } }).office;
    await bridge.setWorkspace(dir);
  }, directory);
  await waitForActive(page);
  // waitForActive also waits for the store-driven console to be enabled.
  await page.waitForTimeout(150);
}

export function testId(id: string): string {
  return `[data-testid="${id}"]`;
}
