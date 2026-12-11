// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  applyShellPath,
  mergePathEntries,
  readLoginShellPath,
} from '../../../electron/lib/shell-path';

const tempDirs: string[] = [];
const D = path.delimiter;

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('mergePathEntries', () => {
  it('dedupes, trims and drops empty entries while preserving first-seen order', () => {
    const value = [`/a${D}/b`, `/b${D}/c`, null, '', '   ', `  /a  `];
    expect(mergePathEntries(value, 'linux')).toBe(['/a', '/b', '/c'].join(D));
  });

  it('dedupes case-insensitively on win32', () => {
    const value = [`/Tools/Bin${D}/tools/bin${D}/Other`];
    expect(mergePathEntries(value, 'win32')).toBe(['/Tools/Bin', '/Other'].join(D));
  });
});

describe('applyShellPath', () => {
  it('puts the login-shell PATH first and keeps only existing fallback dirs', async () => {
    const existingDir = await makeTempDir('shell-path-existing-');
    const missingDir = path.join(existingDir, 'does-not-exist');
    const loginPath = path.join(existingDir, 'login-bin');
    const existingPath = path.join(existingDir, 'existing-bin');
    const env: NodeJS.ProcessEnv = { PATH: existingPath };

    const result = applyShellPath({
      env,
      platform: 'linux',
      home: existingDir,
      loginShellPath: loginPath,
      fallbackDirs: [existingDir, missingDir],
    });

    expect(result).toBe([loginPath, existingPath, existingDir].join(D));
    expect(env.PATH).toBe(result);
    expect(result).not.toContain(missingDir);
  });

  it('preserves the existing PATH when login-shell resolution yields null', async () => {
    const home = await makeTempDir('shell-path-null-');
    const existingPath = ['/usr/bin', '/bin'].join(D);
    const env: NodeJS.ProcessEnv = { PATH: existingPath };

    const result = applyShellPath({
      env,
      platform: 'darwin',
      home,
      loginShellPath: null,
      fallbackDirs: [],
    });

    expect(result).toBe(existingPath);
    expect(env.PATH).toBe(existingPath);
  });
});

describe('readLoginShellPath', () => {
  it.skipIf(process.platform === 'win32')('extracts the marker-wrapped PATH and ignores noise', async () => {
    const dir = await makeTempDir('shell-path-probe-');
    const shell = path.join(dir, 'fake-shell.sh');
    const fakePath = ['/fake/bin', '/another/bin'].join(D);
    const content = [
      '#!/bin/sh',
      'echo "rc banner noise"',
      `printf '%s\\n' "__OFFICE_PATH_START__${fakePath}__OFFICE_PATH_END__"`,
      'echo "trailing prompt noise"',
      '',
    ].join('\n');
    await fs.writeFile(shell, content, 'utf8');
    await fs.chmod(shell, 0o755);

    expect(readLoginShellPath({ shell, env: process.env, platform: 'linux' })).toBe(fakePath);
  });
});
