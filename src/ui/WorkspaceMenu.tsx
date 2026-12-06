import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  activateProject as bridgeActivateProject,
  openProject as bridgeOpenProject,
  pickWorkspace,
  setWorkspace as bridgeSetWorkspace,
} from '../lib/office';
import { normalizeWorkspacePath } from '../lib/format';
import { useStore } from '../state/store';
import type { ProjectState } from '../shared/types';
import '../styles/workspace-menu.css';

interface WorkspaceMenuProps {
  /** Closes the menu (owned by the trigger so the trigger can toggle it too). */
  onClose: () => void;
  /** The trigger wrapper. Clicks inside it must not count as "outside". */
  containerRef: RefObject<HTMLElement | null>;
}

interface MultiProjectStore {
  activateProject?: (ws: string) => Promise<unknown> | void;
  openProject?: (ws: string) => Promise<unknown> | void;
}

const MAX_OPEN_PROJECTS = 5;

type Entry =
  | { kind: 'open'; project: ProjectState }
  | { kind: 'recent'; ws: string };

/** Last path segment; tolerant of trailing slashes and the filesystem root. */
function basename(dir: string): string {
  const clean = dir.replace(/[/\\]+$/, '');
  if (!clean) return dir || '/';
  const parts = clean.split(/[/\\]/);
  return parts[parts.length - 1] || clean;
}

function storeActions(): MultiProjectStore {
  return useStore.getState() as unknown as MultiProjectStore;
}

/**
 * Prefer the dedicated bridge calls; fall back to the legacy setWorkspace
 * shim when an older preload is running (or a test double omits the new API).
 */
async function bridgeActivate(dir: string) {
  if (typeof bridgeActivateProject === 'function') return bridgeActivateProject(dir);
  if (typeof bridgeOpenProject === 'function') return bridgeOpenProject(dir);
  return bridgeSetWorkspace(dir);
}

async function bridgeOpen(dir: string) {
  if (typeof bridgeOpenProject === 'function') return bridgeOpenProject(dir);
  return bridgeSetWorkspace(dir);
}

function PixelFolder({ active }: { active?: boolean }) {
  const body = active ? '#5fbf85' : '#e0902f';
  const light = active ? '#8dffb4' : '#ffce7a';
  const flap = active ? '#7cff9b' : '#ffb347';
  return (
    <svg
      className="workspace-item-icon"
      width="20"
      height="16"
      viewBox="0 0 20 16"
      aria-hidden="true"
      style={{ imageRendering: 'pixelated' }}
    >
      <rect x="1" y="2" width="8" height="3" fill={body} />
      <rect x="1" y="4" width="18" height="11" fill={body} />
      <rect x="1" y="4" width="18" height="2" fill={light} />
      <rect x="3" y="8" width="11" height="1" fill={flap} />
      <rect x="3" y="10" width="7" height="1" fill={flap} opacity={active ? 0.9 : 0.65} />
    </svg>
  );
}

export function WorkspaceMenu({ onClose, containerRef }: WorkspaceMenuProps) {
  const office = useStore((s) => s.office);
  const syncOffice = useStore((s) => s.syncOffice);
  const pushToast = useStore((s) => s.pushToast);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeWorkspace = office?.activeWorkspace ?? office?.workspace ?? '';
  const activeKey = normalizeWorkspacePath(activeWorkspace);

  /**
   * Open projects come straight from the bridge registry. While the store is
   * still single-project, the active workspace is folded in so the menu always
   * has a selectable row.
   */
  const openProjects = useMemo<ProjectState[]>(() => {
    const seen = new Set<string>();
    const out: ProjectState[] = [];
    for (const project of office?.projects ?? []) {
      const key = normalizeWorkspacePath(project.workspace);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(project);
    }
    if (activeKey && !seen.has(activeKey)) {
      out.unshift({
        workspace: activeWorkspace,
        status: office?.status ?? 'active',
        serverUrl: office?.serverUrl ?? null,
        port: office?.port ?? null,
        version: office?.version,
        error: office?.error,
      });
    }
    return out;
  }, [office, activeKey, activeWorkspace]);

  const openKeys = useMemo(
    () => new Set(openProjects.map((project) => normalizeWorkspacePath(project.workspace))),
    [openProjects],
  );

  /** Recents that are not already open, newest-first, capped at five. */
  const recents = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const dir of office?.recentWorkspaces ?? []) {
      const key = normalizeWorkspacePath(dir);
      if (!key || seen.has(key) || openKeys.has(key)) continue;
      seen.add(key);
      out.push(dir);
    }
    return out.slice(0, 5);
  }, [office, openKeys]);

  const entries = useMemo<Entry[]>(
    () => [
      ...openProjects.map((project): Entry => ({ kind: 'open', project })),
      ...recents.map((ws): Entry => ({ kind: 'recent', ws })),
    ],
    [openProjects, recents],
  );

  // Browse is the final row and participates in keyboard navigation.
  const browseIndex = entries.length;
  const total = entries.length + 1;

  const initialIndex = (() => {
    const idx = openProjects.findIndex(
      (project) => normalizeWorkspacePath(project.workspace) === activeKey,
    );
    return idx >= 0 ? idx : 0;
  })();
  const [activeIdx, setActiveIdx] = useState(initialIndex);

  const switchTo = useCallback(
    async (dir: string) => {
      if (normalizeWorkspacePath(dir) === activeKey) {
        onClose();
        return;
      }
      onClose();
      try {
        const actions = storeActions();
        if (actions.activateProject) {
          await actions.activateProject(dir);
        } else {
          const next = await bridgeActivate(dir);
          syncOffice(next, true);
        }
        pushToast(`Switched to ${basename(dir)}`, 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not switch project', 'err');
      }
    },
    [activeKey, onClose, syncOffice, pushToast],
  );

  const open = useCallback(
    async (dir: string) => {
      onClose();
      try {
        const actions = storeActions();
        if (actions.openProject) {
          await actions.openProject(dir);
        } else {
          const next = await bridgeOpen(dir);
          syncOffice(next, true);
        }
        pushToast(`Opened ${basename(dir)}`, 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not open project', 'err');
      }
    },
    [onClose, syncOffice, pushToast],
  );

  const browse = useCallback(async () => {
    onClose();
    try {
      const picked = await pickWorkspace();
      if (!picked) return;
      const actions = storeActions();
      if (actions.openProject) {
        await actions.openProject(picked);
      } else {
        const next = await bridgeOpen(picked);
        syncOffice(next, true);
      }
      pushToast(`Opened ${basename(picked)}`, 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not open project', 'err');
    }
  }, [onClose, syncOffice, pushToast]);

  const activate = useCallback(
    (idx: number) => {
      if (idx === browseIndex) {
        void browse();
        return;
      }
      const entry = entries[idx];
      if (!entry) return;
      if (entry.kind === 'open') void switchTo(entry.project.workspace);
      else void open(entry.ws);
    },
    [browseIndex, browse, entries, open, switchTo],
  );

  // Focus the panel so keyboard handling has a home; the highlight (not the
  // panel itself) communicates the cursor.
  useEffect(() => {
    const t = window.setTimeout(() => panelRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, []);

  // Esc closes, arrows move, Enter/Space activates the highlighted row.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => (i + 1) % total);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => (i - 1 + total) % total);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        if (activeIdx >= 0) {
          e.preventDefault();
          activate(activeIdx);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [activeIdx, total, activate, onClose]);

  // Click/tap outside the trigger + panel closes. The trigger itself is inside
  // `containerRef`, so clicking it again falls through to its own toggle.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const node = e.target as Node;
      if (panelRef.current?.contains(node)) return;
      if (containerRef.current?.contains(node)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [containerRef, onClose]);

  // Keep the keyboard cursor in view when the list scrolls.
  useEffect(() => {
    rowRefs.current[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIdx]);

  return (
    <div
      className="workspace-menu panel"
      ref={panelRef}
      tabIndex={-1}
      role="menu"
      aria-label="Open projects and recent workspaces"
      data-testid="workspace-menu"
    >
      <div className="workspace-menu-head">
        <span aria-hidden="true">▣</span>
        <span className="pixel workspace-menu-title">WORKSPACE</span>
        <span className="spacer" style={{ flex: 1 }} />
        <button
          type="button"
          className="win-btn close"
          data-testid="workspace-menu-close"
          aria-label="Close workspace menu"
          title="Close"
          onClick={onClose}
        >
          X
        </button>
      </div>

      <div className="workspace-menu-list" role="presentation">
        <div className="workspace-menu-subhead pixel">
          <span>OPEN PROJECTS</span>
          <span
            className="workspace-menu-cap"
            title={`Up to ${MAX_OPEN_PROJECTS} projects can stay open at once`}
          >
            max {MAX_OPEN_PROJECTS} open
          </span>
        </div>

        {openProjects.length === 0 && (
          <div className="workspace-menu-empty field-note">No projects open yet.</div>
        )}

        {openProjects.map((project, idx) => {
          const isActive = normalizeWorkspacePath(project.workspace) === activeKey;
          return (
            <button
              key={`open:${project.workspace}`}
              ref={(el) => {
                rowRefs.current[idx] = el;
              }}
              type="button"
              role="menuitem"
              data-testid="workspace-item"
              data-open="true"
              aria-current={isActive ? 'true' : undefined}
              title={project.error || project.workspace}
              className={`workspace-item${isActive ? ' is-current' : ''}${idx === activeIdx ? ' is-active' : ''}`}
              onClick={() => void switchTo(project.workspace)}
              onMouseEnter={() => setActiveIdx(idx)}
            >
              <PixelFolder active={isActive} />
              <span className="workspace-item-main">
                <span className="workspace-item-name pixel ellipsis">
                  {basename(project.workspace)}
                </span>
                <span className="workspace-item-path field-note ellipsis">
                  {project.workspace}
                </span>
              </span>
              <span
                className={`workspace-open-status is-${project.status}`}
                title={`Server ${project.status}`}
                aria-hidden="true"
              />
              {isActive ? (
                <span className="workspace-badge" data-testid="workspace-current" title="Active project">
                  <span className="dot" aria-hidden="true" />
                  ACTIVE
                </span>
              ) : (
                <span className="workspace-open-badge" title="Open project">
                  OPEN
                </span>
              )}
            </button>
          );
        })}

        {recents.length > 0 && (
          <div className="workspace-menu-subhead pixel">
            <span>RECENT</span>
          </div>
        )}

        {recents.map((dir, index) => {
          const idx = openProjects.length + index;
          return (
            <button
              key={`recent:${dir}`}
              ref={(el) => {
                rowRefs.current[idx] = el;
              }}
              type="button"
              role="menuitem"
              data-testid="workspace-item"
              data-open="false"
              title={dir}
              className={`workspace-item${idx === activeIdx ? ' is-active' : ''}`}
              onClick={() => void open(dir)}
              onMouseEnter={() => setActiveIdx(idx)}
            >
              <PixelFolder />
              <span className="workspace-item-main">
                <span className="workspace-item-name pixel ellipsis">{basename(dir)}</span>
                <span className="workspace-item-path field-note ellipsis">{dir}</span>
              </span>
            </button>
          );
        })}

      </div>

      <button
        type="button"
        role="menuitem"
        data-testid="workspace-browse"
        className={`workspace-browse${browseIndex === activeIdx ? ' is-active' : ''}`}
        onClick={() => void browse()}
        onMouseEnter={() => setActiveIdx(browseIndex)}
      >
        <span className="workspace-browse-caret" aria-hidden="true">▸</span>
        <span className="pixel">BROWSE…</span>
      </button>
    </div>
  );
}
