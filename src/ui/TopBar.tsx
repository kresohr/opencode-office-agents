import { useRef, useState } from 'react';
import { useStore } from '../state/store';
import { WorkspaceMenu } from './WorkspaceMenu';
import { UsageBattery } from './UsageBattery';
import { Icon } from './Icon';

interface TopBarProps {
  onOpenConfig: () => void;
}

export function TopBar({ onOpenConfig }: TopBarProps) {
  const office = useStore((s) => s.office);
  const status = office?.status ?? 'starting';
  const workspace = office?.workspace ?? '';
  const retryServer = useStore((s) => s.retryServer);
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const statusText =
    status === 'active'
      ? 'Automatic Active'
      : status === 'starting'
        ? 'Starting…'
        : status === 'error'
          ? 'Server Error'
          : 'Disconnected';
  const statusClass = status === 'active' ? 'is-active' : status === 'starting' ? 'is-starting' : 'is-error';

  return (
    <header className="os-topbar">
      <div className="os-topbar-left">
        <div className="os-brand">
          <span className="os-brand-mark" aria-hidden="true">
            <Icon name="room" size={14} />
          </span>
          <span className="os-brand-name">OpenCode Office OS v1.0</span>
        </div>

        <span className="os-topbar-divider" aria-hidden="true" />

        <div className="os-workspace-wrap" ref={wrapRef}>
          <button
            type="button"
            className="os-workspace-btn"
            data-testid="workspace-button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`Workspace: ${workspace || 'none selected'}. Click to view recent workspaces.`}
            title={workspace || 'Choose a workspace'}
          >
            <Icon name="folder" size={14} />
            <span className="os-workspace-path">{workspace || 'Choose workspace…'}</span>
            <Icon name="chevron-down" size={12} />
          </button>
          {menuOpen && <WorkspaceMenu containerRef={wrapRef} onClose={() => setMenuOpen(false)} />}
        </div>

        <span className="os-topbar-chip" title="This app runs against a local OpenCode server">
          <span>Environment</span>
          <b>Local</b>
        </span>
      </div>

      <div className="os-topbar-right">
        <UsageBattery />
        <button
          type="button"
          className={`os-status-pill ${statusClass}`}
          data-testid="topbar-status"
          onClick={() => void retryServer()}
          aria-label={`${statusText}. Click to retry the local server.`}
          title={office?.error || 'Click to restart the OpenCode server'}
        >
          <span className="os-status-dot" aria-hidden="true" />
          <span>{statusText}</span>
        </button>
        <button
          type="button"
          className="os-settings-btn"
          data-testid="config-button"
          onClick={onOpenConfig}
          aria-label="Open subagent configuration"
          title="Open subagent configuration"
        >
          <Icon name="settings" size={14} />
          <span>Sub-agents</span>
        </button>
      </div>
    </header>
  );
}
