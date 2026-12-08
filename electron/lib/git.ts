import { execFileSync } from 'node:child_process';
import type { GitBranches, GitBranchActionResult } from '../../src/shared/types';

/** Upper bound for any git invocation so a wedged repo never hangs the caller. */
const GIT_TIMEOUT_MS = 5000;

function git(directory: string, args: string[]): string | null {
  try {
    const out = execFileSync('git', ['-C', directory, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: GIT_TIMEOUT_MS,
    }).trim();
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

/** Best-effort human-readable message from a failed execFileSync call. */
function describeGitError(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { stderr?: unknown; stdout?: unknown; message?: unknown };
    if (typeof e.stderr === 'string' && e.stderr.trim()) return e.stderr.trim();
    if (typeof e.stdout === 'string' && e.stdout.trim()) return e.stdout.trim();
    if (typeof e.message === 'string' && e.message.trim()) return e.message.trim();
  }
  return 'git command failed';
}

/** Run a mutating git command, capturing stderr instead of throwing. */
function runGit(directory: string, args: string[]): { ok: true } | { ok: false; error: string } {
  try {
    execFileSync('git', ['-C', directory, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: GIT_TIMEOUT_MS,
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: describeGitError(error) };
  }
}

/**
 * Return null when a branch name is valid, otherwise an error message.
 * Rejects empty names and leading dashes before asking git, so option-like
 * input can never be interpreted as a flag.
 */
function validateBranchName(directory: string, name: string): string | null {
  if (typeof name !== 'string' || name.trim().length === 0) return 'Invalid branch name';
  if (name.startsWith('-')) return 'Invalid branch name';
  try {
    execFileSync('git', ['-C', directory, 'check-ref-format', '--branch', name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: GIT_TIMEOUT_MS,
    });
    return null;
  } catch (error) {
    return describeGitError(error) || 'Invalid branch name';
  }
}

/**
 * Name of the checked-out git branch for a workspace, or null when the
 * directory is not a git repository (or git is unavailable). A detached HEAD
 * reports `detached@<short-sha>` so the UI still shows useful context.
 */
export function readGitBranch(directory: string): string | null {
  const branch = git(directory, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branch) return null;
  if (branch !== 'HEAD') return branch;
  const sha = git(directory, ['rev-parse', '--short', 'HEAD']);
  return sha ? `detached@${sha}` : 'detached';
}

/**
 * Local branches for a workspace, sorted alphabetically, plus the currently
 * checked-out branch. Non-repo (or git-less) directories yield an empty list.
 */
export function listGitBranches(directory: string): GitBranches {
  const current = git(directory, ['symbolic-ref', '--short', 'HEAD']);
  const refs = git(directory, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  const branches = refs ? refs.split('\n').filter((line) => line.length > 0) : [];
  branches.sort((a, b) => a.localeCompare(b));
  return { current, branches };
}

/** Check out an existing local branch. Never throws for expected failures. */
export function checkoutGitBranch(directory: string, name: string): GitBranchActionResult {
  const invalid = validateBranchName(directory, name);
  if (invalid) return { ok: false, error: invalid };
  const result = runGit(directory, ['checkout', name]);
  if (!result.ok) return result;
  return { ok: true, branch: name };
}

/** Create a branch from HEAD and check it out. Never throws for expected failures. */
export function createGitBranch(directory: string, name: string): GitBranchActionResult {
  const invalid = validateBranchName(directory, name);
  if (invalid) return { ok: false, error: invalid };
  const result = runGit(directory, ['checkout', '-b', name]);
  if (!result.ok) return result;
  return { ok: true, branch: name };
}
