import { useCallback, useEffect, useMemo, useState } from 'react';
import { TopBar } from './ui/TopBar';
import { OfficeCanvas, sceneToScreen, sceneView } from './ui/OfficeCanvas';
import { BottomConsole } from './ui/BottomConsole';
import { SessionTerminal } from './ui/SessionTerminal';
import { PermissionToasts } from './ui/PermissionToasts';
import { QuestionToasts } from './ui/QuestionToasts';
import { SessionTabs } from './ui/SessionTabs';
import { ConfigModal } from './ui/ConfigModal';
import { useStore } from './state/store';
import { agentLabel, newestPart, resolveModelName, summarizePart } from './lib/format';
import { buildScene, sceneSessionIds } from './lib/scene';
import { asset } from './lib/assets';

const ICONS = {
  alert: asset('sprites/icons/alert.png'),
  question: asset('sprites/icons/question.png'),
  check: asset('sprites/icons/check.png'),
  cross: asset('sprites/icons/cross.png'),
  dots: asset('sprites/icons/dots.png'),
  chat: asset('sprites/icons/chat.png'),
} as const;

type IconKey = keyof typeof ICONS;

function iconFor(permission: boolean, part: ReturnType<typeof newestPart>): IconKey | null {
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
  const toast = useStore((s) => s.toast);
  const retryServer = useStore((s) => s.retryServer);
  const prefetchMessages = useStore((s) => s.prefetchMessages);
  const openSession = useStore((s) => s.openSession);

  const [configOpen, setConfigOpen] = useState(false);
  const [viewTick, setViewTick] = useState(0);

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

  /**
   * The orchestrator is one of the two humans baked into the room plate, so it
   * needs a single HTML bubble above its head. Robots draw their own labels on
   * the canvas while they move.
   */
  const orchestratorBubble = useMemo(() => {
    const item = scene.orchestrator;
    if (!item) return null;
    void viewTick;

    const session = item.session;
    const part = newestPart(messages[session.id]);
    const point = sceneToScreen(item.x, item.y);
    const permission = permissions.some((p) => p.sessionID === session.id);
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

  const status = office?.status;
  const showBoot = !hasBridge || !ready || status !== 'active';

  return (
    <div className="app-shell">
      <TopBar onOpenConfig={() => setConfigOpen(true)} />

      <main className="office-viewport">
        {hasBridge && <OfficeCanvas onViewChange={onViewChange} />}

        {orchestratorBubble && (
          <button
            type="button"
            className={`bubble ${orchestratorBubble.icon === 'alert' ? 'is-alert' : ''} ${orchestratorBubble.working ? 'is-working' : 'is-idle'}`}
            data-testid="bubble"
            data-session-id={orchestratorBubble.sessionId}
            data-working={orchestratorBubble.working ? 'true' : 'false'}
            data-variant={orchestratorBubble.variant}
            onClick={() => openSession(orchestratorBubble.sessionId)}
            aria-label={`Open ${orchestratorBubble.name} session`}
            style={{ left: orchestratorBubble.x, top: orchestratorBubble.y }}
          >
            <span className="grow" style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              <span className="bubble-name">{orchestratorBubble.name}</span>
              {orchestratorBubble.model && (
                <span className="bubble-model" style={{ fontSize: 9, opacity: 0.8 }}>
                  {orchestratorBubble.model}
                </span>
              )}
              {orchestratorBubble.latest && (
                <span className="bubble-latest" data-testid="bubble-latest" style={{ display: 'block' }}>
                  <span className="bubble-latest-dot" aria-hidden="true" />
                  Latest active
                </span>
              )}
              {orchestratorBubble.working && (
                <span className="bubble-text" title={orchestratorBubble.text}>
                  {orchestratorBubble.text}
                </span>
              )}
            </span>
            {orchestratorBubble.icon && (
              <span
                className={`bubble-icon ${orchestratorBubble.working ? '' : 'bubble-chat'}`}
                data-testid="bubble-icon"
                style={{ backgroundImage: `url(${ICONS[orchestratorBubble.icon]})` }}
                aria-hidden="true"
              />
            )}
            {orchestratorBubble.working && (
              <span className="pixel-spinner" data-testid="bubble-spinner" aria-hidden="true" />
            )}
          </button>
        )}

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
              ) : status === 'starting' || !status ? (
                <>
                  <h1>BOOTING LOCAL OPENCODE SERVER<span className="boot-dots" /></h1>
                  <p>{office?.workspace || 'Preparing workspace…'}</p>
                  <div className="boot-bar"><div /></div>
                </>
              ) : (
                <>
                  <h1>SERVER DISCONNECTED</h1>
                  <p style={{ marginBottom: 14 }}>{office?.error || 'The local OpenCode server is not responding.'}</p>
                  <button type="button" className="btn btn-amber" data-testid="retry-button" onClick={() => void retryServer()} aria-label="Retry server connection">
                    RETRY
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <SessionTerminal isTop={!configOpen && permissions.length === 0} />
      </main>

      <BottomConsole />

      <PermissionToasts />
      <QuestionToasts />
      <SessionTabs />
      {configOpen && <ConfigModal onClose={() => setConfigOpen(false)} />}

      {toast && (
        <div className={`toast ${toast.tone}`} data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
