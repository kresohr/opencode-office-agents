import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { pickWorkspace, setWorkspace } from '../lib/office';
import { normalizeWorkspacePath } from '../lib/format';
import { useStore } from '../state/store';
import '../styles/workspace-menu.css';

interface WorkspaceMenuProps {
  /** Closes the menu (owned by TopBar so the trigger can toggle it too). */
  onClose: () => void;
  /** The trigger wrapper. Clicks inside it must not count as "outside". */
  containerRef: RefObject<HTMLElement | null>;
}

/** Last path segment; tolerant of trailing slashes and the filesystem root. */
function basename(dir: string): string {
  const clean = dir.replace(/[/\\]+$/, '');
  if (!clean) return dir || '/';
  const parts = clean.split(/[/\\]/);
  return parts[parts.length - 1] || clean;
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

  const current = office?.workspace ?? '';
  const recents = office?.recentWorkspaces ?? [];

  /**
   * Recents arrive newest-first from the main process. Keep that order, but
   * guarantee the active workspace is present (prepended if missing), dedupe
   * on a normalized path and cap at five entries.
   */
  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (value?: string | null) => {
      const dir = (value ?? '').trim();
      if (!dir) return;
      const key = normalizeWorkspacePath(dir);
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(dir);
    };

    for (const dir of recents) add(dir);

    const currentKey = normalizeWorkspacePath(current);
    if (currentKey && !seen.has(currentKey)) out.unshift(current);

    return out.slice(0, 5);
  }, [recents, current]);

  const currentKey = normalizeWorkspacePath(current);
  // Browse is the final row and participates in keyboard navigation.
  const browseIndex = items.length;
  const total = items.length + 1;

  const initialIndex = (() => {
    const idx = items.findIndex((dir) => normalizeWorkspacePath(dir) === currentKey);
    return idx >= 0 ? idx : 0;
  })();
  const [activeIdx, setActiveIdx] = useState(initialIndex);

  const switchTo = useCallback(
    async (dir: string) => {
      onClose();
      try {
        const next = await setWorkspace(dir);
        // Route through the store so a workspace switch clears the previous
        // project's sessions, transcripts, selection and model choices.
        syncOffice(next, true);
        pushToast('Workspace switched', 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not switch workspace', 'err');
      }
    },
    [onClose, syncOffice, pushToast],
  );

  const browse = useCallback(async () => {
    onClose();
    try {
      const picked = await pickWorkspace();
      if (!picked) return;
      const next = await setWorkspace(picked);
      syncOffice(next, true);
      pushToast('Workspace switched', 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not switch workspace', 'err');
    }
  }, [onClose, syncOffice, pushToast]);

  const activate = useCallback(
    (idx: number) => {
      if (idx === browseIndex) {
        void browse();
        return;
      }
      const dir = items[idx];
      if (dir) void switchTo(dir);
    },
    [browseIndex, browse, items, switchTo],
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
      aria-label="Recent workspaces"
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

      <div className="workspace-menu-subhead pixel" aria-hidden="true">
        RECENT WORKSPACES
      </div>

      <div className="workspace-menu-list" role="presentation">
        {items.length === 0 && (
          <div className="workspace-menu-empty field-note">No recent workspaces yet.</div>
        )}

        {items.map((dir, idx) => {
          const isActive = normalizeWorkspacePath(dir) === currentKey;
          return (
            <button
              key={dir}
              ref={(el) => {
                rowRefs.current[idx] = el;
              }}
              type="button"
              role="menuitem"
              data-testid="workspace-item"
              aria-current={isActive ? 'true' : undefined}
              title={dir}
              className={`workspace-item${idx === activeIdx ? ' is-active' : ''}`}
              onClick={() => void switchTo(dir)}
              onMouseEnter={() => setActiveIdx(idx)}
            >
              <PixelFolder active={isActive} />
              <span className="workspace-item-main">
                <span className="workspace-item-name pixel ellipsis">{basename(dir)}</span>
                <span className="workspace-item-path field-note ellipsis">{dir}</span>
              </span>
              {isActive && (
                <span className="workspace-badge" data-testid="workspace-current" title="Active workspace">
                  <span className="dot" aria-hidden="true" />
                  ACTIVE
                </span>
              )}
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
