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
  WorkspaceFileContent,
  WorkspaceFileSaveResult,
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

  request: <T = unknown>(
    method: HttpMethod,
    path: string,
    body?: unknown,
    workspace?: string,
  ): Promise<BridgeResponse<T>> =>
    ipcRenderer.invoke('office:request', method, path, body, workspace),

  pickWorkspace: (): Promise<string | null> => ipcRenderer.invoke('office:pick-workspace'),

  openProject: (directory: string): Promise<OfficeState> =>
    ipcRenderer.invoke('office:open-project', directory),

  activateProject: (directory: string): Promise<OfficeState> =>
    ipcRenderer.invoke('office:activate-project', directory),

  closeProject: (directory: string): Promise<OfficeState> =>
    ipcRenderer.invoke('office:close-project', directory),

  setWorkspace: (directory: string): Promise<OfficeState> =>
    ipcRenderer.invoke('office:open-project', directory),

  restartServer: (workspace?: string): Promise<OfficeState> =>
    ipcRenderer.invoke('office:restart-server', workspace),

  getUsage: (provider: UsageProvider) => ipcRenderer.invoke('office:get-usage', provider),

  readConfig: (kind: ConfigKind, workspace?: string): Promise<ConfigFileInfo> =>
    ipcRenderer.invoke('office:read-config', kind, workspace),

  writeConfig: (
    kind: ConfigKind,
    data: Record<string, unknown>,
    workspace?: string,
  ): Promise<ConfigWriteResult> => ipcRenderer.invoke('office:write-config', kind, data, workspace),

  readWorkspaceFile: (path: string, workspace?: string): Promise<WorkspaceFileContent> =>
    ipcRenderer.invoke('office:read-file', path, workspace),

  writeWorkspaceFile: (
    path: string,
    content: string,
    workspace?: string,
  ): Promise<WorkspaceFileSaveResult> => ipcRenderer.invoke('office:write-file', path, content, workspace),
};

contextBridge.exposeInMainWorld('office', api);
