import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import {
  listWorkspaceFiles,
  searchWorkspaceFiles,
  type WorkspaceFileNode,
} from '../lib/office';
import { insertComposerText } from '../lib/composer';
import { Icon } from './Icon';

interface Props {
  onClose: () => void;
}

function basename(value: string): string {
  const clean = value.replace(/[/\\]+$/, '');
  if (!clean) return value || '';
  return clean.split(/[/\\]/).pop() || clean;
}

function withTrailingSlash(path: string): string {
  const clean = path.replace(/^\/+/, '').replace(/\/+$/, '');
  return clean ? `${clean}/` : '';
}

function parentPath(path: string): string {
  const clean = path.replace(/\/+$/, '');
  const index = clean.lastIndexOf('/');
  return index > 0 ? `${clean.slice(0, index)}/` : '';
}

export function FilesPanel({ onClose }: Props) {
  const office = useStore((s) => s.office);
  const pushToast = useStore((s) => s.pushToast);
  const workspace = office?.workspace ?? '';
  const workspaceName = workspace ? basename(workspace) : 'No workspace';
  const serverActive = office?.status === 'active';

  const [currentPath, setCurrentPath] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [directory, setDirectory] = useState<WorkspaceFileNode[]>([]);
  const [searchResults, setSearchResults] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const listRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const searchActive = debouncedQuery.length > 0;
  const segments = currentPath.split('/').filter(Boolean);

  // Clear folder/search state when the workspace changes.
  useEffect(() => {
    setCurrentPath('');
    setQuery('');
    setDebouncedQuery('');
    setDirectory([]);
    setSearchResults([]);
    setError(null);
  }, [workspace]);

  // Search is debounced; clearing the field returns to the directory listing.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!workspace || !serverActive) {
      setDirectory([]);
      setSearchResults([]);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    if (searchActive) setSearchResults([]);
    else setDirectory([]);

    const pending = searchActive
      ? searchWorkspaceFiles(debouncedQuery)
      : listWorkspaceFiles(currentPath);

    pending
      .then((result) => {
        if (cancelled) return;
        if (searchActive) setSearchResults(result as string[]);
        else setDirectory(result as WorkspaceFileNode[]);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Could not load files');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [workspace, serverActive, currentPath, searchActive, debouncedQuery, refreshTick]);

  useEffect(() => {
    if (!listRef.current) return;
    listRef.current.scrollTop = 0;
  }, [currentPath, debouncedQuery, refreshTick]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sortedDirectory = useMemo(
    () =>
      [...directory].sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      }),
    [directory],
  );

  const rows: WorkspaceFileNode[] = searchActive
    ? searchResults
        .filter((path) => path && path !== '/')
        .map((path) => {
          const directory = path.endsWith('/');
          return {
            name: path.split('/').filter(Boolean).pop() || path,
            path,
            absolute: '',
            type: directory ? ('directory' as const) : ('file' as const),
            ignored: false,
          };
        })
    : sortedDirectory;

  const count = rows.length;
  const pathLabel = currentPath || workspaceName;
  const canBrowse = Boolean(workspace) && serverActive;

  const copyPath = async (path: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(path);
      pushToast(`Copied ${path}`, 'ok');
    } catch {
      pushToast('Could not copy path', 'err');
    }
  };

  const navigate = (path: string) => {
    setCurrentPath(withTrailingSlash(path));
    setQuery('');
    setDebouncedQuery('');
  };

  const goToSegment = (index: number) => {
    navigate(segments.slice(0, index + 1).join('/'));
  };

  const refresh = () => setRefreshTick((tick) => tick + 1);

  return (
    <section className="os-files" aria-label="Workspace files" data-testid="files-panel">
      <header className="os-files-head">
        <span className="os-files-tile" aria-hidden="true">
          <Icon name="files" size={15} />
        </span>

        <div className="os-files-heading">
          <div className="os-files-title-row">
            <h1>Files</h1>
            <span className="os-files-workspace">{workspaceName}</span>
          </div>
          <nav className="os-files-breadcrumb" data-testid="files-breadcrumb" aria-label="Folder path">
            <button
              type="button"
              className="os-files-up"
              data-testid="files-up"
              aria-label="Up one folder"
              title="Up one folder"
              disabled={!currentPath}
              onClick={() => navigate(parentPath(currentPath))}
            >
              <Icon name="chevron-left" size={12} />
            </button>
            <button
              type="button"
              className="os-files-crumb"
              aria-current={segments.length === 0 ? 'page' : undefined}
              onClick={() => navigate('')}
            >
              {workspaceName}
            </button>
            {segments.map((segment, index) => (
              <Fragment key={`${segment}-${index}`}>
                <span className="os-files-crumb-sep" aria-hidden="true">
                  /
                </span>
                <button
                  type="button"
                  className="os-files-crumb"
                  aria-current={index === segments.length - 1 ? 'page' : undefined}
                  onClick={() => goToSegment(index)}
                >
                  {segment}
                </button>
              </Fragment>
            ))}
          </nav>
        </div>

        <div className="os-files-actions">
          <button
            type="button"
            className="os-files-action"
            data-testid="files-refresh"
            aria-label="Refresh files"
            title="Refresh files"
            disabled={!canBrowse}
            onClick={refresh}
          >
            <Icon name="refresh" size={13} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="os-files-action"
            data-testid="files-close"
            aria-label="Close files"
            title="Close files"
            onClick={onClose}
          >
            <Icon name="x" size={14} />
            <span>Close</span>
          </button>
        </div>
      </header>

      <div className="os-files-toolbar">
        <div className="os-files-search">
          <Icon name="search" size={14} />
          <input
            ref={searchRef}
            type="search"
            data-testid="files-search"
            aria-label="Search workspace files"
            placeholder="Search workspace files"
            value={query}
            disabled={!canBrowse}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              className="os-files-search-clear"
              aria-label="Clear file search"
              title="Clear file search"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
            >
              <Icon name="x" size={11} />
            </button>
          )}
        </div>
        <span className="os-files-count" data-testid="files-count">
          {loading ? 'Loading…' : `${count} ${searchActive ? (count === 1 ? 'result' : 'results') : count === 1 ? 'item' : 'items'}`}
        </span>
      </div>

      <div
        ref={listRef}
        className="os-files-body"
        data-testid="files-list"
        role="list"
        aria-label={searchActive ? `Search results for ${debouncedQuery}` : `Files in ${pathLabel}`}
        aria-busy={loading}
      >
        {!workspace ? (
          <div className="os-files-state" data-testid="files-empty">
            <span className="os-files-state-icon" aria-hidden="true">
              <Icon name="folder" size={22} />
            </span>
            <h2>No workspace open</h2>
            <p>Choose a workspace from the top bar to browse files.</p>
          </div>
        ) : !serverActive ? (
          <div className="os-files-state" data-testid="files-empty">
            <span className="os-files-state-icon" aria-hidden="true">
              <Icon name="alert" size={22} />
            </span>
            <h2>Server unavailable</h2>
            <p>The local OpenCode server is not active.</p>
          </div>
        ) : error ? (
          <div className="os-files-state" data-testid="files-error" role="alert">
            <span className="os-files-state-icon is-error" aria-hidden="true">
              <Icon name="alert" size={22} />
            </span>
            <h2>Could not load files</h2>
            <p>{error}</p>
            <button type="button" className="os-button is-amber" onClick={refresh}>
              Retry
            </button>
          </div>
        ) : loading && rows.length === 0 ? (
          <div className="os-files-state" data-testid="files-loading" role="status">
            <span className="os-files-spinner" aria-hidden="true" />
            <p>Loading {searchActive ? 'search results' : 'files'}…</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="os-files-state" data-testid="files-empty">
            <span className="os-files-state-icon" aria-hidden="true">
              <Icon name={searchActive ? 'search' : 'folder'} size={22} />
            </span>
            <h2>{searchActive ? 'No matching files' : 'This folder is empty'}</h2>
            <p>{searchActive ? 'Try a different search term.' : 'There are no files in this directory.'}</p>
          </div>
        ) : (
          rows.map((entry) => {
            const directoryRow = entry.type === 'directory';
            const rowLabel = directoryRow
              ? `Open folder ${entry.name}`
              : `Insert @${entry.path} into the composer`;
            return (
              <div
                className={`os-file-row${entry.ignored ? ' is-ignored' : ''}`}
                role="listitem"
                key={`${entry.type}-${entry.path}`}
              >
                <button
                  type="button"
                  className="os-file-main"
                  data-testid="files-row"
                  aria-label={rowLabel}
                  title={entry.path}
                  onClick={() => {
                    if (directoryRow) navigate(entry.path);
                    else insertComposerText(`@${entry.path}`);
                  }}
                >
                  <span className={`os-file-icon${directoryRow ? ' is-folder' : ''}`} aria-hidden="true">
                    <Icon name={directoryRow ? 'folder' : 'file'} size={14} />
                  </span>
                  <span className="os-file-name">{searchActive ? entry.path : entry.name}</span>
                  {entry.ignored && <span className="os-file-ignored">ignored</span>}
                  {directoryRow && (
                    <span className="os-file-chevron" aria-hidden="true">
                      <Icon name="chevron-right" size={12} />
                    </span>
                  )}
                </button>
                {!directoryRow && (
                  <button
                    type="button"
                    className="os-file-copy"
                    aria-label={`Copy path ${entry.path}`}
                    title="Copy path"
                    onClick={() => void copyPath(entry.path)}
                  >
                    <Icon name="copy" size={13} />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
