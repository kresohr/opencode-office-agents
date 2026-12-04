import { create } from 'zustand';
import type {
  AgentInfo,
  ChatMessage,
  EventEnvelope,
  OfficeState,
  OpencodeSession,
  PermissionRequest,
  ProvidersResponse,
  QuestionRequest,
} from '../lib/office';
import type { MessagePart } from '../shared/types';
import {
  apiGet,
  apiPost,
  abortSession,
  getState,
  listMessages,
  listSessions,
  onEvent,
  onState,
  replyPermission,
  replyQuestion,
  rejectQuestion,
  request,
  restartServer,
} from '../lib/office';
import { normalizeWorkspacePath, sessionInWorkspace } from '../lib/format';

export type Variant = 'low' | 'high' | 'max';

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'err';
}

export interface Attachment {
  filename: string;
  mime: string;
  url: string;
}

interface Store {
  office: OfficeState | null;
  agents: AgentInfo[];
  providers: ProvidersResponse | null;
  sessions: OpencodeSession[];
  selectedSession: string | null;
  openTabs: string[];
  messages: Record<string, ChatMessage[]>;
  /** Per-session activity flag; true only while the agent is actually working. */
  busySessions: Record<string, boolean>;
  permissions: PermissionRequest[];
  questions: QuestionRequest[];
  autoApprove: boolean;
  mode: string;
  model: { providerID: string; modelID: string } | null;
  variant: Variant;
  toast: Toast | null;
  ready: boolean;
  historyOpen: boolean;
  /** Whether the session log panel is expanded above the bottom console. */
  logsOpen: boolean;

  init: () => void;
  /** Apply a state snapshot from the bridge, resetting everything on workspace changes. */
  syncOffice: (office: OfficeState, force?: boolean) => void;
  setSessions: (sessions: OpencodeSession[]) => void;
  upsertSession: (session: OpencodeSession) => void;
  appendPart: (part: MessagePart, message?: ChatMessage) => void;
  setSessionBusy: (id: string, busy: boolean) => void;
  setPermission: (permission: PermissionRequest) => void;
  resolvePermission: (id: string) => void;
  setQuestion: (question: QuestionRequest) => void;
  resolveQuestion: (id: string) => void;
  answerQuestion: (id: string, answers: string[][]) => Promise<void>;
  rejectQuestion: (id: string) => Promise<void>;
  sendPrompt: (text: string, attachments?: Attachment[]) => Promise<void>;
  openSession: (id: string) => void;
  closeSession: () => void;
  closeTab: (id: string) => void;
  loadMessages: (id: string) => Promise<void>;
  prefetchMessages: (ids: string[]) => Promise<void>;
  abort: (id: string) => Promise<void>;
  approve: (id: string, response: 'once' | 'always' | 'reject') => Promise<void>;
  toggleAutoApprove: () => void;
  setMode: (mode: string) => void;
  setModel: (model: { providerID: string; modelID: string } | null) => void;
  setVariant: (variant: Variant) => void;
  pushToast: (text: string, tone?: 'ok' | 'err') => void;
  retryServer: () => Promise<void>;
  newSession: () => Promise<string | null>;
  refreshSessions: () => Promise<void>;
  toggleHistory: () => void;
  closeHistory: () => void;
  setLogsOpen: (open: boolean) => void;
  toggleLogs: () => void;
}

let unsubState: (() => void) | null = null;
let unsubEvent: (() => void) | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let refetchTimer: ReturnType<typeof setTimeout> | null = null;
let initialised = false;
let toastSeq = 0;
/** Bumped on every workspace/server transition so stale fetches can bail out. */
let workspaceEpoch = 0;
/** Invalidates in-flight session-list refreshes when a session is created. */
let sessionListSeq = 0;
/** Prevents a double Enter/click from firing two prompts. */
let promptInFlight = false;

function sessionRefetchSoon() {
  if (refetchTimer) clearTimeout(refetchTimer);
  refetchTimer = setTimeout(() => {
    refetchTimer = null;
    listSessions()
      .then((sessions) => useStore.getState().setSessions(sessions))
      .catch(() => {});
  }, 400);
}

const BUSY_STATUSES = new Set(['busy', 'retry', 'working', 'running']);
const IDLE_STATUSES = new Set(['idle', 'done']);

/** Read the status carried by a `session.status` event, tolerating string/object shapes. */
function readSessionStatus(props: Record<string, unknown>): string | null {
  const info = props.info as Record<string, unknown> | undefined;
  const raw = props.status ?? info?.status;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (typeof record.type === 'string') return record.type;
    if (typeof record.status === 'string') return record.status;
  }
  return null;
}

/** Whether an incoming part update implies the agent is actively generating. */
function partIndicatesBusy(part: MessagePart): boolean {
  const type = part.type;
  if (type === 'text' || type === 'reasoning' || type === 'thinking') return true;
  if (type.startsWith('step-')) return true;
  if (type === 'tool') {
    const status = part.state?.status;
    return status === 'pending' || status === 'running';
  }
  return false;
}

function normalizePermission(props: Record<string, unknown>): PermissionRequest | null {
  const raw = (props.permission && typeof props.permission === 'object'
    ? (props.permission as Record<string, unknown>)
    : props) as Record<string, unknown>;
  const id = (raw.id as string) ?? (props.id as string);
  const sessionID = (raw.sessionID as string) ?? (props.sessionID as string);
  if (!id || !sessionID) return null;
  return {
    id,
    sessionID,
    permission: (raw.permission as string) ?? (raw.type as string) ?? 'access',
    patterns: (raw.patterns as string[]) ?? [],
    metadata: (raw.metadata as Record<string, unknown>) ?? {},
    always: raw.always as string[] | undefined,
  };
}

function normalizeQuestion(props: Record<string, unknown>): QuestionRequest | null {
  const raw = (props.question && typeof props.question === 'object'
    ? (props.question as Record<string, unknown>)
    : props) as Record<string, unknown>;
  const id = (raw.id as string) ?? (props.id as string) ?? (props.requestID as string);
  const sessionID = (raw.sessionID as string) ?? (props.sessionID as string);
  const questions = (raw.questions as QuestionRequest['questions']) ?? (props.questions as QuestionRequest['questions']);
  if (!id || !sessionID || !Array.isArray(questions)) return null;
  return { id, sessionID, questions };
}

export const useStore = create<Store>((set, get) => ({
  office: null,
  agents: [],
  providers: null,
  sessions: [],
  selectedSession: null,
  openTabs: [],
  messages: {},
  busySessions: {},
  permissions: [],
  questions: [],
  autoApprove: false,
  mode: '',
  model: null,
  variant: 'high',
  toast: null,
  ready: false,
  historyOpen: false,
  logsOpen: false,

  init: () => {
    if (typeof window === 'undefined' || initialised) return;
    initialised = true;

    unsubState = onState((office) => get().syncOffice(office));
    unsubEvent = onEvent(handleEvent);

    void (async () => {
      try {
        const office = await getState();
        get().syncOffice(office);
        // When the server is not up yet the boot overlay explains that; mark
        // syncing done so the correct boot message can render.
        if (office.status !== 'active') set({ ready: true });
      } catch (err) {
        set({ ready: true });
        get().pushToast(err instanceof Error ? err.message : 'Failed to reach bridge', 'err');
      }
    })();
  },

  syncOffice: (office, force = false) => {
    const prev = get().office;
    const workspaceChanged =
      !prev ||
      normalizeWorkspacePath(prev.workspace) !== normalizeWorkspacePath(office.workspace);

    if (workspaceChanged) {
      const epoch = ++workspaceEpoch;
      // A workspace switch restarts the server in another project. The old
      // session list, selection, transcripts, permissions and model/agent
      // choices are all invalid for the new project — drop them before any
      // prompt can be routed to a session from the previous workspace.
      set({
        office,
        sessions: [],
        selectedSession: null,
        openTabs: [],
        messages: {},
        busySessions: {},
        permissions: [],
        questions: [],
        mode: '',
        model: null,
        historyOpen: false,
        logsOpen: false,
        ready: false,
      });
      if (office.status === 'active') void syncWorkspaceData(epoch);
      return;
    }

    set({ office, ...(force ? { busySessions: {} } : {}) });
    if (office.status === 'active' && (prev?.status !== 'active' || force)) {
      void syncWorkspaceData(++workspaceEpoch);
    }
  },

  setSessions: (sessions) => {
    const workspace = get().office?.workspace;
    const scoped = workspace
      ? sessions.filter((s) => sessionInWorkspace(s, workspace))
      : sessions;
    const sorted = scoped.toSorted((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0));
    const root =
      sorted.find((s) => !s.parentID && s.agent === 'orchestrator') ??
      sorted.find((s) => !s.parentID);
    const current = get();
    const state: Partial<Store> = { sessions: sorted };
    if (!current.mode && root?.agent) {
      state.mode = root.agent;
    }
    if (!current.model && root?.model?.providerID && root.model.id) {
      state.model = { providerID: root.model.providerID, modelID: root.model.id };
    }
    if (current.selectedSession && !sorted.some((s) => s.id === current.selectedSession)) {
      state.selectedSession = null;
    }
    set(state);
  },

  upsertSession: (session) => {
    const workspace = get().office?.workspace;
    // Ignore events for sessions from a project we are no longer looking at.
    if (workspace && !sessionInWorkspace(session, workspace)) return;
    const sessions = get().sessions;
    const idx = sessions.findIndex((s) => s.id === session.id);
    if (idx === -1) {
      set({ sessions: [session, ...sessions] });
    } else {
      const next = sessions.slice();
      next[idx] = { ...next[idx], ...session };
      set({ sessions: next });
    }
  },

  appendPart: (part, message) => {
    const sessionID = part.sessionID ?? message?.sessionID;
    if (!sessionID) return;
    const all = get().messages;
    // Mutate the per-session list in place (parts update per streamed token),
    // then swap the outer map reference so subscribers re-render once.
    const list = all[sessionID] ?? [];
    const messageID = part.messageID ?? message?.id;
    let idx = messageID ? list.findIndex((m) => m.id === messageID) : -1;

    if (idx === -1 && message) {
      list.push({ ...message, parts: [] });
      idx = list.length - 1;
    } else if (idx === -1 && messageID) {
      list.push({ id: messageID, sessionID, role: 'assistant', parts: [] });
      idx = list.length - 1;
    }
    if (idx === -1) return;

    const target = list[idx];
    if (!target.parts) target.parts = [];
    const parts = target.parts;
    const pIdx = parts.findIndex((p) => p.id === part.id);
    if (pIdx === -1) parts.push(part);
    else parts[pIdx] = { ...parts[pIdx], ...part };

    set({ messages: { ...all, [sessionID]: list } });
  },

  setSessionBusy: (id, busy) => {
    if (!id) return;
    const current = get().busySessions;
    if (Boolean(current[id]) === busy) return;
    set({ busySessions: { ...current, [id]: busy } });
  },

  setPermission: (permission) => {
    if (get().autoApprove) {
      void replyPermission(permission.sessionID, permission.id, 'always').catch(() => {});
      return;
    }
    const existing = get().permissions;
    if (existing.some((p) => p.id === permission.id)) return;
    set({ permissions: [...existing, permission] });
  },

  resolvePermission: (id) => {
    set({ permissions: get().permissions.filter((p) => p.id !== id) });
  },

  setQuestion: (question) => {
    const existing = get().questions;
    if (existing.some((q) => q.id === question.id)) return;
    set({ questions: [...existing, question] });
    const selected = get().selectedSession;
    if (!selected) {
      get().openSession(question.sessionID);
    } else if (selected === question.sessionID) {
      set({ logsOpen: true });
    }
  },

  resolveQuestion: (id) => {
    set({ questions: get().questions.filter((q) => q.id !== id) });
  },

  answerQuestion: async (id, answers) => {
    const question = get().questions.find((q) => q.id === id);
    if (!question) return;
    get().resolveQuestion(id);
    try {
      await replyQuestion(question.sessionID, question.id, answers);
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Answer failed', 'err');
      set({ questions: [...get().questions, question] });
    }
  },

  rejectQuestion: async (id) => {
    const question = get().questions.find((q) => q.id === id);
    if (!question) return;
    get().resolveQuestion(id);
    try {
      await rejectQuestion(question.sessionID, question.id);
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Reject failed', 'err');
      set({ questions: [...get().questions, question] });
    }
  },

  sendPrompt: async (text, attachments = []) => {
    const state = get();
    if (!text.trim() && attachments.length === 0) return;
    if (state.office?.status !== 'active') {
      state.pushToast('Server is switching — try again', 'err');
      return;
    }
    if (promptInFlight) return;
    promptInFlight = true;
    const startEpoch = workspaceEpoch;
    let busyTargetId: string | null = null;
    try {
      const workspace = get().office?.workspace;
      const inWorkspace = (session: OpencodeSession) => sessionInWorkspace(session, workspace);

      // Only reuse a selected session that actually belongs to the active
      // workspace. After a workspace switch the old selection is stale.
      let target = state.selectedSession
        ? state.sessions.find((s) => s.id === state.selectedSession && inWorkspace(s))
        : undefined;

      if (!target) {
        const roots = state.sessions.filter(
          (s) => !s.parentID && !s.time?.archived && inWorkspace(s),
        );
        target =
          roots.find((s) => s.agent === 'orchestrator') ??
          roots.toSorted((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0))[0];
      }

      if (!target) {
        const created = await apiPost<OpencodeSession>('/session', {
          title: 'Office Session',
          agent: state.mode || 'orchestrator',
        });
        if (created?.id) {
          sessionListSeq++;
          get().upsertSession(created);
          target = created;
          set({ selectedSession: created.id });
        }
      }
      if (!target) throw new Error('Could not create a session');
      // Last line of defence: never prompt a session in another directory.
      if (!inWorkspace(target)) throw new Error('Session belongs to another workspace');
      if (startEpoch !== workspaceEpoch || get().office?.status !== 'active') {
        throw new Error('Workspace changed — prompt cancelled');
      }

      const parts: Array<Record<string, unknown>> = [];
      if (text.trim()) parts.push({ type: 'text', text });
      for (const a of attachments) {
        parts.push({ type: 'file', mime: a.mime, filename: a.filename, url: a.url });
      }

      const body: Record<string, unknown> = { parts };
      if (state.mode) body.agent = state.mode;
      if (state.model) body.model = state.model;
      if (state.variant) body.variant = state.variant;

      // The server is now working on this session. `session.idle` (or an error)
      // will clear the flag once the run finishes.
      busyTargetId = target.id;
      get().setSessionBusy(target.id, true);

      const res = await request('POST', `/session/${encodeURIComponent(target.id)}/prompt_async`, body);
      if (!res.ok) throw new Error(res.error || `Prompt failed (${res.status})`);

      set({ selectedSession: target.id, logsOpen: true });
      get().closeHistory();
    } catch (err) {
      if (busyTargetId) get().setSessionBusy(busyTargetId, false);
      get().pushToast(err instanceof Error ? err.message : 'Prompt failed', 'err');
    } finally {
      promptInFlight = false;
    }
  },

  openSession: (id) => {
    const state = get();
    const session = state.sessions.find((s) => s.id === id);
    // Refuse sessions that belong to a different project.
    if (session && !sessionInWorkspace(session, state.office?.workspace)) return;
    const tabs = state.openTabs.includes(id) ? state.openTabs : [...state.openTabs, id];
    set({ selectedSession: id, openTabs: tabs, logsOpen: true });
    void get().loadMessages(id);
  },

  closeSession: () => set({ selectedSession: null, logsOpen: false }),
  closeTab: (id) => {
    const state = get();
    const tabs = state.openTabs.filter((t) => t !== id);
    let next = state.selectedSession;
    if (next === id) {
      next = tabs.at(-1) ?? null;
    }
    set({ openTabs: tabs, selectedSession: next, logsOpen: next != null && state.logsOpen });
    if (next) void get().loadMessages(next);
  },

  loadMessages: async (id) => {
    const epoch = workspaceEpoch;
    try {
      const list = await listMessages(id);
      if (epoch !== workspaceEpoch) return;
      set({ messages: { ...get().messages, [id]: list } });
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Could not load messages', 'err');
    }
  },

  /** Seed each active session with the tail of its transcript (bubble summaries). */
  prefetchMessages: async (ids) => {
    const missing = ids.filter((id) => id && !get().messages[id]);
    if (missing.length === 0) return;
    await Promise.all(
      missing.map(async (id) => {
        try {
          const tail = await listMessages(id, 8);
          if (!get().messages[id]) {
            set({ messages: { ...get().messages, [id]: tail } });
          }
        } catch {
          /* non-fatal: bubble falls back to "Waiting…" */
        }
      }),
    );
  },

  abort: async (id) => {
    try {
      await abortSession(id);
      get().pushToast('Abort requested', 'ok');
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Abort failed', 'err');
    }
  },

  approve: async (id, response) => {
    const permission = get().permissions.find((p) => p.id === id);
    if (!permission) return;
    get().resolvePermission(id);
    try {
      await replyPermission(permission.sessionID, permission.id, response);
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Permission reply failed', 'err');
      set({ permissions: [...get().permissions, permission] });
    }
  },

  toggleAutoApprove: () => {
    const next = !get().autoApprove;
    set({ autoApprove: next });
    if (next) {
      for (const p of get().permissions) {
        void replyPermission(p.sessionID, p.id, 'always').catch(() => {});
      }
      set({ permissions: [] });
    }
  },

  setMode: (mode) => set({ mode }),
  setModel: (model) => set({ model }),
  setVariant: (variant) => set({ variant }),

  toggleHistory: () => set({ historyOpen: !get().historyOpen }),
  closeHistory: () => set({ historyOpen: false }),

  setLogsOpen: (open) => set({ logsOpen: open }),
  toggleLogs: () => set({ logsOpen: !get().logsOpen }),

  refreshSessions: async () => {
    const seq = ++sessionListSeq;
    const epoch = workspaceEpoch;
    try {
      const sessions = await listSessions();
      if (seq !== sessionListSeq || epoch !== workspaceEpoch) return;
      if (Array.isArray(sessions)) get().setSessions(sessions);
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Could not refresh sessions', 'err');
    }
  },

  newSession: async () => {
    const state = get();
    if (state.office?.status !== 'active') {
      state.pushToast('Server is switching — try again', 'err');
      return null;
    }
    try {
      const created = await apiPost<OpencodeSession>('/session', {
        title: 'Office Session',
        agent: state.mode || 'orchestrator',
      });
      if (!created?.id) throw new Error('Could not create a session');
      if (!sessionInWorkspace(created, state.office?.workspace)) {
        throw new Error('Server created a session in another workspace');
      }
      sessionListSeq++;
      get().upsertSession(created);
      const tabs = get().openTabs.includes(created.id) ? get().openTabs : [...get().openTabs, created.id];
      set({ selectedSession: created.id, openTabs: tabs, historyOpen: false, logsOpen: true });
      await get().loadMessages(created.id);
      return created.id;
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Could not create a session', 'err');
      return null;
    }
  },

  pushToast: (text, tone = 'ok') => {
    const id = ++toastSeq;
    set({ toast: { id, text, tone } });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 3200);
  },

  retryServer: async () => {
    try {
      set({ ready: false, sessions: [], selectedSession: null, messages: {}, busySessions: {}, permissions: [], questions: [] });
      const office = await restartServer();
      get().syncOffice(office, true);
      if (office.status !== 'active') set({ ready: true });
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Restart failed', 'err');
      set({ ready: true });
    }
  },
}));

/* ------------------------------- helpers -------------------------------- */

async function fetchAgents(): Promise<AgentInfo[]> {
  try {
    const agents = await apiGet<AgentInfo[]>('/agent');
    return Array.isArray(agents) ? agents : [];
  } catch {
    return [];
  }
}

async function fetchProviders(): Promise<ProvidersResponse | null> {
  try {
    const providers = await apiGet<ProvidersResponse>('/config/providers');
    return providers?.providers ? providers : null;
  } catch {
    return null;
  }
}

async function fetchSessions(): Promise<OpencodeSession[] | null> {
  try {
    const sessions = await listSessions();
    return Array.isArray(sessions) ? sessions : null;
  } catch {
    /* server might still be warming */
    return null;
  }
}

/**
 * Load agents/providers/sessions for the current workspace. Results are
 * discarded when another workspace transition happened while waiting, so a
 * slow request from the previous project can never repopulate the new state.
 */
async function syncWorkspaceData(epoch: number): Promise<void> {
  const [agents, providers, sessions] = await Promise.all([
    fetchAgents(),
    fetchProviders(),
    fetchSessions(),
  ]);
  if (epoch !== workspaceEpoch) return;
  useStore.setState({ agents });
  if (providers) useStore.setState({ providers });
  if (sessions) useStore.getState().setSessions(sessions);
  useStore.setState({ ready: true });
}

function handleEvent(event: EventEnvelope<Record<string, unknown>>) {
  const store = useStore.getState();
  const props = event.properties ?? {};

  switch (event.type) {
    case 'session.created':
    case 'session.updated': {
      const info = (props.info as OpencodeSession) ?? (props.session as OpencodeSession);
      if (info?.id) store.upsertSession(info);
      break;
    }
    case 'session.deleted': {
      const info = (props.info as OpencodeSession) ?? (props.session as OpencodeSession);
      const id = info?.id ?? (props.sessionID as string);
      if (id) {
        useStore.setState({
          sessions: useStore.getState().sessions.filter((s) => s.id !== id),
        });
        store.setSessionBusy(id, false);
        const cur = useStore.getState().selectedSession;
        if (cur === id) useStore.setState({ selectedSession: null });
      }
      break;
    }
    case 'message.updated': {
      const info = props.info as ChatMessage;
      if (info?.sessionID && info.id) {
        const all = useStore.getState().messages;
        const list = all[info.sessionID] ? all[info.sessionID].slice() : [];
        const idx = list.findIndex((m) => m.id === info.id);
        if (idx === -1) list.push(info);
        else list[idx] = { ...list[idx], ...info, parts: list[idx].parts ?? info.parts };
        useStore.setState({ messages: { ...all, [info.sessionID]: list } });
        // An unfinished assistant message means the model is still streaming.
        // History loads come from listMessages, not events, so they are unaffected.
        if (info.role === 'assistant' && !info.time?.completed) {
          store.setSessionBusy(info.sessionID, true);
        }
        sessionRefetchSoon();
      }
      break;
    }
    case 'message.part.updated': {
      const part = props.part as MessagePart;
      if (part) {
        store.appendPart(part);
        const id = part.sessionID ?? (props.sessionID as string | undefined);
        if (id && partIndicatesBusy(part)) store.setSessionBusy(id, true);
      }
      break;
    }
    case 'permission.asked':
    case 'permission.updated': {
      const permission = normalizePermission(props);
      if (permission) store.setPermission(permission);
      break;
    }
    case 'permission.replied': {
      const id = (props.requestID as string) ?? (props.id as string) ?? ((props.permission as Record<string, unknown>)?.id as string);
      if (id) store.resolvePermission(id);
      break;
    }
    case 'question.asked':
    case 'question.v2.asked': {
      const question = normalizeQuestion(props);
      if (question) store.setQuestion(question);
      break;
    }
    case 'question.replied':
    case 'question.v2.replied': {
      const id = (props.requestID as string) ?? (props.id as string) ?? ((props.question as Record<string, unknown>)?.id as string);
      if (id) store.resolveQuestion(id);
      break;
    }
    case 'question.rejected':
    case 'question.v2.rejected': {
      const id = (props.requestID as string) ?? (props.id as string) ?? ((props.question as Record<string, unknown>)?.id as string);
      if (id) store.resolveQuestion(id);
      break;
    }
    case 'session.idle': {
      const id = (props.sessionID as string) ?? ((props.info as OpencodeSession)?.id as string);
      if (id) {
        store.setSessionBusy(id, false);
        sessionRefetchSoon();
      }
      break;
    }
    case 'session.status': {
      const id = (props.sessionID as string) ?? ((props.info as OpencodeSession)?.id as string);
      if (id) {
        const status = readSessionStatus(props)?.toLowerCase() ?? null;
        if (status && BUSY_STATUSES.has(status)) store.setSessionBusy(id, true);
        else if (status && IDLE_STATUSES.has(status)) store.setSessionBusy(id, false);
        sessionRefetchSoon();
      }
      break;
    }
    case 'session.error': {
      const id = (props.sessionID as string) ?? ((props.info as OpencodeSession)?.id as string);
      if (id) {
        store.setSessionBusy(id, false);
        const err = props.error as { message?: string } | undefined;
        if (err?.message) store.pushToast(err.message, 'err');
        sessionRefetchSoon();
      }
      break;
    }
    default:
      break;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    unsubState?.();
    unsubEvent?.();
    unsubState = null;
    unsubEvent = null;
    initialised = false;
  });
}
