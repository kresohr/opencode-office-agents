import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  createSetup,
  destroySetup,
  launchOffice,
  officeState,
  type Setup,
} from '../fixtures/harness';

/**
 * Live integration checks against a real OpenCode 2.4.6 binary.
 * They are skipped unless OPENCODE_V2_BIN points at the CLI.
 *
 * Run with:
 *   OPENCODE_V2_BIN=/path/to/opencode npx playwright test tests/e2e/specs/opencode-v2-live.spec.ts
 */
test.setTimeout(240_000);

function v2Home(setup: Setup): string {
  const home = path.join(setup.root, 'v2-home');
  fs.mkdirSync(home, { recursive: true });
  return home;
}

interface RuntimeRecord {
  workspace?: string;
  url?: string;
  port?: number;
  pid?: number;
}

function readRuntime(setup: Setup): RuntimeRecord | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(setup.userData, 'state.json'), 'utf8'),
    ) as { runtimes?: RuntimeRecord[] };
    return parsed.runtimes?.[0] ?? null;
  } catch {
    return null;
  }
}

function killPid(pid: number): void {
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch {
    /* already gone */
  }
}

test('real OpenCode v2: connect, prompt, stream', async () => {
  const bin = process.env.OPENCODE_V2_BIN;
  test.skip(!bin, 'OPENCODE_V2_BIN is not set');
  const v2Bin = bin as string;
  const setup = createSetup();
  const launched = await launchOffice(setup, {
    extraEnv: {
      HOME: v2Home(setup),
      OFFICE_OPENCODE_BIN: v2Bin,
      OFFICE_KEEP_SERVERS: '0',
    },
  });

  try {
    await expect(launched.page.getByTestId('mode-select')).not.toHaveValue('', {
      timeout: 30_000,
    });

    await launched.page.getByTestId('console-input').fill('Reply with exactly: v2-ok');
    await launched.page.getByTestId('console-send').click();

    const terminal = launched.page.getByTestId('terminal');
    await expect(terminal).toContainText('v2-ok', { timeout: 30_000 });
    await expect(terminal.locator('.os-message.is-agent').first()).toContainText(/\S/, {
      timeout: 90_000,
    });
  } finally {
    await launched.app.close().catch(() => {});
    destroySetup(setup);
  }
});

test('detached v2 server is adopted after app restart', async () => {
  const bin = process.env.OPENCODE_V2_BIN;
  test.skip(!bin, 'OPENCODE_V2_BIN is not set');
  const v2Bin = bin as string;
  const setup = createSetup();
  const extraEnv = {
    HOME: v2Home(setup),
    OFFICE_OPENCODE_BIN: v2Bin,
    OFFICE_KEEP_SERVERS: '1',
  };
  let first: Awaited<ReturnType<typeof launchOffice>> | null = null;
  let second: Awaited<ReturnType<typeof launchOffice>> | null = null;
  const pids = new Set<number>();

  try {
    first = await launchOffice(setup, { extraEnv });
    const firstState = await officeState(first.page);
    expect(firstState.port).toBeTruthy();

    await expect(first.page.getByTestId('mode-select')).not.toHaveValue('', {
      timeout: 30_000,
    });
    await first.page.getByTestId('console-input').fill('persist-me');
    await first.page.getByTestId('console-send').click();
    await expect(first.page.getByTestId('terminal')).toContainText('persist-me', {
      timeout: 30_000,
    });

    const firstRuntime = readRuntime(setup);
    expect(firstRuntime?.pid).toBeTruthy();
    if (firstRuntime?.pid) pids.add(firstRuntime.pid);

    await first.app.close();
    first = null;

    const afterFirst = readRuntime(setup);
    expect(afterFirst?.pid).toBe(firstRuntime?.pid);

    second = await launchOffice(setup, { extraEnv });
    const secondState = await officeState(second.page);
    expect(secondState.port).toBe(firstState.port);

    const sessionCount = await second.page.evaluate(async () => {
      const bridge = (
        window as unknown as {
          office: {
            request: (method: string, path: string) => Promise<{ data?: unknown }>;
          };
        }
      ).office;
      const res = await bridge.request('GET', '/session');
      return Array.isArray(res.data) ? res.data.length : 0;
    });
    expect(sessionCount).toBeGreaterThan(0);

    const secondRuntime = readRuntime(setup);
    expect(secondRuntime?.pid).toBe(firstRuntime?.pid);
    if (secondRuntime?.pid) pids.add(secondRuntime.pid);
  } finally {
    if (first) await first.app.close().catch(() => {});
    if (second) await second.app.close().catch(() => {});
    const finalRuntime = readRuntime(setup);
    if (finalRuntime?.pid) pids.add(finalRuntime.pid);
    for (const pid of pids) killPid(pid);
    destroySetup(setup);
  }
});
