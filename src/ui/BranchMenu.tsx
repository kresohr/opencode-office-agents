import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { checkoutGitBranch, createGitBranch, listGitBranches } from '../lib/office';
import { Icon } from './Icon';
import '../styles/branch-menu.css';

interface BranchMenuProps {
  workspace: string;
  /** The branch shown on the chip; used until the list reports its own current. */
  currentBranch: string | null;
  /** Closes the menu. `restoreFocus` returns focus to the chip (Escape/select). */
  onClose: (options?: { restoreFocus?: boolean }) => void;
  /** A checkout/create succeeded; update the chip and close. */
  onBranchChanged: (branch: string) => void;
  /** The trigger wrapper. Clicks inside it must not count as "outside". */
  containerRef: RefObject<HTMLElement | null>;
}

type Status = 'loading' | 'ready' | 'error';

/**
 * Anchored dropdown for switching / creating git branches. Mirrors the
 * WorkspaceMenu interaction model: panel head, scrollable rows, arrow keys,
 * Enter to activate, Escape and click-outside to close.
 */
export function BranchMenu({
  workspace,
  currentBranch,
  onClose,
  onBranchChanged,
  containerRef,
}: BranchMenuProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [status, setStatus] = useState<Status>('loading');
  const [branches, setBranches] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(currentBranch);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');

  // Load local branches each time the menu opens (and if the checkout changes).
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setLoadError(null);
    listGitBranches(workspace)
      .then((res) => {
        if (cancelled) return;
        const list = Array.from(new Set(res.branches)).sort((a, b) => a.localeCompare(b));
        const currentName = res.current ?? currentBranch;
        setBranches(list);
        setCurrent(currentName);
        // Start the keyboard cursor on the first switchable branch.
        const firstOther = list.findIndex((name) => name !== currentName);
        setActiveIdx(firstOther >= 0 ? firstOther : 0);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Could not load branches.');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [workspace, currentBranch]);

  // Focus the panel so arrow/Enter/Escape have a home; the highlight shows the cursor.
  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  // Click/tap outside the trigger + panel closes. The chip lives inside
  // `containerRef`, so clicking it again falls through to its own toggle.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const node = e.target as Node;
      if (panelRef.current?.contains(node)) return;
      if (containerRef.current?.contains(node)) return;
      onClose({ restoreFocus: false });
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [containerRef, onClose]);

  // Keep the keyboard cursor in view when the list scrolls.
  useEffect(() => {
    rowRefs.current[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIdx]);

  const checkout = useCallback(
    async (name: string) => {
      if (!name || name === current || pending) return;
      setPending(name);
      setActionError(null);
      try {
        const res = await checkoutGitBranch(name, workspace);
        if (res.ok) {
          onBranchChanged(res.branch ?? name);
          return;
        }
        setActionError(res.error || `Could not check out "${name}".`);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : `Could not check out "${name}".`);
      }
      setPending(null);
    },
    [current, pending, workspace, onBranchChanged],
  );

  const create = useCallback(async () => {
    const name = newName.trim();
    if (!name) {
      setActionError('Enter a branch name.');
      inputRef.current?.focus();
      return;
    }
    if (pending) return;
    setPending('create');
    setActionError(null);
    try {
      const res = await createGitBranch(name, workspace);
      if (res.ok) {
        onBranchChanged(res.branch ?? name);
        return;
      }
      setActionError(res.error || `Could not create "${name}".`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Could not create "${name}".`);
    }
    setPending(null);
  }, [newName, pending, workspace, onBranchChanged]);

  const moveActive = useCallback(
    (dir: 1 | -1) => {
      if (branches.length === 0) return;
      setActiveIdx((idx) => {
        let next = idx;
        for (let step = 0; step < branches.length; step += 1) {
          next = (next + dir + branches.length) % branches.length;
          if (branches[next] !== current) return next;
        }
        return idx;
      });
    },
    [branches, current],
  );

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose({ restoreFocus: true });
      return;
    }
    const target = e.target as HTMLElement;
    // The new-branch form owns its keys (Enter submits; arrows move the caret).
    if (target === inputRef.current || target.closest('.branch-new')) return;
    const isRow = target.getAttribute('role') === 'menuitem';
    if (!isRow && target !== panelRef.current) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveActive(1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveActive(-1);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      const name = isRow ? target.dataset.branch ?? null : branches[activeIdx] ?? null;
      if (name && name !== current) {
        e.preventDefault();
        void checkout(name);
      }
    }
  };

  const busy = pending !== null;

  return (
    <div
      className="branch-menu panel"
      ref={panelRef}
      tabIndex={-1}
      role="menu"
      aria-label="Git branches"
      data-testid="branch-menu"
      onKeyDown={onKeyDown}
    >
      <div className="branch-menu-head">
        <span aria-hidden="true">⑂</span>
        <span className="branch-menu-title pixel">BRANCH</span>
        <span className="spacer" style={{ flex: 1 }} />
        <button
          type="button"
          className="win-btn close"
          data-testid="branch-menu-close"
          aria-label="Close branch menu"
          title="Close"
          onClick={() => onClose({ restoreFocus: true })}
        >
          X
        </button>
      </div>

      <div className="branch-menu-subhead pixel">
        <span>LOCAL BRANCHES</span>
        {status === 'ready' && (
          <span className="branch-menu-cap">
            {branches.length} {branches.length === 1 ? 'branch' : 'branches'}
          </span>
        )}
      </div>

      <div className="branch-menu-list" role="presentation">
        {status === 'loading' && (
          <div className="branch-menu-empty field-note" data-testid="branch-loading">
            Loading branches…
          </div>
        )}

        {status === 'error' && (
          <div className="branch-menu-empty branch-menu-loaderr" role="alert" data-testid="branch-load-error">
            {loadError || 'Could not load branches.'}
          </div>
        )}

        {status === 'ready' && branches.length === 0 && (
          <div className="branch-menu-empty field-note">No local branches yet.</div>
        )}

        {status === 'ready' &&
          branches.map((name, idx) => {
            const isCurrent = name === current;
            const isActive = idx === activeIdx && !isCurrent;
            const isPending = pending === name;
            return (
              <button
                key={name}
                ref={(el) => {
                  rowRefs.current[idx] = el;
                }}
                type="button"
                role="menuitem"
                data-testid="branch-item"
                data-branch={name}
                aria-current={isCurrent ? 'true' : undefined}
                aria-disabled={isCurrent || busy ? 'true' : undefined}
                title={isCurrent ? 'Current branch' : `Check out ${name}`}
                className={`branch-item${isCurrent ? ' is-current' : ''}${isActive ? ' is-active' : ''}`}
                onClick={() => void checkout(name)}
                onMouseEnter={() => {
                  if (!isCurrent) setActiveIdx(idx);
                }}
              >
                <Icon name="branch" size={13} className="branch-item-icon" />
                <span className="branch-item-name ellipsis">{name}</span>
                {isCurrent ? (
                  <span className="branch-current-badge" data-testid="branch-current">
                    <Icon name="check" size={10} />
                    CURRENT
                  </span>
                ) : isPending ? (
                  <span className="branch-pending" aria-label="Switching…">
                    …
                  </span>
                ) : null}
              </button>
            );
          })}
      </div>

      {actionError && (
        <div className="branch-menu-error field-err" role="alert" data-testid="branch-error">
          {actionError}
        </div>
      )}

      <form
        className="branch-new"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label htmlFor="branch-new-input" className="branch-new-label pixel">
          NEW BRANCH
        </label>
        <div className="branch-new-row">
          <input
            id="branch-new-input"
            ref={inputRef}
            className="input branch-new-input"
            data-testid="branch-new-input"
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void create();
              }
            }}
            placeholder="feature/my-branch"
            aria-label="New branch name"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
          />
          <button
            type="submit"
            className="btn btn-amber branch-new-create"
            data-testid="branch-create"
            disabled={busy}
            aria-label="Create branch"
          >
            {pending === 'create' ? '…' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
}
