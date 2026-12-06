import { useStore } from '../state/store';
import { agentLabel } from '../lib/format';
import { Icon } from './Icon';

export function SessionTabs() {
  const openTabs = useStore((s) => s.openTabs);
  const sessions = useStore((s) => s.sessions);
  const selectedSession = useStore((s) => s.selectedSession);
  const openSession = useStore((s) => s.openSession);
  const closeTab = useStore((s) => s.closeTab);

  if (openTabs.length === 0) return null;

  return (
    <div className="os-tabs" data-testid="session-tabs" role="tablist" aria-label="Open sessions">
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
            title={label}
            className={`os-tab${active ? ' is-active' : ''}`}
            onClick={(event) => {
              event.currentTarget.focus();
              openSession(id);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.currentTarget.focus();
                openSession(id);
              }
            }}
          >
            <span className="os-tab-dot" aria-hidden="true" />
            <span className="os-tab-label">{label}</span>
            <button
              type="button"
              className="os-tab-close"
              onClick={(event) => {
                event.stopPropagation();
                closeTab(id);
              }}
              aria-label={`Close ${label}`}
            >
              <Icon name="x" size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
