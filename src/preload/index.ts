import { contextBridge, ipcRenderer } from 'electron'
import type { AppConfig, BureauApi } from '../shared/types'

/**
 * The bridge. Deliberately boring, and the only way the window can ask the
 * main process for anything.
 *
 * The cast is the seam: ipcRenderer.invoke cannot know what comes back, so the
 * contract is asserted here once and enforced by BureauApi everywhere else.
 */
const bureau: BureauApi = {
  getConfig: (): Promise<AppConfig> => ipcRenderer.invoke('config:get') as Promise<AppConfig>,
}

contextBridge.exposeInMainWorld('bureau', bureau)
