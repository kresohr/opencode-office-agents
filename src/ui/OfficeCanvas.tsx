import { memo, useEffect, useRef, useState } from 'react';
import '../styles/office-anim.css';
import { OFFICE, ROOM_GAP, type DeskAnchor } from '../data/desks';
import { useStore } from '../state/store';
import { buildScene, type Scene, type SceneItem } from '../lib/scene';
import { asset } from '../lib/assets';
import { pickDeskAt, type SpriteRect } from '../lib/hit-test';
import manifestData from '../data/sprites.json';
import chairsData from '../data/chairs.json';
import seatingData from '../data/seating.json';
import { SOFA_OCCLUDER } from '../data/sofas';
import {
  CHARACTER_ANIMATIONS,
  SEAT_OFFSET_Y,
  facingForFrameAtDesk,
  flipForDesk,
  rosterForDesk,
  type Facing,
} from '../data/animation';
import { crossfadeAt, frameIndexAt, parseFrame } from '../lib/animation';

interface ManifestEntry {
  name: string;
  w: number;
  h: number;
  anchor: { x: number; y: number };
}

const MANIFEST = manifestData as unknown as ManifestEntry[];
const MANIFEST_BY_NAME = new Map(MANIFEST.map((entry) => [entry.name, entry]));

interface ChairEntry {
  id: number;
  monitor: { x: number; y: number; w: number; h: number };
  lit?: boolean;
}
const CHAIRS = chairsData as unknown as ChairEntry[];
const CHAIR_BY_ID = new Map(CHAIRS.map((entry) => [entry.id, entry]));

interface SeatEntry {
  name: string;
  w: number;
  h: number;
  anchor: { x: number; y: number };
  spot: number;
}
const SEATING = seatingData as unknown as SeatEntry[];
const SEATING_BY_SPOT = new Map(SEATING.map((entry) => [entry.spot, entry]));
/** Right-side sofa seats are mirrored so each character faces the coffee table. */
const SOFA_FLIP: Record<number, boolean> = { 4: true };
const sofaFlipFor = (spot: number): boolean => Boolean(SOFA_FLIP[spot]);

export const sceneView = {
  scale: 1,
  ox: 0,
  oy: 0,
  cw: 0,
  ch: 0,
  rooms: 1,
  zoom: 1,
};

export function sceneToScreen(x: number, y: number): { x: number; y: number } {
  return {
    x: sceneView.ox + x * sceneView.scale,
    y: sceneView.oy + y * sceneView.scale,
  };
}

export function deskToScreen(desk: DeskAnchor): { x: number; y: number } {
  return sceneToScreen(desk.x, desk.y);
}

let viewRooms = 1;
let notifyView: (() => void) | null = null;

function layoutSceneView(): void {
  sceneView.rooms = viewRooms;
  const totalW = OFFICE.width * viewRooms + ROOM_GAP * (viewRooms - 1);
  // A single room fills the viewport (cover). Multiple rooms must all be
  // visible at once (fit), with the zoom multiplier applied on top.
  const base =
    viewRooms > 1
      ? Math.min(sceneView.cw / totalW, sceneView.ch / OFFICE.height)
      : Math.max(sceneView.cw / OFFICE.width, sceneView.ch / OFFICE.height);
  sceneView.scale = base * sceneView.zoom;
  sceneView.ox = (sceneView.cw - totalW * sceneView.scale) / 2;
  sceneView.oy = (sceneView.ch - OFFICE.height * sceneView.scale) / 2;
}

export function changeSceneZoom(multiplier: number): void {
  sceneView.zoom = Math.max(0.55, Math.min(2.2, sceneView.zoom * multiplier));
  layoutSceneView();
  notifyView?.();
}

export function resetSceneZoom(): void {
  sceneView.zoom = 1;
  layoutSceneView();
  notifyView?.();
}

const SPRITE_BOOST = 3.05;
export const SPRITE_BOOST_FACTOR = SPRITE_BOOST;

/** Fixed draw scale for the character atlas (desk anchors vary by ±0.02). */
const DESK_SCALE = 0.4;
export const SPRITE_DRAW_SCALE = DESK_SCALE * SPRITE_BOOST;

/** How long the sofa-idle -> seated crossfade takes. */
const TRANSITION_MS = 420;
/** How long one seated frame crossfades into the next (~5 s cadence). */
const FRAME_FADE_MS = 420;

interface Props {
  onViewChange?: () => void;
}

interface AnimState {
  active: boolean;
  since: number;
}

function itemKey(item: SceneItem): number {
  if (item.kind === 'desk' && item.deskId != null) {
    return item.room * 100 + item.deskId;
  }
  return 100000 + item.room * 100 + (item.spotIndex ?? 0);
}

function markerFrameFor(item: SceneItem): string {
  if (item.kind === 'sofa') {
    const roster = rosterForDesk((item.spotIndex ?? 0) + 1);
    return CHARACTER_ANIMATIONS[roster]?.idle ?? 'char-r0-00';
  }
  const roster = rosterForDesk(item.deskId ?? 1);
  const anim = CHARACTER_ANIMATIONS[roster] ?? CHARACTER_ANIMATIONS['char-r0-00'];
  return item.working ? anim.seated[0] : anim.idle;
}

/**
 * Direction the agent body points, exposed on the hidden marker for E2E. Desks
 * use the frame-aware helper; sofa idles are all baked-in left-facing poses.
 */
function markerFacingFor(item: SceneItem): Facing {
  if (item.kind === 'desk' && item.deskId != null) {
    return facingForFrameAtDesk(markerFrameFor(item), item.deskId);
  }
  return 'left';
}

function OfficeCanvasImpl({ onViewChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const deskRef = useRef<DeskAnchor[]>(useStore.getState().desks);
  const dragRef = useRef<number | null>(null);
  const selectedRef = useRef<number | null>(null);
  const hitRef = useRef<SpriteRect[]>([]);
  const hitSessionsRef = useRef<Map<number, string>>(new Map());
  const baseRef = useRef<HTMLImageElement | null>(null);
  const onRef = useRef<HTMLImageElement | null>(null);
  const seatSpritesRef = useRef<Record<string, HTMLImageElement>>({});
  const spritesRef = useRef<Record<string, HTMLImageElement>>({});
  const sceneRef = useRef(
    buildScene(
      useStore.getState().sessions,
      useStore.getState().office?.workspace,
      useStore.getState().busySessions,
    ),
  );
  const markerRef = useRef<HTMLDivElement | null>(null);
  const [, forceTick] = useState(0);

  useEffect(() => {
    notifyView = onViewChange ?? null;

    // Publish the scene snapshot immediately on every state change. The RAF
    // loop also publishes it, but that loop is throttled when the window is not
    // painting; e2e reads this attribute right after a status event and must
    // never observe a stale room count.
    const publishDebug = (scene: Scene) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      (canvas as HTMLCanvasElement & { dataset: DOMStringMap }).dataset.debug = JSON.stringify({
        rooms: scene.rooms,
        items: scene.items.length,
        scale: +sceneView.scale.toFixed(4),
        cw: sceneView.cw,
        ch: sceneView.ch,
        working: scene.items.filter((item) => item.working).length,
      });
    };

    const refreshScene = () => {
      const state = useStore.getState();
      const next = buildScene(state.sessions, state.office?.workspace, state.busySessions);
      sceneRef.current = next;
      forceTick((tick) => tick + 1);
      if (next.rooms !== viewRooms) {
        viewRooms = next.rooms;
        // A new room count changes the base fit; start from a clean fit so
        // every room is visible before the user zooms manually.
        sceneView.zoom = 1;
        layoutSceneView();
        onViewChange?.();
      }
      publishDebug(next);
    };

    const unsub = useStore.subscribe((state, prev) => {
      if (state.desks !== prev.desks) {
        deskRef.current = state.desks;
      }
      if (
        state.sessions !== prev.sessions ||
        state.busySessions !== prev.busySessions ||
        state.office?.workspace !== prev.office?.workspace
      ) {
        refreshScene();
      }
      if (!state.calibration) selectedRef.current = null;
    });
    refreshScene();
    deskRef.current = useStore.getState().desks;
    return () => {
      unsub();
      if (notifyView === (onViewChange ?? null)) notifyView = null;
    };
  }, [onViewChange]);

  useEffect(() => {
    let raf = 0;
    let disposed = false;

    // Base plate: empty room, empty sofas, every monitor off. Fall back to the
    // older plates if a packaged build is missing the new asset.
    const base = new Image();
    base.decoding = 'async';
    base.src = asset(OFFICE.src.replace(/^\//, ''));
    base.onerror = () => {
      base.onerror = () => {
        base.onerror = null;
        base.src = asset('assets/officefull.webp');
      };
      base.src = asset('assets/officefull-dark.webp');
    };
    base.onload = () => onViewChange?.();
    baseRef.current = base;

    // On-screen plate: identical room with every monitor lit. Used to paint
    // the diff regions for working desks.
    const on = new Image();
    on.decoding = 'async';
    on.src = asset('assets/office-new-on-screens.webp');
    onRef.current = on;

    // Idle/sofa characters: transparent seated sprites split from the new
    // seating sheet. Drawn on top of the empty base-plate sofas.
    for (const entry of SEATING) {
      const img = new Image();
      img.decoding = 'async';
      img.src = asset(`sprites/${entry.name}.png`);
      seatSpritesRef.current[entry.name] = img;
    }

    // Only load sprites that are actually used by the seated animation sets.
    // There are dozens of frames in the atlas; most never appear here.
    const used = new Set<string>();
    for (const anim of Object.values(CHARACTER_ANIMATIONS)) {
      for (const frame of anim.seated) used.add(parseFrame(frame).name);
    }
    for (const name of used) {
      const img = new Image();
      img.decoding = 'async';
      img.src = asset(`sprites/${name}.png`);
      spritesRef.current[name] = img;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;

      sceneView.cw = rect.width;
      sceneView.ch = rect.height;
      layoutSceneView();
      const scn = sceneRef.current;
      (canvas as HTMLCanvasElement & { dataset: DOMStringMap }).dataset.debug = JSON.stringify({
        rooms: scn.rooms,
        items: scn.items.length,
        scale: +sceneView.scale.toFixed(4),
        cw: rect.width,
        ch: rect.height,
        working: scn.items.filter((item) => item.working).length,
      });
      onViewChange?.();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const hitPool: SpriteRect[] = [];
    const animStates: Record<string, AnimState> = {};
    const frameCache = new Map<
      string,
      { parsed: ReturnType<typeof parseFrame>; sprite?: HTMLImageElement; dims: ManifestEntry }
    >();

    const getFrame = (frame: string) => {
      let info = frameCache.get(frame);
      if (!info) {
        const parsed = parseFrame(frame);
        const dims = MANIFEST_BY_NAME.get(parsed.name);
        if (!dims) return null;
        info = { parsed, sprite: spritesRef.current[parsed.name], dims };
        frameCache.set(frame, info);
      }
      return info;
    };

    const drawSprite = (
      image: HTMLImageElement,
      entry: ManifestEntry,
      drawScale: number,
      anchorX: number,
      anchorY: number,
      flip: boolean,
      alt: boolean,
      alpha: number,
    ) => {
      if (alpha <= 0.001 || !image.complete || image.naturalWidth === 0) return;
      const w = entry.w * drawScale;
      const h = entry.h * drawScale;
      ctx.save();
      ctx.globalAlpha = alpha;
      if (flip) {
        // Mirror around the sprite's bottom-centre anchor.
        ctx.translate(anchorX + (alt ? 1.4 : 0), anchorY + (alt ? -0.8 : 0));
        ctx.scale(-1, alt ? 0.996 : 1);
        ctx.drawImage(image, -entry.anchor.x * drawScale, -entry.anchor.y * drawScale, w, h);
      } else {
        ctx.translate(anchorX - (alt ? 1.4 : 0), anchorY + (alt ? -0.8 : 0));
        ctx.scale(1, alt ? 0.996 : 1);
        ctx.drawImage(image, -entry.anchor.x * drawScale, -entry.anchor.y * drawScale, w, h);
      }
      ctx.restore();
    };

    /**
     * Light a working desk's monitor by copying the ON plate, clipped to the
     * calibrated glass rectangle only. A tight glass clip keeps neighbouring
     * monitors dark and never paints over scene content the way the old
     * desk-sized 430x410 crop did.
     */
    const drawGlass = (deskId: number, room: number) => {
      const onImage = onRef.current;
      if (!onImage || !onImage.complete || onImage.naturalWidth === 0) return;
      const chair = CHAIR_BY_ID.get(deskId);
      if (!chair || chair.lit === false) return;
      const m = chair.monitor;
      const { scale, ox, oy } = sceneView;
      const roomOffset = room * (OFFICE.width + ROOM_GAP);
      ctx.drawImage(
        onImage,
        m.x,
        m.y,
        m.w,
        m.h,
        ox + (m.x + roomOffset) * scale,
        oy + m.y * scale,
        m.w * scale,
        m.h * scale,
      );
    };

    /**
     * Draw an idle agent's baked seating sprite on its sofa spot. The sprite is
     * contained to the spot box (so it never bleeds past the calibrated
     * character rect) and bottom-centre anchored on the spot's bottom edge.
     */
    const drawSeat = (item: SceneItem) => {
      const box = item.box;
      const spot = item.spotIndex;
      if (!box || spot == null) return;
      const seat = SEATING_BY_SPOT.get(spot);
      if (!seat) return;
      const img = seatSpritesRef.current[seat.name];
      if (!img || !img.complete || img.naturalWidth === 0) return;
      const { scale, ox, oy } = sceneView;
      const roomOffset = item.room * (OFFICE.width + ROOM_GAP);
      const fit = Math.min(box.w / seat.w, box.h / seat.h);
      const drawW = seat.w * fit * scale;
      const drawH = seat.h * fit * scale;
      const centerX = ox + (box.x + roomOffset + box.w / 2) * scale;
      const baseY = oy + (box.y + box.h) * scale;
      const left = centerX - seat.anchor.x * fit * scale;
      const top = baseY - seat.anchor.y * fit * scale;
      ctx.save();
      if (sofaFlipFor(spot)) {
        ctx.translate(left + drawW, top);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, 0, drawW, drawH);
      } else {
        ctx.drawImage(img, left, top, drawW, drawH);
      }
      ctx.restore();

      // Re-stamp the couch front over the sprite's lap/legs so it sits IN the
      // couch. Done immediately (painter's order) so a nearer spot drawn later
      // is never erased by this occluder.
      const base = baseRef.current;
      if (base && base.complete && base.naturalWidth > 0) {
        for (const r of SOFA_OCCLUDER[spot] ?? []) {
          ctx.drawImage(
            base,
            r.x,
            r.y,
            r.w,
            r.h,
            ox + (r.x + roomOffset) * scale,
            oy + r.y * scale,
            r.w * scale,
            r.h * scale,
          );
        }
      }
    };

    const draw = (time: number) => {
      if (disposed) return;
      raf = requestAnimationFrame(draw);
      if (document.hidden) return;

      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, sceneView.cw, sceneView.ch);
      ctx.imageSmoothingEnabled = false;

      const office = baseRef.current;
      if (!office || !office.complete || office.naturalWidth === 0) {
        ctx.fillStyle = '#0c0d10';
        ctx.fillRect(0, 0, sceneView.cw, sceneView.ch);
        return;
      }

      const { scale, ox, oy } = sceneView;
      const scene = sceneRef.current;
      const desks = deskRef.current;
      const state = useStore.getState();
      (canvas as HTMLCanvasElement & { dataset: DOMStringMap }).dataset.debug = JSON.stringify({
        rooms: scene.rooms,
        items: scene.items.length,
        scale: +scale.toFixed(4),
        cw: sceneView.cw,
        ch: sceneView.ch,
        working: scene.items.filter((i) => i.working).length,
      });

      // Cache the hidden E2E hook elements by session for this frame. Querying
      // the container each frame is cheaper and far more robust than juggling
      // callback-ref lifetimes while React re-renders on scene changes.
      const markerEls = new Map<string, HTMLElement>();
      const markerContainer = markerRef.current;
      if (markerContainer) {
        for (const child of Array.from(markerContainer.children)) {
          const el = child as HTMLElement;
          const sid = el.dataset.sessionId;
          if (sid) markerEls.set(sid, el);
        }
      }

      // Backdrop + duplicated office plates. Each extra room is the same plate
      // shifted by the office width plus a visible gutter.
      ctx.fillStyle = '#08090b';
      ctx.fillRect(0, 0, sceneView.cw, sceneView.ch);
      for (let room = 0; room < scene.rooms; room++) {
        const roomOffset = room * (OFFICE.width + ROOM_GAP);
        ctx.drawImage(
          office,
          ox + roomOffset * scale,
          oy,
          OFFICE.width * scale,
          OFFICE.height * scale,
        );
      }

      let hitCount = 0;
      hitSessionsRef.current.clear();
      const pushHit = (id: number, x: number, y: number, w: number, h: number) => {
        let rect = hitPool[hitCount];
        if (!rect) {
          rect = { id: 0, x: 0, y: 0, w: 0, h: 0 };
          hitPool.push(rect);
        }
        rect.id = id;
        rect.x = x;
        rect.y = y;
        rect.w = w;
        rect.h = h;
        hitCount += 1;
      };

      for (const item of scene.items) {
        const session = item.session;
        const sid = session.id;
        const key = itemKey(item);

        let markerFrame = markerFrameFor(item);

        if (item.working && item.kind === 'desk' && item.deskId != null) {
          const sx = ox + item.x * scale;
          const roster = rosterForDesk(item.deskId);
          const anim = CHARACTER_ANIMATIONS[roster] ?? CHARACTER_ANIMATIONS['char-r0-00'];
          const drawScale = DESK_SCALE * scale * SPRITE_BOOST;

          // Light the monitor before drawing the seated agent so the full
          // sprite (including legs/feet) remains visible on top of the desk.
          drawGlass(item.deskId, item.room);

          let activeState = animStates[sid];
          if (!activeState) {
            activeState = { active: true, since: time - TRANSITION_MS };
            animStates[sid] = activeState;
          } else if (!activeState.active) {
            activeState.active = true;
            activeState.since = time;
          }
          const transition = Math.min(
            1,
            Math.max(0, (time - activeState.since) / TRANSITION_MS),
          );

          const count = anim.seated.length;
          const phase = item.deskId * 977 + item.room * 131;
          const index = frameIndexAt(time, count, anim.intervalMs, phase);
          const currentEntry = anim.seated[index];
          const prevEntry = anim.seated[(index - 1 + count) % count];
          markerFrame = currentEntry;

          const settled = time - activeState.since > TRANSITION_MS + 180;
          const fade = settled
            ? crossfadeAt(time + phase, anim.intervalMs, FRAME_FADE_MS)
            : 1;
          const seatX = sx;
          const seatY = oy + (item.y + SEAT_OFFSET_Y) * scale;
          const seatedBob = Math.sin((time + phase) / 1150) * 0.5;
          const curInfo = getFrame(currentEntry);
          // Derive the flip from monitor geometry instead of trusting the
          // authored `#flip` flag, so every seated frame faces the monitor.
          const curFlip = flipForDesk(currentEntry, item.deskId);

          if (fade < 1 && prevEntry !== currentEntry) {
            const prev = getFrame(prevEntry);
            if (prev?.sprite) {
              drawSprite(
                prev.sprite,
                prev.dims,
                drawScale,
                seatX,
                seatY + seatedBob,
                flipForDesk(prevEntry, item.deskId),
                prev.parsed.alt,
                transition * (1 - fade),
              );
            }
          }
          let hitRect: SpriteRect | null = null;
          if (curInfo?.sprite) {
            drawSprite(
              curInfo.sprite,
              curInfo.dims,
              drawScale,
              seatX,
              seatY + seatedBob,
              curFlip,
              curInfo.parsed.alt,
              transition * fade,
            );
            const bodyW = curInfo.dims.w * drawScale;
            hitRect = {
              id: key,
              x:
                seatX -
                (curFlip
                  ? bodyW - curInfo.dims.anchor.x * drawScale
                  : curInfo.dims.anchor.x * drawScale),
              y: seatY - curInfo.dims.h * drawScale,
              w: bodyW,
              h: curInfo.dims.h * drawScale + 6 * scale,
            };
          }

          // Full seated sprite (chair + legs + feet) stays visible; the desk
          // front is NOT redrawn over it. The monitor was lit above.

          if (hitRect) {
            pushHit(hitRect.id, hitRect.x, hitRect.y, hitRect.w, hitRect.h);
            hitSessionsRef.current.set(hitRect.id, sid);
          }
        } else if (item.kind === 'sofa') {
          if (animStates[sid]) animStates[sid].active = false;
          // Lounge on the sofa in the split seating sprite; no standing sprite.
          drawSeat(item);
          const box = item.box;
          if (box) {
            const roomOffset = item.room * (OFFICE.width + ROOM_GAP);
            pushHit(
              key,
              ox + (box.x + roomOffset) * scale,
              oy + box.y * scale,
              box.w * scale,
              box.h * scale,
            );
            hitSessionsRef.current.set(key, sid);
          }
        }

        // Update the hidden E2E hooks to the live scene semantics.
        const markerState = item.working ? 'active' : 'idle';
        const markerFacing =
          item.kind === 'desk' && item.deskId != null
            ? facingForFrameAtDesk(markerFrame, item.deskId)
            : 'left';
        const markerEl = markerEls.get(sid);
        if (markerEl) {
          if (markerEl.dataset.state !== markerState) markerEl.dataset.state = markerState;
          if (markerEl.dataset.frame !== markerFrame) markerEl.dataset.frame = markerFrame;
          if (markerEl.dataset.facing !== markerFacing) markerEl.dataset.facing = markerFacing;
        }
      }
      hitPool.length = hitCount;
      hitRef.current = hitPool;

      // Calibration anchors are the base-room desk slots only; moving them must
      // still work even when no agent is sitting there.
      if (state.calibration) {
        for (const desk of desks) {
          const sx = ox + desk.x * scale;
          const sy = oy + desk.y * scale;
          ctx.save();
          ctx.strokeStyle = '#ff00ff';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(sx - 16, sy);
          ctx.lineTo(sx + 16, sy);
          ctx.moveTo(sx, sy - 16);
          ctx.lineTo(sx, sy + 16);
          ctx.stroke();
          ctx.fillStyle = '#ff00ff';
          ctx.font = 'bold 14px monospace';
          ctx.fillText(`#${desk.id}`, sx + 20, sy - 18);
          ctx.fillText(`${Math.round(desk.x)},${Math.round(desk.y)}`, sx + 20, sy - 2);
          if (selectedRef.current === desk.id) {
            ctx.strokeStyle = '#67e8f9';
            ctx.lineWidth = 3;
            ctx.strokeRect(sx - 24, sy - 24, 48, 48);
          }
          ctx.restore();
        }
      }
    };

    raf = requestAnimationFrame(draw);

    const pick = (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      return pickDeskAt(clientX - rect.left, clientY - rect.top, hitRef.current);
    };

    const pickBaseDesk = (clientX: number, clientY: number): number | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const { scale, ox, oy } = sceneView;
      let best: { id: number; d: number } | null = null;
      for (const desk of deskRef.current) {
        const dx = px - (ox + desk.x * scale);
        const dy = py - (oy + desk.y * scale);
        const d = Math.hypot(dx, dy);
        if (d <= Math.max(22, 34 * scale) && (!best || d < best.d)) {
          best = { id: desk.id, d };
        }
      }
      return best?.id ?? null;
    };

    const onPointerDown = (e: PointerEvent) => {
      const state = useStore.getState();
      if (!state.calibration) return;
      const id = pickBaseDesk(e.clientX, e.clientY);
      if (id == null) return;
      selectedRef.current = id;
      dragRef.current = id;
      canvas.setPointerCapture(e.pointerId);
      const rect = canvas.getBoundingClientRect();
      const desk = deskRef.current.find((d) => d.id === id);
      if (!desk) return;
      const px = (e.clientX - rect.left - sceneView.ox) / sceneView.scale;
      const py = (e.clientY - rect.top - sceneView.oy) / sceneView.scale;
      state.setDesks(
        state.desks.map((d) => (d.id === id ? { ...d, x: Math.round(px), y: Math.round(py) } : d)),
      );
    };

    const onPointerMove = (e: PointerEvent) => {
      if (dragRef.current == null) return;
      const state = useStore.getState();
      if (!state.calibration) return;
      const rect = canvas.getBoundingClientRect();
      const px = Math.round((e.clientX - rect.left - sceneView.ox) / sceneView.scale);
      const py = Math.round((e.clientY - rect.top - sceneView.oy) / sceneView.scale);
      state.setDesks(state.desks.map((d) => (d.id === dragRef.current ? { ...d, x: px, y: py } : d)));
    };

    const onPointerUp = () => {
      dragRef.current = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const state = useStore.getState();
      if (!state.calibration) return;
      if (selectedRef.current == null) return;
      const step = e.shiftKey ? 10 : 1;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;
      e.preventDefault();
      state.setDesks(
        state.desks.map((d) =>
          d.id === selectedRef.current ? { ...d, x: Math.max(0, d.x + dx), y: Math.max(0, d.y + dy) } : d,
        ),
      );
    };

    const onClick = (e: MouseEvent) => {
      if (useStore.getState().calibration) return;
      const key = pick(e.clientX, e.clientY);
      if (key == null) return;
      const sessionId = hitSessionsRef.current.get(key);
      if (sessionId) useStore.getState().openSession(sessionId);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('click', onClick);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKeyDown);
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
        aria-label="Isometric office floor. Click an agent to open its session."
      />
      <div ref={markerRef} className="agent-state-hooks" aria-hidden="true">
        {scene.items.map((item) => {
          const initialFrame = markerFrameFor(item);
          return (
            <span
              key={item.session.id}
              data-testid="agent-state"
              data-session-id={item.session.id}
              data-kind={item.kind}
              data-room={item.room}
              data-desk-id={item.deskId}
              data-spot-index={item.spotIndex}
              data-state={item.working ? 'active' : 'idle'}
              data-frame={initialFrame}
              data-facing={markerFacingFor(item)}
            />
          );
        })}
      </div>
    </>
  );
}

export const OfficeCanvas = memo(OfficeCanvasImpl);
