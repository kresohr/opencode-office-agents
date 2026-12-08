import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { acknowledgePrerequisites, checkPrerequisites, openExternal } from '../lib/office';
import type { PrerequisiteId, PrerequisitesReport } from '../shared/types';
import { Icon } from './Icon';

interface Props {
  /** Latest report. Null while the first check is still running. */
  report: PrerequisitesReport | null;
  onClose: () => void;
  /** Keep the parent's copy in sync after a re-check or acknowledgement. */
  onReportChange?: (report: PrerequisitesReport) => void;
  /** A check that failed before the dialog opened. */
  error?: string;
}

const FALLBACK_DETAIL: Record<PrerequisiteId, string> = {
  npm: 'npm is required to install and update OpenCode.',
  opencode: 'OpenCode runs the agent sessions in this office.',
  'oh-my-opencode-slim':
    'oh-my-opencode-slim is optional. You can still use OpenCode without orchestration.',
};

function versionLabel(version?: string): string | null {
  if (!version) return null;
  const trimmed = version.trim();
  if (!trimmed) return null;
  return trimmed.startsWith('v') ? trimmed : `v${trimmed}`;
}

function focusableIn(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

export function PrerequisitesDialog({ report, onClose, onReportChange, error }: Props) {
  const [current, setCurrent] = useState<PrerequisitesReport | null>(report);
  const [checking, setChecking] = useState(false);
  const [acknowledging, setAcknowledging] = useState(false);
  const [actionError, setActionError] = useState('');
  const panelRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // The parent may finish its background check after the dialog is already open.
  useEffect(() => {
    if (report) setCurrent(report);
  }, [report]);

  // Remember what had focus, move focus into the dialog, then put it back.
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

  const items = current?.items ?? [];
  const missingRequired = useMemo(
    () => items.filter((item) => item.required && !item.installed),
    [items],
  );
  const installedCount = items.filter((item) => item.installed).length;
  const shownError = actionError || error || '';

  const handleBackdrop = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  const handleRecheck = async () => {
    setChecking(true);
    setActionError('');
    try {
      const next = await checkPrerequisites();
      setCurrent(next);
      onReportChange?.(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not check local tools.');
    } finally {
      setChecking(false);
    }
  };

  const handleContinue = async () => {
    if (!current) return;
    setAcknowledging(true);
    setActionError('');
    try {
      const next = await acknowledgePrerequisites();
      setCurrent(next);
      onReportChange?.(next);
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save your choice.');
      setAcknowledging(false);
    }
  };

  const handleInstall = (url: string) => {
    void openExternal(url).catch(() => {
      setActionError('Could not open the install page in your browser.');
    });
  };

  return (
    <div className="prereq-backdrop" data-testid="prerequisites-backdrop" onMouseDown={handleBackdrop}>
      <div
        className="modal-frame prereq-frame"
        data-testid="prerequisites-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prereq-title"
        aria-describedby="prereq-desc"
        tabIndex={-1}
        ref={panelRef}
        onKeyDown={onPanelKeyDown}
      >
        <div className="modal-titlebar">
          <span aria-hidden="true">▣</span>
          <span id="prereq-title">SYSTEM CHECK</span>
          <span className="spacer" />
          <button
            type="button"
            className="win-btn close"
            data-testid="prereq-close"
            onClick={onClose}
            aria-label="Close system check"
            title="Close system check"
          >
            X
          </button>
        </div>

        <div className="prereq-body">
          <p className="prereq-subtitle" id="prereq-desc">
            OpenCode Office uses a few local tools. This check only looks at this machine.
          </p>

          {current ? (
            <p className="prereq-summary" data-testid="prereq-summary">
              {installedCount} of {items.length} tools found
            </p>
          ) : null}

          {!current && !shownError ? (
            <div className="prereq-loading" data-testid="prereq-loading" role="status" aria-live="polite">
              <span className="prereq-spinner" aria-hidden="true" />
              Checking local tools…
            </div>
          ) : null}

          {current ? (
            <ul className="prereq-list" aria-busy={checking}>
              {items.map((item) => {
                const version = versionLabel(item.version);
                const detail = item.detail || FALLBACK_DETAIL[item.id];
                const statusLabel = item.installed ? 'Installed' : 'Missing';
                return (
                  <li
                    className={`prereq-row ${item.installed ? 'is-ok' : 'is-missing'}`}
                    data-testid={`prereq-row-${item.id}`}
                    data-installed={item.installed ? 'true' : 'false'}
                    key={item.id}
                  >
                    <span
                      className="prereq-status"
                      data-testid={item.installed ? 'prereq-status-ok' : 'prereq-status-missing'}
                      role="img"
                      aria-label={statusLabel}
                      title={statusLabel}
                    >
                      <Icon name={item.installed ? 'check' : 'x'} size={14} />
                    </span>

                    <div className="prereq-main">
                      <div className="prereq-head">
                        <span className="prereq-name">{item.label}</span>
                        <span
                          className={`prereq-badge ${item.required ? 'is-required' : 'is-optional'}`}
                          data-testid="prereq-badge"
                        >
                          {item.required ? 'Required' : 'Optional'}
                        </span>
                        {version ? (
                          <span className="prereq-version" data-testid="prereq-version">
                            {version}
                          </span>
                        ) : null}
                      </div>
                      <p className="prereq-detail" data-testid="prereq-detail">
                        {detail}
                      </p>
                    </div>

                    <button
                      type="button"
                      className="btn btn-ghost prereq-install"
                      data-testid={`prereq-install-${item.id}`}
                      onClick={() => handleInstall(item.installUrl)}
                      aria-label={`${item.installLabel} for ${item.label} (opens in your browser)`}
                    >
                      {item.installLabel}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {checking ? (
            <p className="prereq-checking" data-testid="prereq-checking" role="status" aria-live="polite">
              <span className="prereq-spinner" aria-hidden="true" />
              Checking local tools…
            </p>
          ) : null}

          {missingRequired.length > 0 ? (
            <p className="prereq-warning" data-testid="prereq-warning" role="alert">
              Some required tools are missing. OpenCode features may not work until they are installed.
            </p>
          ) : null}

          {shownError ? (
            <p className="prereq-error" data-testid="prereq-error" role="alert">
              {shownError}
            </p>
          ) : null}
        </div>

        <div className="prereq-actions">
          <button
            type="button"
            className="btn btn-ghost"
            data-testid="prereq-recheck"
            onClick={() => void handleRecheck()}
            disabled={checking || acknowledging}
            aria-label="Re-check local tools"
          >
            {checking ? 'Checking…' : 'Re-check'}
          </button>
          <span className="prereq-actions-note">Esc closes this window</span>
          <span className="spacer" />
          <button
            type="button"
            className="btn btn-green"
            data-testid="prereq-continue"
            onClick={() => void handleContinue()}
            disabled={acknowledging || checking || !current}
            aria-label={missingRequired.length > 0 ? 'Continue anyway' : 'Continue'}
          >
            {acknowledging ? 'Saving…' : missingRequired.length > 0 ? 'Continue anyway' : 'Continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
