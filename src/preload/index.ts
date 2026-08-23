import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  AppConfig,
  AppPaths,
  BureauApi,
  CalendarEvent,
  GoogleStatus,
  MailConversation,
  MailInbox,
  MailThread,
  TodayEvents,
  TodayTask,
  SearchResult,
  SettingsPatch,
  TagCount,
  VaultChange,
  VaultGraph,
  VaultNote,
  VaultSnapshot,
  VaultTally,
  Flag,
} from '../shared/types'

/**
 * The bridge. Deliberately boring, and the only way the window can ask the
 * main process for anything.
 *
 * The casts are the seam: ipcRenderer cannot know what crosses it, so the
 * contract is asserted here once and enforced by BureauApi everywhere else.
 */
const bureau: BureauApi = {
  getConfig: (): Promise<AppConfig> => ipcRenderer.invoke('config:get') as Promise<AppConfig>,

  getSuggestedVault: (): Promise<string> =>
    ipcRenderer.invoke('vault:suggested') as Promise<string>,

  acceptSuggestedVault: (): Promise<AppConfig> =>
    ipcRenderer.invoke('vault:accept-suggested') as Promise<AppConfig>,

  chooseVault: (): Promise<AppConfig> => ipcRenderer.invoke('vault:choose') as Promise<AppConfig>,

  getVault: (): Promise<VaultSnapshot> =>
    ipcRenderer.invoke('vault:snapshot') as Promise<VaultSnapshot>,

  saveSettings: (patch: SettingsPatch): Promise<AppConfig> =>
    ipcRenderer.invoke('config:save-settings', patch) as Promise<AppConfig>,

  getPaths: (): Promise<AppPaths> => ipcRenderer.invoke('app:paths') as Promise<AppPaths>,

  setSidebarVisible: (visible: boolean): Promise<void> =>
    ipcRenderer.invoke('config:set-sidebar', visible) as Promise<void>,

  setBacklinksVisible: (visible: boolean): Promise<void> =>
    ipcRenderer.invoke('config:set-backlinks', visible) as Promise<void>,

  getBacklinks: (path: string): Promise<readonly VaultNote[]> =>
    ipcRenderer.invoke('note:backlinks', path) as Promise<readonly VaultNote[]>,

  search: (query: string): Promise<readonly SearchResult[]> =>
    ipcRenderer.invoke('vault:search', query) as Promise<readonly SearchResult[]>,

  getTags: (): Promise<readonly TagCount[]> =>
    ipcRenderer.invoke('vault:tags') as Promise<readonly TagCount[]>,

  getTagged: (tag: string): Promise<readonly VaultNote[]> =>
    ipcRenderer.invoke('vault:tagged', tag) as Promise<readonly VaultNote[]>,

  getUnwritten: (): Promise<readonly string[]> =>
    ipcRenderer.invoke('vault:unwritten') as Promise<readonly string[]>,

  getGraph: (): Promise<VaultGraph> => ipcRenderer.invoke('vault:graph') as Promise<VaultGraph>,

  getTally: (): Promise<VaultTally> => ipcRenderer.invoke('vault:tally') as Promise<VaultTally>,

  getFlags: (): Promise<readonly Flag[]> =>
    ipcRenderer.invoke('vault:flags') as Promise<readonly Flag[]>,

  readNote: (path: string): Promise<string | null> =>
    ipcRenderer.invoke('note:read', path) as Promise<string | null>,

  noteEditedAt: (path: string): Promise<number | null> =>
    ipcRenderer.invoke('note:edited-at', path) as Promise<number | null>,

  writeNote: (path: string, text: string): Promise<boolean> =>
    ipcRenderer.invoke('note:write', path, text) as Promise<boolean>,

  createNote: (title?: string): Promise<VaultNote | null> =>
    ipcRenderer.invoke('note:create', title) as Promise<VaultNote | null>,

  storeAttachment: (
    noteRelativePath: string,
    offeredName: string,
    bytes: Uint8Array,
  ): Promise<string | null> =>
    ipcRenderer.invoke('attachment:store', noteRelativePath, offeredName, bytes) as Promise<
      string | null
    >,

  chooseAttachment: (noteRelativePath: string): Promise<string | null> =>
    ipcRenderer.invoke('attachment:choose', noteRelativePath) as Promise<string | null>,

  openAttachment: (noteRelativePath: string, href: string): Promise<boolean> =>
    ipcRenderer.invoke('attachment:open', noteRelativePath, href) as Promise<boolean>,

  deleteNote: (path: string): Promise<boolean> =>
    ipcRenderer.invoke('note:delete', path) as Promise<boolean>,

  renameNote: (path: string, title: string): Promise<VaultNote | null> =>
    ipcRenderer.invoke('note:rename', path, title) as Promise<VaultNote | null>,

  setNoteParent: (childPath: string, parentTitle: string | null): Promise<boolean> =>
    ipcRenderer.invoke('note:set-parent', childPath, parentTitle) as Promise<boolean>,

  openDailyNote: (): Promise<VaultNote | null> =>
    ipcRenderer.invoke('note:daily') as Promise<VaultNote | null>,

  getGoogleStatus: (): Promise<GoogleStatus> =>
    ipcRenderer.invoke('google:status') as Promise<GoogleStatus>,

  connectGoogle: (): Promise<GoogleStatus> =>
    ipcRenderer.invoke('google:connect') as Promise<GoogleStatus>,

  disconnectGoogle: (): Promise<GoogleStatus> =>
    ipcRenderer.invoke('google:disconnect') as Promise<GoogleStatus>,

  getToday: (): Promise<TodayEvents> =>
    ipcRenderer.invoke('calendar:today') as Promise<TodayEvents>,

  getMail: (): Promise<MailInbox> => ipcRenderer.invoke('mail:waiting') as Promise<MailInbox>,

  openThread: (threadId: string): Promise<MailConversation> =>
    ipcRenderer.invoke('mail:thread', threadId) as Promise<MailConversation>,

  getThreadNotes: (): Promise<Readonly<Record<string, string>>> =>
    ipcRenderer.invoke('vault:thread-notes') as Promise<Readonly<Record<string, string>>>,

  openThreadNote: (thread: MailThread): Promise<VaultNote | null> =>
    ipcRenderer.invoke('note:for-thread', thread) as Promise<VaultNote | null>,

  openThreadDraft: (thread: MailThread, quote: string): Promise<VaultNote | null> =>
    ipcRenderer.invoke('note:for-thread-draft', thread, quote) as Promise<VaultNote | null>,

  copyToClipboard: (text: string): void => {
    ipcRenderer.send('clipboard:write', text)
  },

  getTodayTasks: (): Promise<readonly TodayTask[]> =>
    ipcRenderer.invoke('vault:today-tasks') as Promise<readonly TodayTask[]>,

  getEventNotes: (): Promise<Readonly<Record<string, string>>> =>
    ipcRenderer.invoke('vault:event-notes') as Promise<Readonly<Record<string, string>>>,

  openEventNote: (event: CalendarEvent): Promise<VaultNote | null> =>
    ipcRenderer.invoke('note:for-event', event) as Promise<VaultNote | null>,

  openExternal: (url: string): void => {
    ipcRenderer.send('link:open', url)
  },

  onVaultChanged: (listener: (change: VaultChange) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, change: unknown): void => {
      listener(change as VaultChange)
    }
    ipcRenderer.on('vault:changed', handler)
    return () => {
      ipcRenderer.removeListener('vault:changed', handler)
    }
  },

  onFlushRequested: (listener: () => void): (() => void) => {
    const handler = (): void => {
      listener()
    }
    ipcRenderer.on('notes:flush', handler)
    return () => {
      ipcRenderer.removeListener('notes:flush', handler)
    }
  },

  reportFlushed: (): void => {
    ipcRenderer.send('notes:flushed')
  },
}

contextBridge.exposeInMainWorld('bureau', bureau)
