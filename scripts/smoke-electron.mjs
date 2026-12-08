#!/usr/bin/env node
/**
 * End-to-end smoke test for the Electron app.
 *
 * Verifies, without touching the renderer internals:
 *  1. dist/ and dist-electron/ exist (run `npm run build:web` first).
 *  2. `electron .` boots and stays alive.
 *  3. The managed `opencode serve` child is spawned by the Electron main process.
 *  4. The spawned server answers GET /global/health (with Basic auth from env).
 *  5. Quitting Electron reaps the server child.
 *
 * Usage: npm run smoke
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const electronBin = path.join(root, 'node_modules', '.bin', 'electron');
const results = [];
const log = [];
let failed = false;

const ok = (name, detail = '') => { results.push(`PASS  ${name}${detail ? ' — ' + detail : ''}`); };
const bad = (name, detail = '') => { failed = true; results.push(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); };

function psList() {
  const out = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' });
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^(\d+)\s+(\d+)\s+(.*)$/);
      return m ? { pid: Number(m[1]), ppid: Number(m[2]), command: m[3] } : null;
    })
    .filter(Boolean);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('dist/index.html missing — run `npm run build:web` first.');
  process.exit(2);
}
if (!fs.existsSync(path.join(root, 'dist-electron'))) {
  console.error('dist-electron/ missing — run `npm run build:web` first.');
  process.exit(2);
}

const smokePassword =
  process.env.OPENCODE_SERVER_PASSWORD || 'office-smoke-secret';

const serversBefore = new Set(
  psList().filter((p) => /opencode\s+serve/.test(p.command)).map((p) => p.pid),
);

const child = spawn(electronBin, ['.'], {
  cwd: root,
  env: {
    ...process.env,
    OFFICE_KEEP_SERVERS: '0',
    OFFICE_WORKSPACE: root,
    OPENCODE_SERVER_PASSWORD: smokePassword,
    ELECTRON_ENABLE_LOGGING: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const onData = (buf) => {
  const text = String(buf);
  log.push(text);
  if (log.length > 400) log.shift();
};
child.stdout.on('data', onData);
child.stderr.on('data', onData);
child.on('exit', (code, signal) => {
  if (code !== 0 && signal !== 'SIGTERM' && signal !== 'SIGKILL') {
    bad('electron exited early', `code=${code} signal=${signal}`);
  }
});

const deadline = Date.now() + 25_000;
let serverPid = null;
let serverPort = null;
while (Date.now() < deadline) {
  await sleep(500);
  if (child.exitCode !== null) break;
  // NOTE: node_modules/.bin/electron is a launcher, so the Electron main
  // process is a grandchild and not necessarily the direct parent of the
  // spawned server. Detect by process-table diff instead of ppid.
  const fresh = psList().filter(
    (p) => /opencode\s+serve/.test(p.command) && !serversBefore.has(p.pid),
  );
  if (fresh.length) {
    serverPid = fresh[0].pid;
    const m = fresh[0].command.match(/--port\s+(\d+)/);
    if (m) serverPort = Number(m[1]);
    break;
  }
}

if (child.exitCode === null) ok('electron process alive after boot');
else bad('electron process alive after boot', `exit=${child.exitCode}`);

if (serverPid) ok('managed opencode serve spawned', `pid=${serverPid} port=${serverPort}`);
else bad('managed opencode serve spawned', 'no child process detected');

if (serverPort) {
  const user = process.env.OPENCODE_SERVER_USERNAME || 'opencode';
  const pass = smokePassword;
  const headers = pass ? { Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') } : {};
  let healthBody = null;
  let healthStatus = 0;
  let healthErr = null;
  const healthDeadline = Date.now() + 15_000;
  while (Date.now() < healthDeadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${serverPort}/global/health`, {
        headers,
        signal: AbortSignal.timeout(3000),
      });
      healthStatus = res.status;
      healthBody = await res.json().catch(() => ({}));
      if (res.ok && healthBody?.healthy) break;
    } catch (err) {
      healthErr = String(err);
    }
    await sleep(500);
  }
  if (healthStatus && healthBody?.healthy) ok('server health', JSON.stringify(healthBody));
  else bad('server health', `status=${healthStatus} body=${JSON.stringify(healthBody)} err=${healthErr ?? ''}`);
}

// Quit and make sure the server child is reaped.
child.kill('SIGTERM');
const quitDeadline = Date.now() + 10_000;
while (Date.now() < quitDeadline && child.exitCode === null) await sleep(250);
await sleep(1500);

const leftover = serverPid ? psList().find((p) => p.pid === serverPid) : null;
if (!leftover) ok('server child reaped on quit');
else {
  bad('server child reaped on quit', `pid ${serverPid} still running`);
  try { process.kill(serverPid, 'SIGKILL'); } catch {}
}

const newServers = psList().filter(
  (p) => /opencode\s+serve/.test(p.command) && !serversBefore.has(p.pid),
);
if (newServers.length === 0) ok('no stray opencode serve processes');
else {
  bad('no stray opencode serve processes', newServers.map((p) => p.pid).join(','));
  for (const p of newServers) { try { process.kill(p.pid, 'SIGKILL'); } catch {} }
}

const suspicious = log.join('').split('\n').filter((l) =>
  /Uncaught|Unhandled|ERR_MODULE_NOT_FOUND|Cannot find module|Failed to load preload|Unable to load preload/i.test(l),
);
if (suspicious.length === 0) ok('no fatal startup errors in logs');
else bad('no fatal startup errors in logs', suspicious.slice(0, 5).join(' | '));

console.log('\n' + results.join('\n'));
if (failed && log.length) {
  console.log('\n--- electron output (tail) ---');
  console.log(log.join('').split('\n').slice(-40).join('\n'));
}
console.log(failed ? '\nSMOKE FAILED' : '\nSMOKE OK');
process.exit(failed ? 1 : 0);
