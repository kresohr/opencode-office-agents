import { useCallback, useEffect, useMemo, useState } from 'react';
import { readConfig, writeConfig } from '../lib/office';
import type { ConfigFileInfo, ConfigKind } from '../shared/types';
import { useStore } from '../state/store';

interface Props {
  onClose: () => void;
}

type EditorTab = 'structured' | 'raw';

const TABS: Array<{ kind: ConfigKind; label: string; file: string }> = [
  { kind: 'slim', label: 'Slim', file: 'oh-my-opencode-slim.json' },
  { kind: 'omo', label: 'OMO', file: 'oh-my-opencode.json' },
];

const VARIANTS = ['low', 'medium', 'high', 'max'];

function clone<T>(value: T): T {
  return structuredClone(value ?? {}) as T;
}

export function ConfigModal({ onClose }: Props) {
  const providers = useStore((s) => s.providers);
  const pushToast = useStore((s) => s.pushToast);
  const [kind, setKind] = useState<ConfigKind>('slim');
  const [editorTab, setEditorTab] = useState<EditorTab>('structured');
  const [info, setInfo] = useState<ConfigFileInfo | null>(null);
  const [data, setData] = useState<Record<string, unknown>>({});
  const [raw, setRaw] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [backup, setBackup] = useState('');

  const load = useCallback(
    async (target: ConfigKind) => {
      setLoading(true);
      setError('');
      setBackup('');
      try {
        const next = await readConfig(target);
        const obj = clone(next.data ?? {});
        // Slim configs keep the active preset under `preset`; default to the
        // first preset so the structured editor has something to show.
        if (!obj.preset && obj.presets && typeof obj.presets === 'object' && !Array.isArray(obj.presets)) {
          obj.preset = Object.keys(obj.presets as Record<string, unknown>)[0] ?? '';
        }
        setInfo(next);
        setData(obj);
        setRaw(JSON.stringify(next.data ?? {}, null, 2));
        if (next.error) setError(next.error);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not read config');
        setInfo(null);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(kind);
  }, [kind, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const presets = useMemo(() => {
    const p = data.presets;
    if (Array.isArray(p)) return p.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
    if (p && typeof p === 'object') return Object.keys(p as Record<string, unknown>);
    return [];
  }, [data]);

  /**
   * Slim files store agents directly under `presets[currentPreset]`
   * ({ orchestrator: {...}, oracle: {...} }); other formats use a top-level
   * `agents` map or array. Normalise all three shapes to [name, entry].
   */
  const agents = useMemo(() => {
    const presetName = typeof data.preset === 'string' ? data.preset : '';
    const presetsMap = data.presets as Record<string, unknown> | undefined;
    let container: unknown =
      presetsMap && presetName && presetsMap[presetName] && typeof presetsMap[presetName] === 'object'
        ? presetsMap[presetName]
        : data.agents;

    if (Array.isArray(container)) {
      return container.map((row, i) => {
        const r = (row ?? {}) as Record<string, unknown>;
        return [String(r.name ?? r.agent ?? `agent-${i + 1}`), r] as [string, Record<string, unknown>];
      });
    }
    if (container && typeof container === 'object') {
      return Object.entries(container as Record<string, unknown>).filter(
        ([, value]) => value && typeof value === 'object' && !Array.isArray(value),
      ) as Array<[string, Record<string, unknown>]>;
    }
    return [];
  }, [data]);

  const modelGroups = useMemo(() => {
    const list = providers?.providers ?? [];
    return list.map((p) => ({
      id: p.id,
      name:
        p.id === 'opencode-go'
          ? 'OpenCode Go'
          : p.id === 'opencode'
            ? 'OpenCode Zen'
            : p.name,
      models: Object.values(p.models).map((m) => ({
        value: `${p.id}/${m.id}`,
        label: m.name,
      })),
    }));
  }, [providers]);

  const currentPreset = typeof data.preset === 'string' ? data.preset : '';

  const agentContainer = (next: Record<string, unknown>): Record<string, Record<string, unknown>> => {
    const presetName = typeof next.preset === 'string' ? next.preset : '';
    const presetsMap = next.presets as Record<string, Record<string, Record<string, unknown>>> | undefined;
    if (presetsMap && presetName && presetsMap[presetName] && typeof presetsMap[presetName] === 'object') {
      return presetsMap[presetName];
    }
    if (!next.agents || typeof next.agents !== 'object' || Array.isArray(next.agents)) {
      next.agents = {};
    }
    return next.agents as Record<string, Record<string, unknown>>;
  };

  const updateAgent = (name: string, patch: Record<string, unknown>) => {
    setData((prev) => {
      const next = clone(prev);
      const target = agentContainer(next);
      target[name] = { ...(target[name] ?? {}), ...patch };
      return next;
    });
  };

  const parseModel = (value: string): { providerID: string; modelID: string } | null => {
    if (!value) return null;
    const [providerID, ...rest] = value.split('/');
    if (!providerID || rest.length === 0) return null;
    return { providerID, modelID: rest.join('/') };
  };

  const modelValue = (agent: Record<string, unknown>): string => {
    const m = agent.model as { providerID?: string; modelID?: string } | string | undefined;
    if (!m) return '';
    if (typeof m === 'string') return m.includes('/') ? m : '';
    if (m.providerID && m.modelID) return `${m.providerID}/${m.modelID}`;
    return '';
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      let payload = data;
      if (editorTab === 'raw') {
        payload = JSON.parse(raw) as Record<string, unknown>;
      }
      const result = await writeConfig(kind, payload);
      if (!result.ok) {
        setError(result.error || 'Write failed');
        return;
      }
      setBackup(result.backup ?? '');
      setData(payload);
      setRaw(JSON.stringify(payload, null, 2));
      pushToast(`Saved ${TABS.find((t) => t.kind === kind)?.file}`, 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON or write failure');
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    void load(kind);
    pushToast('Reloaded from disk', 'ok');
  };

  return (
    <div className="modal-frame" data-testid="config-modal" style={{ left: '50%', top: '50%', transform: 'translate(-50%,-50%)', width: 760, height: 560, maxWidth: 'calc(100vw - 30px)', maxHeight: 'calc(100vh - 80px)' }} role="dialog" aria-modal="true" aria-label="Subagent configuration">
      <div className="modal-titlebar">
        <span aria-hidden="true">◈</span>
        <span>SUBAGENT CONFIG</span>
        <span className="spacer" />
        <button type="button" className="win-btn close" data-testid="config-close" onClick={onClose} aria-label="Close configuration">X</button>
      </div>

      <div className="tabs" role="tablist" aria-label="Config files">
        {TABS.map((t) => (
          <button
            type="button"
            key={t.kind}
            className="tab"
            data-testid={`config-tab-${t.kind}`}
            role="tab"
            aria-selected={kind === t.kind}
            title={t.file}
            onClick={() => setKind(t.kind)}
          >
            {t.label} · {t.file}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="tab"
          role="tab"
          aria-selected={editorTab === 'structured'}
          onClick={() => setEditorTab('structured')}
        >
          STRUCTURED
        </button>
        <button
          type="button"
          className="tab"
          role="tab"
          aria-selected={editorTab === 'raw'}
          onClick={() => {
            setRaw(JSON.stringify(data, null, 2));
            setEditorTab('raw');
          }}
        >
          RAW JSON
        </button>
      </div>

      <div className="cfg-scroll">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
          <span className="field-note ellipsis" title={info?.path}>{info?.path ?? '—'}</span>
          <span className="field-note">
            {loading ? 'reading…' : info?.exists ? 'file found' : 'not found (will create)'}
          </span>
        </div>

        {editorTab === 'structured' ? (
          <>
            {presets.length > 0 && (
              <div className="row" style={{ marginBottom: 10 }}>
                <span className="cfg-label">Preset</span>
                <select
                  className="select"
                  data-testid="config-preset"
                  aria-label="Config preset"
                  value={currentPreset}
                  onChange={(e) => setData((prev) => ({ ...clone(prev), preset: e.target.value }))}
                >
                  <option value="">—</option>
                  {presets.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="cfg-row" style={{ borderBottom: '2px solid #000' }}>
              <span className="cfg-label">Agent</span>
              <span className="cfg-label">Model</span>
              <span className="cfg-label">Variant</span>
              <span className="cfg-label">Temp</span>
            </div>

            {agents.length === 0 && (
              <p className="field-note" style={{ padding: '12px 0' }}>
                No agent entries found in this file. Use the Raw JSON tab to add them.
              </p>
            )}

            {agents.map(([name, agent]) => (
              <div className="cfg-row" data-testid="config-agent-row" key={name}>
                <span className="agent-name" title={name}>{name}</span>
                <select
                  className="select"
                  data-testid="config-model"
                  aria-label={`Model for ${name}`}
                  value={modelValue(agent)}
                  onChange={(e) => {
                    const parsed = parseModel(e.target.value);
                    // Preserve the on-disk shape: slim configs use "provider/model"
                    // strings, other formats use a {providerID, modelID} object.
                    const nextModel = parsed
                      ? typeof agent.model === 'string'
                        ? `${parsed.providerID}/${parsed.modelID}`
                        : parsed
                      : undefined;
                    updateAgent(name, { model: nextModel });
                  }}
                >
                  <option value="">—</option>
                  {modelGroups.map((group) => (
                    <optgroup key={group.id} label={group.name}>
                      {group.models.map((m) => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <select
                  className="select"
                  data-testid="config-variant"
                  aria-label={`Variant for ${name}`}
                  value={typeof agent.variant === 'string' ? agent.variant : ''}
                  onChange={(e) => updateAgent(name, { variant: e.target.value || undefined })}
                >
                  <option value="">—</option>
                  {VARIANTS.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
                <input
                  className="input"
                  data-testid="config-temp"
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  aria-label={`Temperature for ${name}`}
                  value={typeof agent.temperature === 'number' ? agent.temperature : ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateAgent(name, { temperature: val === '' ? undefined : Number(val) });
                  }}
                />
              </div>
            ))}
          </>
        ) : (
          <textarea
            className="textarea cfg-json"
            data-testid="config-raw"
            aria-label="Raw JSON config"
            value={raw}
            spellCheck={false}
            onChange={(e) => {
              setRaw(e.target.value);
              try {
                JSON.parse(e.target.value);
                setError('');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Invalid JSON');
              }
            }}
          />
        )}

        {error && <p className="field-err" style={{ marginTop: 10 }}>{error}</p>}
        {info?.error && <p className="field-err">{info.error}</p>}
        {backup && <p className="field-note" style={{ color: 'var(--green)' }}>Backup: {backup}</p>}
      </div>

      <div className="row" style={{ padding: '10px 12px', borderTop: '2px solid #000', background: 'var(--slate-700)' }}>
        <button type="button" className="btn btn-ghost" data-testid="config-reset" onClick={reset} aria-label="Reload config from disk">
          RESET
        </button>
        <span style={{ flex: 1 }} />
        <span className="field-note">Esc closes · saves write a backup</span>
        <button type="button" className="btn btn-green" data-testid="config-save" onClick={() => void save()} disabled={saving} aria-label="Save config">
          {saving ? 'SAVING…' : 'SAVE'}
        </button>
      </div>
    </div>
  );
}
