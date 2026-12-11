import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Upper bound for a login-shell probe so a wedged rc file never hangs startup. */
const PROBE_TIMEOUT_MS = 5000;

// Unique sentinels keep rc-file banners/prompts from corrupting the captured PATH.
const MARKER_START = '__OFFICE_PATH_START__';
const MARKER_END = '__OFFICE_PATH_END__';

export interface ShellPathOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
  /** Shell binary to probe; defaults to process.env.SHELL, then /bin/zsh on darwin, /bin/bash elsewhere. */
  shell?: string;
  /** Inject a PATH directly instead of probing a shell (used by tests). */
  loginShellPath?: string | null;
  /** Extra dirs appended when they exist; defaults to defaultToolDirs(). */
  fallbackDirs?: string[];
}

/**
 * Well-known install locations that launchd's minimal PATH misses (Homebrew,
 * nvm/OpenCode, pnpm, etc.). Windows relies on PATHEXT/PATH and needs none.
 */
export function defaultToolDirs(home: string, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') return [];
  const dirs = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
    path.join(home, '.opencode', 'bin'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.local', 'share', 'pnpm'),
  ];
  return Array.from(new Set(dirs));
}

/**
 * Split, trim, drop empties and dedupe PATH entries while preserving the
 * first-seen order. Windows comparisons are case-insensitive.
 */
export function mergePathEntries(
  values: Array<string | null | undefined>,
  platform: NodeJS.Platform = process.platform,
): string {
  const caseInsensitive = platform === 'win32';
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const value of values) {
    if (!value) continue;
    for (const raw of value.split(path.delimiter)) {
      const entry = raw.trim();
      if (!entry) continue;
      const key = caseInsensitive ? entry.toLowerCase() : entry;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(entry);
    }
  }
  return entries.join(path.delimiter);
}

/** Pull the PATH value out of the sentinel-wrapped probe output. */
function extractMarkedPath(output: string): string | null {
  const start = output.indexOf(MARKER_START);
  const end = output.indexOf(MARKER_END);
  if (start === -1 || end === -1 || end < start) return null;
  const value = output.slice(start + MARKER_START.length, end).trim();
  return value.length > 0 ? value : null;
}

/**
 * Read PATH from the user's login shell so Finder/Dock launches (which inherit
 * launchd's minimal PATH) see Homebrew/nvm/OpenCode installs. Never throws.
 */
export function readLoginShellPath(
  options: Pick<ShellPathOptions, 'env' | 'platform' | 'shell'> = {},
): string | null {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  if (platform === 'win32') return null;

  const shell =
    options.shell ?? env.SHELL ?? (platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  const script = `printf '%s' "${MARKER_START}\${PATH}${MARKER_END}"`;

  // `-ilc` sources .zshrc/.zprofile where nvm and Homebrew hooks usually live;
  // fall back to a plain login shell for setups that dislike interactive mode.
  for (const flags of [['-ilc'], ['-lc']]) {
    try {
      const stdout = execFileSync(shell, [...flags, script], {
        encoding: 'utf8',
        timeout: PROBE_TIMEOUT_MS,
        env,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
      const parsed = extractMarkedPath(String(stdout));
      if (parsed) return parsed;
    } catch {
      // Try the next flag combination; a broken/missing shell is not fatal.
    }
  }
  return null;
}

/**
 * Merge the login-shell PATH, the current PATH and existing fallback dirs into
 * `env.PATH` so every later probe/spawn inherits a usable PATH. Never clears it.
 */
export function applyShellPath(options: ShellPathOptions = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? os.homedir();

  const shellPath =
    'loginShellPath' in options
      ? options.loginShellPath ?? null
      : readLoginShellPath({ env, platform, shell: options.shell });

  const existingPath = env.PATH ?? env.Path ?? '';
  const fallbackDirs = (options.fallbackDirs ?? defaultToolDirs(home, platform)).filter((dir) => {
    try {
      return existsSync(dir);
    } catch {
      return false;
    }
  });

  const merged = mergePathEntries([shellPath, existingPath, ...fallbackDirs], platform);
  const result = merged.length > 0 ? merged : existingPath;

  env.PATH = result;
  if (platform === 'win32') env.Path = result;
  return result;
}
