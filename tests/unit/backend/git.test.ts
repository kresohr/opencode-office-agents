// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  checkoutGitBranch,
  createGitBranch,
  listGitBranches,
  readGitBranch,
} from '../../../electron/lib/git';

let tempDir: string;
let repoDir: string;
let nonRepoDir: string;

function git(directory: string, args: string[]): string {
  return execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8' }).trim();
}

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'office-git-test-'));
  repoDir = path.join(tempDir, 'repo');
  nonRepoDir = path.join(tempDir, 'plain');
  await fs.mkdir(repoDir);
  await fs.mkdir(nonRepoDir);

  git(repoDir, ['init', '-b', 'main']);
  git(repoDir, ['config', 'user.email', 'test@example.com']);
  git(repoDir, ['config', 'user.name', 'Test User']);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# test\n');
  git(repoDir, ['add', '.']);
  git(repoDir, ['commit', '-m', 'initial commit']);
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe('non-repo directories', () => {
  it('returns null from readGitBranch', () => {
    expect(readGitBranch(nonRepoDir)).toBeNull();
  });

  it('returns an empty branch snapshot from listGitBranches', () => {
    expect(listGitBranches(nonRepoDir)).toEqual({ current: null, branches: [] });
  });

  it('fails safely for checkout and create', () => {
    expect(checkoutGitBranch(nonRepoDir, 'main')).toEqual(expect.objectContaining({ ok: false }));
    expect(createGitBranch(nonRepoDir, 'feature')).toEqual(expect.objectContaining({ ok: false }));
  });
});

describe('listGitBranches', () => {
  it('includes main and reports it as current', () => {
    const result = listGitBranches(repoDir);
    expect(result.branches).toContain('main');
    expect(result.current).toBe('main');
  });

  it('sorts branches alphabetically', () => {
    git(repoDir, ['branch', 'zeta']);
    git(repoDir, ['branch', 'alpha']);
    const { branches } = listGitBranches(repoDir);
    expect(branches).toEqual([...branches].sort((a, b) => a.localeCompare(b)));
    expect(branches.indexOf('alpha')).toBeLessThan(branches.indexOf('zeta'));
  });
});

describe('createGitBranch', () => {
  it('creates and checks out a new branch', () => {
    const result = createGitBranch(repoDir, 'feature/login');
    expect(result).toEqual({ ok: true, branch: 'feature/login' });
    expect(readGitBranch(repoDir)).toBe('feature/login');
    expect(listGitBranches(repoDir).branches).toContain('feature/login');
  });

  it('surfaces an error for an existing branch', () => {
    const result = createGitBranch(repoDir, 'main');
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(readGitBranch(repoDir)).toBe('main');
  });
});

describe('checkoutGitBranch', () => {
  it('switches back to an existing branch', () => {
    createGitBranch(repoDir, 'feature/a');
    expect(readGitBranch(repoDir)).toBe('feature/a');

    const result = checkoutGitBranch(repoDir, 'main');
    expect(result).toEqual({ ok: true, branch: 'main' });
    expect(readGitBranch(repoDir)).toBe('main');
  });

  it('fails for an unknown branch and leaves the repo intact', () => {
    const result = checkoutGitBranch(repoDir, 'does-not-exist');
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(readGitBranch(repoDir)).toBe('main');
  });
});

describe('branch name validation', () => {
  it('rejects names with spaces without touching the repo', () => {
    const checkout = checkoutGitBranch(repoDir, 'bad branch');
    expect(checkout.ok).toBe(false);
    expect(checkout.error).toBeTruthy();

    const create = createGitBranch(repoDir, 'bad branch');
    expect(create.ok).toBe(false);
    expect(create.error).toBeTruthy();

    expect(readGitBranch(repoDir)).toBe('main');
  });

  it('rejects leading dashes without touching the repo', () => {
    const result = checkoutGitBranch(repoDir, '-x');
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();

    const created = createGitBranch(repoDir, '-x');
    expect(created.ok).toBe(false);
    expect(created.error).toBeTruthy();

    expect(readGitBranch(repoDir)).toBe('main');
  });
});
