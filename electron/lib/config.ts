/**
 * Pure config-file helpers extracted from `electron/main.ts`.
 *
 * Path resolution and read/write semantics are identical to the previous
 * inline implementation: missing files report `exists: false`, invalid JSON /
 * non-object roots report an error with `exists: true`, writes create parent
 * directories, back up any existing file to `<path>.bak-<epoch-ms>`, and always end
 * the written file with a trailing newline.
 */
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ConfigFileInfo, ConfigKind, ConfigWriteResult } from '../../src/shared/types';

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/** Result of reading a config file (the caller supplies the `kind`). */
export type ConfigFileData = Omit<ConfigFileInfo, 'kind'>;

/** `~/.config/opencode/oh-my-opencode-slim.json` for the given home dir. */
export function slimConfigPath(home: string): string {
  return path.join(home, '.config', 'opencode', 'oh-my-opencode-slim.json');
}

/**
 * Resolve the oh-my-opencode config path. A local
 * `<workspace>/.opencode/oh-my-opencode.json` wins over the home fallback.
 */
export function omoConfigPath(
  workspace: string,
  home: string,
  exists: (p: string) => boolean,
): string {
  const local = path.join(workspace, '.opencode', 'oh-my-opencode.json');
  if (exists(local)) return local;
  return path.join(home, '.config', 'opencode', 'oh-my-opencode.json');
}

/** Resolve a config path by kind. */
export function configPath(
  kind: ConfigKind,
  workspace: string,
  home: string,
  exists: (p: string) => boolean,
): string {
  if (kind === 'slim') return slimConfigPath(home);
  return omoConfigPath(workspace, home, exists);
}

/** Read a config file, mirroring the previous `readConfig` semantics. */
export async function readConfigFile(filePath: string): Promise<ConfigFileData> {
  try {
    if (!existsSync(filePath)) {
      return { path: filePath, exists: false, data: null };
    }
    const raw = await fs.readFile(filePath, 'utf8');
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { path: filePath, exists: true, data: parsed as Record<string, unknown> };
      }
      return { path: filePath, exists: true, data: null, error: 'Config root is not a JSON object' };
    } catch (err) {
      return { path: filePath, exists: true, data: null, error: `Invalid JSON: ${errorMessage(err)}` };
    }
  } catch (err) {
    return { path: filePath, exists: false, data: null, error: errorMessage(err) };
  }
}

/** Write a config file, mirroring the previous `writeConfig` semantics. */
export async function writeConfigFile(
  filePath: string,
  data: Record<string, unknown>,
): Promise<ConfigWriteResult> {
  try {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, path: filePath, error: 'Config data must be a JSON object' };
    }

    let serialized: string;
    try {
      serialized = JSON.stringify(data, null, 2);
    } catch (err) {
      return { ok: false, path: filePath, error: `Data is not JSON-serializable: ${errorMessage(err)}` };
    }
    if (typeof serialized !== 'string') {
      return { ok: false, path: filePath, error: 'Data is not JSON-serializable' };
    }

    await fs.mkdir(path.dirname(filePath), { recursive: true });

    let backup: string | undefined;
    if (existsSync(filePath)) {
      // `Date.now()` keeps the suffix free of `:` so it is valid on Windows.
      backup = `${filePath}.bak-${Date.now()}`;
      await fs.copyFile(filePath, backup);
    }

    await fs.writeFile(filePath, `${serialized}\n`, 'utf8');
    return backup ? { ok: true, path: filePath, backup } : { ok: true, path: filePath };
  } catch (err) {
    return { ok: false, path: filePath, error: errorMessage(err) };
  }
}
