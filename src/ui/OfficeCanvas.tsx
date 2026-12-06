import { memo, useEffect, useRef, useState } from 'react';
import '../styles/office-anim.css';
import { useStore } from '../state/store';
import { buildScene, type Scene } from '../lib/scene';
import { asset } from '../lib/assets';
import { resolveModelName } from '../lib/format';
import { pickSpriteAt, type SpriteRect } from '../lib/hit-test';
import { ROBOT_TARGET_HEIGHT, ROOM, seedFromString } from '../data/room';
import {
  ROBOT_FRAME_BY_NAME,
  ROBOT_FRAMES,
  ROBOT_IDLE_FRAMES,
  ROBOT_IDLE_HOLD_MS,
  ROBOT_WORKING_FRAMES,
  randomWorkingHold,
} from '../data/robots';

interface Props {
  onViewChange?: () => void;
}

/** Shared view transform for the single room plate. */
export const sceneView = {
  scale: 1,
  ox: 0,
  oy: 0,
  cw: 0,
  ch: 0,
};

export function sceneToScreen(x: number, y: number): { x: number; y: number } {
  return {
    x: sceneView.ox + x * sceneView.scale,
    y: sceneView.oy + y * sceneView.scale,
  };
}

let notifyView: (() => void) | null = null;

function layoutSceneView(): void {
  // One room, always cover the viewport.
  const scale = Math.max(sceneView.cw / ROOM.width, sceneView.ch / ROOM.height);
  sceneView.scale = scale;
  sceneView.ox = (sceneView.cw - ROOM.width * scale) / 2;
  sceneView.oy = (sceneView.ch - ROOM.height * scale) / 2;
}

interface RobotState {
  id: string;
  sessionId?: string;
  role: string;
  model: string | null;
  working: boolean;
  x: number;
  y: number;
  frameIndex: number;
  direction: 1 | -1;
  nextChangeAt: number;
  wasWorking: boolean;
}

const ROBOT_IMAGES = new Map<string, HTMLImageElement>();
for (const frame of ROBOT_FRAMES) {
  const image = new Image();
  image.decoding = 'async';
  image.src = asset(`sprites/robots/${frame.name}.png`);
  ROBOT_IMAGES.set(frame.name, image);
}

function drawRobotLabel(
  ctx: CanvasRenderingContext2D,
  role: string,
  model: string | null,
  x: number,
  y: number,
): void {
  const roleText = role.toUpperCase();
  const modelText = model ?? '';
  ctx.save();
  ctx.font = '13px "VT323", monospace';
  const roleWidth = Math.ceil(ctx.measureText(roleText).width);
  ctx.font = '11px "VT323", monospace';
  const modelWidth = modelText ? Math.ceil(ctx.measureText(modelText).width) : 0;
  const width = Math.max(roleWidth, modelWidth) + 14;
  const height = modelText ? 32 : 20;
  const left = Math.round(x - width / 2);
  const top = Math.round(y - height);
  ctx.fillStyle = 'rgba(10, 14, 12, 0.9)';
  ctx.fillRect(left, top, width, height);
  ctx.strokeStyle = '#ffb347';
  ctx.lineWidth = 1;
  ctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '13px "VT323", monospace';
  ctx.fillStyle = '#ffd166';
  ctx.fillText(roleText, Math.round(x), top + 10);
  if (modelText) {
    ctx.font = '11px "VT323", monospace';
    ctx.fillStyle = '#9fb0a8';
    ctx.fillText(modelText, Math.round(x), top + 24);
  }
  ctx.restore();
}

function OfficeCanvasImpl({ onViewChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const markerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef(
    buildScene(
      useStore.getState().sessions,
      useStore.getState().office?.workspace,
      useStore.getState().busySessions,
      useStore.getState().selectedSession,
    ),
  );
  const robotStatesRef = useRef(new Map<string, RobotState>());
  const hitRef = useRef<SpriteRect[]>([]);
  const hitSessionsRef = useRef(new Map<number, string>());
  const plateRef = useRef<HTMLImageElement | null>(null);
  const [, forceTick] = useState(0);

  useEffect(() => {
    notifyView = onViewChange ?? null;

    const syncRobots = (scene: Scene, state: ReturnType<typeof useStore.getState>) => {
      const states = robotStatesRef.current;
      const alive = new Set<string>();
      for (const robot of scene.robots) {
        alive.add(robot.id);
        const model = robot.session
          ? resolveModelName(robot.session, state.agents, state.providers, state.model)
          : null;
        const existing = states.get(robot.id);
        if (existing) {
          existing.sessionId = robot.session?.id;
          existing.role = robot.role;
          existing.model = model;
          existing.working = robot.working;
          existing.x = robot.x;
          existing.y = robot.y;
          continue;
        }
        states.set(robot.id, {
          id: robot.id,
          sessionId: robot.session?.id,
          role: robot.role,
          model,
          working: robot.working,
          x: robot.x,
          y: robot.y,
          frameIndex: 0,
          direction: Math.random() < 0.5 ? 1 : -1,
          nextChangeAt: 0,
          wasWorking: robot.working,
        });
      }
      for (const id of states.keys()) {
        if (!alive.has(id)) states.delete(id);
      }
    };

    const refreshScene = () => {
      const state = useStore.getState();
      const next = buildScene(
        state.sessions,
        state.office?.workspace,
        state.busySessions,
        state.selectedSession,
      );
      sceneRef.current = next;
      syncRobots(next, state);
      forceTick((tick) => tick + 1);
    };

    const unsubscribe = useStore.subscribe((state, prev) => {
      if (
        state.sessions !== prev.sessions ||
        state.busySessions !== prev.busySessions ||
        state.office?.workspace !== prev.office?.workspace ||
        state.selectedSession !== prev.selectedSession ||
        state.agents !== prev.agents ||
        state.providers !== prev.providers ||
        state.model !== prev.model
      ) {
        refreshScene();
      }
    });
    refreshScene();

    return () => {
      unsubscribe();
      if (notifyView === (onViewChange ?? null)) notifyView = null;
    };
  }, [onViewChange]);

  useEffect(() => {
    let raf = 0;
    let viewRaf = 0;
    let disposed = false;
    let lastDebug = '';

    const plate = new Image();
    plate.decoding = 'async';
    plate.src = asset(ROOM.src);
    plate.onload = () => onViewChange?.();
    plateRef.current = plate;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scheduleViewChange = () => {
      if (viewRaf) return;
      viewRaf = requestAnimationFrame(() => {
        viewRaf = 0;
        onViewChange?.();
      });
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      sceneView.cw = rect.width;
      sceneView.ch = rect.height;
      layoutSceneView();
      scheduleViewChange();
    };
    resize();
    const host = canvas.parentElement ?? canvas;
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    let lastTime = performance.now();

    const draw = (time: number) => {
      if (disposed) return;
      raf = requestAnimationFrame(draw);
      if (document.hidden) {
        lastTime = time;
        return;
      }
      const dt = Math.min(0.05, Math.max(0, (time - lastTime) / 1000));
      lastTime = time;

      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, sceneView.cw, sceneView.ch);
      ctx.imageSmoothingEnabled = false;

      const scene = sceneRef.current;
      const plateImage = plateRef.current;
      if (!plateImage || !plateImage.complete || plateImage.naturalWidth === 0) {
        ctx.fillStyle = '#08090b';
        ctx.fillRect(0, 0, sceneView.cw, sceneView.ch);
        return;
      }

      ctx.fillStyle = '#08090b';
      ctx.fillRect(0, 0, sceneView.cw, sceneView.ch);
      ctx.drawImage(
        plateImage,
        sceneView.ox,
        sceneView.oy,
        ROOM.width * sceneView.scale,
        ROOM.height * sceneView.scale,
      );

      const debug = JSON.stringify({
        robots: scene.robots.length,
        working: scene.workingCount,
        scale: +sceneView.scale.toFixed(4),
        cw: sceneView.cw,
        ch: sceneView.ch,
      });
      if (debug !== lastDebug) {
        lastDebug = debug;
        (canvas as HTMLCanvasElement & { dataset: DOMStringMap }).dataset.debug = debug;
      }

      const states = robotStatesRef.current;
      const markers = new Map<string, HTMLElement>();
      const container = markerRef.current;
      if (container) {
        for (const child of Array.from(container.children)) {
          const el = child as HTMLElement;
          if (el.dataset.sessionId) markers.set(el.dataset.sessionId, el);
        }
      }

      let hitCount = 0;
      hitSessionsRef.current.clear();
      const pushHit = (id: number, x: number, y: number, w: number, h: number) => {
        let rect = hitRef.current[hitCount];
        if (!rect) {
          rect = { id: 0, x: 0, y: 0, w: 0, h: 0 };
          hitRef.current.push(rect);
        }
        rect.id = id;
        rect.x = x;
        rect.y = y;
        rect.w = w;
        rect.h = h;
        hitCount += 1;
      };

      for (const robot of states.values()) {
        const sequence = robot.working ? ROBOT_WORKING_FRAMES : ROBOT_IDLE_FRAMES;
        const holdMs = robot.working ? randomWorkingHold() : ROBOT_IDLE_HOLD_MS;

        if (robot.wasWorking !== robot.working) {
          robot.wasWorking = robot.working;
          robot.frameIndex = 0;
          robot.direction = Math.random() < 0.5 ? 1 : -1;
          robot.nextChangeAt = time + holdMs;
        } else if (robot.nextChangeAt === 0) {
          robot.nextChangeAt = time + holdMs;
        } else if (time >= robot.nextChangeAt) {
          const length = sequence.length;
          robot.frameIndex = (robot.frameIndex + robot.direction + length) % length;
          robot.nextChangeAt = time + holdMs;
        }

        const frameName = sequence[robot.frameIndex] ?? sequence[0];
        const meta = ROBOT_FRAME_BY_NAME.get(frameName);
        const image = ROBOT_IMAGES.get(frameName);
        if (!meta || !image || !image.complete || image.naturalWidth === 0) continue;

        // Match the seated humans' on-screen height, then scale to the room.
        const drawScale = (ROBOT_TARGET_HEIGHT / meta.h) * sceneView.scale;
        const width = meta.w * drawScale;
        const height = meta.h * drawScale;
        const feetX = sceneView.ox + robot.x * sceneView.scale;
        const feetY = sceneView.oy + robot.y * sceneView.scale;
        const left = feetX - width / 2;
        const top = feetY - height;

        ctx.drawImage(image, left, top, width, height);

        if (robot.working && robot.sessionId) {
          drawRobotLabel(ctx, robot.role, robot.model, feetX, top - 6);
          const key = seedFromString(robot.id);
          pushHit(key, left, top, width, height);
          hitSessionsRef.current.set(key, robot.sessionId);
        }

        const marker = robot.sessionId ? markers.get(robot.sessionId) : undefined;
        if (marker) {
          const state = robot.working ? 'active' : 'idle';
          if (marker.dataset.state !== state) marker.dataset.state = state;
          if (marker.dataset.frame !== frameName) marker.dataset.frame = frameName;
          if (marker.dataset.role !== robot.role) marker.dataset.role = robot.role;
        }
      }

      hitRef.current.length = hitCount;
    };

    raf = requestAnimationFrame(draw);

    const onClick = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const key = pickSpriteAt(event.clientX - rect.left, event.clientY - rect.top, hitRef.current);
      if (key == null) return;
      const sessionId = hitSessionsRef.current.get(key);
      if (sessionId) useStore.getState().openSession(sessionId);
    };

    canvas.addEventListener('click', onClick);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      if (viewRaf) cancelAnimationFrame(viewRaf);
      observer.disconnect();
      canvas.removeEventListener('click', onClick);
    };
  }, [onViewChange]);

  const scene = sceneRef.current;

  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="office-canvas"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          display: 'block',
          cursor: 'pointer',
        }}
        aria-label="Isometric robot office. Click a working robot to open its session."
      />
      <div ref={markerRef} className="agent-state-hooks" aria-hidden="true">
        {scene.orchestrator && (
          <span
            data-testid="agent-state"
            data-session-id={scene.orchestrator.session.id}
            data-kind="orchestrator"
            data-state="idle"
            data-frame=""
            data-facing={scene.orchestrator.variant}
          />
        )}
        {scene.robots
          .filter((robot) => robot.session)
          .map((robot) => (
            <span
              key={robot.id}
              data-testid="agent-state"
              data-session-id={robot.session!.id}
              data-kind="robot"
              data-state={robot.working ? 'active' : 'idle'}
              data-frame=""
              data-facing="right"
              data-role={robot.role}
            />
          ))}
      </div>
    </>
  );
}

export const OfficeCanvas = memo(OfficeCanvasImpl);
