import { useRef, useState } from 'react';
import { useStore } from '../state/store';
import { WorkspaceMenu } from './WorkspaceMenu';
import { UsageBattery } from './UsageBattery';

function PixelComputer() {
  return (
    <svg width="24" height="22" viewBox="0 0 24 22" role="presentation" aria-hidden="true" style={{ imageRendering: 'pixelated' }}>
      <rect x="1" y="1" width="22" height="15" fill="#c9cfe0" />
      <rect x="3" y="3" width="18" height="9" fill="#14161a" />
      <rect x="4" y="4" width="7" height="1" fill="#7cff9b" />
      <rect x="4" y="6" width="11" height="1" fill="#7cff9b" />
      <rect x="4" y="8" width="5" height="1" fill="#7cff9b" />
      <rect x="4" y="4" width="1" height="1" fill="#67e8f9" />
      <rect x="7" y="17" width="10" height="2" fill="#8d94a8" />
      <rect x="5" y="19" width="14" height="2" fill="#c9cfe0" />
      <rect x="2" y="14" width="2" height="2" fill="#ffb347" />
    </svg>
  );
}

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
    status === 'active' ? 'Automatic Active' : status === 'starting' ? 'Starting…' : status === 'error' ? 'Server Error' : 'Disconnected';
  const statusClass = status === 'active' ? 'active' : status === 'starting' ? 'starting' : 'error';

  return (
    <header className="topbar">
      <div className="app-badge">
        <UsageBattery />
        <PixelComputer />
        <span>OpenCode Office OS v1.0</span>
      </div>

      <div className="workspace-wrap" ref={wrapRef}>
        <button
          type="button"
          className="workspace-btn"
          data-testid="workspace-button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`Workspace: ${workspace || 'none selected'}. Click to view recent workspaces.`}
          title={workspace || 'Choose a workspace'}
        >
          <span aria-hidden="true">▣</span>
          <span className="path">{workspace || 'Choose workspace…'}</span>
          <span aria-hidden="true" style={{ color: 'var(--amber)' }}>
            ▾
          </span>
        </button>

        {menuOpen && <WorkspaceMenu containerRef={wrapRef} onClose={() => setMenuOpen(false)} />}
      </div>

      <button
        type="button"
        className={`status-pill ${statusClass}`}
        data-testid="topbar-status"
        onClick={() => void retryServer()}
        aria-label={`${statusText}. Click to retry the local server.`}
        title={office?.error || 'Click to restart the OpenCode server'}
      >
        <span className="dot" aria-hidden="true" />
        <span>{statusText}</span>
      </button>

      <button type="button" className="btn btn-ghost" data-testid="config-button" onClick={onOpenConfig} aria-label="Open subagent configuration" style={{ marginLeft: 10 }}>
        <span aria-hidden="true">◈</span> Subagent Config
      </button>
    </header>
  );
}
