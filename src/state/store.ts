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
import type { MessagePart, ProjectState } from '../shared/types';
import {
  activateProject as activateProjectBridge,
  apiGet,
  apiPost,
  abortSession,
  closeProject as closeProjectBridge,
  getState,
  listMessages,
  listSessions,
  onEvent,
  onState,
  openProject as openProjectBridge,
  replyPermission,
  replyQuestion,
  rejectQuestion,
  request,
  restartServer,
  showNotification,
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

/** Per-project composer draft, preserved when switching projects. */
export interface ComposerDraft {
  text: string;
  attachments: Attachment[];
}

/** A permission request tagged with the project whose server emitted it. */
export type PermissionEntry = PermissionRequest & { workspace?: string };
/** A question request tagged with the project whose server emitted it. */
export type QuestionEntry = QuestionRequest & { workspace?: string };

/**
 * Per-project renderer state. The top-level store mirrors the active project's
 * view so existing UI keeps reading `sessions`/`selectedSession`/etc. directly.
 */
export interface ProjectView {
  workspace: string;
  sessions: OpencodeSession[];
  selectedSession: string | null;
  openTabs: string[];
  agents: AgentInfo[];
  providers: ProvidersResponse | null;
  mode: string;
  model: { providerID: string; modelID: string } | null;
  ready: boolean;
  loaded?: boolean;
}

interface Store {
  office: OfficeState | null;
  activeWorkspace: string;
  projectViews: Record<string, ProjectView>;
  /** Per-project composer drafts, keyed by workspace. */
  composerDrafts: Record<string, ComposerDraft>;
  /** Per-project "prompt is being sent" flag for the composer UI. */
  sendingWorkspaces: Record<string, boolean>;
  agents: AgentInfo[];
  providers: ProvidersResponse | null;
  sessions: OpencodeSession[];
  selectedSession: string | null;
  openTabs: string[];
  messages: Record<string, ChatMessage[]>;
  /** Per-session activity flag; true only while the agent is actually working. */
  busySessions: Record<string, boolean>;
  permissions: PermissionEntry[];
  questions: QuestionEntry[];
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
  /** Apply a state snapshot from the bridge, keeping every open project alive. */
  syncOffice: (office: OfficeState, force?: boolean) => void;
  activateProject: (ws: string) => Promise<void>;
  openProject: (ws: string) => Promise<void>;
  closeProject: (ws: string) => Promise<void>;
  setSessions: (sessions: OpencodeSession[], ws?: string) => void;
  upsertSession: (session: OpencodeSession, ws?: string) => void;
  appendPart: (part: MessagePart, message?: ChatMessage) => void;
  setSessionBusy: (id: string, busy: boolean) => void;
  setPermission: (permission: PermissionEntry) => void;
  resolvePermission: (id: string) => void;
  setQuestion: (question: QuestionEntry) => void;
  resolveQuestion: (id: string) => void;
  answerQuestion: (id: string, answers: string[][]) => Promise<void>;
  rejectQuestion: (id: string) => Promise<void>;
  sendPrompt: (text: string, attachments?: Attachment[]) => Promise<void>;
  updateComposerDraft: (patch: Partial<ComposerDraft>, ws?: string) => void;
  openSession: (id: string) => void;
  closeSession: () => void;
  closeTab: (id: string) => void;
  loadMessages: (id: string, limit?: number, ws?: string) => Promise<void>;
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
let initialised = false;
let toastSeq = 0;
/** Bumped on active-project transitions so stale prompts can bail out. */
let workspaceEpoch = 0;
/** Invalidates in-flight session-list refreshes when a session is created. */
let sessionListSeq = 0;
/** Per-workspace debounce timers for session-list refetches. */
const refetchTimers: Record<string, ReturnType<typeof setTimeout>> = {};
/** Per-workspace load sequence, so stale project loads can bail out. */
const projectLoadSeq: Record<string, number> = {};
/** Prevents a double Enter/click from firing two prompts in the same project. */
const promptInFlight = new Set<string>();

/* ------------------------------- helpers -------------------------------- */

function emptyView(ws: string): ProjectView {
  return {
    workspace: ws,
    sessions: [],
    selectedSession: null,
    openTabs: [],
    agents: [],
    providers: null,
    mode: '',
    model: null,
    ready: false,
    loaded: false,
  };
}

function activeWorkspaceOf(office: OfficeState): string {
  return office.activeWorkspace || office.workspace || '';
}

function currentWorkspace(state: Store): string {
  return state.activeWorkspace || (state.office ? activeWorkspaceOf(state.office) : '');
}

/** How the current UI should look at a given project. */
function viewOf(state: Store, ws: string): ProjectView {
  const existing = state.projectViews[ws];
  if (existing) return existing;
  // Legacy snapshots may set only the top-level mirrors (no projectViews). When
  // asking about the active project, synthesise a view from those mirrors.
  if (ws && ws === currentWorkspace(state)) {
    return {
      workspace: ws,
      sessions: state.sessions,
      selectedSession: state.selectedSession,
      openTabs: state.openTabs,
      agents: state.agents,
      providers: state.providers,
      mode: state.mode,
      model: state.model,
      ready: state.ready,
      loaded: state.ready,
    };
  }
  return emptyView(ws);
}

/** Copy a project view into the top-level mirrors the UI reads. */
function applyActiveView(
  ws: string,
  views: Record<string, ProjectView>,
): Partial<Store> {
  const view = views[ws];
  if (!view) return {};
  return {
    agents: view.agents,
    providers: view.providers,
    sessions: view.sessions,
    selectedSession: view.selectedSession,
    openTabs: view.openTabs,
    mode: view.mode,
    model: view.model,
    ready: view.ready,
  };
}

/** Every open project, tolerating old snapshots that predate `projects`. */
function projectsOf(office: OfficeState): ProjectState[] {
  if (office.projects && office.projects.length > 0) return office.projects;
  return [
    {
      workspace: office.workspace,
      status: office.status,
      serverUrl: office.serverUrl,
      port: office.port,
      version: office.version,
      error: office.error,
    },
  ];
}

function scopeSessions(sessions: OpencodeSession[], ws: string): OpencodeSession[] {
  const scoped = ws
    ? sessions.filter((session) => sessionInWorkspace(session, ws))
    : sessions;
  return scoped.toSorted((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0));
}

function firstRoot(sessions: OpencodeSession[]): OpencodeSession | undefined {
  return (
    sessions.find((session) => !session.parentID && session.agent === 'orchestrator') ??
    sessions.find((session) => !session.parentID)
  );
}

/** Which project owns a session, falling back to the active one. */
function findOwningWorkspace(state: Store, sessionID: string): string | undefined {
  for (const [ws, view] of Object.entries(state.projectViews)) {
    if (view.sessions.some((session) => session.id === sessionID)) return ws;
  }
  if (state.sessions.some((session) => session.id === sessionID)) {
    return currentWorkspace(state);
  }
  return undefined;
}

/** Update one project view and, when it is active, mirror it to the top level. */
function updateView(ws: string, patch: Partial<ProjectView>): void {
  if (!ws) return;
  const state = useStore.getState();
  const view = viewOf(state, ws);
  const nextView: ProjectView = { ...view, ...patch, workspace: ws };
  const views = { ...state.projectViews, [ws]: nextView };
  const setPatch: Partial<Store> = { projectViews: views };
  if (ws === currentWorkspace(state)) Object.assign(setPatch, applyActiveView(ws, views));
  useStore.setState(setPatch);
}

/** Remove a session from every project view and from the active mirrors. */
function removeSessionFromViews(id: string): void {
  const state = useStore.getState();
  const views: Record<string, ProjectView> = {};
  for (const [ws, view] of Object.entries(state.projectViews)) {
    const hasSession = view.sessions.some((session) => session.id === id);
    const hadTab = view.openTabs.includes(id);
    const wasSelected = view.selectedSession === id;
    if (!hasSession && !hadTab && !wasSelected) {
      views[ws] = view;
      continue;
    }
    views[ws] = {
      ...view,
      sessions: hasSession ? view.sessions.filter((session) => session.id !== id) : view.sessions,
      openTabs: hadTab ? view.openTabs.filter((tab) => tab !== id) : view.openTabs,
      selectedSession: wasSelected ? null : view.selectedSession,
    };
  }
  const active = currentWorkspace(state);
  const patch: Partial<Store> = {
    projectViews: views,
    sessions: state.sessions.filter((session) => session.id !== id),
    selectedSession: state.selectedSession === id ? null : state.selectedSession,
    openTabs: state.openTabs.filter((tab) => tab !== id),
  };
  if (views[active]) Object.assign(patch, applyActiveView(active, views));
  useStore.setState(patch);
}

/** Call `listMessages`, omitting trailing args so old call assertions still hold. */
function callListMessages(id: string, limit: number | undefined, ws: string | undefined) {
  if (limit !== undefined) return listMessages(id, limit, ws);
  if (ws !== undefined) return listMessages(id, undefined, ws);
  return listMessages(id);
}

function callAbort(id: string, ws: string | undefined) {
  return ws !== undefined ? abortSession(id, ws) : abortSession(id);
}

function callReplyPermission(
  sessionID: string,
  permissionID: string,
  response: 'once' | 'always' | 'reject',
  ws: string | undefined,
) {
  return ws !== undefined
    ? replyPermission(sessionID, permissionID, response, ws)
    : replyPermission(sessionID, permissionID, response);
}

function callReplyQuestion(
  sessionID: string,
  requestID: string,
  answers: string[][],
  ws: string | undefined,
) {
  return ws !== undefined
    ? replyQuestion(sessionID, requestID, answers, ws)
    : replyQuestion(sessionID, requestID, answers);
}

function callRejectQuestion(sessionID: string, requestID: string, ws: string | undefined) {
  return ws !== undefined
    ? rejectQuestion(sessionID, requestID, ws)
    : rejectQuestion(sessionID, requestID);
}

function sessionRefetchSoon(ws: string) {
  if (!ws) return;
  const existing = refetchTimers[ws];
  if (existing) clearTimeout(existing);
  refetchTimers[ws] = setTimeout(() => {
    delete refetchTimers[ws];
    const active = currentWorkspace(useStore.getState());
    const fetchSessions = ws !== active ? listSessions(ws) : listSessions();
    fetchSessions
      .then((sessions) => useStore.getState().setSessions(sessions, ws))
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

/** Last path segment of a workspace path, used in notification bodies. */
function workspaceBasename(ws: string): string {
  const parts = ws.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? ws;
}

/**
 * Fire a native notification when a root session finishes a real busy→idle
 * transition. Skips when notifications are disabled, for subagent/archived
 * sessions, and when the user is already looking at the finished session.
 */
function notifySessionFinished(ws: string, id: string, failed = false): void {
  const state = useStore.getState();
  if (state.office?.notifications?.enabled === false) return;
  const session =
    state.projectViews[ws]?.sessions.find((item) => item.id === id) ??
    state.sessions.find((item) => item.id === id);
  if (!session) return;
  if (session.parentID || session.time?.archived) return;

  const viewing =
    currentWorkspace(state) === ws &&
    state.selectedSession === id &&
    typeof document !== 'undefined' &&
    document.hasFocus();
  if (viewing) return;

  const label = session.title || session.agent || 'Session';
  const title = failed ? 'Task failed' : 'Task complete';
  const body = `${label} · ${workspaceBasename(ws)}`;
  void showNotification({ title, body, workspace: ws, sessionID: id }).catch(() => {});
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
  activeWorkspace: '',
  projectViews: {},
  composerDrafts: {},
  sendingWorkspaces: {},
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
    const current = get();
    const prevActive = current.activeWorkspace || (current.office ? activeWorkspaceOf(current.office) : '');
    const nextActive = activeWorkspaceOf(office);
    const projects = projectsOf(office);
    const views = { ...current.projectViews };

    const activeChanged = prevActive !== nextActive;

    // Persist the current mirrors into the project we are leaving so its
    // sessions/selection survive a round-trip. Never wipe another project.
    if (prevActive && activeChanged) {
      const prevView = views[prevActive] ?? emptyView(prevActive);
      views[prevActive] = {
        ...prevView,
        workspace: prevActive,
        agents: current.agents,
        providers: current.providers,
        sessions: current.sessions,
        selectedSession: current.selectedSession,
        openTabs: current.openTabs,
        mode: current.mode,
        model: current.model,
        ready: current.ready,
      };
    }

    // Ensure a view exists for the new active project and every open project.
    // When the active project is unchanged and only the top-level mirrors were
    // populated (legacy snapshot), seed its view from those mirrors so we do
    // not refetch state we already have.
    if (nextActive && !views[nextActive]) {
      views[nextActive] =
        nextActive === prevActive
          ? { ...viewOf(current, nextActive), workspace: nextActive }
          : emptyView(nextActive);
    }
    for (const project of projects) {
      if (!views[project.workspace]) views[project.workspace] = emptyView(project.workspace);
    }
    // Drop views for projects that are no longer open.
    const openWorkspaces = new Set(projects.map((project) => project.workspace));
    if (nextActive) openWorkspaces.add(nextActive);
    for (const ws of Object.keys(views)) {
      if (!openWorkspaces.has(ws)) delete views[ws];
    }

    if (force && nextActive && views[nextActive]) {
      views[nextActive] = { ...views[nextActive], loaded: false };
    }

    const view = views[nextActive] ?? emptyView(nextActive);
    const nextProject = projects.find((project) => project.workspace === nextActive);
    const nextStatus = nextProject?.status ?? office.status;
    const prevStatus = current.office?.status;
    const ready = nextStatus === 'active' ? view.ready : true;

    if (activeChanged || prevStatus !== nextStatus || force) workspaceEpoch++;

    set({
      office,
      activeWorkspace: nextActive,
      projectViews: views,
      ...applyActiveView(nextActive, views),
      ready,
    });

    // Active project: (re)load when it just became active, came online, was
    // forced, or has never been loaded.
    if (
      nextStatus === 'active' &&
      (activeChanged || prevStatus !== 'active' || force || !view.loaded)
    ) {
      void loadProject(nextActive, force);
    }

    // Background projects that are online but not yet hydrated.
    for (const project of projects) {
      if (project.workspace === nextActive) continue;
      if (project.status !== 'active') continue;
      const otherView = views[project.workspace];
      if (otherView && !otherView.loaded) void loadProject(project.workspace);
    }
  },

  activateProject: async (ws) => {
    try {
      const next = await activateProjectBridge(ws);
      get().syncOffice(next, true);
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Could not switch project', 'err');
    }
  },

  openProject: async (ws) => {
    try {
      const next = await openProjectBridge(ws);
      get().syncOffice(next, true);
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Could not open project', 'err');
    }
  },

  closeProject: async (ws) => {
    try {
      const next = await closeProjectBridge(ws);
      get().syncOffice(next, true);
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Could not close project', 'err');
    }
  },

  setSessions: (sessions, ws) => {
    const current = get();
    const targetWs = ws ?? currentWorkspace(current);
    if (!targetWs) return;
    const view = viewOf(current, targetWs);
    const sorted = scopeSessions(sessions, targetWs);
    const root = firstRoot(sorted);
    const nextView: ProjectView = { ...view, workspace: targetWs, sessions: sorted };
    if (!nextView.mode && root?.agent) {
      nextView.mode = root.agent;
    }
    if (!nextView.model && root?.model?.providerID && root.model.id) {
      nextView.model = { providerID: root.model.providerID, modelID: root.model.id };
    }
    if (nextView.selectedSession && !sorted.some((s) => s.id === nextView.selectedSession)) {
      nextView.selectedSession = null;
    }
    const views = { ...current.projectViews, [targetWs]: nextView };
    const patch: Partial<Store> = { projectViews: views };
    if (targetWs === currentWorkspace(current)) {
      Object.assign(patch, applyActiveView(targetWs, views));
    }
    set(patch);
  },

  upsertSession: (session, ws) => {
    const current = get();
    const active = currentWorkspace(current);
    const targetWs = ws ?? session.directory ?? active;
    if (!targetWs) return;
    const view = viewOf(current, targetWs);
    const sessions = view.sessions;
    const idx = sessions.findIndex((s) => s.id === session.id);
    let nextSessions: OpencodeSession[];
    if (idx === -1) {
      nextSessions = [session, ...sessions];
    } else {
      const next = sessions.slice();
      next[idx] = { ...next[idx], ...session };
      nextSessions = next;
    }
    nextSessions = nextSessions.toSorted(
      (a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0),
    );
    const nextView: ProjectView = { ...view, workspace: targetWs, sessions: nextSessions };
    const views = { ...current.projectViews, [targetWs]: nextView };
    const patch: Partial<Store> = { projectViews: views };
    if (targetWs === active) Object.assign(patch, applyActiveView(targetWs, views));
    set(patch);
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
      const passWs =
        permission.workspace && permission.workspace !== currentWorkspace(get())
          ? permission.workspace
          : undefined;
      void callReplyPermission(
        permission.sessionID,
        permission.id,
        'always',
        passWs,
      ).catch(() => {});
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
    // A question from a background project must not steal the active terminal.
    if (question.workspace && question.workspace !== currentWorkspace(get())) return;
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
      const passWs =
        question.workspace && question.workspace !== currentWorkspace(get())
          ? question.workspace
          : undefined;
      await callReplyQuestion(question.sessionID, question.id, answers, passWs);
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
      const passWs =
        question.workspace && question.workspace !== currentWorkspace(get())
          ? question.workspace
          : undefined;
      await callRejectQuestion(question.sessionID, question.id, passWs);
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
    const ws = currentWorkspace(state);
    if (promptInFlight.has(ws)) return;
    promptInFlight.add(ws);
    set({
      sendingWorkspaces: { ...(get().sendingWorkspaces ?? {}), [ws]: true },
    });
    const startEpoch = workspaceEpoch;
    let busyTargetId: string | null = null;
    try {
      const view = viewOf(state, ws);
      const inWorkspace = (session: OpencodeSession) => sessionInWorkspace(session, ws);

      // Only reuse a selection that actually belongs to the active project.
      let target = view.selectedSession
        ? view.sessions.find((s) => s.id === view.selectedSession && inWorkspace(s))
        : undefined;

      if (!target) {
        const roots = view.sessions.filter(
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
          get().upsertSession(created, ws);
          target = created;
          updateView(ws, { selectedSession: created.id });
        }
      }
      if (!target) throw new Error('Could not create a session');
      // Last line of defence: never prompt a session in another project.
      if (!inWorkspace(target)) throw new Error('Session belongs to another workspace');
      if (
        startEpoch !== workspaceEpoch ||
        get().office?.status !== 'active' ||
        currentWorkspace(get()) !== ws
      ) {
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

      // No workspace arg: the prompt is routed to the active project's server.
      const res = await request('POST', `/session/${encodeURIComponent(target.id)}/prompt_async`, body);
      if (!res.ok) throw new Error(res.error || `Prompt failed (${res.status})`);

      updateView(ws, { selectedSession: target.id });
      set({ logsOpen: true });
      get().closeHistory();
    } catch (err) {
      if (busyTargetId) get().setSessionBusy(busyTargetId, false);
      get().pushToast(err instanceof Error ? err.message : 'Prompt failed', 'err');
    } finally {
      promptInFlight.delete(ws);
      set({
        sendingWorkspaces: { ...(get().sendingWorkspaces ?? {}), [ws]: false },
      });
    }
  },

  updateComposerDraft: (patch, ws) => {
    const target = ws ?? currentWorkspace(get());
    if (!target) return;
    const drafts = get().composerDrafts ?? {};
    const current = drafts[target] ?? { text: '', attachments: [] };
    set({ composerDrafts: { ...drafts, [target]: { ...current, ...patch } } });
  },

  openSession: (id) => {
    const state = get();
    const ws = currentWorkspace(state);
    const view = viewOf(state, ws);
    const session = view.sessions.find((s) => s.id === id);
    // Refuse sessions that belong to a different project.
    if (session && !sessionInWorkspace(session, ws)) return;
    const tabs = view.openTabs.includes(id) ? view.openTabs : [...view.openTabs, id];
    updateView(ws, { selectedSession: id, openTabs: tabs });
    set({ logsOpen: true });
    void get().loadMessages(id);
  },

  closeSession: () => {
    updateView(currentWorkspace(get()), { selectedSession: null });
    set({ logsOpen: false });
  },

  closeTab: (id) => {
    const state = get();
    const ws = currentWorkspace(state);
    const view = viewOf(state, ws);
    const tabs = view.openTabs.filter((t) => t !== id);
    let next = view.selectedSession;
    if (next === id) {
      next = tabs.at(-1) ?? null;
    }
    updateView(ws, { openTabs: tabs, selectedSession: next });
    set({ logsOpen: next != null && state.logsOpen });
    if (next) void get().loadMessages(next);
  },

  loadMessages: async (id, limit, ws) => {
    const state = get();
    const active = currentWorkspace(state);
    const targetWs = ws ?? findOwningWorkspace(state, id) ?? active;
    // The bridge targets the active project by default; only pass a workspace
    // for a background project (keeps default-call assertions intact).
    const passWs = targetWs && targetWs !== active ? targetWs : undefined;
    try {
      const list = await callListMessages(id, limit, passWs);
      set({ messages: { ...get().messages, [id]: list } });
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Could not load messages', 'err');
    }
  },

  /** Seed each active session with the tail of its transcript (bubble summaries). */
  prefetchMessages: async (ids) => {
    const state = get();
    const active = currentWorkspace(state);
    const missing = ids.filter((id) => id && !get().messages[id]);
    if (missing.length === 0) return;

    // Group sessions by owning project so background transcripts are fetched
    // from the correct server.
    const groups = new Map<string, string[]>();
    for (const id of missing) {
      const ws = findOwningWorkspace(state, id) ?? active;
      const bucket = groups.get(ws);
      if (bucket) bucket.push(id);
      else groups.set(ws, [id]);
    }

    await Promise.all(
      [...groups.entries()].flatMap(([ws, list]) =>
        list.map(async (id) => {
          const passWs = ws && ws !== active ? ws : undefined;
          try {
            const tail =
              passWs !== undefined
                ? await listMessages(id, 8, passWs)
                : await listMessages(id, 8);
            if (!get().messages[id]) {
              set({ messages: { ...get().messages, [id]: tail } });
            }
          } catch {
            /* non-fatal: bubble falls back to "Waiting…" */
          }
        }),
      ),
    );
  },

  abort: async (id) => {
    const state = get();
    const active = currentWorkspace(state);
    const owning = findOwningWorkspace(state, id);
    const passWs = owning && owning !== active ? owning : undefined;
    try {
      await callAbort(id, passWs);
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
      const passWs =
        permission.workspace && permission.workspace !== currentWorkspace(get())
          ? permission.workspace
          : undefined;
      await callReplyPermission(permission.sessionID, permission.id, response, passWs);
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Permission reply failed', 'err');
      set({ permissions: [...get().permissions, permission] });
    }
  },

  toggleAutoApprove: () => {
    const next = !get().autoApprove;
    set({ autoApprove: next });
    if (next) {
      const active = currentWorkspace(get());
      for (const p of get().permissions) {
        const passWs = p.workspace && p.workspace !== active ? p.workspace : undefined;
        void callReplyPermission(p.sessionID, p.id, 'always', passWs).catch(() => {});
      }
      set({ permissions: [] });
    }
  },

  setMode: (mode) => {
    const ws = currentWorkspace(get());
    if (ws) updateView(ws, { mode });
    else set({ mode });
  },
  setModel: (model) => {
    const ws = currentWorkspace(get());
    if (ws) updateView(ws, { model });
    else set({ model });
  },
  setVariant: (variant) => set({ variant }),

  toggleHistory: () => set({ historyOpen: !get().historyOpen }),
  closeHistory: () => set({ historyOpen: false }),

  setLogsOpen: (open) => set({ logsOpen: open }),
  toggleLogs: () => set({ logsOpen: !get().logsOpen }),

  refreshSessions: async () => {
    const state = get();
    const ws = currentWorkspace(state);
    const seq = ++sessionListSeq;
    try {
      const sessions = await listSessions();
      if (seq !== sessionListSeq) return;
      if (Array.isArray(sessions)) get().setSessions(sessions, ws || undefined);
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
    const ws = currentWorkspace(state);
    try {
      const created = await apiPost<OpencodeSession>('/session', {
        title: 'Office Session',
        agent: state.mode || 'orchestrator',
      });
      if (!created?.id) throw new Error('Could not create a session');
      if (!sessionInWorkspace(created, ws)) {
        throw new Error('Server created a session in another workspace');
      }
      sessionListSeq++;
      get().upsertSession(created, ws);
      const view = viewOf(get(), ws);
      const tabs = view.openTabs.includes(created.id)
        ? view.openTabs
        : [...view.openTabs, created.id];
      updateView(ws, { selectedSession: created.id, openTabs: tabs });
      set({ historyOpen: false, logsOpen: true });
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
      const ws = currentWorkspace(get());
      const office = await restartServer(ws || undefined);
      get().syncOffice(office, true);
      if (office.status !== 'active') set({ ready: true });
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Restart failed', 'err');
      set({ ready: true });
    }
  },
}));

/* ------------------------------- helpers -------------------------------- */

async function fetchAgents(ws?: string): Promise<AgentInfo[]> {
  try {
    const agents = await apiGet<AgentInfo[]>('/agent', ws);
    return Array.isArray(agents) ? agents : [];
  } catch {
    return [];
  }
}

async function fetchProviders(ws?: string): Promise<ProvidersResponse | null> {
  try {
    const providers = await apiGet<ProvidersResponse>('/config/providers', ws);
    return providers?.providers ? providers : null;
  } catch {
    return null;
  }
}

async function fetchSessions(ws?: string): Promise<OpencodeSession[] | null> {
  try {
    const sessions = await listSessions(ws);
    return Array.isArray(sessions) ? sessions : null;
  } catch {
    /* server might still be warming */
    return null;
  }
}

/**
 * Load agents/providers/sessions for one project. Results are discarded when a
 * newer load for the same project started while waiting, so a slow request can
 * never overwrite fresher data. Other projects are untouched.
 */
async function loadProject(ws: string, _force = false): Promise<void> {
  if (!ws) return;
  const seq = (projectLoadSeq[ws] ?? 0) + 1;
  projectLoadSeq[ws] = seq;

  const [agents, providers, sessions] = await Promise.all([
    fetchAgents(ws),
    fetchProviders(ws),
    fetchSessions(ws),
  ]);
  if (projectLoadSeq[ws] !== seq) return;

  const state = useStore.getState();
  const view = viewOf(state, ws);
  const scoped = sessions ? scopeSessions(sessions, ws) : view.sessions;
  const root = firstRoot(scoped);
  const nextView: ProjectView = {
    ...view,
    workspace: ws,
    agents,
    providers: providers ?? view.providers,
    sessions: scoped,
    loaded: true,
    ready: true,
  };
  if (!nextView.mode && root?.agent) {
    nextView.mode = root.agent;
  }
  if (!nextView.model && root?.model?.providerID && root.model.id) {
    nextView.model = { providerID: root.model.providerID, modelID: root.model.id };
  }
  if (
    nextView.selectedSession &&
    !scoped.some((session) => session.id === nextView.selectedSession)
  ) {
    nextView.selectedSession = null;
  }

  const latest = useStore.getState();
  const views = { ...latest.projectViews, [ws]: nextView };
  const patch: Partial<Store> = { projectViews: views };
  if (ws === currentWorkspace(latest)) {
    Object.assign(patch, applyActiveView(ws, views));
  }
  useStore.setState(patch);
}

function handleEvent(event: EventEnvelope<Record<string, unknown>>) {
  const store = useStore.getState();
  const props = event.properties ?? {};
  const ws = event.workspace ?? currentWorkspace(store);

  switch (event.type) {
    case 'session.created':
    case 'session.updated': {
      const info = (props.info as OpencodeSession) ?? (props.session as OpencodeSession);
      if (info?.id) store.upsertSession(info, ws);
      break;
    }
    case 'session.deleted': {
      const info = (props.info as OpencodeSession) ?? (props.session as OpencodeSession);
      const id = info?.id ?? (props.sessionID as string);
      if (id) {
        removeSessionFromViews(id);
        store.setSessionBusy(id, false);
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
        sessionRefetchSoon(ws);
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
      if (permission) store.setPermission({ ...permission, workspace: ws });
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
      if (question) store.setQuestion({ ...question, workspace: ws });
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
        const wasBusy = Boolean(store.busySessions[id]);
        store.setSessionBusy(id, false);
        if (wasBusy) notifySessionFinished(ws, id);
        sessionRefetchSoon(ws);
      }
      break;
    }
    case 'session.status': {
      const id = (props.sessionID as string) ?? ((props.info as OpencodeSession)?.id as string);
      if (id) {
        const status = readSessionStatus(props)?.toLowerCase() ?? null;
        if (status && BUSY_STATUSES.has(status)) store.setSessionBusy(id, true);
        else if (status && IDLE_STATUSES.has(status)) {
          const wasBusy = Boolean(store.busySessions[id]);
          store.setSessionBusy(id, false);
          if (wasBusy) notifySessionFinished(ws, id);
        }
        sessionRefetchSoon(ws);
      }
      break;
    }
    case 'session.error': {
      const id = (props.sessionID as string) ?? ((props.info as OpencodeSession)?.id as string);
      if (id) {
        const wasBusy = Boolean(store.busySessions[id]);
        store.setSessionBusy(id, false);
        if (wasBusy) notifySessionFinished(ws, id, true);
        const err = props.error as { message?: string } | undefined;
        if (err?.message) store.pushToast(err.message, 'err');
        sessionRefetchSoon(ws);
      }
      break;
    }
    case 'catalog.updated': {
      void loadProject(ws, true);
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
    for (const timer of Object.values(refetchTimers)) clearTimeout(timer);
    for (const key of Object.keys(refetchTimers)) delete refetchTimers[key];
  });
}
