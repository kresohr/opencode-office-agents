import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { getGitBranch } from '../lib/office';
import { WorkspaceMenu } from './WorkspaceMenu';
import { BranchMenu } from './BranchMenu';
import { UsageBattery } from './UsageBattery';
import { Icon } from './Icon';

interface TopBarProps {
  onOpenConfig: () => void;
  onOpenSystemCheck: () => void;
}

export function TopBar({ onOpenConfig, onOpenSystemCheck }: TopBarProps) {
  const office = useStore((s) => s.office);
  const status = office?.status ?? 'starting';
  const workspace = office?.workspace ?? '';
  const retryServer = useStore((s) => s.retryServer);
  const [menuOpen, setMenuOpen] = useState(false);
  const [branch, setBranch] = useState<string | null>(null);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const branchWrapRef = useRef<HTMLDivElement | null>(null);
  const chipRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!workspace) {
      setBranch(null);
      setBranchMenuOpen(false);
      return;
    }
    let cancelled = false;
    const load = (): void => {
      Promise.resolve()
        .then(() => getGitBranch(workspace))
        .then((next) => {
          if (!cancelled) setBranch(next);
        })
        .catch(() => {
          if (!cancelled) setBranch(null);
        });
    };
    setBranch(null);
    load();
    // Branch can change while the app is open (checkout/switch); refresh on focus.
    window.addEventListener('focus', load);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', load);
    };
  }, [workspace]);

  // Close the branch menu when the chip disappears (workspace is no longer a repo).
  useEffect(() => {
    if (!branch) setBranchMenuOpen(false);
  }, [branch]);

  const closeBranchMenu = useCallback((options?: { restoreFocus?: boolean }) => {
    setBranchMenuOpen(false);
    if (options?.restoreFocus) chipRef.current?.focus();
  }, []);

  const handleBranchChanged = useCallback((next: string) => {
    setBranch(next);
    setBranchMenuOpen(false);
    chipRef.current?.focus();
  }, []);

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

        {branch && (
          <div className="os-branch-wrap" ref={branchWrapRef}>
            <button
              type="button"
              ref={chipRef}
              className="os-topbar-chip os-branch-chip os-branch-chip-btn"
              data-testid="branch-chip"
              onClick={() => setBranchMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={branchMenuOpen}
              aria-label={`Git branch: ${branch}. Click to switch branches.`}
              title={`Current git branch: ${branch}`}
            >
              <Icon name="branch" size={11} />
              <b>{branch}</b>
              <Icon name="chevron-down" size={10} className="os-branch-chevron" />
            </button>
            {branchMenuOpen && (
              <BranchMenu
                workspace={workspace}
                currentBranch={branch}
                containerRef={branchWrapRef}
                onClose={closeBranchMenu}
                onBranchChanged={handleBranchChanged}
              />
            )}
          </div>
        )}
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
          className="os-settings-btn os-system-check-btn"
          data-testid="system-check-button"
          onClick={onOpenSystemCheck}
          aria-label="System check"
          title="System check"
        >
          <Icon name="shield" size={14} />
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
