import { useCallback, useEffect, useMemo, useState } from 'react';
import { TopBar } from './ui/TopBar';
import { OfficeCanvas, sceneToScreen, sceneView, SPRITE_DRAW_SCALE, changeSceneZoom, resetSceneZoom } from './ui/OfficeCanvas';
import { BottomConsole } from './ui/BottomConsole';
import { SessionTerminal } from './ui/SessionTerminal';
import { PermissionToasts } from './ui/PermissionToasts';
import { ConfigModal } from './ui/ConfigModal';
import { CalibrationOverlay } from './ui/CalibrationOverlay';
import { useStore } from './state/store';
import { agentLabel, newestPart, summarizePart } from './lib/format';
import { buildScene } from './lib/scene';
import { asset } from './lib/assets';
import spritesData from './data/sprites.json';
import { CHARACTER_ANIMATIONS, SEAT_OFFSET_Y, rosterForDesk } from './data/animation';
import { parseFrame } from './lib/animation';

const ICONS = {
  alert: asset('sprites/icon-r4-07.png'),
  question: asset('sprites/icon-r4-04.png'),
  check: asset('sprites/icon-r4-00.png'),
  cross: asset('sprites/icon-r4-02.png'),
  dots: asset('sprites/icon-r4-06.png'),
  chat: asset('sprites/icon-r4-01.png'),
} as const;

type IconKey = keyof typeof ICONS;

interface SpriteMeta {
  name: string;
  w: number;
  h: number;
  anchor: { x: number; y: number };
}

const SPRITE_META = new Map(
  (spritesData as unknown as SpriteMeta[]).map((entry) => [entry.name, entry]),
);

function iconFor(
  permission: boolean,
  part: ReturnType<typeof newestPart>,
): IconKey | null {
  if (permission) return 'alert';
  if (!part) return null;
  if (part.type === 'tool') {
    const st = part.state?.status;
    if (st === 'running' || st === 'pending') return 'dots';
    if (st === 'error') return 'cross';
    if (st === 'completed') return 'check';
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
  const toast = useStore((s) => s.toast);
  const calibration = useStore((s) => s.calibration);
  const retryServer = useStore((s) => s.retryServer);
  const toggleCalibration = useStore((s) => s.toggleCalibration);
  const prefetchMessages = useStore((s) => s.prefetchMessages);
  const openSession = useStore((s) => s.openSession);

  const [configOpen, setConfigOpen] = useState(false);
  const [viewTick, setViewTick] = useState(0);

  const onViewChange = useCallback(() => setViewTick((t) => t + 1), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hasBridge && e.metaKey && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        toggleCalibration();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasBridge, toggleCalibration]);

  const scene = useMemo(
    () => buildScene(sessions, office?.workspace, busySessions),
    [sessions, office?.workspace, busySessions],
  );

  // Give every visible agent a transcript tail so bubbles show real actions.
  const sceneSessionKey = useMemo(
    () => scene.items.map((item) => item.session.id).join(','),
    [scene],
  );
  useEffect(() => {
    if (office?.status !== 'active' || !sceneSessionKey) return;
    void prefetchMessages(sceneSessionKey.split(','));
  }, [sceneSessionKey, office?.status, prefetchMessages]);

  const bubbles = useMemo(() => {
    const permSessions = new Set(permissions.map((p) => p.sessionID));
    type Bubble = {
      sessionId: string;
      x: number;
      y: number;
      name: string;
      text: string;
      icon: IconKey | null;
      working: boolean;
      latest: boolean;
      estimateW: number;
      estimateH: number;
    };
    const raw: Bubble[] = [];
    void viewTick;
    // The agent whose session was most recently active (latest prompt result).
    // Only consider agents that will actually render a bubble.
    let latestId: string | null = null;
    let latestAt = -Infinity;
    for (const it of scene.items) {
      if (it.kind === 'sofa' && !it.box) continue;
      if (it.kind === 'desk' && it.deskId == null) continue;
      if (!it.working && scene.workingCount > 0) continue;
      const at = it.session.time?.updated ?? 0;
      if (at > latestAt) {
        latestAt = at;
        latestId = it.session.id;
      }
    }
    for (const item of scene.items) {
      // Bubbles are mirrors of rendered agents: never create one for an item
      // the canvas cannot draw (e.g. a sofa without a crop or a desk without a
      // slot). This keeps bubbles from floating over empty furniture.
      if (item.kind === 'sofa' && !item.box) continue;
      if (item.kind === 'desk' && item.deskId == null) continue;
      // While anyone is working the sofas are drawn empty (plain plate), so
      // idle agents are hidden and must not get an orphaned bubble.
      if (!item.working && scene.workingCount > 0) continue;
      const session = item.session;
      const part = newestPart(messages[session.id]);
      const point = sceneToScreen(item.x, item.y);
      let y: number;
      if (item.working) {
        // Sit the bubble just above the full seated sprite (chair + head).
        const roster = rosterForDesk(item.deskId ?? 1);
        const animation = CHARACTER_ANIMATIONS[roster] ?? CHARACTER_ANIMATIONS['char-r0-00'];
        const meta = SPRITE_META.get(parseFrame(animation.seated[0]).name);
        const spriteH = (meta?.h ?? 260) * SPRITE_DRAW_SCALE * sceneView.scale;
        y = point.y + SEAT_OFFSET_Y * sceneView.scale - spriteH - 14;
      } else {
        // Idle agents are baked into the lounge plate; the bubble sits just
        // above the sofa spot (item.y is the spot's top-centre).
        y = point.y - 6;
      }
      raw.push({
        sessionId: session.id,
        x: point.x,
        y,
        name: agentLabel(session),
        text: item.working ? summarizePart(part) : '',
        icon: item.working ? iconFor(permSessions.has(session.id), part) : 'chat',
        working: item.working,
        latest: session.id === latestId,
        estimateW: item.working ? 260 : 150,
        estimateH: item.working ? 46 : 38,
      });
    }

    // Resolve overlaps so each bubble is independently clickable. Process from
    // the highest bubble down and lift any collider just enough to clear it —
    // keeps every bubble close to its own character's head.
    const placed: Bubble[] = [];
    for (const bubble of [...raw].sort((a, b) => a.y - b.y)) {
      // Keep each bubble horizontally inside the viewport (2-room fit shrinks
      // everything and edge seats would otherwise push a bubble off-screen).
      const halfW = bubble.estimateW / 2;
      const minX = halfW + 6;
      const maxX = Math.max(minX, sceneView.cw - halfW - 6);
      const x = Math.min(Math.max(bubble.x, minX), maxX);
      let y = bubble.y;
      for (let guard = 0; guard < 24; guard += 1) {
        const blocker = placed.find((p) => {
          const overlapX = Math.abs(p.x - x) < (p.estimateW + bubble.estimateW) / 2 + 4;
          if (!overlapX) return false;
          const pTop = p.y - p.estimateH;
          const bTop = y - bubble.estimateH;
          return bTop < p.y - 0.5 && y > pTop + 0.5;
        });
        if (!blocker) break;
        y = blocker.y - blocker.estimateH - 4;
      }
      placed.push({ ...bubble, x, y });
    }
    return placed;
  }, [scene, messages, permissions, viewTick]);

  const status = office?.status;
  const showBoot = !hasBridge || !ready || status !== 'active';

  return (
    <div className="app-shell">
      <TopBar onOpenConfig={() => setConfigOpen(true)} />

      <main className="office-viewport">
        {hasBridge && <OfficeCanvas onViewChange={onViewChange} />}

        {bubbles.map((b) => (
          <button
            key={b.sessionId}
            type="button"
            className={`bubble ${b.icon === 'alert' ? 'is-alert' : ''} ${b.working ? 'is-working' : 'is-idle'}`}
            data-testid="bubble"
            data-session-id={b.sessionId}
            data-working={b.working ? 'true' : 'false'}
            onClick={() => openSession(b.sessionId)}
            aria-label={`Open ${b.name} session`}
            style={{ left: b.x, top: b.y }}
          >
            <span className="grow" style={{ minWidth: 0 }}>
              <span className="bubble-name">{b.name}</span>
              {b.latest && (
                <span className="bubble-latest" data-testid="bubble-latest">
                  <span className="bubble-latest-dot" aria-hidden="true" />
                  Latest active
                </span>
              )}
              {b.working && (
                <span className="bubble-text" title={b.text}>{b.text}</span>
              )}
            </span>
            {b.icon && (
              <span
                className={`bubble-icon ${b.working ? '' : 'bubble-chat'}`}
                data-testid="bubble-icon"
                style={{ backgroundImage: `url(${ICONS[b.icon]})` }}
                aria-hidden="true"
              />
            )}
            {b.working && (
              <span className="pixel-spinner" data-testid="bubble-spinner" aria-hidden="true" />
            )}
          </button>
        ))}

        {scene.rooms > 1 && (
          <div className="zoom-controls" data-testid="zoom-controls" aria-label="Office zoom">
            <button type="button" onClick={() => changeSceneZoom(1.15)} aria-label="Zoom in">+</button>
            <button type="button" onClick={() => changeSceneZoom(1 / 1.15)} aria-label="Zoom out">−</button>
            <button type="button" onClick={() => resetSceneZoom()} aria-label="Fit rooms">⤢</button>
          </div>
        )}

        {scene.idleHidden > 0 && (
          <div
            className="idle-overflow"
            data-testid="idle-overflow"
            role="status"
            aria-label={`${scene.idleHidden} idle agents waiting, not shown on the sofas`}
          >
            <span className="idle-overflow-dot" aria-hidden="true" />
            +{scene.idleHidden} waiting
          </div>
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
                  <button className="btn btn-amber" data-testid="retry-button" onClick={() => void retryServer()} aria-label="Retry server connection">
                    RETRY
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </main>

      <BottomConsole />

      <SessionTerminal isTop={!configOpen && permissions.length === 0} />
      <PermissionToasts />
      {configOpen && <ConfigModal onClose={() => setConfigOpen(false)} />}
      <CalibrationOverlay />

      {toast && (
        <div className={`toast ${toast.tone}`} data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      {calibration && (
        <div
          role="status"
          className="pixel"
          style={{
            position: 'fixed',
            top: 'calc(var(--topbar-h) + 10px)',
            right: 14,
            zIndex: 65,
            fontSize: 8,
            color: 'var(--gold)',
            background: 'rgba(20,22,26,0.9)',
            border: '2px solid var(--gold)',
            padding: '6px 8px',
          }}
        >
          CALIBRATION MODE
        </div>
      )}
    </div>
  );
}
