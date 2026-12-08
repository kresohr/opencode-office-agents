import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '../state/store';
import { listSkills, type SkillInfo } from '../lib/office';
import { Icon } from './Icon';
import '../styles/skills-panel.css';

interface Props {
  onClose: () => void;
}

function basename(value: string): string {
  const clean = value.replace(/[/\\]+$/, '');
  if (!clean) return value || '';
  return clean.split(/[/\\]/).pop() || clean;
}

export function SkillsPanel({ onClose }: Props) {
  const office = useStore((s) => s.office);
  const pushToast = useStore((s) => s.pushToast);
  const workspace = office?.workspace ?? '';
  const workspaceName = workspace ? basename(workspace) : 'No workspace';
  const serverActive = office?.status === 'active';

  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const canLoad = Boolean(workspace) && serverActive;

  // Drop stale filtering when the active project changes.
  useEffect(() => {
    setQuery('');
  }, [workspace]);

  useEffect(() => {
    if (!workspace || !serverActive) {
      setSkills([]);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    listSkills(workspace)
      .then((rows) => {
        if (!cancelled) setSkills(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSkills([]);
        setError(err instanceof Error ? err.message : 'Could not load skills');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [workspace, serverActive, refreshTick]);

  // Escape closes the panel, matching FilesPanel.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return skills;
    return skills.filter((skill) =>
      [skill.name, skill.description, skill.location].some(
        (value) => typeof value === 'string' && value.toLowerCase().includes(needle),
      ),
    );
  }, [skills, query]);

  const refresh = useCallback(() => setRefreshTick((tick) => tick + 1), []);

  const copyLocation = async (skill: SkillInfo) => {
    const value = skill.location || skill.name;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      pushToast(`Copied ${value}`, 'ok');
    } catch {
      pushToast('Could not copy path', 'err');
    }
  };

  const count = filtered.length;
  const countLabel = loading
    ? 'Loading…'
    : count === skills.length
      ? `${skills.length} ${skills.length === 1 ? 'skill' : 'skills'}`
      : `${count} of ${skills.length}`;

  return (
    <section className="os-files os-skills" aria-label="Project skills" data-testid="skills-panel">
      <header className="os-files-head">
        <span className="os-files-tile" aria-hidden="true">
          <Icon name="sparkles" size={15} />
        </span>

        <div className="os-files-heading">
          <div className="os-files-title-row">
            <h1>Skills</h1>
            <span className="os-files-workspace">{workspaceName}</span>
          </div>
        </div>

        <div className="os-files-actions">
          <button
            type="button"
            className="os-files-action"
            data-testid="skills-refresh"
            aria-label="Refresh skills"
            title="Refresh skills"
            disabled={!canLoad}
            onClick={refresh}
          >
            <Icon name="refresh" size={13} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="os-files-action"
            data-testid="skills-close"
            aria-label="Close skills"
            title="Close skills"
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
            type="search"
            data-testid="skills-search"
            aria-label="Search skills"
            placeholder="Search skills"
            value={query}
            disabled={!canLoad}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              className="os-files-search-clear"
              aria-label="Clear skill search"
              title="Clear skill search"
              onClick={() => setQuery('')}
            >
              <Icon name="x" size={11} />
            </button>
          )}
        </div>
        <span className="os-files-count" data-testid="skills-count">
          {countLabel}
        </span>
      </div>

      <div
        className="os-files-body os-skills-body"
        data-testid="skills-list"
        role="list"
        aria-label={`Skills for ${workspaceName}`}
        aria-busy={loading}
      >
        {!workspace ? (
          <div className="os-files-state" data-testid="skills-empty">
            <span className="os-files-state-icon" aria-hidden="true">
              <Icon name="sparkles" size={22} />
            </span>
            <h2>No workspace open</h2>
            <p>Choose a workspace from the top bar to see its loaded skills.</p>
          </div>
        ) : !serverActive ? (
          <div className="os-files-state" data-testid="skills-empty">
            <span className="os-files-state-icon" aria-hidden="true">
              <Icon name="alert" size={22} />
            </span>
            <h2>Server unavailable</h2>
            <p>The local OpenCode server is not active.</p>
          </div>
        ) : error ? (
          <div className="os-files-state" data-testid="skills-error" role="alert">
            <span className="os-files-state-icon is-error" aria-hidden="true">
              <Icon name="alert" size={22} />
            </span>
            <h2>Could not load skills</h2>
            <p>{error}</p>
            <button type="button" className="os-button is-amber" onClick={refresh}>
              Retry
            </button>
          </div>
        ) : loading && skills.length === 0 ? (
          <div className="os-files-state" data-testid="skills-loading" role="status">
            <span className="os-files-spinner" aria-hidden="true" />
            <p>Loading skills…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="os-files-state" data-testid="skills-empty">
            <span className="os-files-state-icon" aria-hidden="true">
              <Icon name={skills.length === 0 ? 'sparkles' : 'search'} size={22} />
            </span>
            <h2>
              {skills.length === 0 ? 'No skills loaded for this project.' : 'No matching skills'}
            </h2>
            <p>
              {skills.length === 0
                ? 'Skills appear here once OpenCode discovers them for this project.'
                : 'Try a different search term.'}
            </p>
          </div>
        ) : (
          filtered.map((skill) => (
            <div
              className="os-skill-card"
              role="listitem"
              key={skill.name}
              data-testid="skills-row"
              data-skill={skill.name}
            >
              <span className="os-skill-icon" aria-hidden="true">
                <Icon name="sparkles" size={14} />
              </span>
              <div className="os-skill-main">
                <span className="os-skill-name" title={skill.name}>
                  {skill.name}
                </span>
                {skill.description && <p className="os-skill-desc">{skill.description}</p>}
                {skill.location && (
                  <span className="os-skill-location" title={skill.location}>
                    {skill.location}
                  </span>
                )}
              </div>
              {skill.location && (
                <button
                  type="button"
                  className="os-skill-copy"
                  data-testid="skills-copy"
                  aria-label={`Copy path for ${skill.name}`}
                  title="Copy path"
                  onClick={() => void copyLocation(skill)}
                >
                  <Icon name="copy" size={13} />
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
