import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  checkNotificationPermission,
  checkOrchestrationStatus,
  getNotificationStatus,
  openNotificationSettings,
  readConfig,
  setNotificationSettings,
  showNotification,
  writeConfig,
} from '../lib/office';
import type {
  ConfigFileInfo,
  ConfigKind,
  NotificationPermissionStatus,
  NotificationSettings,
  NotificationStatus,
  OrchestrationPluginStatus,
  OrchestrationStatusReport,
} from '../shared/types';
import { useStore } from '../state/store';
import { PluginInstallDialog } from './PluginInstallDialog';
import '../styles/plugin-status.css';
import '../styles/notification-settings.css';

interface Props {
  onClose: () => void;
}

type EditorTab = 'structured' | 'raw';

const TABS: Array<{ kind: ConfigKind; label: string; file: string }> = [
  { kind: 'slim', label: 'Slim', file: 'oh-my-opencode-slim.json' },
  { kind: 'omo', label: 'OMO', file: 'oh-my-opencode.json' },
];

const VARIANTS = ['low', 'medium', 'high', 'max'];

/** Short labels for the status strip; full names come from the backend report. */
const PLUGIN_META: Array<{ id: OrchestrationPluginStatus['id']; short: string; full: string }> = [
  { id: 'oh-my-opencode-slim', short: 'Slim', full: 'oh-my-opencode-slim' },
  { id: 'oh-my-opencode', short: 'OMO', full: 'oh-my-opencode' },
];

const DEFAULT_NOTIFICATIONS: NotificationSettings = { enabled: true, sound: true };

function notificationHelpText(platform?: string): string {
  if (platform === 'darwin') {
    return 'macOS requires you to allow notifications for this app. While running from source it may be listed as Electron; packaged builds show OpenCode Office OS. Send a test first so it can appear in the list.';
  }
  if (platform === 'win32') {
    return 'Windows Settings → System → Notifications. Make sure notifications are allowed for OpenCode Office OS.';
  }
  return 'Check your OS notification settings.';
}

interface PermissionPresentation {
  status: NotificationPermissionStatus;
  text: string;
  detail?: string;
}

function permissionPresentation(status: NotificationStatus | null): PermissionPresentation {
  if (!status) return { status: 'unknown', text: 'Not checked yet' };
  if (status.status === 'granted') {
    return { status: 'granted', text: 'Allowed by the system', detail: status.error };
  }
  if (status.status === 'denied') {
    return { status: 'denied', text: 'Blocked by the system', detail: status.error };
  }
  if (status.status === 'unknown') {
    return {
      status: 'unknown',
      text: status.error ? 'Could not confirm' : 'Not checked yet',
      detail: status.error,
    };
  }
  if (status.status === 'unsupported' || !status.supported) {
    return { status: 'unsupported', text: 'Not supported on this OS', detail: status.error };
  }
  return {
    status: 'unknown',
    text: status.error ? 'Could not confirm' : 'Not checked yet',
    detail: status.error,
  };
}

function clone<T>(value: T): T {
  return structuredClone(value ?? {}) as T;
}

export function ConfigModal({ onClose }: Props) {
  const providers = useStore((s) => s.providers);
  const pushToast = useStore((s) => s.pushToast);
  const office = useStore((s) => s.office);
  const selectedSession = useStore((s) => s.selectedSession);
  const notifications = office?.notifications ?? DEFAULT_NOTIFICATIONS;
  const notificationHelp = notificationHelpText(office?.platform);
  const [kind, setKind] = useState<ConfigKind>('slim');
  const [editorTab, setEditorTab] = useState<EditorTab>('structured');
  const [info, setInfo] = useState<ConfigFileInfo | null>(null);
  const [data, setData] = useState<Record<string, unknown>>({});
  const [raw, setRaw] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [backup, setBackup] = useState('');
  const [pluginReport, setPluginReport] = useState<OrchestrationStatusReport | null>(null);
  const [pluginStatusLoading, setPluginStatusLoading] = useState(true);
  const [pluginStatusError, setPluginStatusError] = useState('');
  const [installPlugin, setInstallPlugin] = useState<OrchestrationPluginStatus | null>(null);
  const [notificationSaving, setNotificationSaving] = useState(false);
  const [notificationTesting, setNotificationTesting] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const [notificationNote, setNotificationNote] = useState('');
  const [permissionStatus, setPermissionStatus] = useState<NotificationStatus | null>(null);
  const [permissionChecking, setPermissionChecking] = useState(false);
  const permission = permissionPresentation(permissionStatus);
  const pluginStatusRequested = useRef(false);
  const permissionStatusRequested = useRef(false);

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

  // The plugins do not change when the selected config tab changes, so check
  // them once per dialog open. Keep the report until the dialog closes.
  useEffect(() => {
    if (pluginStatusRequested.current) return;
    pluginStatusRequested.current = true;
    void (async () => {
      try {
        const report = await checkOrchestrationStatus();
        setPluginReport(report);
      } catch (err) {
        setPluginStatusError(
          err instanceof Error ? err.message : 'Could not check plugin status.',
        );
      } finally {
        setPluginStatusLoading(false);
      }
    })();
  }, []);

  // Cached permission snapshot: no OS probe, so it is safe to read on open.
  useEffect(() => {
    if (permissionStatusRequested.current) return;
    permissionStatusRequested.current = true;
    void (async () => {
      try {
        setPermissionStatus(await getNotificationStatus());
      } catch {
        // Leave the row on "unknown"; the explicit check shows the error.
      }
    })();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The nested install dialog owns Escape while it is open.
      if (installPlugin) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, installPlugin]);

  const updateNotifications = useCallback(
    async (patch: Partial<NotificationSettings>) => {
      const nextSettings: NotificationSettings = {
        enabled: notifications.enabled,
        sound: notifications.sound,
        ...patch,
      };
      setNotificationSaving(true);
      setNotificationError('');
      setNotificationNote('');
      try {
        const next = await setNotificationSettings(nextSettings);
        useStore.getState().syncOffice(next);
      } catch (err) {
        setNotificationError(
          err instanceof Error ? err.message : 'Could not save notification settings.',
        );
      } finally {
        setNotificationSaving(false);
      }
    },
    [notifications.enabled, notifications.sound],
  );

  const sendTestNotification = useCallback(async () => {
    if (!notifications.enabled) return;
    setNotificationTesting(true);
    setNotificationError('');
    setNotificationNote('');
    try {
      const shown = await showNotification({
        title: 'OpenCode Office',
        body: 'Notifications are working.',
        workspace: office?.workspace ?? '',
        sessionID: selectedSession ?? undefined,
      });
      if (shown) {
        setNotificationNote(
          "Test requested. If you don't see it, open system notification settings.",
        );
      } else {
        setNotificationError(
          'Notifications are blocked or unsupported. Open your system notification settings to allow OpenCode Office.',
        );
      }
    } catch (err) {
      setNotificationError(
        err instanceof Error
          ? err.message
          : 'Could not request a test notification. Check your system notification settings.',
      );
    } finally {
      setNotificationTesting(false);
    }
  }, [notifications.enabled, office?.workspace, selectedSession]);

  const openSystemNotificationSettings = useCallback(async () => {
    setNotificationError('');
    setNotificationNote('');
    try {
      const opened = await openNotificationSettings();
      if (!opened) {
        const message = 'Could not open your system notification settings.';
        setNotificationError(message);
        pushToast(message, 'err');
      }
    } catch {
      const message = 'Could not open your system notification settings.';
      setNotificationError(message);
      pushToast(message, 'err');
    }
  }, [pushToast]);

  const checkNotificationPermissions = useCallback(async () => {
    setPermissionChecking(true);
    setNotificationError('');
    setNotificationNote('');
    try {
      setPermissionStatus(await checkNotificationPermission());
    } catch (err) {
      setPermissionStatus({
        supported: false,
        status: 'unknown',
        error: err instanceof Error ? err.message : 'Could not check notification permission.',
      });
      setNotificationError(
        err instanceof Error ? err.message : 'Could not check notification permission.',
      );
    } finally {
      setPermissionChecking(false);
    }
  }, []);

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
    <>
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
        <section
          className="notification-settings"
          data-testid="notification-settings"
          aria-labelledby="notification-settings-title"
        >
          <div className="notification-settings-head">
            <span className="notification-settings-title" id="notification-settings-title">
              Notifications
            </span>
            <button
              type="button"
              className="btn btn-ghost notification-test"
              data-testid="notification-test"
              onClick={() => void sendTestNotification()}
              disabled={!notifications.enabled || notificationTesting}
              aria-label="Send a test notification"
            >
              {notificationTesting ? 'Sending…' : 'Send test'}
            </button>
          </div>

          <button
            type="button"
            role="switch"
            className={`notification-toggle${notifications.enabled ? ' is-on' : ''}`}
            data-testid="notification-toggle"
            aria-checked={notifications.enabled}
            aria-label="Task notifications"
            aria-describedby="notification-task-help"
            onClick={() => void updateNotifications({ enabled: !notifications.enabled })}
            disabled={notificationSaving}
          >
            <span className="os-switch" aria-hidden="true">
              <span />
            </span>
            <span className="notification-copy">
              <span className="notification-label">Task notifications</span>
              <span className="notification-help" id="notification-task-help">
                Show a native notification when a task finishes. Clicking opens the session.
              </span>
            </span>
          </button>

          <button
            type="button"
            role="switch"
            className={`notification-toggle${notifications.sound ? ' is-on' : ''}`}
            data-testid="notification-sound"
            aria-checked={notifications.sound}
            aria-label="Notification sound"
            aria-describedby="notification-sound-help"
            onClick={() => void updateNotifications({ sound: !notifications.sound })}
            disabled={!notifications.enabled || notificationSaving}
          >
            <span className="os-switch" aria-hidden="true">
              <span />
            </span>
            <span className="notification-copy">
              <span className="notification-label">Notification sound</span>
              <span className="notification-help" id="notification-sound-help">
                Use the system alert sound.
              </span>
            </span>
          </button>

          <div
            className={`notification-permission is-${permission.status}`}
            data-testid="notification-permission"
            data-status={permission.status}
            aria-live="polite"
          >
            <span
              className="notification-permission-dot"
              data-testid="notification-permission-dot"
              aria-hidden="true"
            />
            <span className="notification-permission-copy">
              <span className="notification-permission-label">System permission</span>
              <span className="notification-permission-text">{permission.text}</span>
              {permission.detail ? (
                <span className="notification-permission-detail">{permission.detail}</span>
              ) : null}
              {!notifications.enabled ? (
                <span className="notification-permission-note">
                  System permission is separate from the Task notifications toggle.
                </span>
              ) : null}
            </span>
            <button
              type="button"
              className="btn btn-ghost notification-check-permission"
              data-testid="notification-check-permission"
              onClick={() => void checkNotificationPermissions()}
              disabled={permissionChecking}
              aria-label="Check notification permissions"
            >
              {permissionChecking ? 'Checking…' : 'Check permissions'}
            </button>
          </div>

          <div className="notification-system-help" data-testid="notification-system-help">
            <p className="notification-system-note">{notificationHelp}</p>
            <button
              type="button"
              className="btn btn-ghost notification-open-settings"
              data-testid="notification-open-settings"
              onClick={() => void openSystemNotificationSettings()}
              aria-label="Open system notification settings"
            >
              Open system notification settings
            </button>
          </div>

          {notificationNote ? (
            <p className="notification-note" data-testid="notification-note" role="status">
              {notificationNote}
            </p>
          ) : null}

          {notificationError ? (
            <p className="notification-error" data-testid="notification-error" role="alert">
              {notificationError}
            </p>
          ) : null}
        </section>

        <div className="plugin-status-strip" role="group" aria-label="Orchestration plugin status">
          <span className="plugin-status-strip-title">Plugins</span>
          <div className="plugin-status-items">
            {PLUGIN_META.map((meta) => {
              const plugin = pluginReport?.plugins.find((entry) => entry.id === meta.id);
              const label = plugin?.label ?? meta.full;
              const state: 'checking' | 'error' | 'installed' | 'missing' = pluginStatusLoading
                ? 'checking'
                : pluginStatusError || !plugin
                  ? 'error'
                  : plugin.installed
                    ? 'installed'
                    : 'missing';
              const dot = <span className="plugin-dot" aria-hidden="true" />;
              const testId = `plugin-status-${meta.id}`;

              if (state === 'checking') {
                return (
                  <span
                    key={meta.id}
                    className="plugin-status is-checking"
                    data-testid={testId}
                    data-state="checking"
                    title={`Checking ${label}…`}
                    aria-label={`Checking ${label} status`}
                  >
                    {dot}
                    <span className="plugin-status-label">{meta.short}</span>
                  </span>
                );
              }

              if (state === 'installed' && plugin) {
                const title = `${label} installed${plugin.version ? ` — version ${plugin.version}` : ''}`;
                return (
                  <span
                    key={meta.id}
                    className="plugin-status is-installed"
                    data-testid={testId}
                    data-state="installed"
                    title={title}
                    aria-label={title}
                  >
                    {dot}
                    <span className="plugin-status-label">{meta.short}</span>
                    {plugin.version ? (
                      <span className="plugin-status-version">{plugin.version}</span>
                    ) : null}
                  </span>
                );
              }

              if (state === 'missing' && plugin) {
                const title = `${label} not installed — click for install steps`;
                return (
                  <button
                    key={meta.id}
                    type="button"
                    className="plugin-status is-missing"
                    data-testid={testId}
                    data-state="missing"
                    title={title}
                    aria-label={`${label} not installed. Open install instructions.`}
                    onClick={() => setInstallPlugin(plugin)}
                  >
                    {dot}
                    <span className="plugin-status-label">{meta.short}</span>
                  </button>
                );
              }

              const title = `${label} status could not be checked${pluginStatusError ? `: ${pluginStatusError}` : ''}`;
              return (
                <span
                  key={meta.id}
                  className="plugin-status is-error"
                  data-testid={testId}
                  data-state="error"
                  title={title}
                  aria-label={title}
                >
                  {dot}
                  <span className="plugin-status-label">{meta.short}</span>
                </span>
              );
            })}
          </div>
        </div>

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
    {installPlugin && (
      <PluginInstallDialog plugin={installPlugin} onClose={() => setInstallPlugin(null)} />
    )}
    </>
  );
}
