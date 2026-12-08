// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { detectOrchestrationStatus, detectPrerequisites } from '../../../electron/lib/prerequisites';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function writeFakeCommand(binDir: string, command: string, output: string): Promise<void> {
  const name = process.platform === 'win32' ? `${command}.cmd` : command;
  const content =
    process.platform === 'win32' ? `@echo ${output}\r\n` : `#!/bin/sh\necho "${output}"\n`;
  const file = path.join(binDir, name);
  await fs.writeFile(file, content, 'utf8');
  await fs.chmod(file, 0o755);
}

function envWithPath(binDir: string): NodeJS.ProcessEnv {
  const delimiter = path.delimiter;
  return {
    ...process.env,
    PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}`,
  };
}

function envWithEmptyPath(emptyDir: string): NodeJS.ProcessEnv {
  return { ...process.env, PATH: emptyDir };
}

describe('detectPrerequisites', () => {
  it('reports installed npm and OpenCode versions in contract order', async () => {
    const home = await makeTempDir('office-prereq-home-');
    const binDir = await makeTempDir('office-prereq-bin-');
    await writeFakeCommand(binDir, 'npm', '10.8.2');
    await writeFakeCommand(binDir, 'opencode', '1.18.27');

    const items = await detectPrerequisites({ home, env: envWithPath(binDir) });

    expect(items.map((item) => item.id)).toEqual(['npm', 'opencode', 'oh-my-opencode-slim']);
    expect(items[0]).toMatchObject({
      id: 'npm',
      label: 'npm',
      required: true,
      installed: true,
      version: '10.8.2',
      installUrl: 'https://docs.npmjs.com/downloading-and-installing-node-js-and-npm',
      installLabel: 'Install Node.js & npm',
    });
    expect(items[1]).toMatchObject({
      id: 'opencode',
      label: 'OpenCode',
      required: true,
      installed: true,
      version: '1.18.27',
      installUrl: 'https://opencode.ai/docs/',
      installLabel: 'Install OpenCode',
    });
    expect(items[2]).toMatchObject({
      id: 'oh-my-opencode-slim',
      label: 'oh-my-opencode-slim',
      required: false,
      installed: false,
      detail: 'Not configured',
      installUrl: 'https://github.com/alvinunreal/oh-my-opencode-slim#readme',
      installLabel: 'Install oh-my-opencode-slim',
    });
  });

  it('reports missing commands with a detail and keeps required flags', async () => {
    const home = await makeTempDir('office-prereq-home-');
    const emptyDir = await makeTempDir('office-prereq-empty-');

    const items = await detectPrerequisites({ home, env: envWithEmptyPath(emptyDir) });

    const npm = items.find((item) => item.id === 'npm');
    const opencode = items.find((item) => item.id === 'opencode');
    expect(npm).toMatchObject({ installed: false, required: true });
    expect(npm?.detail).toBeTruthy();
    expect(npm?.version).toBeUndefined();
    expect(opencode).toMatchObject({ installed: false, required: true });
    expect(opencode?.detail).toBeTruthy();
    expect(items.find((item) => item.id === 'oh-my-opencode-slim')?.installed).toBe(false);
  });

  it('detects the plugin from its dedicated slim config file', async () => {
    const home = await makeTempDir('office-prereq-home-');
    const emptyDir = await makeTempDir('office-prereq-empty-');
    const configDir = path.join(home, '.config', 'opencode');
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(path.join(configDir, 'oh-my-opencode-slim.json'), '{"agents":{}}\n', 'utf8');

    const items = await detectPrerequisites({ home, env: envWithEmptyPath(emptyDir) });
    const slim = items.find((item) => item.id === 'oh-my-opencode-slim');

    expect(slim).toMatchObject({ installed: true, required: false });
    expect(slim?.detail).toContain('oh-my-opencode-slim.json');
  });

  it('detects the plugin in a JSONC global config despite comments', async () => {
    const home = await makeTempDir('office-prereq-home-');
    const emptyDir = await makeTempDir('office-prereq-empty-');
    const configDir = path.join(home, '.config', 'opencode');
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(
      path.join(configDir, 'opencode.jsonc'),
      [
        '{',
        '  // oh-my-opencode-slim appears in this comment only, ignore it',
        '  "plugin": ["oh-my-opencode-slim"],',
        '}',
      ].join('\n'),
      'utf8',
    );

    const items = await detectPrerequisites({ home, env: envWithEmptyPath(emptyDir) });
    const slim = items.find((item) => item.id === 'oh-my-opencode-slim');

    expect(slim?.installed).toBe(true);
    expect(slim?.detail).toContain('opencode.jsonc');
  });

  it('does not treat a commented-out plugin entry as installed', async () => {
    const home = await makeTempDir('office-prereq-home-');
    const emptyDir = await makeTempDir('office-prereq-empty-');
    const configDir = path.join(home, '.config', 'opencode');
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(
      path.join(configDir, 'opencode.jsonc'),
      '{\n  // "plugin": ["oh-my-opencode-slim"],\n  "plugin": []\n}\n',
      'utf8',
    );

    const items = await detectPrerequisites({ home, env: envWithEmptyPath(emptyDir) });
    expect(items.find((item) => item.id === 'oh-my-opencode-slim')?.installed).toBe(false);
  });

  it('detects the plugin from the workspace config', async () => {
    const home = await makeTempDir('office-prereq-home-');
    const emptyDir = await makeTempDir('office-prereq-empty-');
    const workspace = await makeTempDir('office-prereq-ws-');
    await fs.mkdir(path.join(workspace, '.opencode'), { recursive: true });
    await fs.writeFile(
      path.join(workspace, '.opencode', 'opencode.json'),
      '{"plugin":["oh-my-opencode-slim"]}\n',
      'utf8',
    );

    const items = await detectPrerequisites({ home, workspace, env: envWithEmptyPath(emptyDir) });
    const slim = items.find((item) => item.id === 'oh-my-opencode-slim');

    expect(slim?.installed).toBe(true);
    expect(slim?.detail).toContain('.opencode');
  });

  it('reads a version from a cached package when present', async () => {
    const home = await makeTempDir('office-prereq-home-');
    const emptyDir = await makeTempDir('office-prereq-empty-');
    const cacheDir = path.join(home, '.cache', 'opencode', 'packages', 'oh-my-opencode-slim@1.2.3');
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(path.join(cacheDir, 'package.json'), '{"version":"1.2.3"}\n', 'utf8');

    const items = await detectPrerequisites({ home, env: envWithEmptyPath(emptyDir) });
    const slim = items.find((item) => item.id === 'oh-my-opencode-slim');

    expect(slim?.installed).toBe(true);
    expect(slim?.version).toBe('1.2.3');
    expect(slim?.detail).toContain('oh-my-opencode-slim');
  });
});

describe('detectOrchestrationStatus', () => {
  it('detects slim from its dedicated config and reports both plugins in order', async () => {
    const home = await makeTempDir('office-orch-home-');
    const configDir = path.join(home, '.config', 'opencode');
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(path.join(configDir, 'oh-my-opencode-slim.json'), '{"agents":{}}\n', 'utf8');

    const report = await detectOrchestrationStatus({ home });

    expect(report.plugins.map((plugin) => plugin.id)).toEqual(['oh-my-opencode-slim', 'oh-my-opencode']);
    expect(report.plugins[0]).toMatchObject({
      id: 'oh-my-opencode-slim',
      label: 'oh-my-opencode-slim',
      installed: true,
      installUrl: 'https://github.com/alvinunreal/oh-my-opencode-slim#readme',
    });
    expect(report.plugins[0].detail).toContain('oh-my-opencode-slim.json');
    expect(report.plugins[1]).toMatchObject({ id: 'oh-my-opencode', installed: false, detail: 'Not configured' });
  });

  it('detects slim from a JSONC plugin entry', async () => {
    const home = await makeTempDir('office-orch-home-');
    const configDir = path.join(home, '.config', 'opencode');
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(
      path.join(configDir, 'opencode.jsonc'),
      '{\n  // "plugin": ["oh-my-opencode"]\n  "plugin": ["oh-my-opencode-slim"]\n}\n',
      'utf8',
    );

    const report = await detectOrchestrationStatus({ home });
    const slim = report.plugins.find((plugin) => plugin.id === 'oh-my-opencode-slim');
    const omo = report.plugins.find((plugin) => plugin.id === 'oh-my-opencode');

    expect(slim?.installed).toBe(true);
    expect(slim?.detail).toContain('opencode.jsonc');
    expect(omo?.installed).toBe(false);
  });

  it('detects omo from the dedicated global config file', async () => {
    const home = await makeTempDir('office-orch-home-');
    const configDir = path.join(home, '.config', 'opencode');
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(path.join(configDir, 'oh-my-opencode.json'), '{"agents":{}}\n', 'utf8');

    const report = await detectOrchestrationStatus({ home });
    const omo = report.plugins.find((plugin) => plugin.id === 'oh-my-opencode');

    expect(omo?.installed).toBe(true);
    expect(omo?.detail).toContain('oh-my-opencode.json');
    expect(report.plugins.find((plugin) => plugin.id === 'oh-my-opencode-slim')?.installed).toBe(false);
  });

  it('detects omo from a workspace .opencode config file', async () => {
    const home = await makeTempDir('office-orch-home-');
    const workspace = await makeTempDir('office-orch-ws-');
    await fs.mkdir(path.join(workspace, '.opencode'), { recursive: true });
    await fs.writeFile(
      path.join(workspace, '.opencode', 'oh-my-opencode.json'),
      '{"agents":{}}\n',
      'utf8',
    );

    const report = await detectOrchestrationStatus({ home, workspace });
    const omo = report.plugins.find((plugin) => plugin.id === 'oh-my-opencode');

    expect(omo?.installed).toBe(true);
    expect(omo?.detail).toContain('.opencode');
  });

  it('does not report omo installed when only slim is configured', async () => {
    const home = await makeTempDir('office-orch-home-');
    const configDir = path.join(home, '.config', 'opencode');
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(
      path.join(configDir, 'opencode.json'),
      '{"plugin":["oh-my-opencode-slim"]}\n',
      'utf8',
    );
    // A cache entry for slim must not satisfy the exact omo package name either.
    const cacheDir = path.join(home, '.cache', 'opencode', 'packages', 'oh-my-opencode-slim@1.2.3');
    await fs.mkdir(cacheDir, { recursive: true });

    const report = await detectOrchestrationStatus({ home });
    expect(report.plugins.find((plugin) => plugin.id === 'oh-my-opencode-slim')?.installed).toBe(true);
    expect(report.plugins.find((plugin) => plugin.id === 'oh-my-opencode')?.installed).toBe(false);
  });

  it('reports both missing with official install URLs', async () => {
    const home = await makeTempDir('office-orch-home-');

    const report = await detectOrchestrationStatus({ home });
    const slim = report.plugins.find((plugin) => plugin.id === 'oh-my-opencode-slim');
    const omo = report.plugins.find((plugin) => plugin.id === 'oh-my-opencode');

    expect(report.checkedAt).toBeTypeOf('number');
    expect(slim).toMatchObject({
      installed: false,
      detail: 'Not configured',
      installUrl: 'https://github.com/alvinunreal/oh-my-opencode-slim#readme',
    });
    expect(omo).toMatchObject({
      installed: false,
      detail: 'Not configured',
      installUrl: 'https://github.com/code-yeongyu/oh-my-openagent#readme',
    });
  });

  it('reads versions from exact-name cache package directories', async () => {
    const home = await makeTempDir('office-orch-home-');
    const omoCache = path.join(home, '.cache', 'opencode', 'packages', 'oh-my-opencode@2.0.0');
    const slimCache = path.join(home, '.cache', 'opencode', 'packages', 'oh-my-opencode-slim');
    await fs.mkdir(omoCache, { recursive: true });
    await fs.mkdir(slimCache, { recursive: true });
    await fs.writeFile(path.join(omoCache, 'package.json'), '{"version":"2.0.0"}\n', 'utf8');
    await fs.writeFile(path.join(slimCache, 'package.json'), '{"version":"1.2.3"}\n', 'utf8');

    const report = await detectOrchestrationStatus({ home });

    expect(report.plugins.find((plugin) => plugin.id === 'oh-my-opencode')?.version).toBe('2.0.0');
    expect(report.plugins.find((plugin) => plugin.id === 'oh-my-opencode-slim')?.version).toBe('1.2.3');
  });
});
