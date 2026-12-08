import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore, type Attachment, type Variant } from '../state/store';
import { apiGet, listSkills, type SkillInfo } from '../lib/office';
import { onComposerInsert } from '../lib/composer';
import { SessionHistory } from './SessionHistory';
import { Icon } from './Icon';

const VARIANT_OPTIONS: Array<{ value: Variant; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'high', label: 'High' },
  { value: 'max', label: 'Max' },
];

/** Hard cap for any single attachment (images included): 8 MiB. */
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
/** Total data-URL budget for all queued attachments (IPC body is capped at 12M chars). */
const MAX_ATTACHMENT_DATA_CHARS = 11_000_000;

interface FileHit {
  path: string;
  name?: string;
}

const EMPTY_COMPOSER_DRAFT: { text: string; attachments: Attachment[] } = {
  text: '',
  attachments: [],
};
function agentInitials(value: string): string {
  const parts = value.replace(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const initials = `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  return initials || value.slice(0, 2).toUpperCase();
}

function humanizeAgent(value: string): string {
  const clean = value.replace(/[-_]+/g, ' ').trim();
  if (!clean) return 'the office';
  return clean
    .split(/\s+/)
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}


export function BottomConsole() {
  const agents = useStore((s) => s.agents);
  const providers = useStore((s) => s.providers);
  const mode = useStore((s) => s.mode);
  const model = useStore((s) => s.model);
  const variant = useStore((s) => s.variant);
  const autoApprove = useStore((s) => s.autoApprove);
  const office = useStore((s) => s.office);
  const activeWorkspace = useStore((s) => s.activeWorkspace || s.office?.workspace || '');
  const composerDrafts = useStore((s) => s.composerDrafts);
  const sending = useStore((s) => Boolean(s.sendingWorkspaces?.[activeWorkspace]));
  const updateComposerDraft = useStore((s) => s.updateComposerDraft);
  const selectedSession = useStore((s) => s.selectedSession);
  const sessions = useStore((s) => s.sessions);
  const logsOpen = useStore((s) => s.logsOpen);
  const setMode = useStore((s) => s.setMode);
  const setModel = useStore((s) => s.setModel);
  const setVariant = useStore((s) => s.setVariant);
  const toggleAutoApprove = useStore((s) => s.toggleAutoApprove);
  const toggleLogs = useStore((s) => s.toggleLogs);
  const openSession = useStore((s) => s.openSession);
  const sendPrompt = useStore((s) => s.sendPrompt);
  const pushToast = useStore((s) => s.pushToast);

  const serverActive = office?.status === 'active';
  const draft = composerDrafts?.[activeWorkspace] ?? EMPTY_COMPOSER_DRAFT;
  const text = draft.text;
  const attachments = draft.attachments;

  const [insertTick, setInsertTick] = useState(0);
  const [dragging, setDragging] = useState(false);

  const [atOpen, setAtOpen] = useState(false);
  const [atQuery, setAtQuery] = useState('');
  const [atStart, setAtStart] = useState(0);
  const [hits, setHits] = useState<FileHit[]>([]);
  const [hitIdx, setHitIdx] = useState(0);

  const [skillsOpen, setSkillsOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const [skillStart, setSkillStart] = useState(0);
  const [skillHits, setSkillHits] = useState<SkillInfo[]>([]);
  const [skillIdx, setSkillIdx] = useState(0);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const skillCacheRef = useRef<Record<string, SkillInfo[]>>({});
  const skillRequestRef = useRef<Record<string, boolean>>({});
  const activeWorkspaceRef = useRef(activeWorkspace);
  activeWorkspaceRef.current = activeWorkspace;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inputWrapRef = useRef<HTMLDivElement | null>(null);
  const fileMenuRef = useRef<HTMLDivElement | null>(null);
  const skillMenuRef = useRef<HTMLDivElement | null>(null);

  // Runtime vertical placement for the @ / slash menus (mirrors SessionHistory).
  const [autoPlacement, setAutoPlacement] = useState<'up' | 'down'>('up');
  const [autoMaxHeight, setAutoMaxHeight] = useState<number | null>(null);

  useEffect(
    () =>
      onComposerInsert((value) => {
        const addition = value.trim();
        if (!addition) return;
        const state = useStore.getState();
        const ws = state.activeWorkspace || state.office?.workspace || '';
        if (!ws) return;
        const previous = state.composerDrafts?.[ws]?.text ?? '';
        const base = previous.replace(/\s+$/, '');
        state.updateComposerDraft({ text: base ? `${base} ${addition}` : addition }, ws);
        setInsertTick((tick) => tick + 1);
      }),
    [],
  );

  // Autocomplete is transient UI state; do not carry it across projects.
  useEffect(() => {
    setAtOpen(false);
    setHits([]);
    setSkillsOpen(false);
    setSkillQuery('');
    setSkillHits([]);
    setSkillsError(null);
    setSkillsLoading(false);
    setSkillIdx(0);
    // The skill list is per-project; drop the cache so a new project refetches.
    skillCacheRef.current = {};
    skillRequestRef.current = {};
  }, [activeWorkspace]);

  useEffect(() => {
    if (!insertTick) return;
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, [insertTick]);

  const primaryAgents = useMemo(
    () => agents.filter((a) => !a.hidden && (a.mode === 'primary' || a.mode === 'all' || !a.mode)),
    [agents],
  );

  // The terminal can be opened even before a session is explicitly selected:
  // fall back to the same root session used by the office.
  const latestSessionId = useMemo(() => {
    const roots = sessions.filter((s) => !s.parentID && !s.time?.archived);
    const newest = roots.toSorted((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0));
    return (newest.find((s) => s.agent === 'orchestrator') ?? newest[0])?.id ?? null;
  }, [sessions]);

  const toggleTerminal = () => {
    if (selectedSession) {
      toggleLogs();
      return;
    }
    if (latestSessionId) openSession(latestSessionId);
  };

  const modelGroups = useMemo(() => {
    const list = providers?.providers ?? [];
    const priority = ['opencode-go', 'opencode'];
    const labelFor = (id: string) => (id === 'opencode-go' ? 'OpenCode Go' : id === 'opencode' ? 'OpenCode Zen' : id);
    const sorted = list.toSorted((a, b) => {
      const ai = priority.indexOf(a.id);
      const bi = priority.indexOf(b.id);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });
    return sorted.map((p) => ({
      id: p.id,
      name: labelFor(p.id),
      models: Object.values(p.models).sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }, [providers]);

  // default selections
  useEffect(() => {
    if (!mode && primaryAgents.length) {
      const orchestrator = primaryAgents.find((a) => a.name === 'orchestrator');
      setMode(orchestrator?.name ?? primaryAgents[0].name);
    }
  }, [mode, primaryAgents, setMode]);

  useEffect(() => {
    if (model && providers) {
      const exists = providers.providers.some((p) => p.id === model.providerID && p.models[model.modelID]);
      if (exists) return;
    }
    const first = modelGroups.find((g) => g.models.length > 0);
    if (first) {
      setModel({ providerID: first.id, modelID: first.models[0].id });
      return;
    }
    if (!model && providers?.default) {
      const providerID = Object.keys(providers.default)[0];
      if (providerID) setModel({ providerID, modelID: providers.default[providerID] });
    }
  }, [model, providers, modelGroups, setModel]);

  // @-file search
  useEffect(() => {
    if (!atOpen) return;
    let cancelled = false;
    const t = setTimeout(() => {
      apiGet<FileHit[] | string[]>(`/find/file?query=${encodeURIComponent(atQuery)}`)
        .then((res) => {
          if (cancelled) return;
          const normalized: FileHit[] = (Array.isArray(res) ? res : []).slice(0, 8).map((r) =>
            typeof r === 'string' ? { path: r } : { path: r.path, name: r.name },
          );
          setHits(normalized);
          setHitIdx(0);
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        });
    }, 140);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [atOpen, atQuery]);

  // Skill invocation search (/): lazily load once per workspace, then reuse.
  const skillMatches = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return skillHits;
    return skillHits.filter(
      (skill) =>
        skill.name.toLowerCase().includes(q) ||
        (skill.description ?? '').toLowerCase().includes(q),
    );
  }, [skillHits, skillQuery]);

  // Keep the @ / slash menu on screen: default upward for the docked composer,
  // flip below the input when a maximized terminal leaves no room above, and
  // cap the height to the available space. Re-measured on resize and content change.
  useLayoutEffect(() => {
    if (!atOpen && !skillsOpen) {
      setAutoPlacement('up');
      setAutoMaxHeight(null);
      return;
    }

    const measure = () => {
      const wrap = inputWrapRef.current;
      const menu = skillsOpen ? skillMenuRef.current : fileMenuRef.current;
      if (!wrap || !menu) return;

      const trigger = wrap.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const viewportH = window.innerHeight || document.documentElement.clientHeight || 0;
      const gap = 6; // matches .os-autocomplete bottom offset
      const margin = 8; // breathing room from the viewport edge

      const spaceAbove = trigger.top - gap - margin;
      const spaceBelow = viewportH - trigger.bottom - gap - margin;

      // Preserve the existing caps: 280px for skills, 240px for the file menu.
      const desiredMax = skillsOpen ? 280 : 240;
      const naturalHeight = Math.max(menuRect.height, menu.scrollHeight || 0) || desiredMax;
      const needed = Math.min(desiredMax, naturalHeight);

      const fitsAbove = needed <= spaceAbove;
      const placeDown = !fitsAbove && spaceBelow > spaceAbove;
      const available = Math.max(0, placeDown ? spaceBelow : spaceAbove);

      setAutoPlacement(placeDown ? 'down' : 'up');
      // Never let the menu extend past the viewport.
      setAutoMaxHeight(Math.max(0, Math.min(desiredMax, available)));
    };

    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [atOpen, skillsOpen, hits.length, skillHits.length, skillQuery, skillsLoading, skillsError]);

  const loadSkills = (ws: string) => {
    if (!ws) {
      setSkillHits([]);
      setSkillsLoading(false);
      setSkillsError(null);
      return;
    }
    const cached = skillCacheRef.current[ws];
    if (cached) {
      setSkillHits(cached);
      setSkillsLoading(false);
      setSkillsError(null);
      return;
    }
    if (skillRequestRef.current[ws]) return; // already fetching
    skillRequestRef.current[ws] = true;
    setSkillsLoading(true);
    setSkillsError(null);
    listSkills(ws)
      .then((rows) => {
        skillCacheRef.current[ws] = rows;
        if (activeWorkspaceRef.current !== ws) return;
        setSkillHits(rows);
      })
      .catch((err: unknown) => {
        if (activeWorkspaceRef.current !== ws) return;
        setSkillHits([]);
        setSkillsError(err instanceof Error ? err.message : 'Could not load skills');
      })
      .finally(() => {
        skillRequestRef.current[ws] = false;
        if (activeWorkspaceRef.current === ws) setSkillsLoading(false);
      });
  };

  const detectAt = (value: string, caret: number) => {
    const before = value.slice(0, caret);

    // @-file search wins for an @-token; the two menus stay mutually exclusive.
    const atMatch = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (atMatch) {
      setSkillsOpen(false);
      setAtOpen(true);
      setAtQuery(atMatch[1]);
      setAtStart(before.length - atMatch[1].length - 1);
      return;
    }

    // Skill invocation: a slash at the start of a token, with no whitespace
    // after it. Slashes mid-token (src/foo, https://…) are rejected because
    // they do not follow whitespace or the start of the message.
    const slashMatch = before.match(/(?:^|\s)\/([^\s/]*)$/);
    if (slashMatch) {
      setAtOpen(false);
      setSkillsOpen(true);
      setSkillQuery(slashMatch[1]);
      setSkillStart(before.length - slashMatch[1].length - 1);
      setSkillIdx(0);
      loadSkills(activeWorkspace);
      return;
    }

    setAtOpen(false);
    setSkillsOpen(false);
  };

  const onChange = (value: string) => {
    updateComposerDraft({ text: value });
    const caret = textareaRef.current?.selectionStart ?? value.length;
    detectAt(value, caret);
  };

  const selectHit = (hit: FileHit) => {
    const caret = textareaRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, atStart);
    const after = text.slice(caret);
    const inserted = `@${hit.path} `;
    const next = before + inserted + after;
    updateComposerDraft({ text: next });
    setAtOpen(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      const pos = before.length + inserted.length;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const selectSkill = (skill: SkillInfo) => {
    const caret = textareaRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, skillStart);
    const after = text.slice(caret);
    const inserted = `/${skill.name} `;
    const next = before + inserted + after;
    updateComposerDraft({ text: next });
    setSkillsOpen(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      const pos = before.length + inserted.length;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const filesFromClipboard = (data: DataTransfer | null): File[] => {
    if (!data) return [];
    const items = Array.from(data.items ?? []);
    if (items.length) {
      const files = items
        .filter((item) => item.kind === 'file')
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file));
      if (files.length) return files;
    }
    if (data.files?.length) return Array.from(data.files);
    return [];
  };

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = filesFromClipboard(e.clipboardData);
    if (!files.length) return;
    e.preventDefault();
    void addFiles(files);
  };

  const onDragOverFiles = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(true);
  };

  const onDragLeaveFiles = (e: React.DragEvent<HTMLElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragging(false);
  };

  const onDropFiles = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    if (e.dataTransfer?.files?.length) void addFiles(e.dataTransfer.files);
  };

  const addFiles = async (files: FileList | File[]) => {
    const targetWs = activeWorkspace;
    const accepted: Attachment[] = [];
    let totalChars = attachments.reduce((sum, attachment) => sum + attachment.url.length, 0);
    for (const file of Array.from(files)) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        pushToast(`${file.name} is too large (max 8 MB)`, 'err');
        continue;
      }
      try {
        const url = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        if (totalChars + url.length > MAX_ATTACHMENT_DATA_CHARS) {
          pushToast('Attachments are too large in total (max 8 MB)', 'err');
          continue;
        }
        totalChars += url.length;
        accepted.push({ filename: file.name, mime: file.type || 'application/octet-stream', url });
      } catch {
        pushToast(`Could not read ${file.name}`, 'err');
      }
    }
    if (accepted.length) {
      // Read the latest draft at completion so concurrent reads do not clobber
      // each other, and keep the files with the project that accepted them.
      const state = useStore.getState();
      const latest = state.composerDrafts?.[targetWs]?.attachments ?? [];
      state.updateComposerDraft({ attachments: [...latest, ...accepted] }, targetWs);
    }
  };

  const submit = async () => {
    const value = text.trim();
    if ((!value && attachments.length === 0) || sending) return;
    if (!serverActive) {
      pushToast('Server is switching — try again', 'err');
      return;
    }
    const outgoing = attachments;
    updateComposerDraft({ text: '', attachments: [] });
    setAtOpen(false);
    setSkillsOpen(false);
    await sendPrompt(value, outgoing);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (skillsOpen) {
      if (e.key === 'ArrowDown' && skillMatches.length > 0) {
        e.preventDefault();
        setSkillIdx((i) => (i + 1) % skillMatches.length);
        return;
      }
      if (e.key === 'ArrowUp' && skillMatches.length > 0) {
        e.preventDefault();
        setSkillIdx((i) => (i - 1 + skillMatches.length) % skillMatches.length);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && skillMatches.length > 0) {
        e.preventDefault();
        selectSkill(skillMatches[skillIdx] ?? skillMatches[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSkillsOpen(false);
        return;
      }
    }
    if (atOpen && hits.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHitIdx((i) => (i + 1) % hits.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHitIdx((i) => (i - 1 + hits.length) % hits.length);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        selectHit(hits[hitIdx]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAtOpen(false);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <footer
      className={`os-composer${dragging ? ' is-dragging' : ''}`}
      onDragOver={onDragOverFiles}
      onDragLeave={onDragLeaveFiles}
      onDrop={onDropFiles}
    >
      <div className="os-composer-top">
        <div className="os-compose-target">
          <span className="os-compose-label">To</span>
          <div className="os-agent-picker">
            <span className="os-avatar os-avatar-sm os-avatar-agent" aria-hidden="true">
              {agentInitials(mode || 'agent')}
            </span>
            <select
              className="os-agent-select"
              data-testid="mode-select"
              aria-label="Primary agent mode"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              disabled={!serverActive}
            >
              {!primaryAgents.length && <option value="">—</option>}
              {primaryAgents.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.name}
                </option>
              ))}
            </select>
            <span className="os-role-chip">
              {mode === 'orchestrator' ? 'Orchestrator' : 'Primary'}
            </span>
            <Icon name="chevron-down" size={12} className="os-picker-chevron" />
          </div>
        </div>

        <div className="os-chip-control" title="Provider model for the next prompt">
          <Icon name="sparkles" size={13} />
          <select
            className="os-chip-select"
            data-testid="model-select"
            aria-label="Provider model"
            value={model ? `${model.providerID}/${model.modelID}` : ''}
            onChange={(e) => {
              const [providerID, ...rest] = e.target.value.split('/');
              if (providerID && rest.length) setModel({ providerID, modelID: rest.join('/') });
            }}
            disabled={!serverActive}
            title="Provider model for the next prompt"
          >
            {!model && <option value="">—</option>}
            {modelGroups.map((group) => (
              <optgroup key={group.id} label={group.name}>
                {group.models.map((m) => (
                  <option key={`${group.id}/${m.id}`} value={`${group.id}/${m.id}`}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <Icon name="chevron-down" size={11} className="os-picker-chevron" />
        </div>

        <div className="os-chip-control" title="Reasoning effort">
          <Icon name="gauge" size={13} />
          <select
            className="os-chip-select"
            data-testid="effort-select"
            aria-label="Reasoning effort"
            value={variant}
            onChange={(e) => setVariant(e.target.value as Variant)}
            disabled={!serverActive}
          >
            {VARIANT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <Icon name="chevron-down" size={11} className="os-picker-chevron" />
        </div>

        <button
          type="button"
          className={`os-permission-toggle${autoApprove ? ' is-on' : ''}`}
          role="checkbox"
          data-testid="autoapprove"
          aria-checked={autoApprove}
          aria-label="Allow all permissions"
          onClick={toggleAutoApprove}
          disabled={!serverActive}
        >
          <span className="os-switch" aria-hidden="true">
            <span />
          </span>
          <span>Allow all permissions</span>
        </button>

        <div className="os-composer-spacer" />
        <SessionHistory />
      </div>

      <div className="os-composer-row">
        <div
          ref={inputWrapRef}
          className="os-composer-input-wrap"
          onDragOver={onDragOverFiles}
          onDrop={onDropFiles}
        >
          {atOpen && (
            <div
              ref={fileMenuRef}
              className="os-autocomplete"
              data-testid="file-autocomplete"
              data-placement={autoPlacement}
              style={autoMaxHeight != null ? { maxHeight: autoMaxHeight } : undefined}
              role="listbox"
              aria-label="File suggestions"
            >
              {hits.length === 0 && <div className="os-autocomplete-empty">No matching files</div>}
              {hits.map((hit, i) => (
                <button
                  type="button"
                  key={`${hit.path}-${i}`}
                  role="option"
                  aria-selected={i === hitIdx}
                  className={`os-autocomplete-item${i === hitIdx ? ' is-active' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectHit(hit);
                  }}
                >
                  <span className="ellipsis">{hit.path}</span>
                </button>
              ))}
            </div>
          )}
          {skillsOpen && (
            <div
              ref={skillMenuRef}
              className="os-autocomplete os-skill-autocomplete"
              data-testid="skill-autocomplete"
              data-placement={autoPlacement}
              style={autoMaxHeight != null ? { maxHeight: autoMaxHeight } : undefined}
              role="listbox"
              aria-label="Skill suggestions"
            >
              <div className="os-skill-autocomplete-head" role="presentation" aria-hidden="true">
                <Icon name="sparkles" size={11} />
                <span>Skills</span>
              </div>
              {skillsLoading ? (
                <div className="os-autocomplete-empty">Loading skills…</div>
              ) : skillsError ? (
                <div className="os-autocomplete-empty os-skill-error">{skillsError}</div>
              ) : skillMatches.length === 0 ? (
                <div className="os-autocomplete-empty">No skills found</div>
              ) : (
                skillMatches.map((skill, i) => (
                  <button
                    type="button"
                    key={skill.name}
                    role="option"
                    aria-selected={i === skillIdx}
                    className={`os-autocomplete-item os-skill-option${i === skillIdx ? ' is-active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectSkill(skill);
                    }}
                    onMouseEnter={() => setSkillIdx(i)}
                  >
                    <Icon name="sparkles" size={12} className="os-skill-option-icon" />
                    <span className="os-skill-option-main">
                      <span className="os-skill-option-name">{skill.name}</span>
                      {skill.description && (
                        <span className="os-skill-option-desc">{skill.description}</span>
                      )}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
          <textarea
            ref={textareaRef}
            className="os-composer-input"
            data-testid="console-input"
            placeholder={
              serverActive
                ? `Message ${humanizeAgent(mode)}. Enter sends, Shift+Enter for a new line`
                : 'SYNCING SERVER…'
            }
            aria-label="Message the office agents"
            value={text}
            rows={1}
            disabled={!serverActive}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onDragOver={onDragOverFiles}
            onDrop={onDropFiles}
            onClick={(e) => detectAt(e.currentTarget.value, e.currentTarget.selectionStart)}
            onBlur={() =>
              setTimeout(() => {
                setAtOpen(false);
                setSkillsOpen(false);
              }, 120)
            }
          />
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void addFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="os-attach-btn"
          data-testid="console-attach"
          aria-label="Attach files"
          title="Attach files"
          onClick={() => fileInputRef.current?.click()}
          disabled={!serverActive}
        >
          <Icon name="paperclip" size={17} />
        </button>

        <button
          type="button"
          className="os-tool-btn"
          data-testid="terminal-toggle"
          data-open={logsOpen ? 'true' : 'false'}
          aria-pressed={logsOpen}
          aria-expanded={logsOpen}
          aria-label={logsOpen ? 'Collapse terminal' : 'Expand terminal'}
          title={logsOpen ? 'Collapse terminal' : 'Expand terminal'}
          onClick={toggleTerminal}
          disabled={!selectedSession && !latestSessionId}
        >
          <Icon name="terminal" size={14} />
          <span>Terminal</span>
          <Icon name={logsOpen ? 'chevron-down' : 'chevron-up'} size={11} />
        </button>

        <button
          type="button"
          className="os-send-btn"
          data-testid="console-send"
          onClick={() => void submit()}
          aria-label="Send message"
          disabled={!serverActive || sending}
        >
          {sending ? 'Sending…' : 'Send'}
          <Icon name="arrow-up" size={14} />
        </button>

        {!serverActive && (
          <span className="os-sync-hint" data-testid="console-syncing">
            SYNCING SERVER…
          </span>
        )}
      </div>

      {attachments.length > 0 && (
        <div className="os-attachments" aria-label="Attachments">
          {attachments.map((a, i) => (
            <span className="os-attachment" key={`${a.filename}-${i}`}>
              {a.mime.startsWith('image/') ? (
                <img src={a.url} alt="" width={22} height={22} />
              ) : (
                <span className="os-attachment-icon" aria-hidden="true">
                  <Icon name="files" size={13} />
                </span>
              )}
              <span className="ellipsis os-attachment-name" title={a.filename}>{a.filename}</span>
              <button
                type="button"
                className="os-attachment-remove"
                aria-label={`Remove ${a.filename}`}
                onClick={() => updateComposerDraft({ attachments: attachments.filter((_, idx) => idx !== i) })}
              >
                <Icon name="x" size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
    </footer>
  );
}
