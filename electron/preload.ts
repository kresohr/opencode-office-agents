import { contextBridge, ipcRenderer } from 'electron';
import type {
  BridgeResponse,
  ConfigFileInfo,
  ConfigKind,
  ConfigWriteResult,
  EventEnvelope,
  HttpMethod,
  OfficeBridge,
  OfficeState,
  UsageProvider,
} from '../src/shared/types';

/**
 * Thin, typed bridge exposed to the renderer as `window.office`.
 * No raw ipcRenderer is ever exposed. Subscription helpers return an
 * unsubscribe function that removes the underlying listener.
 */
const api: OfficeBridge = {
  getState: (): Promise<OfficeState> => ipcRenderer.invoke('office:get-state'),

  onState: (cb: (state: OfficeState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: OfficeState): void => cb(state);
    ipcRenderer.on('office:state', listener);
    return () => {
      ipcRenderer.removeListener('office:state', listener);
    };
  },

  onEvent: (cb: (event: EventEnvelope) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, envelope: EventEnvelope): void => cb(envelope);
    ipcRenderer.on('office:event', listener);
    return () => {
      ipcRenderer.removeListener('office:event', listener);
    };
  },

  request: <T = unknown>(method: HttpMethod, path: string, body?: unknown): Promise<BridgeResponse<T>> =>
    ipcRenderer.invoke('office:request', method, path, body),

  pickWorkspace: (): Promise<string | null> => ipcRenderer.invoke('office:pick-workspace'),

  setWorkspace: (directory: string): Promise<OfficeState> => ipcRenderer.invoke('office:set-workspace', directory),

  restartServer: (): Promise<OfficeState> => ipcRenderer.invoke('office:restart-server'),

  getUsage: (provider: UsageProvider) => ipcRenderer.invoke('office:get-usage', provider),

  readConfig: (kind: ConfigKind): Promise<ConfigFileInfo> => ipcRenderer.invoke('office:read-config', kind),

  writeConfig: (kind: ConfigKind, data: Record<string, unknown>): Promise<ConfigWriteResult> =>
    ipcRenderer.invoke('office:write-config', kind, data),

  revealPath: (path: string): Promise<void> => ipcRenderer.invoke('office:reveal-path', path),
};

contextBridge.exposeInMainWorld('office', api);
