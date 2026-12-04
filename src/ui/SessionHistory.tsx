import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import {
  agentLabel,
  relativeTime,
  sessionInWorkspace,
} from '../lib/format';
import type { OpencodeSession } from '../lib/office';
import { Icon } from './Icon';

/** Compact token/cost hint; returns '' when the session has no usage yet. */
function usageHint(session: OpencodeSession): string {
  const bits: string[] = [];
  const tokens = session.tokens;
  if (tokens) {
    const total =
      (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.reasoning ?? 0);
    if (total > 0) {
      bits.push(total >= 1000 ? `${(total / 1000).toFixed(total >= 10_000 ? 0 : 1)}k tok` : `${total} tok`);
    }
  }
  if (typeof session.cost === 'number' && session.cost > 0) {
    bits.push(`$${session.cost < 0.01 ? session.cost.toFixed(3) : session.cost.toFixed(2)}`);
  }
  return bits.join(' · ');
}

/** Ids of a session plus every descendant reachable through `parentID`. */
function descendantIds(rootId: string, list: OpencodeSession[]): Set<string> {
  const ids = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of list) {
      if (s.parentID && ids.has(s.parentID) && !ids.has(s.id)) {
        ids.add(s.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function SessionHistory() {
  const historyOpen = useStore((s) => s.historyOpen);
  const toggleHistory = useStore((s) => s.toggleHistory);
  const closeHistory = useStore((s) => s.closeHistory);
  const refreshSessions = useStore((s) => s.refreshSessions);
  const newSession = useStore((s) => s.newSession);
  const openSession = useStore((s) => s.openSession);
  const sessions = useStore((s) => s.sessions);
  const selectedSession = useStore((s) => s.selectedSession);
  const office = useStore((s) => s.office);

  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const workspace = office?.workspace;

  const scoped = useMemo(
    () => sessions.filter((s) => sessionInWorkspace(s, workspace)),
    [sessions, workspace],
  );

  const { current, past } = useMemo(() => {
    const byUpdated = scoped.toSorted(
      (a, b) => (b.time?.updated ?? b.time?.created ?? 0) - (a.time?.updated ?? a.time?.created ?? 0),
    );
    // The newest root (preferring the orchestrator) defines the current tree.
    const rootsByCreated = scoped
      .filter((s) => !s.parentID)
      .toSorted((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0));
    const fallbackRoot =
      rootsByCreated.find((s) => s.agent === 'orchestrator') ?? rootsByCreated[0];
    const selected = selectedSession
      ? byUpdated.find((s) => s.id === selectedSession)
      : undefined;
    const anchor = selected ?? fallbackRoot;

    if (!anchor) return { current: [] as OpencodeSession[], past: [] as OpencodeSession[] };

    const ids = descendantIds(anchor.id, byUpdated);
    const currentList = byUpdated
      .filter((s) => ids.has(s.id))
      .toSorted((a, b) => (a.time?.created ?? 0) - (b.time?.created ?? 0));
    const pastList = byUpdated.filter((s) => !ids.has(s.id));
    return { current: currentList, past: pastList };
  }, [scoped, selectedSession]);

  const q = query.trim().toLowerCase();
  const matches = (s: OpencodeSession) =>
    !q ||
    s.id.toLowerCase().includes(q) ||
    (s.title ?? '').toLowerCase().includes(q) ||
    (s.agent ?? '').toLowerCase().includes(q);

  const currentRows = current.filter(matches);
  const pastRows = past.filter(matches);
  const rows = [...currentRows, ...pastRows];

  // Re-fetch the global session list whenever the panel opens. Store updates
  // from session events keep the visible groups live while it stays open.
  useEffect(() => {
    if (!historyOpen) return;
    void refreshSessions();
    setQuery('');
    setActiveIdx(-1);
    const t = setTimeout(() => searchRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, [historyOpen, refreshSessions]);

  // Click outside closes. Rail navigation is handled by the shell so the
  // Files trigger can toggle the panel without a pointerdown race.
  useEffect(() => {
    if (!historyOpen) return;
    const onDown = (e: PointerEvent) => {
      const path = e.composedPath?.() ?? [];
      const fromRail = path.some(
        (entry) => entry instanceof HTMLElement && Boolean(entry.dataset?.railView),
      );
      if (fromRail) return;
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) closeHistory();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [historyOpen, closeHistory]);

  // Keyboard: Esc closes, arrows move, Enter activates.
  useEffect(() => {
    if (!historyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeHistory();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!rows.length) return;
        setActiveIdx((i) => (i < 0 ? 0 : (i + 1) % rows.length));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!rows.length) return;
        setActiveIdx((i) => (i <= 0 ? rows.length - 1 : i - 1));
        return;
      }
      if (e.key === 'Enter' && activeIdx >= 0 && rows[activeIdx]) {
        e.preventDefault();
        const id = rows[activeIdx].id;
        closeHistory();
        openSession(id);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [historyOpen, rows, activeIdx, closeHistory, openSession]);

  // Keep the keyboard cursor visible inside the scroll area.
  useEffect(() => {
    if (activeIdx < 0) return;
    const row = rows[activeIdx];
    if (row) rowRefs.current[row.id]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIdx, rows]);

  const activate = (id: string) => {
    closeHistory();
    openSession(id);
  };

  const renderRow = (session: OpencodeSession) => {
    const idx = rows.findIndex((s) => s.id === session.id);
    const isSelected = session.id === selectedSession;
    const hint = usageHint(session);
    const when = relativeTime(session.time?.updated ?? session.time?.created);
    return (
      <div
        key={session.id}
        className={`session-history-item${isSelected ? ' is-active' : ''}${idx === activeIdx ? ' is-hover' : ''}`}
        style={{ display: 'flex', alignItems: 'flex-start', gap: 6, overflow: 'hidden' }}
        onMouseEnter={() => setActiveIdx(idx)}
      >
        <button
          ref={(el) => {
            rowRefs.current[session.id] = el;
          }}
          type="button"
          role="option"
          aria-selected={isSelected}
          data-testid="session-history-item"
          data-session-id={session.id}
          style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
          onClick={() => activate(session.id)}
        >
          <span className="session-history-dot" aria-hidden="true" />
          <span className="session-history-main" style={{ minWidth: 0 }}>
            <span className="session-history-row1" style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
              <span className="ellipsis session-history-name" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={session.title || agentLabel(session)}>
                {session.title || agentLabel(session)}
              </span>
              {session.parentID && <span className="session-history-sub">SUB</span>}
              {isSelected && <span className="session-history-current">ACTIVE</span>}
              <span
                role="button"
                tabIndex={0}
                data-testid="session-open-in-tab"
                data-session-id={session.id}
                className="btn btn-ghost"
                style={{ fontSize: 8, whiteSpace: 'nowrap', padding: '0 4px', marginLeft: 'auto', flexShrink: 0 }}
                onClick={(e) => {
                  e.stopPropagation();
                  closeHistory();
                  openSession(session.id);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  e.stopPropagation();
                  closeHistory();
                  openSession(session.id);
                }}
                title="Open in new tab"
              >
                NEW TAB
              </span>
            </span>
            <span className="session-history-row2">
              <span className="ellipsis session-history-agent">{agentLabel(session)}</span>
              <span className="session-history-meta">
                {when}
                {hint ? ` · ${hint}` : ''}
              </span>
            </span>
          </span>
        </button>
      </div>
    );
  };

  return (
    <div className="session-history" ref={rootRef}>
      <button
        type="button"
        className="btn btn-ghost session-history-btn"
        data-testid="session-history-button"
        aria-haspopup="dialog"
        aria-expanded={historyOpen}
        onClick={toggleHistory}
      >
        <Icon name="history" size={13} />
        Sessions
        <Icon name="chevron-down" size={11} />
      </button>

      {historyOpen && (
        <div
          className="session-history-panel panel"
          data-testid="session-history-panel"
          role="dialog"
          aria-label="Session history"
        >
          <div className="session-history-head">
            <span className="pixel session-history-title">SESSION HISTORY</span>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              className="win-btn"
              data-testid="session-history-refresh"
              aria-label="Refresh sessions"
              title="Refresh"
              onClick={() => void refreshSessions()}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M13 8a5 5 0 1 1-1.5-3.5" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M13 2v4H9" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
            <button
              type="button"
              className="win-btn close"
              data-testid="session-history-close"
              aria-label="Close session history"
              title="Close"
              onClick={closeHistory}
            >
              X
            </button>
          </div>

          <div className="session-history-search-row">
            <input
              ref={searchRef}
              className="input session-history-search"
              data-testid="session-history-search"
              aria-label="Search sessions"
              placeholder="search title / agent / id"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIdx(-1);
              }}
            />
          </div>

          {scoped.length === 0 ? (
            <div className="session-history-empty" data-testid="session-history-empty">
              No sessions in this workspace yet.
            </div>
          ) : (
            <div className="session-history-list" role="listbox" aria-label="Sessions">
              {currentRows.length > 0 && (
                <>
                  <div className="dropdown-group">CURRENT</div>
                  {currentRows.map(renderRow)}
                </>
              )}
              {pastRows.length > 0 && (
                <>
                  <div className="dropdown-group">PAST SESSIONS</div>
                  {pastRows.map(renderRow)}
                </>
              )}
              {currentRows.length === 0 && pastRows.length === 0 && (
                <div className="session-history-empty">No matching sessions.</div>
              )}
            </div>
          )}

          <button
            type="button"
            className="btn session-history-new"
            data-testid="session-history-new"
            onClick={() => void newSession()}
          >
            ＋ NEW SESSION
          </button>
        </div>
      )}
    </div>
  );
}
