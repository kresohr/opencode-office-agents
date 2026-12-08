import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopBar } from './ui/TopBar';
import { OfficeCanvas, sceneToScreen, sceneView } from './ui/OfficeCanvas';
import { BottomConsole } from './ui/BottomConsole';
import { SessionTerminal } from './ui/SessionTerminal';
import { PermissionToasts } from './ui/PermissionToasts';
import { SessionTabs } from './ui/SessionTabs';
import { ConfigModal } from './ui/ConfigModal';
import { PrerequisitesDialog } from './ui/PrerequisitesDialog';
import { IconRail, type RailView } from './ui/IconRail';
import { Sidebar, type SidebarSection } from './ui/Sidebar';
import { RoomPanel } from './ui/RoomPanel';
import { FilesPanel } from './ui/FilesPanel';
import { SkillsPanel } from './ui/SkillsPanel';
import { FileEditor } from './ui/FileEditor';
import { AgentBubble, type AgentBubbleData, type BubbleIcon } from './ui/AgentBubble';
import { useStore } from './state/store';
import {
  acknowledgePrerequisites,
  checkPrerequisites,
  onNotificationClick,
  openProject as openProjectBridge,
  pickWorkspace,
  setWorkspace as setWorkspaceBridge,
} from './lib/office';
import type { PrerequisitesReport } from './shared/types';
import { agentLabel, newestPart, resolveModelName, sessionInWorkspace, summarizePart } from './lib/format';
import { buildScene, sceneSessionIds } from './lib/scene';
import './styles/prerequisites.css';

/** Actions the multi-project store lane is adding; read them defensively. */
interface MultiProjectActions {
  openProject?: (ws: string) => Promise<unknown> | void;
}

function iconFor(permission: boolean, part: ReturnType<typeof newestPart>): BubbleIcon | null {
  if (permission) return 'alert';
  if (!part) return null;
  if (part.type === 'tool') {
    const status = part.state?.status;
    if (status === 'running' || status === 'pending') return 'dots';
    if (status === 'error') return 'cross';
    if (status === 'completed') return 'check';
  }
  if (part.type === 'reasoning' || part.type === 'thinking' || part.type === 'step-start') return 'question';
  if (part.type === 'text' && part.text?.trim()) return 'dots';
  return null;
}

export default function App() {
  const hasBridge = typeof window !== 'undefined' && typeof window.office !== 'undefined';
  const office = useStore((s) => s.office);
  const ready = useStore((s) => s.ready);
  const sessions = useStore((s) => s.sessions);
  const messages = useStore((s) => s.messages);
  const permissions = useStore((s) => s.permissions);
  const busySessions = useStore((s) => s.busySessions);
  const selectedSession = useStore((s) => s.selectedSession);
  const providers = useStore((s) => s.providers);
  const storeModel = useStore((s) => s.model);
  const agents = useStore((s) => s.agents);
  const openTabs = useStore((s) => s.openTabs);
  const logsOpen = useStore((s) => s.logsOpen);
  const toast = useStore((s) => s.toast);
  const retryServer = useStore((s) => s.retryServer);
  const prefetchMessages = useStore((s) => s.prefetchMessages);
  const openSession = useStore((s) => s.openSession);
  const syncOffice = useStore((s) => s.syncOffice);
  const pushToast = useStore((s) => s.pushToast);
  const openProjectAction = useStore((s) => (s as unknown as MultiProjectActions).openProject);

  const [configOpen, setConfigOpen] = useState(false);
  const [prereqReport, setPrereqReport] = useState<PrerequisitesReport | null>(null);
  const [prereqOpen, setPrereqOpen] = useState(false);
  const [prereqError, setPrereqError] = useState('');
  const prereqCheckStarted = useRef(false);
  const [viewTick, setViewTick] = useState(0);
  const [activeRail, setActiveRail] = useState<RailView>('room');
  const [filesOpen, setFilesOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [sideFocus, setSideFocus] = useState<{ section: SidebarSection; tick: number } | null>(null);
  const focusSeq = useRef(0);
  const editingDirtyRef = useRef(false);

  const handleEditorDirty = useCallback((dirty: boolean) => {
    editingDirtyRef.current = dirty;
  }, []);

  const confirmLeaveEditor = useCallback(() => {
    if (!editingDirtyRef.current) return true;
    return window.confirm('Discard unsaved changes?');
  }, []);

  /** Runs the background tool check and keeps any failure inside the dialog. */
  const runPrereqCheck = useCallback(async (): Promise<PrerequisitesReport | null> => {
    try {
      return await checkPrerequisites();
    } catch (err) {
      setPrereqError(err instanceof Error ? err.message : 'Could not check local tools.');
      return null;
    }
  }, []);

  // First-run check: runs once, in the background, and never blocks the room.
  useEffect(() => {
    if (prereqCheckStarted.current) return;
    prereqCheckStarted.current = true;
    void runPrereqCheck().then((report) => {
      if (!report) return;
      setPrereqReport(report);
      if (!report.acknowledged || !report.allRequiredInstalled) setPrereqOpen(true);
    });
  }, [runPrereqCheck]);

  const openSystemCheck = useCallback(() => {
    setPrereqOpen(true);
    setPrereqError('');
    void runPrereqCheck().then((report) => {
      if (report) setPrereqReport(report);
    });
  }, [runPrereqCheck]);

  const closeSystemCheck = useCallback(() => {
    setPrereqOpen(false);
    // Seeing the first-run checklist once is enough: X, Escape and backdrop
    // count as acknowledged, so it only reappears if a required tool is missing.
    if (!prereqReport || prereqReport.acknowledged) return;
    void acknowledgePrerequisites()
      .then((report) => setPrereqReport(report))
      .catch(() => {});
  }, [prereqReport]);

  const handlePrereqReport = useCallback((report: PrerequisitesReport) => {
    setPrereqReport(report);
    setPrereqError('');
  }, []);

  const onViewChange = useCallback(() => setViewTick((tick) => tick + 1), []);

  const scene = useMemo(
    () => buildScene(sessions, office?.workspace, busySessions, selectedSession),
    [sessions, office?.workspace, busySessions, selectedSession],
  );

  const sceneSessionKey = useMemo(() => sceneSessionIds(scene).join(','), [scene]);
  useEffect(() => {
    if (office?.status !== 'active' || !sceneSessionKey) return;
    void prefetchMessages(sceneSessionKey.split(','));
  }, [sceneSessionKey, office?.status, prefetchMessages]);

  // Open the session behind a clicked native notification. The main process
  // already focuses the window, so a missing sessionID needs no further action.
  useEffect(() => {
    const unsubscribe = onNotificationClick(({ workspace, sessionID }) => {
      if (!sessionID) return;
      void (async () => {
        const state = useStore.getState();
        const active =
          state.activeWorkspace ||
          state.office?.activeWorkspace ||
          state.office?.workspace ||
          '';
        if (workspace && workspace !== active) {
          await state.activateProject(workspace);
        }
        state.openSession(sessionID);
      })().catch((err) => {
        useStore
          .getState()
          .pushToast(err instanceof Error ? err.message : 'Could not open notification', 'err');
      });
    });
    return unsubscribe;
  }, []);

  const busyCount = useMemo(
    () =>
      sessions.filter(
        (session) =>
          !session.time?.archived &&
          sessionInWorkspace(session, office?.workspace) &&
          Boolean(busySessions[session.id]),
      ).length,
    [sessions, office?.workspace, busySessions],
  );

  // Keep the room header and sidebar in sync: non-hidden configured agents
  // plus any agent referenced by a live in-workspace session.
  const agentCount = useMemo(() => {
    const names = new Set(agents.filter((agent) => !agent.hidden).map((agent) => agent.name));
    for (const session of sessions) {
      if (session.time?.archived) continue;
      if (!sessionInWorkspace(session, office?.workspace)) continue;
      if (session.agent) names.add(session.agent);
    }
    return names.size;
  }, [agents, sessions, office?.workspace]);
  const sessionsLive = sceneSessionIds(scene).length;

  /**
   * The orchestrator is one of the two humans baked into the room plate, so it
   * needs a single HTML bubble above its head. Robots draw their own labels on
   * the canvas.
   */
  const orchestratorBubble = useMemo<AgentBubbleData | null>(() => {
    const item = scene.orchestrator;
    if (!item) return null;
    void viewTick;

    const session = item.session;
    const part = newestPart(messages[session.id]);
    const point = sceneToScreen(item.x, item.y);
    const permission = permissions.some((item) => item.sessionID === session.id);
    const working = Boolean(busySessions[session.id]);
    const modelName = resolveModelName(session, agents, providers, storeModel);

    const candidates = [session, ...scene.robots.flatMap((robot) => (robot.session ? [robot.session] : []))];
    const latest = candidates.reduce(
      (best, candidate) =>
        (candidate.time?.updated ?? 0) > (best.time?.updated ?? 0) ? candidate : best,
      candidates[0],
    );

    const halfWidth = working ? 140 : 85;
    const minX = halfWidth + 6;
    const maxX = Math.max(minX, sceneView.cw - halfWidth - 6);
    return {
      sessionId: session.id,
      x: Math.min(Math.max(point.x, minX), maxX),
      y: point.y,
      name: agentLabel(session),
      model: modelName,
      text: working ? summarizePart(part) : '',
      icon: working ? iconFor(permission, part) : 'chat',
      working,
      latest: session.id === latest.id,
      variant: item.variant,
    };
  }, [scene, messages, permissions, busySessions, agents, providers, storeModel, viewTick]);

  const focusRoom = useCallback(() => {
    window.requestAnimationFrame(() => {
      document.getElementById('os-room')?.focus();
    });
  }, []);

  const closeFiles = useCallback(() => {
    if (!confirmLeaveEditor()) return;
    setFilesOpen(false);
    setEditingPath(null);
    setActiveRail('room');
    focusRoom();
  }, [confirmLeaveEditor, focusRoom]);

  const closeSkills = useCallback(() => {
    if (!confirmLeaveEditor()) return;
    setSkillsOpen(false);
    setEditingPath(null);
    setActiveRail('room');
    focusRoom();
  }, [confirmLeaveEditor, focusRoom]);

  const handleRail = useCallback(
    (view: RailView) => {
      if (view === 'files') {
        if (filesOpen) {
          closeFiles();
        } else {
          setFilesOpen(true);
          setSkillsOpen(false);
          setActiveRail('files');
        }
        return;
      }

      if (view === 'skills') {
        if (skillsOpen) {
          closeSkills();
        } else {
          if (!confirmLeaveEditor()) return;
          setSkillsOpen(true);
          setFilesOpen(false);
          setEditingPath(null);
          setActiveRail('skills');
        }
        return;
      }

      if (!confirmLeaveEditor()) return;
      setFilesOpen(false);
      setSkillsOpen(false);
      setEditingPath(null);
      setActiveRail(view);
      if (view === 'room') {
        focusRoom();
        return;
      }
      if (view === 'sessions' || view === 'agents') {
        focusSeq.current += 1;
        setSideFocus({ section: view, tick: focusSeq.current });
        return;
      }
      setConfigOpen(true);
    },
    [closeFiles, closeSkills, confirmLeaveEditor, filesOpen, focusRoom, skillsOpen],
  );

  const openConfig = useCallback(() => {
    if (!confirmLeaveEditor()) return;
    setFilesOpen(false);
    setSkillsOpen(false);
    setEditingPath(null);
    setActiveRail('settings');
    setConfigOpen(true);
  }, [confirmLeaveEditor]);

  const closeConfig = useCallback(() => {
    setConfigOpen(false);
    setActiveRail('room');
  }, []);

  /** Boot overlay action: pick a folder, then open it as a project. */
  const openProjectFromPicker = useCallback(async () => {
    try {
      const picked = await pickWorkspace();
      if (!picked) return;
      if (openProjectAction) {
        await openProjectAction(picked);
      } else {
        const open = typeof openProjectBridge === 'function' ? openProjectBridge : setWorkspaceBridge;
        const next = await open(picked);
        syncOffice(next, true);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not open project', 'err');
    }
  }, [openProjectAction, syncOffice, pushToast]);

  const status = office?.status;
  const showBoot = !hasBridge || !ready || status !== 'active';
  const showDock = openTabs.length > 0 || Boolean(logsOpen && selectedSession);

  return (
    <div className="os-shell">
      <div className="os-drag-strip" aria-hidden="true" />
      <TopBar onOpenConfig={openConfig} onOpenSystemCheck={openSystemCheck} />

      <div className="os-body">
        <IconRail active={activeRail} onSelect={handleRail} />
        <Sidebar
          activeView={activeRail}
          focusSection={sideFocus?.section}
          focusTick={sideFocus?.tick}
        />

        <main className="os-main">
          {filesOpen ? (
            editingPath ? (
              <FileEditor
                path={editingPath}
                onClose={() => setEditingPath(null)}
                onDirtyChange={handleEditorDirty}
              />
            ) : (
              <FilesPanel onClose={closeFiles} onEditFile={setEditingPath} />
            )
          ) : skillsOpen ? (
            <SkillsPanel onClose={closeSkills} />
          ) : (
            <RoomPanel working={busyCount} sessionsLive={sessionsLive} agents={agentCount}>
            {hasBridge && <OfficeCanvas onViewChange={onViewChange} />}

            {orchestratorBubble && <AgentBubble data={orchestratorBubble} onOpen={openSession} />}

            {showBoot && (
              <div className="boot-overlay" data-testid="boot-overlay">
                <div className="boot-card">
                  {!hasBridge ? (
                    <>
                      <h1>BRIDGE UNAVAILABLE</h1>
                      <p>Run this inside the Electron app. The preload bridge (window.office) was not found.</p>
                    </>
                  ) : status === 'active' && !ready ? (
                    <>
                      <h1>SYNCING OFFICE<span className="boot-dots" /></h1>
                      <p>Loading agents, models and sessions.</p>
                      <div className="boot-bar"><div /></div>
                    </>
                  ) : status === 'idle' ? (
                    <>
                      <h1>NO PROJECT OPEN</h1>
                      <p style={{ marginBottom: 14 }}>
                        Open a folder to start its local OpenCode server. Background projects keep
                        running while you switch between them.
                      </p>
                      <button
                        type="button"
                        className="btn btn-amber"
                        data-testid="boot-open-project"
                        onClick={() => void openProjectFromPicker()}
                        aria-label="Open a project folder"
                      >
                        Open project
                      </button>
                    </>
                  ) : status === 'starting' || !status ? (
                    <>
                      <h1>BOOTING LOCAL OPENCODE SERVER<span className="boot-dots" /></h1>
                      <p>{office?.workspace || 'Preparing workspace…'}</p>
                      <div className="boot-bar"><div /></div>
                    </>
                  ) : (
                    <>
                      <h1>SERVER DISCONNECTED</h1>
                      <p style={{ marginBottom: 14 }}>
                        {office?.error || 'The local OpenCode server is not responding.'}
                      </p>
                      <button
                        type="button"
                        className="btn btn-amber"
                        data-testid="retry-button"
                        onClick={() => void retryServer()}
                        aria-label="Retry server connection"
                      >
                        Retry
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
            </RoomPanel>
          )}

          <BottomConsole />

          {showDock && (
            <div className="os-dock">
              <SessionTabs />
              <SessionTerminal isTop={!filesOpen && !skillsOpen && !configOpen && permissions.length === 0} />
            </div>
          )}
        </main>
      </div>

      <div className="os-approval-layer">
        <PermissionToasts />
      </div>
      {configOpen && <ConfigModal onClose={closeConfig} />}
      {prereqOpen && (
        <PrerequisitesDialog
          report={prereqReport}
          error={prereqError}
          onReportChange={handlePrereqReport}
          onClose={closeSystemCheck}
        />
      )}

      {toast && (
        <div className={`toast ${toast.tone}`} data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
