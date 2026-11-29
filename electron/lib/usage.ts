import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { UsageProvider, UsageResult } from '../../src/shared/types';

const DATA_DIR = path.join(
  process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'),
  'opencode',
);
const GO_USAGE_URL = 'https://opencode.ai/inference/go/v1/usage';
const CONSOLE_BUDGETS_URL = 'https://opencode.ai/console/api/policies/current-budgets';
const TIMEOUT_MS = 10_000;
const CACHE_MS = 60_000;

interface AuthEntry {
  type?: string;
  key?: string;
  access?: string;
}

interface AccountState {
  orgId?: string;
  accessToken?: string;
}

class UsageHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const cache = new Map<UsageProvider, { at: number; result: UsageResult }>();

function unavailable(provider: UsageProvider, detail: string, usedPercent: number | null = null): UsageResult {
  return {
    provider,
    available: false,
    remainingPercent: null,
    usedPercent,
    detail,
    updatedAt: Date.now(),
  };
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

async function readAuth(): Promise<Record<string, AuthEntry>> {
  try {
    const raw = await fs.readFile(path.join(DATA_DIR, 'auth.json'), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, AuthEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Reads the live org/account IDs from OpenCode's SQLite state. Legacy
 * auth.json entries do not carry metadata, so the Console endpoints need this.
 */
async function readAccountState(): Promise<AccountState> {
  try {
    const mod = (await import('node:sqlite')) as unknown as {
      DatabaseSync: new (
        file: string,
        options?: { readOnly?: boolean },
      ) => {
        prepare<T = unknown>(sql: string): { get(...args: unknown[]): T | undefined };
        close(): void;
      };
    };
    const db = new mod.DatabaseSync(path.join(DATA_DIR, 'opencode.db'), { readOnly: true });
    try {
      const state = db
        .prepare<{ active_org_id?: string; active_account_id?: string }>(
          'select active_org_id, active_account_id from account_state limit 1',
        )
        .get();
      let accessToken: string | undefined;
      if (state?.active_account_id) {
        const account = db
          .prepare<{ access_token?: string }>('select access_token from account where id = ?')
          .get(state.active_account_id);
        accessToken = account?.access_token;
      }
      return { orgId: state?.active_org_id, accessToken };
    } finally {
      db.close();
    }
  } catch {
    return {};
  }
}

function credentialKey(auth: Record<string, AuthEntry>, id: string): string | null {
  const entry = auth[id];
  if (!entry) return null;
  if (typeof entry.key === 'string' && entry.key.length > 0) return entry.key;
  if (typeof entry.access === 'string' && entry.access.length > 0) return entry.access;
  return null;
}

async function getJson(
  url: string,
  token: string,
  orgId: string | undefined,
  orgHeader: 'x-opencode-org-id' | 'x-org-id',
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    if (orgId) headers[orgHeader] = orgId;
    const response = await fetch(url, { headers, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text) as { message?: string; type?: string };
        if (parsed.message) message = parsed.message;
        else if (parsed.type) message = parsed.type;
      } catch {
        /* keep status text */
      }
      throw new UsageHttpError(response.status, message);
    }
    return text ? (JSON.parse(text) as unknown) : null;
  } finally {
    clearTimeout(timer);
  }
}

async function goUsage(auth: Record<string, AuthEntry>, account: AccountState): Promise<UsageResult> {
  const token = credentialKey(auth, 'opencode-go');
  if (!token) return unavailable('opencode-go', 'Not signed in to OpenCode Go');

  try {
    const payload = (await getJson(GO_USAGE_URL, token, account.orgId, 'x-opencode-org-id')) as {
      usage?: Record<string, { percent?: number; resetsAt?: string; status?: string }>;
    };
    const usage = payload?.usage;
    const windows = ['rolling', 'weekly', 'monthly'] as const;
    type WindowKey = (typeof windows)[number];
    interface WindowValue {
      percent: number;
      resetsAt?: string;
      status?: string;
    }
    const values: Array<{ key: WindowKey; value: WindowValue }> = [];
    for (const key of windows) {
      const value = usage?.[key];
      if (value && typeof value.percent === 'number') {
        values.push({
          key,
          value: { percent: value.percent, resetsAt: value.resetsAt, status: value.status },
        });
      }
    }
    if (values.length === 0) {
      return unavailable('opencode-go', 'OpenCode Go returned no usage windows');
    }
    const used = Math.max(...values.map((item) => item.value.percent));
    const binding = values.find((item) => item.value.percent === used);
    const detail = values
      .map((item) => `${item.key[0].toUpperCase()}${item.key.slice(1)} ${Math.round(item.value.percent)}%`)
      .join(' · ');
    return {
      provider: 'opencode-go',
      available: true,
      remainingPercent: clampPercent(100 - used),
      usedPercent: clampPercent(used),
      detail,
      resetsAt: binding?.value.resetsAt ?? null,
      updatedAt: Date.now(),
    };
  } catch (err) {
    if (err instanceof UsageHttpError) {
      if (err.status === 401 || err.status === 403) {
        return unavailable('opencode-go', err.message || 'OpenCode Go is not authorized');
      }
      return unavailable('opencode-go', `OpenCode Go usage failed: ${err.message}`);
    }
    return unavailable('opencode-go', 'Could not reach OpenCode Go usage');
  }
}

async function zenUsage(auth: Record<string, AuthEntry>, account: AccountState): Promise<UsageResult> {
  const primary = credentialKey(auth, 'opencode');
  const tokens = [primary, account.accessToken].filter(
    (value, index, list): value is string => Boolean(value) && list.indexOf(value) === index,
  );
  if (tokens.length === 0) return unavailable('opencode-zen', 'Not signed in to OpenCode Zen');

  let lastError: unknown;
  for (const token of tokens) {
    try {
      const payload = (await getJson(CONSOLE_BUDGETS_URL, token, account.orgId, 'x-org-id')) as unknown;
      const rows = Array.isArray(payload) ? payload : [];
      const budgets = rows
        .map((row) => row as Record<string, unknown>)
        .map((row) => ({
          limit: Number(row.limitDollars ?? row.limit ?? 0),
          spent: Number(row.spentDollars ?? row.spent ?? 0),
          resetsAt: typeof row.resetsAt === 'string' ? row.resetsAt : null,
        }))
        .filter((row) => Number.isFinite(row.limit) && row.limit > 0);
      if (budgets.length === 0) {
        return unavailable('opencode-zen', 'No monthly budget configured');
      }
      const binding = budgets.reduce((max, row) => (row.spent / row.limit > max.spent / max.limit ? row : max));
      const used = clampPercent((binding.spent / binding.limit) * 100);
      return {
        provider: 'opencode-zen',
        available: true,
        remainingPercent: clampPercent(100 - used),
        usedPercent: used,
        detail: `$${binding.spent.toFixed(2)} of $${binding.limit.toFixed(2)} monthly budget`,
        resetsAt: binding.resetsAt,
        updatedAt: Date.now(),
      };
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError instanceof UsageHttpError) {
    return unavailable('opencode-zen', lastError.message || 'OpenCode Zen is not authorized');
  }
  return unavailable('opencode-zen', 'Could not read OpenCode Zen usage');
}

export async function getUsage(provider: UsageProvider): Promise<UsageResult> {
  const cached = cache.get(provider);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.result;

  let result: UsageResult;
  if (provider === 'opencode') {
    result = unavailable('opencode', 'No quota API for the free tier');
  } else {
    const auth = await readAuth();
    const account = await readAccountState();
    result =
      provider === 'opencode-go' ? await goUsage(auth, account) : await zenUsage(auth, account);
  }

  cache.set(provider, { at: Date.now(), result });
  return result;
}
