// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  configPath,
  omoConfigPath,
  readConfigFile,
  slimConfigPath,
  writeConfigFile,
} from '../../../electron/lib/config';

let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'office-config-test-'));
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

async function listBackups(filePath: string): Promise<string[]> {
  const entries = await fs.readdir(path.dirname(filePath));
  const base = path.basename(filePath);
  return entries.filter((name) => name.startsWith(`${base}.bak-`));
}

describe('path resolution', () => {
  it('builds the slim config path under the home directory', () => {
    expect(slimConfigPath('/home/tester')).toBe(
      path.join('/home/tester', '.config', 'opencode', 'oh-my-opencode-slim.json'),
    );
  });

  it('prefers the workspace-local omo config when it exists', () => {
    const workspace = path.join(tempDir, 'ws');
    const local = path.join(workspace, '.opencode', 'oh-my-opencode.json');
    const home = path.join(tempDir, 'home');
    const exists = (p: string): boolean => p === local;
    expect(omoConfigPath(workspace, home, exists)).toBe(local);
  });

  it('falls back to the home omo config when no local file exists', () => {
    const workspace = path.join(tempDir, 'ws');
    const home = path.join(tempDir, 'home');
    expect(omoConfigPath(workspace, home, () => false)).toBe(
      path.join(home, '.config', 'opencode', 'oh-my-opencode.json'),
    );
  });

  it('resolves config paths by kind', () => {
    const workspace = path.join(tempDir, 'ws');
    const home = path.join(tempDir, 'home');
    const exists = (): boolean => false;
    expect(configPath('slim', workspace, home, exists)).toBe(slimConfigPath(home));
    expect(configPath('omo', workspace, home, exists)).toBe(omoConfigPath(workspace, home, exists));
  });
});

describe('readConfigFile', () => {
  it('reports exists:false for a missing file', async () => {
    const filePath = path.join(tempDir, 'missing.json');
    const info = await readConfigFile(filePath);
    expect(info).toMatchObject({ path: filePath, exists: false, data: null });
    expect(info.error).toBeUndefined();
  });

  it('reports invalid JSON with an error', async () => {
    const filePath = path.join(tempDir, 'invalid.json');
    await fs.writeFile(filePath, '{ not valid json', 'utf8');
    const info = await readConfigFile(filePath);
    expect(info.exists).toBe(true);
    expect(info.data).toBeNull();
    expect(info.error).toMatch(/^Invalid JSON:/);
  });

  it('rejects a non-object root', async () => {
    const filePath = path.join(tempDir, 'array.json');
    await fs.writeFile(filePath, '[1,2,3]', 'utf8');
    const info = await readConfigFile(filePath);
    expect(info.exists).toBe(true);
    expect(info.data).toBeNull();
    expect(info.error).toBe('Config root is not a JSON object');
  });

  it('reads a valid object', async () => {
    const filePath = path.join(tempDir, 'valid.json');
    await fs.writeFile(filePath, '{"model":"x","nested":{"a":1}}', 'utf8');
    const info = await readConfigFile(filePath);
    expect(info).toEqual({
      path: filePath,
      exists: true,
      data: { model: 'x', nested: { a: 1 } },
    });
  });
});

describe('writeConfigFile', () => {
  it('creates parent directories and writes pretty JSON with a trailing newline', async () => {
    const filePath = path.join(tempDir, 'nested', 'deep', 'config.json');
    const data = { model: 'x', nested: { a: 1 } };
    const result = await writeConfigFile(filePath, data);

    expect(result).toEqual({ ok: true, path: filePath });
    const raw = await fs.readFile(filePath, 'utf8');
    expect(raw).toBe(`${JSON.stringify(data, null, 2)}\n`);
    expect(raw.endsWith('\n')).toBe(true);
  });

  it('backs up an existing file before overwriting', async () => {
    const filePath = path.join(tempDir, 'config.json');
    const original = '{"original":true}\n';
    await fs.writeFile(filePath, original, 'utf8');

    const result = await writeConfigFile(filePath, { updated: true });
    expect(result.ok).toBe(true);
    expect(result.backup).toBeDefined();
    expect(result.backup).toContain(`${filePath}.bak-`);

    const backupContent = await fs.readFile(result.backup as string, 'utf8');
    expect(backupContent).toBe(original);

    const raw = await fs.readFile(filePath, 'utf8');
    expect(raw).toBe(`${JSON.stringify({ updated: true }, null, 2)}\n`);
  });

  it('does not create a backup when the file is absent', async () => {
    const filePath = path.join(tempDir, 'fresh.json');
    const result = await writeConfigFile(filePath, { a: 1 });
    expect(result.ok).toBe(true);
    expect(result.backup).toBeUndefined();
    expect(await listBackups(filePath)).toEqual([]);
  });

  it('uses a Windows-safe backup filename suffix', async () => {
    const filePath = path.join(tempDir, 'config.json');
    await fs.writeFile(filePath, '{"original":true}\n', 'utf8');

    const result = await writeConfigFile(filePath, { updated: true });
    expect(result.ok).toBe(true);
    expect(result.backup).toContain(`${filePath}.bak-`);

    const backupName = path.basename(result.backup as string);
    expect(backupName).not.toContain(':');
    expect(backupName).toMatch(/\.bak-\d+$/);
  });

  it('rejects non-object data without throwing or writing', async () => {
    const filePath = path.join(tempDir, 'config.json');

    const arrayResult = await writeConfigFile(
      filePath,
      [] as unknown as Record<string, unknown>,
    );
    expect(arrayResult.ok).toBe(false);
    expect(arrayResult.error).toBe('Config data must be a JSON object');

    const nullResult = await writeConfigFile(
      filePath,
      null as unknown as Record<string, unknown>,
    );
    expect(nullResult.ok).toBe(false);
    expect(nullResult.error).toBe('Config data must be a JSON object');

    await expect(fs.access(filePath)).rejects.toBeDefined();
  });

  it('rejects cyclic data without throwing', async () => {
    const filePath = path.join(tempDir, 'cycle.json');
    const data: Record<string, unknown> = {};
    data.self = data;

    const result = await writeConfigFile(filePath, data);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/not JSON-serializable/);
    await expect(fs.access(filePath)).rejects.toBeDefined();
  });
});
