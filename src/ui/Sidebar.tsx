import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useStore } from '../state/store';
import {
  activateProject as bridgeActivateProject,
  closeProject as bridgeCloseProject,
  openProject as bridgeOpenProject,
  pickWorkspace,
  setWorkspace as bridgeSetWorkspace,
} from '../lib/office';
import { agentLabel, normalizeWorkspacePath, relativeTime, sessionInWorkspace } from '../lib/format';
import type { AgentInfo, ChatMessage, OpencodeSession, ProvidersResponse } from '../lib/office';
import type { ProjectState } from '../shared/types';
import { UsageBattery } from './UsageBattery';
import { WorkspaceMenu } from './WorkspaceMenu';
import { Icon } from './Icon';
import type { RailView } from './IconRail';

export type SidebarSection = 'agents' | 'sessions';

interface Props {
  /** The rail view currently in focus; decides whether the list is Projects or Sessions. */
  activeView?: RailView;
  focusSection?: SidebarSection | null;
  focusTick?: number;
}

interface Tokens {
  input?: number;
  output?: number;
  reasoning?: number;
  total?: number;
  cache?: { read?: number };
}

/** Per-project view slice owned by the multi-project store. */
interface ProjectViewSlice {
  sessions?: OpencodeSession[];
  selectedSession?: string | null;
  openTabs?: string[];
  agents?: AgentInfo[];
  providers?: ProvidersResponse | null;
  mode?: string;
  model?: { providerID: string; modelID: string } | null;
  ready?: boolean;
}

/** The new store surface is landing in a parallel lane; read it defensively. */
interface MultiProjectStore {
  projectViews?: Record<string, ProjectViewSlice>;
  activateProject?: (ws: string) => Promise<unknown> | void;
  openProject?: (ws: string) => Promise<unknown> | void;
  closeProject?: (ws: string) => Promise<unknown> | void;
}

const MAX_OPEN_PROJECTS = 5;

const PROJECT_STATUS_LABEL: Record<ProjectState['status'], string> = {
  idle: 'Idle',
  starting: 'Starting',
  active: 'Active',
  disconnected: 'Disconnected',
  error: 'Error',
};

function storeActions(): MultiProjectStore {
  return useStore.getState() as unknown as MultiProjectStore;
}

/** Prefer the dedicated bridge calls, falling back to the legacy shim. */
async function bridgeActivate(dir: string) {
  if (typeof bridgeActivateProject === 'function') return bridgeActivateProject(dir);
  if (typeof bridgeOpenProject === 'function') return bridgeOpenProject(dir);
  return bridgeSetWorkspace(dir);
}

async function bridgeOpen(dir: string) {
  if (typeof bridgeOpenProject === 'function') return bridgeOpenProject(dir);
  return bridgeSetWorkspace(dir);
}

function initials(name: string): string {
  const clean = name.replace(/[-_]+/g, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const value = `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  return value || name.slice(0, 2).toUpperCase();
}

function avatarStyle(name: string): CSSProperties {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) % 360;
  return {
    background: `hsl(${hash} 22% 20%)`,
    color: `hsl(${hash} 55% 76%)`,
    borderColor: `hsl(${hash} 30% 32%)`,
  };
}

function roleFor(agent: AgentInfo | undefined): string {
  if (agent?.mode === 'subagent') return 'Subagent';
  if (agent?.mode === 'primary' || agent?.name === 'orchestrator') return 'Primary';
  return 'Agent';
}

function displayName(name: string): string {
  const clean = name.replace(/[-_]+/g, ' ').trim();
  if (!clean) return 'Agent';
  return clean
    .split(/\s+/)
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

function basename(path: string): string {
  const clean = path.replace(/[/\\]+$/, '');
  if (!clean) return path || '';
  return clean.split(/[/\\]/).pop() || clean;
}

function parentPath(path: string): string {
  const clean = path.replace(/[/\\]+$/, '');
  const index = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return index > 0 ? clean.slice(0, index) : '';
}

function modelLabel(
  agent: AgentInfo | undefined,
  session: OpencodeSession | undefined,
  providers: ProvidersResponse | null,
): string | null {
  const modelId = agent?.model?.modelID ?? session?.model?.id ?? null;
  const providerId = agent?.model?.providerID ?? session?.model?.providerID ?? null;
  if (!modelId) return null;
  const provider = providers?.providers.find((entry) => entry.id === providerId);
  return provider?.models?.[modelId]?.name ?? modelId;
}

function modelLimit(
  agent: AgentInfo | undefined,
  session: OpencodeSession | undefined,
  providers: ProvidersResponse | null,
): number | null {
  const modelId = agent?.model?.modelID ?? session?.model?.id ?? null;
  const providerId = agent?.model?.providerID ?? session?.model?.providerID ?? null;
  if (!modelId) return null;
  const provider = providers?.providers.find((entry) => entry.id === providerId);
  return provider?.models?.[modelId]?.limit?.context ?? null;
}

function usageTokens(list: ChatMessage[] | undefined): Tokens | null {
  if (!list?.length) return null;
  const last = list.findLast(
    (message) => message.role === 'assistant' && Boolean((message as { tokens?: Tokens }).tokens),
  );
  return (last as { tokens?: Tokens } | undefined)?.tokens ?? null;
}

function contextPercent(
  agent: AgentInfo | undefined,
  session: OpencodeSession | undefined,
  messages: Record<string, ChatMessage[]>,
  providers: ProvidersResponse | null,
): number | null {
  if (!session) return null;
  const tokens = usageTokens(messages[session.id]);
  if (!tokens) return null;
  const used =
    tokens.total ??
    (tokens.input ?? 0) +
      (tokens.cache?.read ?? 0) +
      (tokens.output ?? 0) +
      (tokens.reasoning ?? 0);
  const cap = modelLimit(agent, session, providers);
  if (!used || !cap || cap <= 0) return null;
  return Math.round(Math.min(1, used / cap) * 100);
}

interface AgentRow {
  key: string;
  name: string;
  label: string;
  role: string;
  model: string | null;
  context: number | null;
  status: 'Working' | 'Idle' | 'Sleeping';
  session: OpencodeSession | null;
  initials: string;
  avatar: CSSProperties;
}

export function Sidebar({ activeView = 'room', focusSection = null, focusTick = 0 }: Props) {
  const office = useStore((s) => s.office);
  const agents = useStore((s) => s.agents);
  const providers = useStore((s) => s.providers);
  const sessions = useStore((s) => s.sessions);
  const messages = useStore((s) => s.messages);
  const busySessions = useStore((s) => s.busySessions);
  const questions = useStore((s) => s.questions);
  const selectedSession = useStore((s) => s.selectedSession);
  const openSession = useStore((s) => s.openSession);
  const newSession = useStore((s) => s.newSession);
  const pushToast = useStore((s) => s.pushToast);
  const projectViews = useStore(
    (s) => (s as unknown as MultiProjectStore).projectViews,
  );

  const [agentsOpen, setAgentsOpen] = useState(true);
  const [sessionsOpen, setSessionsOpen] = useState(true);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const agentsRef = useRef<HTMLElement | null>(null);
  const sessionsRef = useRef<HTMLElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const workspace = office?.workspace ?? '';
  const activeWorkspace = office?.activeWorkspace ?? workspace;
  const activeKey = normalizeWorkspacePath(activeWorkspace);
  const serverActive = office?.status === 'active';

  // Room shows the fleet of open projects; Sessions keeps the active project's list.
  const showProjects = activeView !== 'sessions' && activeView !== 'agents';
  const showSessions = activeView === 'sessions';

  /**
   * Prefer the bridge's project registry; fall back to a single synthetic row
   * for the active workspace while the store becomes multi-project aware.
   */
  const projects = useMemo<ProjectState[]>(() => {
    const listed = office?.projects ?? [];
    if (listed.length > 0) return listed;
    if (!activeWorkspace) return [];
    return [
      {
        workspace: activeWorkspace,
        status: office?.status ?? 'idle',
        serverUrl: office?.serverUrl ?? null,
        port: office?.port ?? null,
        version: office?.version,
        error: office?.error,
      },
    ];
  }, [office, activeWorkspace]);

  /** Sessions shown for a project: its own view slice, else the active list. */
  const sessionsFor = useCallback(
    (ws: string): OpencodeSession[] => {
      const slice = projectViews?.[ws]?.sessions;
      if (slice) return slice;
      if (normalizeWorkspacePath(ws) === activeKey) {
        return sessions.filter((session) => !session.time?.archived);
      }
      return [];
    },
    [projectViews, activeKey, sessions],
  );

  const scopedSessions = useMemo(
    () =>
      sessions
        .filter((session) => !session.time?.archived && sessionInWorkspace(session, workspace))
        .toSorted(
          (a, b) =>
            (b.time?.updated ?? b.time?.created ?? 0) - (a.time?.updated ?? a.time?.created ?? 0),
        ),
    [sessions, workspace],
  );

  const scopedQuestionSessionIds = useMemo(() => {
    const ids = new Set(scopedSessions.map((session) => session.id));
    return new Set(
      questions
        .filter((question) => ids.has(question.sessionID))
        .map((question) => question.sessionID),
    );
  }, [questions, scopedSessions]);

  const scopedQuestionCount = useMemo(() => {
    const ids = new Set(scopedSessions.map((session) => session.id));
    return questions.filter((question) => ids.has(question.sessionID)).length;
  }, [questions, scopedSessions]);

  const agentRows = useMemo<AgentRow[]>(() => {
    const configured = agents.filter((agent) => !agent.hidden);
    const byName = new Map(configured.map((agent) => [agent.name, agent] as const));
    const extraNames = Array.from(
      new Set(
        scopedSessions
          .map((session) => session.agent)
          .filter((name): name is string => Boolean(name) && !byName.has(name as string)),
      ),
    );
    const ordered = [
      ...configured
        .filter((agent) => agent.name === 'orchestrator')
        .concat(configured.filter((agent) => agent.name !== 'orchestrator')),
      ...extraNames,
    ];
    const seen = new Set<string>();

    return ordered
      .filter((entry) => {
        const name = typeof entry === 'string' ? entry : entry.name;
        if (seen.has(name)) return false;
        seen.add(name);
        return true;
      })
      .map((entry) => {
        const name = typeof entry === 'string' ? entry : entry.name;
        const agent = typeof entry === 'string' ? undefined : entry;
        const agentSessions = scopedSessions.filter((session) => session.agent === name);
        const session = agentSessions[0] ?? null;
        const working = agentSessions.some((candidate) => busySessions[candidate.id]);
        const status: AgentRow['status'] = working
          ? 'Working'
          : agentSessions.length === 0
            ? 'Sleeping'
            : 'Idle';
        return {
          key: name,
          name,
          label: displayName(name),
          role: roleFor(agent),
          model: modelLabel(agent, session ?? undefined, providers),
          context: contextPercent(agent, session ?? undefined, messages, providers),
          status,
          session,
          initials: initials(displayName(name)),
          avatar: avatarStyle(name),
        };
      });
  }, [agents, scopedSessions, busySessions, messages, providers]);

  const statusText =
    office?.status === 'active'
      ? 'Connected'
      : office?.status === 'starting'
        ? 'Starting…'
        : office?.status === 'error'
          ? 'Server error'
          : office?.status === 'idle'
            ? 'No project open'
            : 'Disconnected';
  const statusTone =
    office?.status === 'active'
      ? 'is-connected'
      : office?.status === 'starting'
        ? 'is-starting'
        : office?.status === 'idle'
          ? 'is-idle'
          : 'is-disconnected';

  useEffect(() => {
    if (!focusSection) return;
    if (focusSection === 'agents') setAgentsOpen(true);
    if (focusSection === 'sessions') setSessionsOpen(true);
    const target = focusSection === 'agents' ? agentsRef.current : sessionsRef.current;
    const timer = window.setTimeout(() => {
      target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusSection, focusTick]);

  const openAgent = (row: AgentRow) => {
    if (!row.session) return;
    openSession(row.session.id);
  };

  /* ----------------------------- project actions ----------------------------- */

  const switchProject = useCallback(
    async (ws: string) => {
      // The active project is already running — never bounce its server.
      if (normalizeWorkspacePath(ws) === activeKey) return;
      try {
        const actions = storeActions();
        if (actions.activateProject) {
          await actions.activateProject(ws);
        } else {
          const next = await bridgeActivate(ws);
          useStore.getState().syncOffice(next, true);
        }
        pushToast(`Switched to ${basename(ws)}`, 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not switch project', 'err');
      }
    },
    [activeKey, pushToast],
  );

  const closeProjectRow = useCallback(
    async (project: ProjectState) => {
      const ws = project.workspace;
      const working = sessionsFor(ws).some((session) => busySessions[session.id]);
      if (
        working &&
        !window.confirm('This project is still working. Close it and stop its tasks?')
      ) {
        return;
      }
      try {
        const actions = storeActions();
        if (actions.closeProject) {
          await actions.closeProject(ws);
        } else {
          const next = await bridgeCloseProject(ws);
          useStore.getState().syncOffice(next, true);
        }
        pushToast(`Closed ${basename(ws)}`, 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not close project', 'err');
      }
    },
    [sessionsFor, busySessions, pushToast],
  );

  const openNewProject = useCallback(async () => {
    try {
      const picked = await pickWorkspace();
      if (!picked) return;
      const actions = storeActions();
      if (actions.openProject) {
        await actions.openProject(picked);
      } else {
        const next = await bridgeOpen(picked);
        useStore.getState().syncOffice(next, true);
      }
      pushToast(`Opened ${basename(picked)}`, 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not open project', 'err');
    }
  }, [pushToast]);

  const workingCount = (ws: string): number =>
    sessionsFor(ws).filter((session) => busySessions[session.id]).length;

  const questionCount = (ws: string): number => {
    const ids = new Set(sessionsFor(ws).map((session) => session.id));
    return questions.filter((question) => {
      const scoped = (question as { workspace?: string }).workspace;
      if (scoped && normalizeWorkspacePath(scoped) === normalizeWorkspacePath(ws)) return true;
      return ids.has(question.sessionID);
    }).length;
  };

  return (
    <aside className="os-sidebar" aria-label="Workspace">
      <div className="os-workspace-wrap" ref={workspaceRef}>
        <div className="os-workspace-head">
          <span className="os-workspace-tile" aria-hidden="true">
            <Icon name="room" size={17} />
          </span>
          <div className="os-workspace-info">
            <span className="os-workspace-name">
              {activeWorkspace ? basename(activeWorkspace) : 'No project open'}
            </span>
            <span className="os-workspace-meta">
              {activeWorkspace ? parentPath(activeWorkspace) || 'Local workspace' : 'Open a folder to begin'}
            </span>
          </div>
          <button
            type="button"
            className="os-icon-btn"
            data-testid="sidebar-workspace-button"
            aria-label="Switch workspace"
            aria-haspopup="menu"
            aria-expanded={workspaceMenuOpen}
            title="Switch workspace"
            onClick={() => setWorkspaceMenuOpen((open) => !open)}
          >
            <Icon name="chevron-down" size={15} />
          </button>
        </div>
        {workspaceMenuOpen && (
          <WorkspaceMenu containerRef={workspaceRef} onClose={() => setWorkspaceMenuOpen(false)} />
        )}
      </div>

      <div className="os-side-scroll">
        <section className="os-side-section" ref={agentsRef} aria-label="Agents">
          <button
            type="button"
            className="os-section-toggle"
            aria-expanded={agentsOpen}
            onClick={() => setAgentsOpen((open) => !open)}
          >
            <Icon name={agentsOpen ? 'chevron-down' : 'chevron-right'} size={13} />
            <span>Agents</span>
            <span className="os-count">{agentRows.length}</span>
          </button>
          {agentsOpen && (
            <div className="os-agent-list">
              {agentRows.length === 0 && <div className="os-empty">No agents configured.</div>}
              {agentRows.map((row) => (
                <button
                  type="button"
                  key={row.key}
                  className={`os-agent-row${selectedSession && row.session?.id === selectedSession ? ' is-selected' : ''}`}
                  onClick={() => openAgent(row)}
                  disabled={!row.session}
                  title={row.session ? `Open ${row.label} session` : `${row.label} has no session in this workspace`}
                  aria-label={row.session ? `Open ${row.label} session` : `${row.label} has no session in this workspace`}
                >
                  <span className="os-avatar" style={row.avatar} aria-hidden="true">
                    {row.initials}
                    <span className={`os-presence ${row.status.toLowerCase()}`} aria-hidden="true" />
                  </span>
                  <span className="os-agent-main">
                    <span className="os-agent-line">
                      <span className="os-agent-name">{row.label}</span>
                      <span className={`os-agent-status is-${row.status.toLowerCase()}`}>
                        <span className={`os-dot ${row.status === 'Working' ? 'is-live' : row.status === 'Sleeping' ? 'is-sleep' : 'is-idle'}`} />
                        {row.status}
                      </span>
                    </span>
                    <span className="os-agent-meta">
                      <span className="os-agent-role">{row.role}</span>
                      {row.model && <span className="os-model-chip">{row.model}</span>}
                      {row.context != null && (
                        <span className="os-context" title={`${row.context}% of the model context window in the latest turn`}>
                          <span className="os-context-bar"><i style={{ width: `${row.context}%` }} /></span>
                          {row.context}%
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {showProjects && (
          <>
            <div className="os-side-rule" />

            <section className="os-side-section" aria-label="Projects">
              <button
                type="button"
                className="os-section-toggle"
                aria-expanded={projectsOpen}
                onClick={() => setProjectsOpen((open) => !open)}
              >
                <Icon name={projectsOpen ? 'chevron-down' : 'chevron-right'} size={13} />
                <span>Projects</span>
                <span className="os-count">{projects.length}</span>
                <span
                  className="os-project-cap"
                  title={`Up to ${MAX_OPEN_PROJECTS} projects can stay open at once`}
                >
                  max {MAX_OPEN_PROJECTS}
                </span>
              </button>
              {projectsOpen && (
                <div className="os-project-list">
                  {projects.length === 0 && (
                    <div className="os-empty">No project open. Open a folder to start.</div>
                  )}
                  {projects.map((project) => {
                    const ws = project.workspace;
                    const isActive = normalizeWorkspacePath(ws) === activeKey;
                    const status = project.status ?? 'idle';
                    const working = workingCount(ws);
                    const askCount = questionCount(ws);
                    return (
                      <div
                        key={ws}
                        className={`os-project-row${isActive ? ' is-active' : ''}`}
                        data-testid="project-row"
                        data-workspace={ws}
                        data-active={isActive ? 'true' : undefined}
                        data-status={status}
                        role="button"
                        tabIndex={0}
                        aria-current={isActive ? 'true' : undefined}
                        aria-label={`${basename(ws)} project${isActive ? ', active' : ''}`}
                        title={project.error || ws}
                        onClick={() => void switchProject(ws)}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            void switchProject(ws);
                          }
                        }}
                      >
                        <span className="os-project-icon" aria-hidden="true">
                          <Icon name="room" size={14} />
                        </span>
                        <span className="os-project-main">
                          <span className="os-project-name">{basename(ws)}</span>
                          <span className="os-project-path">{parentPath(ws) || 'Local project'}</span>
                        </span>
                        <span className="os-project-badges">
                          {working > 0 && (
                            <span
                              className="os-project-working"
                              title={`${working} session${working === 1 ? '' : 's'} working`}
                            >
                              <span className="os-dot is-live" aria-hidden="true" />
                              {working}
                            </span>
                          )}
                          {askCount > 0 && (
                            <span
                              className="os-project-question"
                              data-testid="project-question-badge"
                              title={`${askCount} pending question${askCount === 1 ? '' : 's'}`}
                            >
                              {askCount}
                            </span>
                          )}
                          <span
                            className={`os-project-status is-${status}`}
                            data-testid="project-status"
                            title={`Server ${PROJECT_STATUS_LABEL[status]}`}
                            aria-label={`Server ${PROJECT_STATUS_LABEL[status]}`}
                          />
                          <button
                            type="button"
                            className="os-project-close"
                            data-testid="project-close"
                            aria-label={`Close ${basename(ws)} project`}
                            title="Close project"
                            onClick={(event) => {
                              event.stopPropagation();
                              void closeProjectRow(project);
                            }}
                          >
                            <Icon name="x" size={12} />
                          </button>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
              <button
                type="button"
                className="os-new-session os-project-open"
                data-testid="project-open"
                onClick={() => void openNewProject()}
                title={`Open a folder as a new project (max ${MAX_OPEN_PROJECTS} open)`}
              >
                <Icon name="plus" size={14} />
                Open project
              </button>
            </section>
          </>
        )}

        {showSessions && (
          <>
            <div className="os-side-rule" />

            <section className="os-side-section" ref={sessionsRef} aria-label="Sessions">
              <button
                type="button"
                className="os-section-toggle"
                aria-expanded={sessionsOpen}
                onClick={() => setSessionsOpen((open) => !open)}
              >
                <Icon name={sessionsOpen ? 'chevron-down' : 'chevron-right'} size={13} />
                <span>Sessions</span>
                <span className="os-count">{scopedSessions.length}</span>
                {scopedQuestionCount > 0 && (
                  <span className="os-question-count" data-testid="sessions-question-count">
                    {scopedQuestionCount} question{scopedQuestionCount === 1 ? '' : 's'}
                  </span>
                )}
              </button>
              {sessionsOpen && (
                <div className="os-session-list">
                  {scopedSessions.length === 0 && <div className="os-empty">No sessions in this project.</div>}
                  {scopedSessions.map((session) => {
                    const parent = session.parentID
                      ? scopedSessions.find((candidate) => candidate.id === session.parentID)
                      : undefined;
                    const active = session.id === selectedSession;
                    const live = Boolean(busySessions[session.id]);
                    const hasQuestion = scopedQuestionSessionIds.has(session.id);
                    return (
                      <button
                        type="button"
                        key={session.id}
                        className={`os-session-row${active ? ' is-selected' : ''}`}
                        onClick={() => openSession(session.id)}
                        title={session.title || agentLabel(session)}
                      >
                        <span className="os-session-icon" aria-hidden="true">
                          <Icon name="sessions" size={13} />
                        </span>
                        <span className="os-session-main">
                          <span className="os-session-title">{session.title || agentLabel(session)}</span>
                          <span className="os-session-meta">
                            {session.parentID ? `Under ${parent ? agentLabel(parent) : 'subagent'}` : 'Root session'}
                            <span aria-hidden="true"> · </span>
                            {relativeTime(session.time?.updated ?? session.time?.created) || 'No activity'}
                          </span>
                        </span>
                        <span className="os-session-badges">
                          {hasQuestion && (
                            <span className="os-question-badge" data-testid="session-question-badge">
                              Question
                            </span>
                          )}
                          {live && <span className="os-dot is-live" title="Session live" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              <button
                type="button"
                className="os-new-session"
                onClick={() => void newSession()}
                disabled={!serverActive}
              >
                <Icon name="plus" size={14} />
                New session
              </button>
            </section>
          </>
        )}
      </div>

      <div className={`os-side-footer ${statusTone}`}>
        <div className="os-connection">
          <span className="os-connection-dot" aria-hidden="true" />
          <span className="os-connection-label">{statusText}</span>
          <span className="os-connection-detail">
            {office?.port ? `localhost:${office.port}` : 'OpenCode server'}
          </span>
        </div>
        <div className="os-usage-row">
          <span>Usage</span>
          <UsageBattery testId="usage-battery-sidebar" />
        </div>
      </div>
    </aside>
  );
}
