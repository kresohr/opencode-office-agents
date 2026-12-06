#!/usr/bin/env node
/**
 * Minimal, deterministic OpenCode server double for Playwright/Electron tests.
 *
 * Speaks the subset of the HTTP + SSE API the app uses:
 *   GET  /global/health, /agent, /config/providers, /path
 *   GET  /event                        (SSE)
 *   GET  /session                      (ALL workspaces, like the real server)
 *   POST /session
 *   GET  /session/:id/message?limit=
 *   POST /session/:id/prompt_async     (rejects sessions from another directory)
 *   POST /session/:id/abort
 *   POST /session/:id/permissions/:pid
 *   POST /question/:requestID/reply
 *   POST /question/:requestID/reject
 *   GET  /file?path=
 *   GET  /find/file?query=
 *   POST /__control/permission         (emit permission.asked)
 *   POST /__control/question           (emit question.asked)
 *   POST /__control/event              (emit an arbitrary event)
 *   GET  /__control/state              (inspect prompts/replies)
 *
 * State is shared on disk (MOCK_STATE_DIR/global.json) so a freshly spawned
 * server for workspace B still sees workspace A's sessions — exactly the
 * situation that produced the stale-session bug.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const portIdx = argv.indexOf('--port');
const port = portIdx >= 0 ? Number(argv[portIdx + 1]) : 4096;
const cwd = fs.realpathSync(process.cwd());

const stateDir = process.env.MOCK_STATE_DIR || path.join(os.tmpdir(), 'omo-mock-state');
fs.mkdirSync(stateDir, { recursive: true });
const stateFile = path.join(stateDir, 'global.json');

const emptyState = () => ({
  sessions: [],
  messages: {},
  prompts: [],
  replies: [],
  aborts: [],
  permissions: [],
  questions: [],
  counters: { ses: 0, msg: 0, prt: 0, per: 0, que: 0, evt: 0 },
});

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return { ...emptyState(), ...parsed, counters: { ...emptyState().counters, ...(parsed.counters || {}) } };
  } catch {
    return emptyState();
  }
}
let state = loadState();
function save() {
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}
function nextId(kind) {
  state.counters[kind] = (state.counters[kind] || 0) + 1;
  const prefix = { ses: 'ses_mock', msg: 'msg_mock', prt: 'prt_mock', per: 'per_mock', que: 'que_mock', evt: 'evt_mock' }[kind];
  return `${prefix}${state.counters[kind]}`;
}
const now = () => Date.now();

/* ------------------------------- SSE ---------------------------------- */
const clients = new Set();
function emit(type, properties) {
  const envelope = { id: nextId('evt'), type, properties };
  const data = `data: ${JSON.stringify(envelope)}\n\n`;
  for (const res of clients) {
    try {
      res.write(data);
    } catch {
      clients.delete(res);
    }
  }
  return envelope;
}

/* ---------------------------- helpers --------------------------------- */
function json(res, status, body) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}
function sessionOrNull(id) {
  return state.sessions.find((s) => s.id === id) || null;
}
function sessionBelongsToWorkspace(session) {
  return session && session.directory === cwd;
}
function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
  });
}
function listFiles(dir, base = dir, out = [], depth = 0) {
  if (depth > 4 || out.length > 200) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (['node_modules', '.git', 'dist', 'dist-electron', '.opencode'].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(full, base, out, depth + 1);
    else out.push(path.relative(base, full));
    if (out.length > 200) break;
  }
  return out;
}

/* --------------------------- HTTP server ------------------------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pathname = url.pathname;
  const method = req.method || 'GET';

  if (method === 'GET' && (pathname === '/global/health' || pathname === '/api/health')) {
    return json(res, 200, { healthy: true, version: 'mock-1.0' });
  }

  if (method === 'GET' && pathname === '/event') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    clients.add(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* closed */
      }
    }, 15_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(res);
    });
    return;
  }

  if (method === 'GET' && pathname === '/agent') {
    const mk = (name, mode) => ({ name, mode, description: `${name} agent`, model: { providerID: 'opencode-go', modelID: 'model-a' }, variant: 'high' });
    return json(res, 200, [
      mk('orchestrator', 'primary'),
      mk('build', 'primary'),
      mk('plan', 'primary'),
      mk('designer', 'subagent'),
      mk('fixer', 'subagent'),
      mk('explorer', 'subagent'),
      mk('oracle', 'subagent'),
      mk('librarian', 'subagent'),
    ]);
  }

  if (method === 'GET' && pathname === '/config/providers') {
    const model = (id, name) => ({
      id,
      name,
      attachment: true,
      reasoning: true,
      tool_call: true,
      limit: { context: 100_000, output: 8_000 },
      variants: { low: {}, medium: {}, high: {}, max: {} },
    });
    return json(res, 200, {
      providers: [
        { id: 'opencode-go', name: 'OpenCode Go', models: { 'model-a': model('model-a', 'Go Model A'), 'model-b': model('model-b', 'Go Model B') } },
        { id: 'opencode', name: 'OpenCode', models: { 'zen-a': model('zen-a', 'Zen Model A') } },
        { id: 'openrouter', name: 'OpenRouter', models: { 'or-a': model('or-a', 'Router Model A') } },
      ],
      default: { opencode: 'zen-a', 'opencode-go': 'model-a' },
    });
  }

  if (method === 'GET' && pathname === '/path') {
    return json(res, 200, { directory: cwd, worktree: cwd, home: os.homedir(), config: path.join(os.homedir(), '.config', 'opencode'), state: stateDir });
  }

  if (method === 'GET' && pathname === '/file') {
    const requested = url.searchParams.get('path') || '';
    const root = fs.realpathSync(cwd);
    const target = path.resolve(root, requested);
    const relativeTarget = path.relative(root, target);
    if (relativeTarget.startsWith('..') || path.isAbsolute(relativeTarget)) {
      return json(res, 400, { name: 'BadRequest', message: 'Path is outside the workspace' });
    }
    let stat;
    try {
      stat = fs.statSync(target);
    } catch {
      return json(res, 404, { name: 'NotFound', message: `Directory not found: ${requested}` });
    }
    if (!stat.isDirectory()) {
      return json(res, 400, { name: 'BadRequest', message: 'Path is not a directory' });
    }
    let dirents = [];
    try {
      dirents = fs.readdirSync(target, { withFileTypes: true });
    } catch {
      return json(res, 500, { name: 'IOError', message: 'Could not read directory' });
    }
    const entries = dirents
      .filter((entry) => entry.isDirectory() || entry.isFile())
      .map((entry) => {
        const absolute = path.join(target, entry.name);
        const relative = path
          .relative(root, absolute)
          .split(path.sep)
          .join('/');
        const type = entry.isDirectory() ? 'directory' : 'file';
        return {
          name: entry.name,
          path: type === 'directory' ? `${relative}/` : relative,
          absolute,
          type,
          ignored: false,
        };
      });
    return json(res, 200, entries);
  }

  if (method === 'GET' && pathname === '/session') {
    const sessions = [...state.sessions].sort((a, b) => b.time.updated - a.time.updated);
    return json(res, 200, sessions);
  }

  if (method === 'POST' && pathname === '/session') {
    const body = await readBody(req);
    const session = {
      id: nextId('ses'),
      slug: `mock-${state.counters.ses}`,
      projectID: 'proj_mock',
      directory: cwd,
      path: cwd,
      title: body.title || 'Mock session',
      agent: body.agent || 'orchestrator',
      model: { id: 'model-a', providerID: 'opencode-go' },
      version: 'mock',
      parentID: body.parentID,
      time: { created: now(), updated: now() },
    };
    if (!session.parentID) delete session.parentID;
    state.sessions.push(session);
    state.messages[session.id] = [];
    save();
    emit('session.created', { sessionID: session.id, info: session });
    return json(res, 200, session);
  }

  const msgMatch = pathname.match(/^\/session\/([^/]+)\/message$/);
  if (msgMatch && method === 'GET') {
    const id = decodeURIComponent(msgMatch[1]);
    const session = sessionOrNull(id);
    if (!session) return json(res, 404, { name: 'NotFound', message: `Session not found: ${id}` });
    const limit = Number(url.searchParams.get('limit') || 0);
    const list = state.messages[id] || [];
    return json(res, 200, limit > 0 ? list.slice(-limit) : list);
  }

  const promptMatch = pathname.match(/^\/session\/([^/]+)\/prompt_async$/);
  if (promptMatch && method === 'POST') {
    const id = decodeURIComponent(promptMatch[1]);
    const session = sessionOrNull(id);
    if (!session) return json(res, 404, { name: 'NotFound', message: `Session not found: ${id}` });
    if (!sessionBelongsToWorkspace(session)) {
      // The real server accepts this and writes into the other project; the
      // mock rejects it loudly so a regression fails the test.
      return json(res, 409, { name: 'WorkspaceMismatch', message: `Session ${id} belongs to ${session.directory}, not ${cwd}` });
    }
    const body = await readBody(req);
    const parts = Array.isArray(body.parts) ? body.parts : [];
    const text = parts.filter((p) => p?.type === 'text').map((p) => p.text).join('\n') || '(attachment only)';
    const agent = body.agent || session.agent || 'orchestrator';

    state.prompts.push({
      at: now(),
      directory: cwd,
      sessionID: id,
      agent,
      model: body.model || null,
      variant: body.variant || null,
      text,
      parts,
    });

    const userMsg = { id: nextId('msg'), sessionID: id, role: 'user', time: { created: now() }, parts: [] };
    const userPart = { id: nextId('prt'), messageID: userMsg.id, sessionID: id, type: 'text', text };
    userMsg.parts.push(userPart);
    (state.messages[id] = state.messages[id] || []).push(userMsg);
    session.time.updated = now();
    save();

    json(res, 204, undefined);

    setTimeout(() => {
      emit('message.updated', { sessionID: id, info: userMsg });
      emit('message.part.updated', { sessionID: id, part: userPart, time: now() });
      emit('session.updated', { sessionID: id, info: session });
      if (body.noReply) return;

      const asst = { id: nextId('msg'), sessionID: id, role: 'assistant', time: { created: now() }, parts: [] };
      const reasoning = { id: nextId('prt'), messageID: asst.id, sessionID: id, type: 'reasoning', text: 'Considering the request' };
      const tool = {
        id: nextId('prt'),
        messageID: asst.id,
        sessionID: id,
        type: 'tool',
        tool: 'bash',
        state: { status: 'completed', input: { command: 'echo hello' }, output: 'hello', title: 'Ran echo hello', time: { start: now() - 5, end: now() } },
      };
      const replyText = `Echo (${agent}): ${text}`;
      const textPart = { id: nextId('prt'), messageID: asst.id, sessionID: id, type: 'text', text: replyText };
      asst.parts.push(reasoning, tool, textPart);
      (state.messages[id] = state.messages[id] || []).push(asst);
      session.time.updated = now();
      save();

      emit('message.updated', { sessionID: id, info: asst });
      for (const part of asst.parts) emit('message.part.updated', { sessionID: id, part, time: now() });
      emit('session.idle', { sessionID: id });
    }, 40);

    return;
  }

  const abortMatch = pathname.match(/^\/session\/([^/]+)\/abort$/);
  if (abortMatch && method === 'POST') {
    const id = decodeURIComponent(abortMatch[1]);
    if (!sessionOrNull(id)) return json(res, 404, { name: 'NotFound', message: `Session not found: ${id}` });
    state.aborts.push({ at: now(), sessionID: id });
    save();
    json(res, 204, undefined);
    setTimeout(() => emit('session.idle', { sessionID: id }), 10);
    return;
  }

  const permMatch = pathname.match(/^\/session\/([^/]+)\/permissions\/([^/]+)$/);
  if (permMatch && method === 'POST') {
    const sessionID = decodeURIComponent(permMatch[1]);
    const permissionID = decodeURIComponent(permMatch[2]);
    const body = await readBody(req);
    state.replies.push({ at: now(), sessionID, permissionID, response: body.response });
    save();
    emit('permission.replied', { sessionID, requestID: permissionID, reply: body.response });
    return json(res, 204, undefined);
  }

  const questionMatch = pathname.match(/^\/question\/([^/]+)\/(reply|reject)$/);
  if (questionMatch && method === 'POST') {
    const requestID = decodeURIComponent(questionMatch[1]);
    const action = questionMatch[2];
    const stored = state.questions.find((question) => question.id === requestID);
    if (!stored) return json(res, 404, { name: 'NotFound', message: `Question not found: ${requestID}` });
    const sessionID = stored.sessionID;
    if (action === 'reply') {
      const body = await readBody(req);
      state.replies.push({ at: now(), sessionID, requestID, kind: 'question', answers: body.answers });
      save();
      emit('question.replied', { sessionID, requestID, answers: body.answers });
    } else {
      state.replies.push({ at: now(), sessionID, requestID, kind: 'question', rejected: true });
      save();
      emit('question.rejected', { sessionID, requestID });
    }
    return json(res, 204, undefined);
  }

  if (method === 'GET' && pathname === '/find/file') {
    const query = (url.searchParams.get('query') || '').toLowerCase();
    const files = listFiles(cwd).filter((f) => !query || f.toLowerCase().includes(query));
    return json(res, 200, files);
  }

  /* ----------------------------- control ------------------------------- */
  if (method === 'POST' && pathname === '/__control/permission') {
    const body = await readBody(req);
    const id = nextId('per');
    const permission = {
      id,
      sessionID: body.sessionID,
      permission: body.permission || 'bash',
      patterns: body.patterns || ['npm install'],
      metadata: body.metadata || {},
      always: [],
    };
    state.permissions.push(permission);
    save();
    emit('permission.asked', permission);
    return json(res, 200, permission);
  }

  if (method === 'POST' && pathname === '/__control/question') {
    const body = await readBody(req);
    const id = nextId('que');
    const question = {
      id,
      sessionID: body.sessionID,
      questions:
        body.questions || [
          {
            question: 'Which option should the agent use?',
            header: 'Choice',
            options: [
              { label: 'Option A', description: 'The first option' },
              { label: 'Option B', description: 'The second option' },
            ],
            multiple: false,
            custom: false,
          },
        ],
    };
    state.questions.push(question);
    save();
    emit('question.asked', question);
    return json(res, 200, question);
  }

  if (method === 'POST' && pathname === '/__control/event') {
    const body = await readBody(req);
    const envelope = emit(body.type, body.properties || {});
    return json(res, 200, envelope);
  }

  if (method === 'GET' && pathname === '/__control/state') {
    return json(res, 200, { cwd, ...state });
  }

  json(res, 404, { name: 'NotFound', message: `${method} ${pathname}` });
});

server.listen(port, '127.0.0.1', () => {
  // The real server prints this; main only polls health, but keep parity.
  console.log(`mock opencode server listening on http://127.0.0.1:${port} (cwd ${cwd})`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
