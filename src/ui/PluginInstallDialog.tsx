import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { openExternal } from '../lib/office';
import type { OrchestrationPluginStatus } from '../shared/types';

interface Props {
  plugin: OrchestrationPluginStatus;
  onClose: () => void;
}

function focusableIn(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

export function PluginInstallDialog({ plugin, onClose }: Props) {
  const [error, setError] = useState('');
  const panelRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    return () => {
      restoreFocusRef.current?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onPanelKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const focusables = focusableIn(panelRef.current);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  const handleBackdrop = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  const handleOpenRepo = async () => {
    setError('');
    try {
      const opened = await openExternal(plugin.installUrl);
      if (!opened) setError('Could not open the repository in your browser.');
    } catch {
      setError('Could not open the repository in your browser.');
    }
  };

  return (
    <div
      className="plugin-install-backdrop"
      data-testid="plugin-install-backdrop"
      onMouseDown={handleBackdrop}
    >
      <div
        className="modal-frame plugin-install-frame"
        data-testid="plugin-install-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plugin-install-title"
        aria-describedby="plugin-install-desc"
        tabIndex={-1}
        ref={panelRef}
        onKeyDown={onPanelKeyDown}
      >
        <div className="modal-titlebar">
          <span aria-hidden="true">▣</span>
          <span id="plugin-install-title">INSTALL PLUGIN</span>
          <span className="spacer" />
          <button
            type="button"
            className="win-btn close"
            data-testid="plugin-install-close"
            onClick={onClose}
            aria-label="Close install instructions"
            title="Close install instructions"
          >
            X
          </button>
        </div>

        <div className="plugin-install-body">
          <p className="plugin-install-lead" id="plugin-install-desc">
            <b>{plugin.label}</b> is not installed.
          </p>
          <p className="plugin-install-text">
            This plugin adds orchestration to OpenCode. Install it from its official repository:
          </p>

          <ol className="plugin-install-steps">
            <li>Open the repository and follow the install instructions there.</li>
            <li>Restart OpenCode Office after the install finishes.</li>
            <li>Reopen Sub-agents to check the dot turns green.</li>
          </ol>

          <div className="plugin-install-repo">
            <span className="field-note">Official repository</span>
            <code className="plugin-install-url" data-testid="plugin-install-url">
              {plugin.installUrl}
            </code>
          </div>

          {error ? (
            <p className="plugin-install-error" data-testid="plugin-install-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="plugin-install-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="btn btn-amber"
            data-testid="plugin-install-open"
            onClick={() => void handleOpenRepo()}
            aria-label={`Open the official GitHub repository for ${plugin.label}`}
          >
            Open GitHub repository
          </button>
        </div>
      </div>
    </div>
  );
}
