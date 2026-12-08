import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OrchestrationPluginStatus, OrchestrationStatusReport, PrerequisiteItem } from '../../src/shared/types';

/** Upper bound for any external command probe. */
const PROBE_TIMEOUT_MS = 5000;

const NPM_URL = 'https://docs.npmjs.com/downloading-and-installing-node-js-and-npm';
const NPM_LABEL = 'Install Node.js & npm';
const OPENCODE_URL = 'https://opencode.ai/docs/';
const OPENCODE_LABEL = 'Install OpenCode';
const SLIM_URL = 'https://github.com/alvinunreal/oh-my-opencode-slim#readme';
const SLIM_LABEL = 'Install oh-my-opencode-slim';
const OMO_URL = 'https://github.com/code-yeongyu/oh-my-openagent#readme';

export interface DetectPrerequisitesOptions {
  home: string;
  workspace?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

interface ProbeResult {
  installed: boolean;
  version?: string;
  detail?: string;
}

function probe(command: string, args: string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Promise<ProbeResult> {
  // On Windows, npm/opencode are usually .cmd shims; invoking them directly
  // raises EINVAL, so let cmd.exe resolve the command through PATHEXT.
  const useShell = platform === 'win32';
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { encoding: 'utf8', timeout: PROBE_TIMEOUT_MS, env, windowsHide: true, shell: useShell },
      (error, stdout) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException).code;
          const detail =
            code === 'ENOENT' ? 'Not found on PATH' : code === 'ETIMEDOUT' ? 'Timed out' : 'Command failed';
          resolve({ installed: false, detail });
          return;
        }
        const version = String(stdout).trim();
        resolve(version ? { installed: true, version } : { installed: true });
      },
    );
  });
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

/** Remove JSON/JSONC comments so a plugin mention in a comment is ignored. */
function stripJsonComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

async function fileContains(filePath: string, needle: string): Promise<boolean> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return stripJsonComments(raw).includes(needle);
  } catch {
    return false;
  }
}

/** Find a cache package directory named exactly `packageName` or `packageName@version`. */
async function findCachePackage(root: string, packageName: string): Promise<string | null> {
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === packageName || entry.name.startsWith(`${packageName}@`)) {
        return path.join(root, entry.name);
      }
    }
  } catch {
    /* missing cache root */
  }
  return null;
}

async function readPackageVersion(directory: string): Promise<string | undefined> {
  try {
    const raw = await fs.readFile(path.join(directory, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' && parsed.version.length > 0 ? parsed.version : undefined;
  } catch {
    return undefined;
  }
}

function displayPath(target: string, home: string): string {
  if (target === home) return '~';
  if (home && target.startsWith(`${home}${path.sep}`)) return `~${target.slice(home.length)}`;
  return target;
}

interface PluginDetection {
  installed: boolean;
  version?: string;
  detail?: string;
}

interface PluginSpec {
  slug: 'oh-my-opencode-slim' | 'oh-my-opencode';
  moduleName: string;
  installUrl: string;
  /** Dedicated config files that imply the plugin is configured. */
  dedicatedConfigs: (home: string, workspace?: string) => string[];
}

const SLIM_SPEC: PluginSpec = {
  slug: 'oh-my-opencode-slim',
  moduleName: 'oh-my-opencode-slim',
  installUrl: SLIM_URL,
  dedicatedConfigs: (home) => [path.join(home, '.config', 'opencode', 'oh-my-opencode-slim.json')],
};

const OMO_SPEC: PluginSpec = {
  slug: 'oh-my-opencode',
  moduleName: 'oh-my-opencode',
  installUrl: OMO_URL,
  dedicatedConfigs: (home, workspace) => [
    path.join(home, '.config', 'opencode', 'oh-my-opencode.json'),
    ...(workspace ? [path.join(workspace, '.opencode', 'oh-my-opencode.json')] : []),
  ],
};

async function detectPlugin(
  spec: PluginSpec,
  home: string,
  workspace: string | undefined,
  platform: NodeJS.Platform,
): Promise<PluginDetection> {
  const signals: string[] = [];
  const configDir = path.join(home, '.config', 'opencode');

  for (const file of spec.dedicatedConfigs(home, workspace)) {
    if (await fileExists(file)) signals.push(`Configured in ${displayPath(file, home)}`);
  }

  const configFiles = [
    path.join(configDir, 'opencode.json'),
    path.join(configDir, 'opencode.jsonc'),
  ];
  if (workspace) {
    configFiles.push(
      path.join(workspace, 'opencode.json'),
      path.join(workspace, 'opencode.jsonc'),
      path.join(workspace, '.opencode', 'opencode.json'),
      path.join(workspace, '.opencode', 'opencode.jsonc'),
    );
  }
  // Match the exact quoted module name so `oh-my-opencode` never matches
  // `oh-my-opencode-slim`.
  const quoted = `"${spec.moduleName}"`;
  for (const file of configFiles) {
    if (await fileContains(file, quoted)) signals.push(`Configured in ${displayPath(file, home)}`);
  }

  let version: string | undefined;
  const cacheRoots = [path.join(home, '.cache', 'opencode', 'packages')];
  if (platform === 'darwin') {
    cacheRoots.push(path.join(home, 'Library', 'Caches', 'opencode', 'packages'));
  }
  for (const root of cacheRoots) {
    const cacheDir = await findCachePackage(root, spec.slug);
    if (cacheDir) {
      signals.push(`Installed in ${displayPath(cacheDir, home)}`);
      version = version ?? (await readPackageVersion(cacheDir));
    }
  }

  if (signals.length === 0) return { installed: false, detail: 'Not configured' };
  return { installed: true, ...(version ? { version } : {}), detail: signals[0] };
}

function buildItem(
  id: PrerequisiteItem['id'],
  label: string,
  required: boolean,
  result: ProbeResult,
  installUrl: string,
  installLabel: string,
): PrerequisiteItem {
  return {
    id,
    label,
    required,
    installed: result.installed,
    ...(result.version ? { version: result.version } : {}),
    ...(result.detail ? { detail: result.detail } : {}),
    installUrl,
    installLabel,
  };
}

/**
 * Detect npm, OpenCode and the optional oh-my-opencode-slim plugin.
 * Never throws: command probes are bounded and filesystem checks are guarded.
 */
export async function detectPrerequisites(options: DetectPrerequisitesOptions): Promise<PrerequisiteItem[]> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;

  const [npm, opencode, slim] = await Promise.all([
    probe('npm', ['--version'], env, platform),
    probe('opencode', ['--version'], env, platform),
    detectPlugin(SLIM_SPEC, options.home, options.workspace, platform),
  ]);

  return [
    buildItem('npm', 'npm', true, npm, NPM_URL, NPM_LABEL),
    buildItem('opencode', 'OpenCode', true, opencode, OPENCODE_URL, OPENCODE_LABEL),
    buildItem('oh-my-opencode-slim', 'oh-my-opencode-slim', false, slim, SLIM_URL, SLIM_LABEL),
  ];
}

function buildPlugin(
  spec: PluginSpec,
  label: string,
  detection: PluginDetection,
): OrchestrationPluginStatus {
  return {
    id: spec.slug,
    label,
    installed: detection.installed,
    ...(detection.version ? { version: detection.version } : {}),
    ...(detection.detail ? { detail: detection.detail } : {}),
    installUrl: spec.installUrl,
  };
}

/**
 * Detect both orchestration plugins shown in the Sub-agents settings dialog.
 * Never throws: filesystem checks are guarded.
 */
export async function detectOrchestrationStatus(options: {
  home: string;
  workspace?: string;
  platform?: NodeJS.Platform;
}): Promise<OrchestrationStatusReport> {
  const platform = options.platform ?? process.platform;
  const [slim, omo] = await Promise.all([
    detectPlugin(SLIM_SPEC, options.home, options.workspace, platform),
    detectPlugin(OMO_SPEC, options.home, options.workspace, platform),
  ]);
  return {
    checkedAt: Date.now(),
    plugins: [
      buildPlugin(SLIM_SPEC, 'oh-my-opencode-slim', slim),
      buildPlugin(OMO_SPEC, 'oh-my-opencode', omo),
    ],
  };
}
