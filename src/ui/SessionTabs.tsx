import { useStore } from '../state/store';
import { agentLabel } from '../lib/format';

export function SessionTabs() {
  const openTabs = useStore((s) => s.openTabs);
  const sessions = useStore((s) => s.sessions);
  const selectedSession = useStore((s) => s.selectedSession);
  const openSession = useStore((s) => s.openSession);
  const closeTab = useStore((s) => s.closeTab);

  if (openTabs.length === 0) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 'calc(var(--topbar-h) + 4px)',
        left: 8,
        zIndex: 80,
        display: 'flex',
        gap: 4,
        alignItems: 'center',
        flexWrap: 'wrap',
        maxWidth: '60vw',
      }}
      data-testid="session-tabs"
      role="tablist"
      aria-label="Open sessions"
    >
      {openTabs.map((id) => {
        const session = sessions.find((s) => s.id === id);
        const label = session ? session.title || agentLabel(session) : id;
        const active = id === selectedSession;
        return (
          <div
            key={id}
            role="tab"
            tabIndex={0}
            aria-selected={active}
            onClick={(e) => {
              e.currentTarget.focus();
              openSession(id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.currentTarget.focus();
                openSession(id);
              }
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 6px',
              border: '1px solid var(--amber)',
              background: active ? 'var(--amber)' : 'var(--slate-800)',
              color: active ? '#000' : 'var(--amber)',
              cursor: 'pointer',
              fontSize: 11,
              maxWidth: 180,
            }}
          >
            <span className="ellipsis" style={{ maxWidth: 140 }}>{label}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                closeTab(id);
              }}
              aria-label={`Close ${label}`}
              style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}
