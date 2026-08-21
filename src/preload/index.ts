import { contextBridge, ipcRenderer } from 'electron'
import type { AppConfig, BureauApi, VaultNote } from '../shared/types'

/**
 * The bridge. Deliberately boring, and the only way the window can ask the
 * main process for anything.
 *
 * The casts are the seam: ipcRenderer.invoke cannot know what comes back, so
 * the contract is asserted here once and enforced by BureauApi everywhere else.
 */
const bureau: BureauApi = {
  getConfig: (): Promise<AppConfig> => ipcRenderer.invoke('config:get') as Promise<AppConfig>,

  getSuggestedVault: (): Promise<string> =>
    ipcRenderer.invoke('vault:suggested') as Promise<string>,

  acceptSuggestedVault: (): Promise<AppConfig> =>
    ipcRenderer.invoke('vault:accept-suggested') as Promise<AppConfig>,

  chooseVault: (): Promise<AppConfig> => ipcRenderer.invoke('vault:choose') as Promise<AppConfig>,

  listNotes: (): Promise<readonly VaultNote[]> =>
    ipcRenderer.invoke('vault:list') as Promise<readonly VaultNote[]>,

  setSidebarVisible: (visible: boolean): Promise<void> =>
    ipcRenderer.invoke('config:set-sidebar', visible) as Promise<void>,

  readNote: (path: string): Promise<string | null> =>
    ipcRenderer.invoke('note:read', path) as Promise<string | null>,

  writeNote: (path: string, text: string): Promise<boolean> =>
    ipcRenderer.invoke('note:write', path, text) as Promise<boolean>,
}

contextBridge.exposeInMainWorld('bureau', bureau)
