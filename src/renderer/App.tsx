import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type {
  AppConfig,
  GoogleStatus,
  Heading,
  MailConversation,
  MailInbox,
  MailThread,
  TagCount,
  TodayEvents,
  TodayTask,
  VaultGraph,
  VaultTally,
  Flag,
  VaultNote,
} from '../shared/types'
import type { Command, OverlayItem } from './commands'
import {
  conflictingCommand,
  hotkeyFromEvent,
  hotkeyMatches,
  isUsableHotkey,
  overlayItemsFor,
  hotkeyLabels,
  withHotkeys,
  writeHotkey,
} from './commands'
import type { GoogleActionKind } from './google-account'
import { describeGoogleAccount } from './google-account'
import type { MainView, ViewRequest } from './main-view'
import { nextView } from './main-view'
import { EMPTY_TRAIL, canStep, currentPath, stepTo, visit } from './history'
import { Mail } from './Mail'
import { Today } from './Today'
import type { EditorView } from '@codemirror/view'
import { Editor, jumpToLine } from './editor/Editor'
import { insertAttachment } from './editor/attach'
import { draftIn, vaultRelativeHref } from '../shared/types'
import type { SettingsPatch, Theme } from '../shared/types'
import type { AppPaths } from '../shared/types'
import { Settings } from './Settings'
import { settingsGroups } from './settings-rows'
import type { FormatAction } from './editor/format'
import { applyFormat } from './editor/format'
import type { WikiLinkContext } from './editor/wikilink'
import type { SearchResult } from '../shared/types'
import { FirstRun } from './FirstRun'
import { Graph } from './Graph'
import { SearchResults } from './SearchResults'
import { TagList } from './TagList'
import { UnwrittenList } from './UnwrittenList'
import type { SidebarMode } from './Sidebar'
import { Sidebar } from './Sidebar'
import { NoteList } from './NoteList'
import { noteTree, resolveParents, wouldLoop } from './note-tree'
import type { SaveState } from './TopBar'
import { TopBar } from './TopBar'
import { Backlinks } from './panels/Backlinks'
import { Colophon } from './Colophon'
import { Noticed } from './panels/Noticed'
import { Outline } from './panels/Outline'
import { Overlay } from './overlays/Overlay'

type OpenOverlay = 'palette' | 'switcher' | 'search' | null

const SEARCH_DEBOUNCE_MS = 120

function fileStem(relativePath: string): string {
  const name = relativePath.slice(relativePath.lastIndexOf('/') + 1)
  return name.toLowerCase().endsWith('.md') ? name.slice(0, -3) : name
}

const SAVE_DEBOUNCE_MS = 500

const NO_RESULTS: readonly SearchResult[] = []

const EMPTY_HOTKEYS: Readonly<Record<string, string>> = {}

const OVERLAY_TEXT: Record<
  'palette' | 'switcher' | 'search',
  { placeholder: string; empty: string }
> = {
  palette: { placeholder: 'Type a command…', empty: 'No such command.' },
  switcher: { placeholder: 'Open a note…', empty: 'No note matches.' },
  search: { placeholder: 'Search every note…', empty: 'Nothing matches.' },
}

export function App(): ReactElement {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [suggested, setSuggested] = useState<string | null>(null)
  const [notes, setNotes] = useState<readonly VaultNote[]>([])
  const [linkTargets, setLinkTargets] = useState<Readonly<Record<string, string>>>({})
  const [parents, setParents] = useState<Readonly<Record<string, string>>>({})
  const [selected, setSelected] = useState<VaultNote | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('clean')
  const [reloadToken, setReloadToken] = useState(0)
  const [overlay, setOverlay] = useState<OpenOverlay>(null)
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [renameFailed, setRenameFailed] = useState(false)
  const [backlinks, setBacklinks] = useState<readonly VaultNote[]>([])
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>('notes')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<readonly SearchResult[]>([])
  const [startLine, setStartLine] = useState<number | undefined>(undefined)
  const [editedAt, setEditedAt] = useState<number | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [tags, setTags] = useState<readonly TagCount[]>([])
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [tagged, setTagged] = useState<readonly VaultNote[]>([])
  const [unwritten, setUnwritten] = useState<readonly string[]>([])
  const [mainView, setMainView] = useState<MainView>('editor')
  const [trail, setTrail] = useState(EMPTY_TRAIL)
  const [tally, setTally] = useState<VaultTally | null>(null)

  const [noticed, setNoticed] = useState<readonly Flag[]>([])
  const [outline, setOutline] = useState<readonly Heading[]>([])
  const [savedToken, setSavedToken] = useState(0)
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus>({ state: 'disconnected' })
  const [connecting, setConnecting] = useState(false)
  const [today, setToday] = useState<TodayEvents | null>(null)
  const [todayTasks, setTodayTasks] = useState<readonly TodayTask[]>([])
  const [eventNotes, setEventNotes] = useState<Readonly<Record<string, string>>>({})
  const [todayLoading, setTodayLoading] = useState(false)
  const [todayAt, setTodayAt] = useState(() => new Date())
  const [mail, setMail] = useState<MailInbox | null>(null)
  const [mailLoading, setMailLoading] = useState(false)
  const [mailAt, setMailAt] = useState(() => new Date())
  const [readingThread, setReadingThread] = useState<MailThread | null>(null)
  const [conversation, setConversation] = useState<MailConversation | null>(null)
  const [threadLoading, setThreadLoading] = useState(false)
  const [threadNotes, setThreadNotes] = useState<Readonly<Record<string, string>>>({})
  const [hasDraft, setHasDraft] = useState(false)
  const [paths, setPaths] = useState<AppPaths | null>(null)
  const [recordingKey, setRecordingKey] = useState<string | null>(null)
  const [refusedKey, setRefusedKey] = useState<string | null>(null)
  const [graph, setGraph] = useState<VaultGraph>({ nodes: [], edges: [] })

  const pending = useRef<{ path: string; text: string } | null>(null)
  const timer = useRef<number | null>(null)
  const editorView = useRef<EditorView | null>(null)

  const flush = useCallback(async (): Promise<void> => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    const outstanding = pending.current
    if (outstanding === null) return
    pending.current = null
    const written = await window.bureau.writeNote(outstanding.path, outstanding.text)
    setSaveState(written ? 'clean' : 'failed')
    setHasDraft(draftIn(outstanding.text) !== null)
    if (written) setSavedToken((token) => token + 1)
    if (written) setEditedAt(await window.bureau.noteEditedAt(outstanding.path).catch(() => null))
  }, [])

  const handleChange = useCallback(
    (next: string): void => {
      if (selected === null) return
      pending.current = { path: selected.path, text: next }
      setSaveState('pending')
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        void flush()
      }, SAVE_DEBOUNCE_MS)
    },
    [selected, flush],
  )

  const showNote = useCallback(
    (note: VaultNote, line?: number): void => {
      setMainView((current) => nextView(current, { kind: 'note' }).view)
      if (note.path === selected?.path) return
      setStartLine(line)
      setText(null)
      setSelected(note)
      setTrail((walked) => visit(walked, note.path))
    },
    [selected],
  )

  const selectNote = useCallback(
    (note: VaultNote): void => {
      void flush().then(() => {
        showNote(note)
      })
    },
    [flush, showNote],
  )

  const noteAt = useCallback(
    (path: string): VaultNote | undefined => notes.find((entry) => entry.path === path),
    [notes],
  )

  const stepTrail = useCallback(
    (direction: -1 | 1): void => {
      const stepped = stepTo(trail, direction, (path) => noteAt(path) !== undefined)
      if (stepped === null) return
      const path = currentPath(stepped)
      const note = path === null ? undefined : noteAt(path)
      if (note === undefined) return
      setTrail(stepped)
      void flush().then(() => {
        showNote(note)
      })
    },
    [trail, noteAt, flush, showNote],
  )

  const goBack = useCallback((): void => {
    stepTrail(-1)
  }, [stepTrail])

  const goForward = useCallback((): void => {
    stepTrail(1)
  }, [stepTrail])

  const startRename = useCallback((): void => {
    if (selected === null) return
    setDraftName(fileStem(selected.relativePath))
    setRenameFailed(false)
    setRenaming(true)
  }, [selected])

  const cancelRename = useCallback((): void => {
    setRenaming(false)
    setRenameFailed(false)
  }, [])

  const commitRename = useCallback((): void => {
    if (selected === null) return
    const run = async (): Promise<void> => {
      const renamed = await window.bureau.renameNote(selected.path, draftName)
      if (renamed === null) {
        setRenameFailed(true)
        return
      }
      setSelected(renamed)
      setRenaming(false)
      setRenameFailed(false)
    }
    void run()
  }, [selected, draftName])

  useEffect(() => {
    if (query.trim() === '') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void window.bureau.search(query).then((found) => {
        if (!cancelled) setResults(found)
      })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, notes])

  useEffect(() => {
    if (sidebarMode !== 'tags') return
    let cancelled = false
    void window.bureau.getTags().then((found) => {
      if (!cancelled) setTags(found)
    })
    return () => {
      cancelled = true
    }
  }, [sidebarMode, notes])

  useEffect(() => {
    if (activeTag === null) return
    let cancelled = false
    void window.bureau.getTagged(activeTag).then((found) => {
      if (!cancelled) setTagged(found)
    })
    return () => {
      cancelled = true
    }
  }, [activeTag, notes])

  useEffect(() => {
    if (sidebarMode !== 'unwritten') return
    let cancelled = false
    void window.bureau.getUnwritten().then((found) => {
      if (!cancelled) setUnwritten(found)
    })
    return () => {
      cancelled = true
    }
  }, [sidebarMode, notes])

  useEffect(() => {
    if (mainView !== 'graph') return
    let cancelled = false
    void window.bureau.getGraph().then((found) => {
      if (!cancelled) setGraph(found)
    })
    return () => {
      cancelled = true
    }
  }, [mainView, notes])

  const shownResults = query.trim() === '' ? NO_RESULTS : results

  const openAt = useCallback(
    (path: string, line: number): void => {
      const note = notes.find((entry) => entry.path === path)
      if (note === undefined) return

      if (note.path === selected?.path) {
        const view = editorView.current
        if (view !== null) {
          jumpToLine(view, line)
          return
        }
        setStartLine(line)
        setMainView((current) => nextView(current, { kind: 'note' }).view)
        return
      }

      void flush().then(() => {
        showNote(note, line)
      })
    },
    [notes, selected, flush, showNote],
  )

  const followWikiLink = useCallback(
    (target: string): void => {
      const run = async (): Promise<void> => {
        await flush()

        const existing = linkTargets[target.trim().toLowerCase()]
        const open = existing === undefined ? undefined : notes.find((n) => n.path === existing)
        if (open !== undefined) {
          showNote(open)
          return
        }

        const created = await window.bureau.createNote(target)
        if (created === null) return
        showNote(created)
      }
      void run()
    },
    [flush, linkTargets, notes, showNote],
  )

  const wiki = useMemo<WikiLinkContext>(
    () => ({
      isResolved: (target) => linkTargets[target.trim().toLowerCase()] !== undefined,
      follow: followWikiLink,
      titles: () => notes.map((note) => note.title),
    }),
    [linkTargets, followWikiLink, notes],
  )

  const toggleBacklinks = useCallback((): void => {
    if (config === null) return
    const next = !config.backlinksVisible
    setConfig({ ...config, backlinksVisible: next })
    void window.bureau.setBacklinksVisible(next)
  }, [config])

  const toggleSidebar = useCallback((): void => {
    if (config === null) return
    const next = !config.sidebarVisible
    setConfig({ ...config, sidebarVisible: next })
    void window.bureau.setSidebarVisible(next)
  }, [config])

  const newNote = useCallback((): void => {
    const run = async (): Promise<void> => {
      await flush()
      const created = await window.bureau.createNote()
      if (created === null) return
      showNote(created)
    }
    void run()
  }, [flush, showNote])

  const openToday = useCallback((): void => {
    const run = async (): Promise<void> => {
      await flush()
      const today = await window.bureau.openDailyNote()
      if (today === null) return
      showNote(today)
    }
    void run()
  }, [flush, showNote])

  const loadToday = useCallback((): void => {
    setTodayLoading(true)
    setTodayAt(new Date())
    void window.bureau.getTodayTasks().then(setTodayTasks)
    void window.bureau.getEventNotes().then(setEventNotes)
    void window.bureau
      .getToday()
      .then((result) => {
        setToday(result)
        if (result.state === 'error') void window.bureau.getGoogleStatus().then(setGoogleStatus)
      })
      .finally(() => {
        setTodayLoading(false)
      })
  }, [])

  const closeThread = useCallback((): void => {
    setReadingThread(null)
    setConversation(null)
    setThreadLoading(false)
  }, [])

  const loadMail = useCallback((): void => {
    setMailLoading(true)
    setMailAt(new Date())
    void window.bureau.getThreadNotes().then(setThreadNotes)
    void window.bureau
      .getMail()
      .then((found) => {
        setMail(found)
        if (found.state === 'error') void window.bureau.getGoogleStatus().then(setGoogleStatus)
      })
      .finally(() => {
        setMailLoading(false)
      })
  }, [])

  const loadTally = useCallback((): void => {
    void window.bureau
      .getTally()
      .then(setTally)
      .catch(() => {
        setTally(null)
      })
  }, [])

  const requestView = useCallback(
    (request: ViewRequest): void => {
      const change = nextView(mainView, request)
      if (change.closesThread) closeThread()
      setMainView(change.view)

      switch (change.fetch) {
        case 'today':
          loadToday()
          break
        case 'mail':
          loadMail()
          break
        case 'paths':
          void window.bureau.getPaths().then(setPaths)
          break
        case 'tally':
          loadTally()
          break
        case null:
          break
      }
    },
    [mainView, closeThread, loadToday, loadMail, loadTally],
  )

  const toggleTodayView = useCallback((): void => {
    requestView({ kind: 'toggle', view: 'today' })
  }, [requestView])

  const toggleGraphView = useCallback((): void => {
    requestView({ kind: 'toggle', view: 'graph' })
  }, [requestView])

  const toggleMailView = useCallback((): void => {
    requestView({ kind: 'toggle', view: 'mail' })
  }, [requestView])

  const openSettingsView = useCallback((): void => {
    requestView({ kind: 'toggle', view: 'settings' })
  }, [requestView])

  const openColophon = useCallback((): void => {
    requestView({ kind: 'open', view: 'colophon' })
  }, [requestView])

  const openAttachedNote = useCallback(
    (note: VaultNote | null): void => {
      if (note === null) return
      closeThread()
      showNote(note)
    },
    [closeThread, showNote],
  )

  const openThread = useCallback((thread: MailThread): void => {
    void window.bureau.getThreadNotes().then(setThreadNotes)
    setReadingThread(thread)
    setConversation(null)
    setThreadLoading(true)
    void window.bureau
      .openThread(thread.id)
      .then(setConversation)
      .finally(() => {
        setThreadLoading(false)
      })
  }, [])

  const theme = config?.theme ?? 'dark'
  const hotkeyOverrides = config?.hotkeys ?? EMPTY_HOTKEYS

  const google = useMemo(
    () => describeGoogleAccount(googleStatus, connecting),
    [googleStatus, connecting],
  )

  const onGoogle = useCallback((kind: GoogleActionKind): void => {
    if (kind === 'recheck') {
      void window.bureau.getGoogleStatus().then(setGoogleStatus)
      return
    }
    if (kind === 'disconnect') {
      void window.bureau.disconnectGoogle().then(setGoogleStatus)
      return
    }
    setConnecting(true)
    void window.bureau
      .connectGoogle()
      .then(setGoogleStatus)
      .finally(() => {
        setConnecting(false)
      })
  }, [])

  const deleteNote = useCallback((note: VaultNote): void => {
    void window.bureau.deleteNote(note.path).then((gone) => {
      if (!gone) return
      if (pending.current?.path === note.path) pending.current = null
    })
  }, [])

  const format = useCallback((action: FormatAction): void => {
    const view = editorView.current
    if (view !== null) applyFormat(view, action)
  }, [])

  const storeAttachment = useCallback(
    async (name: string, bytes: Uint8Array): Promise<string | null> =>
      selected === null ? null : window.bureau.storeAttachment(selected.relativePath, name, bytes),
    [selected],
  )

  const openLink = useCallback(
    (url: string): void => {
      if (selected !== null && vaultRelativeHref(selected.relativePath, url) !== null) {
        void window.bureau.openAttachment(selected.relativePath, url)
        return
      }
      window.bureau.openExternal(url)
    },
    [selected],
  )

  const attachFile = useCallback((): void => {
    const view = editorView.current
    if (view === null || selected === null) return
    void window.bureau.chooseAttachment(selected.relativePath).then((markdown) => {
      if (markdown === null) return
      insertAttachment(view, markdown, view.state.selection.main.from)
      view.focus()
    })
  }, [selected])

  const copyDraft = useCallback((): boolean => {
    const view = editorView.current
    if (view === null) return false
    const draft = draftIn(view.state.doc.toString())
    if (draft === null || draft === '') return false
    window.bureau.copyToClipboard(draft)
    return true
  }, [])

  const shippedCommands = useMemo<readonly Command[]>(
    () => [
      { id: 'note.new', label: 'New note', hotkey: { key: 'n', ctrl: true }, run: newNote },
      {
        id: 'note.back',
        label: 'Back',
        hotkey: { key: 'arrowleft', alt: true },
        run: goBack,
      },
      {
        id: 'note.forward',
        label: 'Forward',
        hotkey: { key: 'arrowright', alt: true },
        run: goForward,
      },
      {
        id: 'note.daily',
        label: "Today's note",
        hotkey: { key: 'd', ctrl: true },
        run: openToday,
      },
      {
        id: 'today.open',
        label: 'Today — what is on',
        hotkey: { key: 't', ctrl: true },
        run: toggleTodayView,
      },
      {
        id: 'mail.open',
        label: 'Mail — what is waiting on you',
        hotkey: { key: 'm', ctrl: true },
        run: toggleMailView,
      },
      {
        id: 'graph.toggle',
        label: 'Graph of the vault',
        hotkey: { key: 'g', ctrl: true },
        run: toggleGraphView,
      },
      {
        id: 'colophon.open',
        label: 'Kismet',
        hidden: true,
        run: openColophon,
      },
      {
        id: 'search.open',
        label: 'Search notes…',
        hotkey: { key: 'f', ctrl: true, shift: true },
        run: () => {
          setQuery('')
          setOverlay('search')
        },
      },
      {
        id: 'note.open',
        label: 'Open note…',
        hotkey: { key: 'o', ctrl: true },
        run: () => {
          setOverlay('switcher')
        },
      },
      {
        id: 'palette.open',
        label: 'Command palette',
        hotkey: { key: 'p', ctrl: true },
        run: () => {
          setOverlay('palette')
        },
      },
      {
        id: 'backlinks.toggle',
        label: 'Toggle the side panel',
        hotkey: { key: 'b', ctrl: true, shift: true },
        run: toggleBacklinks,
      },
      {
        id: 'sidebar.toggle',
        label: 'Toggle notes sidebar',
        hotkey: { key: '\\', ctrl: true },
        run: toggleSidebar,
      },
      {
        id: 'draft.copy',
        label: 'Copy the draft reply',
        run: () => {
          copyDraft()
        },
      },
      {
        id: 'format.bold',
        label: 'Bold',
        hotkey: { key: 'b', ctrl: true },
        run: () => {
          format('bold')
        },
      },
      {
        id: 'format.italic',
        label: 'Italic',
        hotkey: { key: 'i', ctrl: true },
        run: () => {
          format('italic')
        },
      },
      ...(google.action === null
        ? []
        : [
            {
              id: `google.${google.action.kind}`,
              label: google.action.commandLabel,
              run: () => {
                if (google.action !== null) onGoogle(google.action.kind)
              },
            },
          ]),
      ...(selected === null
        ? []
        : [
            {
              id: 'note.delete',
              label: `Delete "${selected.title}"…`,
              run: () => {
                deleteNote(selected)
              },
            },
          ]),
      {
        id: 'settings.open',
        label: 'Settings',
        hotkey: { key: ',', ctrl: true },
        run: openSettingsView,
      },
      {
        id: 'vault.change',
        label: 'Change vault folder…',
        run: () => {
          void window.bureau.chooseVault().then(setConfig)
        },
      },
    ],
    [
      newNote,
      goBack,
      goForward,
      openToday,
      toggleTodayView,
      toggleGraphView,
      toggleMailView,
      openColophon,
      toggleSidebar,
      toggleBacklinks,
      format,
      copyDraft,
      google,
      onGoogle,
      selected,
      deleteNote,
      openSettingsView,
    ],
  )

  const commands = useMemo(
    // False positive: the rule reads this as a ref accessed during render.
    // oxlint-disable-next-line react/refs
    () => withHotkeys(shippedCommands, hotkeyOverrides),
    [shippedCommands, hotkeyOverrides],
  )

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      const [nextConfig, nextSuggested, nextGoogle] = await Promise.all([
        window.bureau.getConfig(),
        window.bureau.getSuggestedVault(),
        window.bureau.getGoogleStatus(),
      ])
      if (cancelled) return
      setConfig(nextConfig)
      setSuggested(nextSuggested)
      setGoogleStatus(nextGoogle)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const vaultPath = config?.vaultPath ?? null

  useEffect(() => {
    if (vaultPath === null) return
    let cancelled = false
    const load = async (): Promise<void> => {
      const snapshot = await window.bureau.getVault()
      if (cancelled) return
      setNotes(snapshot.notes)
      setLinkTargets(snapshot.linkTargets)
      setParents(snapshot.parents ?? {})
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [vaultPath])

  useEffect(() => {
    if (selected === null) return
    let cancelled = false
    const load = async (): Promise<void> => {
      const contents = await window.bureau.readNote(selected.path)
      if (cancelled) return
      if (contents === null) {
        pending.current = null
        setUnreadable(true)
        setText(null)
        setHasDraft(false)
        return
      }
      setUnreadable(false)
      setText(contents)
      setHasDraft(draftIn(contents) !== null)
    }
    const loadEdited = async (): Promise<void> => {
      const edited = await window.bureau.noteEditedAt(selected.path).catch(() => null)
      if (!cancelled) setEditedAt(edited)
    }
    void load()
    void loadEdited()
    return () => {
      cancelled = true
    }
  }, [selected, reloadToken])

  useEffect(() => {
    return window.bureau.onVaultChanged((change) => {
      setNotes(change.notes)
      setLinkTargets(change.linkTargets)
      setParents(change.parents ?? {})
      if (selected === null) return

      if (change.removed.includes(selected.path)) {
        pending.current = null
        setSelected(null)
        setText(null)
        return
      }

      if (change.touched.includes(selected.path)) {
        pending.current = null
        setSaveState('clean')
        setReloadToken((token) => token + 1)
      }
    })
  }, [selected])

  useEffect(() => {
    if (selected === null) return
    let cancelled = false
    const load = async (): Promise<void> => {
      const found = await window.bureau.getBacklinks(selected.path)
      if (!cancelled) setBacklinks(found)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [selected, notes])

  useEffect(() => {
    if (selected === null) return
    let cancelled = false
    const load = async (): Promise<void> => {
      const found = await window.bureau.getOutline(selected.path)
      if (!cancelled) setOutline(found)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [selected, notes, savedToken])

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const found = await window.bureau.getFlags()
        if (!cancelled) setNoticed(found)
      } catch {
        if (!cancelled) setNoticed([])
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [notes])

  useEffect(() => {
    const leave = (): void => {
      void flush()
    }
    window.addEventListener('blur', leave)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('blur', leave)
      window.removeEventListener('pagehide', leave)
    }
  }, [flush])

  useEffect(() => {
    return window.bureau.onFlushRequested(() => {
      void flush().finally(() => {
        window.bureau.reportFlushed()
      })
    })
  }, [flush])

  useEffect(() => {
    if (vaultPath === null) return

    const onKeyDown = (event: KeyboardEvent): void => {
      if (recordingKey !== null) return
      for (const command of commands) {
        if (command.hotkey === undefined) continue
        if (!hotkeyMatches(event, command.hotkey)) continue
        event.preventDefault()
        event.stopPropagation()
        command.run()
        return
      }
    }

    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [commands, vaultPath, recordingKey])

  useEffect(() => {
    document.documentElement.dataset['theme'] = theme
  }, [theme])

  const saveSettings = useCallback((patch: SettingsPatch): void => {
    void window.bureau.saveSettings(patch).then(setConfig)
  }, [])

  const startRecording = useCallback((commandId: string): void => {
    setRefusedKey(null)
    setRecordingKey(commandId)
  }, [])

  const stopRecording = useCallback((): void => {
    setRecordingKey(null)
    setRefusedKey(null)
  }, [])

  useEffect(() => {
    const listening = recordingKey
    if (listening === null) return

    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()

      if (event.key === 'Escape') {
        stopRecording()
        return
      }

      const wanted = hotkeyFromEvent(event)
      if (wanted === null) return

      if (!isUsableHotkey(wanted)) {
        setRefusedKey('Needs Ctrl or Alt')
        return
      }

      const clash = conflictingCommand(commands, wanted, listening)
      if (clash !== null) {
        setRefusedKey(`Already ${clash.label}`)
        return
      }

      saveSettings({ hotkeys: { ...hotkeyOverrides, [listening]: writeHotkey(wanted) } })
      stopRecording()
    }

    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [recordingKey, commands, hotkeyOverrides, saveSettings, stopRecording])

  const tree = useMemo(() => noteTree(notes, parents, linkTargets), [notes, parents, linkTargets])

  const nesting = useMemo(
    () => resolveParents(notes, parents, linkTargets),
    [notes, parents, linkTargets],
  )

  const nestNote = useCallback(
    (child: VaultNote, parent: VaultNote | null): void => {
      const run = async (): Promise<void> => {
        await flush()
        await window.bureau.setNoteParent(child.path, parent === null ? null : parent.title)
      }
      void run()
    },
    [flush],
  )

  const keyLabels = useMemo(() => hotkeyLabels(commands), [commands])

  const settings = useMemo(
    () =>
      settingsGroups(
        {
          theme,
          google: googleStatus,
          vaultPath: vaultPath ?? '',
          clientId: config?.googleClientId ?? '',
          paths,
          commands,
          changed: Object.keys(hotkeyOverrides),
        },
        {
          onTheme: (next: Theme) => {
            saveSettings({ theme: next })
          },
          onConnect: () => {
            onGoogle('connect')
          },
          onDisconnect: () => {
            onGoogle('disconnect')
          },
          onClientId: (value: string) => {
            saveSettings({ googleClientId: value === '' ? null : value })
            void window.bureau.getGoogleStatus().then(setGoogleStatus)
          },
          onChangeVault: () => {
            void window.bureau.chooseVault().then(setConfig)
          },
          onRebind: startRecording,
          onResetKeys: () => {
            saveSettings({ hotkeys: {} })
          },
        },
      ),
    [
      theme,
      googleStatus,
      vaultPath,
      config,
      paths,
      commands,
      hotkeyOverrides,
      saveSettings,
      onGoogle,
      startRecording,
    ],
  )

  const overlayItems = useMemo<readonly OverlayItem[]>(
    () =>
      // False positive: the rule reads this as a ref accessed during render.
      // oxlint-disable-next-line react/refs
      overlay === null ? [] : overlayItemsFor(overlay, { commands, notes, results: shownResults }),
    [overlay, commands, notes, shownResults],
  )

  const pickFromOverlay = useCallback(
    (id: string): void => {
      const wasPalette = overlay === 'palette'
      const wasSearch = overlay === 'search'
      setOverlay(null)
      if (wasPalette) {
        commands.find((command) => command.id === id)?.run()
        return
      }
      if (wasSearch) {
        const hit = shownResults.find((result) => result.path === id)
        openAt(id, hit?.hits[0]?.line ?? 1)
        return
      }

      const note = notes.find((entry) => entry.path === id)
      if (note !== undefined) selectNote(note)
    },
    [overlay, commands, notes, selectNote, shownResults, openAt],
  )

  if (config === null) {
    return (
      <main className="shell">
        <p className="status">Reading settings…</p>
      </main>
    )
  }

  if (config.vaultPath === null) {
    return (
      <FirstRun
        suggested={suggested}
        onAccept={() => {
          void window.bureau.acceptSuggestedVault().then(setConfig)
        }}
        onChoose={() => {
          void window.bureau.chooseVault().then(setConfig)
        }}
      />
    )
  }

  const sidebarVisible = config.sidebarVisible

  const mainArea = (): ReactElement => {
    if (mainView === 'colophon') {
      return (
        <Colophon
          tally={tally}
          onClose={() => {
            requestView({ kind: 'open', view: 'editor' })
          }}
        />
      )
    }

    if (mainView === 'settings') {
      return (
        <Settings
          groups={settings}
          recording={recordingKey}
          onRecord={startRecording}
          onCancelRecording={stopRecording}
          refused={refusedKey}
        />
      )
    }

    if (mainView === 'mail') {
      return (
        <Mail
          status={googleStatus}
          inbox={mail}
          loading={mailLoading}
          now={mailAt}
          reading={readingThread}
          conversation={conversation}
          threadLoading={threadLoading}
          onRefresh={loadMail}
          onConnect={() => {
            onGoogle('connect')
          }}
          threadNotes={threadNotes}
          onOpenThread={openThread}
          onCloseThread={closeThread}
          onOpenThreadNote={(thread) => {
            void window.bureau.openThreadNote(thread).then(openAttachedNote)
          }}
          onDraftReply={(thread, quote) => {
            void window.bureau.openThreadDraft(thread, quote).then(openAttachedNote)
          }}
          onOpenLink={(url) => {
            window.bureau.openExternal(url)
          }}
        />
      )
    }

    if (mainView === 'today') {
      return (
        <Today
          status={googleStatus}
          today={today}
          tasks={todayTasks}
          eventNotes={eventNotes}
          loading={todayLoading}
          now={todayAt}
          onRefresh={loadToday}
          onConnect={() => {
            onGoogle('connect')
          }}
          onOpenLink={(url) => {
            window.bureau.openExternal(url)
          }}
          onOpenTask={(path, line) => {
            openAt(path, line)
          }}
          onOpenEventNote={(event) => {
            void window.bureau.openEventNote(event).then((note) => {
              if (note !== null) showNote(note)
            })
          }}
        />
      )
    }

    if (mainView === 'graph') {
      return (
        <Graph
          graph={graph}
          selected={selected?.path ?? null}
          onOpen={(path) => {
            const note = notes.find((entry) => entry.path === path)
            if (note !== undefined) selectNote(note)
          }}
        />
      )
    }

    if (selected === null) {
      return (
        <p className="status">
          {notes.length === 0
            ? 'This vault is empty. Nothing has been written here yet.'
            : 'Select a note.'}
        </p>
      )
    }

    if (unreadable) {
      return (
        <p className="status status--failed">
          This note could not be read. It may be open in another program, or on a drive that has
          gone away.
          <br />
          Nothing has been changed, and nothing will be written to it.
          <button
            type="button"
            className="button"
            onClick={() => {
              setUnreadable(false)
              setReloadToken((token) => token + 1)
            }}
          >
            Try again
          </button>
        </p>
      )
    }

    if (text === null) {
      return <p className="status">Opening…</p>
    }

    return (
      <Editor
        key={`${selected.path}:${String(reloadToken)}:${String(startLine ?? 0)}`}
        initialText={text}
        onChange={handleChange}
        onOpenLink={openLink}
        onAttach={storeAttachment}
        noteRelativePath={selected.relativePath}
        viewRef={editorView}
        wiki={wiki}
        startLine={startLine}
        editedAt={editedAt}
      />
    )
  }

  return (
    <div className="app">
      <div className="body">
        {sidebarVisible && (
          <Sidebar
            mode={sidebarMode}
            onMode={setSidebarMode}
            onNewNote={newNote}
            onDailyNote={openToday}
            onSettings={openSettingsView}
            keys={keyLabels}
          >
            {sidebarMode === 'search' && (
              <>
                <input
                  className="sidebar__search"
                  type="search"
                  value={query}
                  placeholder="Search every note…"
                  spellCheck={false}
                  aria-label="Search notes"
                  onChange={(event) => {
                    setQuery(event.target.value)
                  }}
                />
                <SearchResults query={query} results={shownResults} onOpen={openAt} />
              </>
            )}

            {sidebarMode === 'tags' &&
              (activeTag === null ? (
                <TagList tags={tags} onPick={setActiveTag} />
              ) : (
                <>
                  <button
                    type="button"
                    className="button button--quiet"
                    onClick={() => {
                      setActiveTag(null)
                    }}
                  >
                    ← all tags
                  </button>
                  <p className="sidebar__heading">#{activeTag}</p>
                  <NoteList
                    rows={tagged.map((note) => ({ note, depth: 0, hasChildren: false }))}
                    selected={selected}
                    onSelect={selectNote}
                    onDelete={deleteNote}
                    emptyMessage="Nothing carries this tag any more."
                  />
                </>
              ))}

            {sidebarMode === 'unwritten' && (
              <UnwrittenList targets={unwritten} onWrite={followWikiLink} />
            )}

            {sidebarMode === 'notes' && (
              <NoteList
                rows={tree}
                selected={selected}
                onSelect={selectNote}
                onDelete={deleteNote}
                onNest={nestNote}
                canNest={(childPath, parentPath) => !wouldLoop(childPath, parentPath, nesting)}
              />
            )}
          </Sidebar>
        )}

        <div className="content">
          <TopBar
            note={selected}
            sidebarVisible={sidebarVisible}
            onToggleSidebar={toggleSidebar}
            views={{
              today: mainView === 'today',
              mail: mainView === 'mail',
              graph: mainView === 'graph',
              onToday: toggleTodayView,
              onMail: toggleMailView,
              onGraph: toggleGraphView,
            }}
            trail={{
              canBack: canStep(trail, -1, (path) => noteAt(path) !== undefined),
              canForward: canStep(trail, 1, (path) => noteAt(path) !== undefined),
              onBack: goBack,
              onForward: goForward,
            }}
            saveState={saveState}
            draft={{ present: hasDraft, onCopy: copyDraft }}
            keys={keyLabels}
            onFormat={format}
            onAttach={attachFile}
            rename={{
              active: renaming,
              draft: draftName,
              failed: renameFailed,
              onStart: startRename,
              onChange: (value) => {
                setDraftName(value)
                setRenameFailed(false)
              },
              onCommit: commitRename,
              onCancel: cancelRename,
            }}
          />

          <div className="content__row">
            <section className="main">{mainArea()}</section>

            {/*
              One column, three things in it. The panel is drawn when it has
              something to say: flags are about the vault and stand alone, the
              outline and the backlinks need a note to be about.
            */}
            {config.backlinksVisible && (noticed.length > 0 || selected !== null) && (
              <aside
                className="panel"
                aria-label="Worth noticing, this note's headings, and what links here"
              >
                <Noticed flags={noticed} onOpen={openAt} />
                {selected !== null && (
                  <Outline
                    headings={outline}
                    onJump={(line) => {
                      openAt(selected.path, line)
                    }}
                  />
                )}
                {selected !== null && <Backlinks notes={backlinks} onSelect={selectNote} />}
              </aside>
            )}
          </div>
        </div>
      </div>

      {overlay !== null && (
        <Overlay
          placeholder={OVERLAY_TEXT[overlay].placeholder}
          emptyMessage={OVERLAY_TEXT[overlay].empty}
          items={overlayItems}
          onPick={pickFromOverlay}
          onClose={() => {
            setOverlay(null)
          }}
          onQuery={overlay === 'search' ? setQuery : undefined}
        />
      )}
    </div>
  )
}
