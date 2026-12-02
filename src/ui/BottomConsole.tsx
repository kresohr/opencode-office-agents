import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, type Attachment, type Variant } from '../state/store';
import { apiGet } from '../lib/office';
import { SessionHistory } from './SessionHistory';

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

export function BottomConsole() {
  const agents = useStore((s) => s.agents);
  const providers = useStore((s) => s.providers);
  const mode = useStore((s) => s.mode);
  const model = useStore((s) => s.model);
  const variant = useStore((s) => s.variant);
  const autoApprove = useStore((s) => s.autoApprove);
  const office = useStore((s) => s.office);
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

  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const sendingRef = useRef(false);

  const [atOpen, setAtOpen] = useState(false);
  const [atQuery, setAtQuery] = useState('');
  const [atStart, setAtStart] = useState(0);
  const [hits, setHits] = useState<FileHit[]>([]);
  const [hitIdx, setHitIdx] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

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

  const detectAt = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const match = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (!match) {
      setAtOpen(false);
      return;
    }
    setAtOpen(true);
    setAtQuery(match[1]);
    setAtStart(before.length - match[1].length - 1);
  };

  const onChange = (value: string) => {
    setText(value);
    const caret = textareaRef.current?.selectionStart ?? value.length;
    detectAt(value, caret);
  };

  const selectHit = (hit: FileHit) => {
    const caret = textareaRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, atStart);
    const after = text.slice(caret);
    const inserted = `@${hit.path} `;
    const next = before + inserted + after;
    setText(next);
    setAtOpen(false);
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
    if (accepted.length) setAttachments((prev) => [...prev, ...accepted]);
  };

  const submit = async () => {
    const value = text.trim();
    if ((!value && attachments.length === 0) || sendingRef.current) return;
    if (!serverActive) {
      pushToast('Server is switching — try again', 'err');
      return;
    }
    sendingRef.current = true;
    setSending(true);
    const outgoing = attachments;
    setText('');
    setAttachments([]);
    setAtOpen(false);
    try {
      await sendPrompt(value, outgoing);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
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
      className="console"
      onDragOver={onDragOverFiles}
      onDragLeave={onDragLeaveFiles}
      onDrop={onDropFiles}
      style={dragging ? { outline: '3px dashed var(--amber)', outlineOffset: -6 } : undefined}
    >
      <div className="console-row">
        <div className="console-control">
          <span className="glyph" aria-hidden="true">▤</span>
          <span className="cfg-label">Mode</span>
          <select
            className="select"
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
        </div>

        <div className="console-control" style={{ minWidth: 220 }}>
          <span className="glyph" aria-hidden="true">▥</span>
          <span className="cfg-label">Model</span>
          <select
            className="select"
            data-testid="model-select"
            aria-label="Provider model"
            value={model ? `${model.providerID}/${model.modelID}` : ''}
            onChange={(e) => {
              const [providerID, ...rest] = e.target.value.split('/');
              if (providerID && rest.length) setModel({ providerID, modelID: rest.join('/') });
            }}
            style={{ maxWidth: 230 }}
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
        </div>

        <div className="console-control">
          <span className="glyph" aria-hidden="true">◆</span>
          <span className="cfg-label">Effort</span>
          <select
            className="select"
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
        </div>

        <button
          type="button"
          className="checkbox"
          role="checkbox"
          data-testid="autoapprove"
          aria-checked={autoApprove}
          aria-label="Allow all permissions"
          onClick={toggleAutoApprove}
          disabled={!serverActive}
        >
          <span className="box" aria-hidden="true">
            {autoApprove && (
              <span style={{ width: 12, height: 12, background: 'var(--green)', display: 'block' }} />
            )}
          </span>
          Allow All Permissions
        </button>
      </div>

      <div className="console-row" style={{ alignItems: 'flex-end' }}>
        <div
          className="chat-input-wrap"
          onDragOver={onDragOverFiles}
          onDrop={onDropFiles}
        >
          {atOpen && (
            <div className="dropdown" data-testid="file-autocomplete" role="listbox" aria-label="File suggestions">
              {hits.length === 0 && <div className="dropdown-empty">No matching files</div>}
              {hits.map((hit, i) => (
                <button
                  type="button"
                  key={`${hit.path}-${i}`}
                  role="option"
                  aria-selected={i === hitIdx}
                  className={`dropdown-item ${i === hitIdx ? 'active' : ''}`}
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
          <textarea
            ref={textareaRef}
            className="chat-input"
            data-testid="console-input"
            placeholder={serverActive ? 'Ask your agents anything… (use @ to attach files)' : 'SYNCING SERVER…'}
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
            onBlur={() => setTimeout(() => setAtOpen(false), 120)}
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
          className="icon-btn"
          data-testid="console-attach"
          aria-label="Attach files"
          title="Attach files"
          onClick={() => fileInputRef.current?.click()}
          disabled={!serverActive}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="M13 5 7 11a2.8 2.8 0 0 0 4 4l6-6a4 4 0 0 0-5.7-5.7L5 9.5a5.5 5.5 0 0 0 7.8 7.8l5-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="square"
            />
          </svg>
        </button>
        <button
          type="button"
          className="btn btn-green send-btn"
          data-testid="console-send"
          onClick={() => void submit()}
          aria-label="Send message"
          disabled={!serverActive || sending}
        >
          {sending ? '…' : 'SEND'}
        </button>

        {!serverActive && (
          <span className="console-sync-hint pixel" data-testid="console-syncing">
            SYNCING SERVER…
          </span>
        )}

        <button
          type="button"
          className="btn btn-ghost logs-toggle"
          data-testid="terminal-toggle"
          data-open={logsOpen ? 'true' : 'false'}
          aria-pressed={logsOpen}
          aria-expanded={logsOpen}
          aria-label={logsOpen ? 'Collapse terminal' : 'Expand terminal'}
          title={logsOpen ? 'Collapse terminal' : 'Expand terminal'}
          onClick={toggleTerminal}
          disabled={!selectedSession && !latestSessionId}
        >
          TERMINAL <span aria-hidden="true">{logsOpen ? '▾' : '▴'}</span>
        </button>

        <SessionHistory />
      </div>

      {attachments.length > 0 && (
        <div className="console-row" aria-label="Attachments">
          {attachments.map((a, i) => (
            <span className="attach-chip" key={`${a.filename}-${i}`}>
              {a.mime.startsWith('image/') ? (
                <img src={a.url} alt="" width={26} height={26} />
              ) : (
                <span aria-hidden="true" style={{ color: 'var(--gold)', paddingLeft: 4 }}>▤</span>
              )}
              <span className="ellipsis" style={{ maxWidth: 100 }}>{a.filename}</span>
              <button
                type="button"
                className="x"
                aria-label={`Remove ${a.filename}`}
                onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
              >
                X
              </button>
            </span>
          ))}
        </div>
      )}
    </footer>
  );
}
