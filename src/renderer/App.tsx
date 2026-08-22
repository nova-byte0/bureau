import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type {
  AppConfig,
  GoogleStatus,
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
import { Mail } from './Mail'
import { Today } from './Today'
import type { EditorView } from '@codemirror/view'
import { Editor, jumpToLine } from './editor/Editor'
import { draftIn } from '../shared/types'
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
import { Overlay } from './overlays/Overlay'

type OpenOverlay = 'palette' | 'switcher' | 'search' | null

/**
 * What the main area is showing: the note, or one of the screens that take its
 * place.
 *
 * One value rather than one boolean each. They were always meant to be
 * exclusive and nothing enforced it — every function that opened a screen
 * cleared the other four by hand, which is four chances to forget now and a
 * fifth every time a screen is added. It had already been forgotten once, in
 * the place hardest to notice: opening a note from the sidebar set the note
 * and left the screen standing in front of it, so clicking a note did nothing
 * you could see.
 *
 * `editor` is the ground state rather than "none of the others", because the
 * note is what this app is for and the screens are what temporarily cover it.
 */
type MainView = 'editor' | 'today' | 'mail' | 'graph' | 'settings' | 'colophon'

/** Long enough that typing does not fire a search per keystroke. */
const SEARCH_DEBOUNCE_MS = 120

/** The filename without folder or extension — what a rename actually edits. */
function fileStem(relativePath: string): string {
  const name = relativePath.slice(relativePath.lastIndexOf('/') + 1)
  return name.toLowerCase().endsWith('.md') ? name.slice(0, -3) : name
}

const SAVE_DEBOUNCE_MS = 500

/** Stable, so an empty query does not hand the overlay a new array each render. */
const NO_RESULTS: readonly SearchResult[] = []

/** Stable, for the same reason: no config yet must not mean a new object each render. */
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
  // Where every `[[name]]` points, decided by main, which owns the index.
  const [linkTargets, setLinkTargets] = useState<Readonly<Record<string, string>>>({})
  // What each note says it is nested under, as a name. Resolved to paths in
  // the window, through the same map a [[link]] uses.
  const [parents, setParents] = useState<Readonly<Record<string, string>>>({})
  const [selected, setSelected] = useState<VaultNote | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('clean')
  // Bumped when the open note changed on disk, to force a fresh read and a
  // fresh editor rather than leaving a buffer that disagrees with the file.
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
  // When the open note was last written. Null until asked, and asked again
  // after every save, because saving is what changes it.
  const [editedAt, setEditedAt] = useState<number | null>(null)
  // A note that could not be read at all, as opposed to one that is empty.
  const [unreadable, setUnreadable] = useState(false)
  const [tags, setTags] = useState<readonly TagCount[]>([])
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [tagged, setTagged] = useState<readonly VaultNote[]>([])
  const [unwritten, setUnwritten] = useState<readonly string[]>([])
  // Which of the six things the main area is showing. See MainView.
  const [mainView, setMainView] = useState<MainView>('editor')
  // The colophon's figures. Null until it has been asked for, and null still
  // if main is too old a build to answer.
  const [tally, setTally] = useState<VaultTally | null>(null)

  // What the app noticed about the vault, for the panel beside the editor.
  // Vault-wide rather than about the open note, which is why it does not
  // wait for one to be selected.
  const [noticed, setNoticed] = useState<readonly Flag[]>([])
  // Whether a calendar can be read, and whose. Asked for once on startup and
  // then only after something we did could have changed it.
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus>({ state: 'disconnected' })
  const [connecting, setConnecting] = useState(false)
  const [today, setToday] = useState<TodayEvents | null>(null)
  const [todayTasks, setTodayTasks] = useState<readonly TodayTask[]>([])
  // Which events already have a note, read out of frontmatter by main.
  const [eventNotes, setEventNotes] = useState<Readonly<Record<string, string>>>({})
  const [todayLoading, setTodayLoading] = useState(false)
  // When the day was last looked at. What is past and what is next is worked
  // out from this rather than from the clock, so the screen and the answer
  // always agree — and pressing Refresh is what moves it on.
  const [todayAt, setTodayAt] = useState(() => new Date())
  const [mail, setMail] = useState<MailInbox | null>(null)
  const [mailLoading, setMailLoading] = useState(false)
  const [mailAt, setMailAt] = useState(() => new Date())
  // The row you clicked, held separately from what came back: the header can
  // then say which thread is opening while the messages are still on the way.
  const [readingThread, setReadingThread] = useState<MailThread | null>(null)
  const [conversation, setConversation] = useState<MailConversation | null>(null)
  const [threadLoading, setThreadLoading] = useState(false)
  // Which threads already have a note, read out of frontmatter by main.
  const [threadNotes, setThreadNotes] = useState<Readonly<Record<string, string>>>({})
  // Whether the open note has a draft reply in it, and so whether there is
  // anything for the copy button to copy. Answered from the text when a note
  // opens and again on every save, rather than on every keystroke.
  const [hasDraft, setHasDraft] = useState(false)
  // Where the app keeps its files, for the About group on the settings screen.
  // Asked for once, when that screen is first opened.
  const [paths, setPaths] = useState<AppPaths | null>(null)
  // The command whose next key press is being listened for, and why the last
  // one was not taken.
  const [recordingKey, setRecordingKey] = useState<string | null>(null)
  const [refusedKey, setRefusedKey] = useState<string | null>(null)
  const [graph, setGraph] = useState<VaultGraph>({ nodes: [], edges: [] })

  // What has been typed but not yet written, and the timer that will write it.
  const pending = useRef<{ path: string; text: string } | null>(null)
  const timer = useRef<number | null>(null)
  const editorView = useRef<EditorView | null>(null)

  /** Write anything outstanding now, rather than when the timer says so. */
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
    // Half a second behind the keystroke that wrote `## Reply`, which is soon
    // enough for a button and far cheaper than asking on every one of them.
    setHasDraft(draftIn(outstanding.text) !== null)
    // Saving is what moves the modified time, so it is the moment to ask for
    // it again rather than leaving the line under the title saying yesterday.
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

  /**
   * Put a note in front of you, whatever was there before.
   *
   * Every route into a note ends here: the sidebar, a link, a search result,
   * the New note button, a meeting, a mail thread. Before there was one place,
   * each of those had to remember to close whichever screen happened to be
   * open, and the sidebar was the one that forgot.
   *
   * A note that is already open is not re-read. Clearing the text and setting
   * the same note back would leave the screen on "Opening…" for ever: the
   * effect that fetches a note watches `selected`, and nothing has changed for
   * it to notice. So all that happens is that you are looking at it again.
   */
  const showNote = useCallback(
    (note: VaultNote, line?: number): void => {
      setMainView('editor')
      if (note.path === selected?.path) return
      // The line is part of opening a note, not a setting that outlives it: a
      // search hit passes one and everything else passes none, which clears the
      // last one. Left to persist, it lands you inside the next note you click.
      setStartLine(line)
      setText(null)
      setSelected(note)
    },
    [selected],
  )

  /** Opening a different note writes the current one first, or edits are lost. */
  const selectNote = useCallback(
    (note: VaultNote): void => {
      void flush().then(() => {
        showNote(note)
      })
    },
    [flush, showNote],
  )

  const startRename = useCallback((): void => {
    if (selected === null) return
    // Seeded with the filename, not the shown title: renaming changes the file,
    // and a note whose title comes from a heading would otherwise show one
    // thing and rename another.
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
        // Name taken, or nothing usable typed. Stay open so it can be fixed.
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
    // Nothing to ask for. Clearing is derived below rather than set here,
    // because an effect that sets state on render is a second render for free.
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
    // notes is a dependency because editing a note changes what it says, and a
    // result list that does not notice is a list of things that used to match.
  }, [query, notes])

  // Both lists are read back out of the notes, so they are asked for again
  // whenever the notes change rather than kept in step by hand.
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

  // The last answer is kept in state, but an emptied box shows nothing rather
  // than the results of the query you just deleted.
  const shownResults = query.trim() === '' ? NO_RESULTS : results

  /** Open a note at a line, which is what a search result is for. */
  const openAt = useCallback(
    (path: string, line: number): void => {
      const note = notes.find((entry) => entry.path === path)
      if (note === undefined) return

      if (note.path === selected?.path) {
        const view = editorView.current
        if (view !== null) {
          // Already open and on screen: move the cursor rather than rebuilding
          // the editor, which would throw away the undo history to go nowhere.
          jumpToLine(view, line)
          return
        }
        // Open, but a screen is standing in front of it, so there is no editor
        // to move. It gets built at the line instead when it comes back.
        setStartLine(line)
        setMainView('editor')
        return
      }

      void flush().then(() => {
        showNote(note, line)
      })
    },
    [notes, selected, flush, showNote],
  )

  /**
   * Follow a `[[link]]`: open the note it means, or write it.
   *
   * An unresolved link is not a broken one. Clicking it is how a note you had
   * only referred to starts existing, which is the same "no decision at capture
   * time" as the New note button — you already said what it is called.
   */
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

  /**
   * Capture is one keystroke and no decision: no name is asked for and no
   * folder is chosen. The note titles itself once you write a heading in it.
   */
  const newNote = useCallback((): void => {
    const run = async (): Promise<void> => {
      await flush()
      const created = await window.bureau.createNote()
      if (created === null) return
      showNote(created)
    }
    void run()
  }, [flush, showNote])

  /** Today's note, whether or not it exists yet. The default home for anything. */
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
    // Your own tasks come from the index and cannot fail, so they are fetched
    // beside the events rather than after them: Google being down must not
    // take your own notes off the screen.
    void window.bureau.getTodayTasks().then(setTodayTasks)
    void window.bureau.getEventNotes().then(setEventNotes)
    void window.bureau
      .getToday()
      .then((result) => {
        setToday(result)
        // A fetch can be what discovers that the connection died — a refresh
        // token only lasts seven days in Testing — so the sidebar is asked
        // again rather than left claiming an account that no longer works.
        if (result.state === 'error') void window.bureau.getGoogleStatus().then(setGoogleStatus)
      })
      .finally(() => {
        setTodayLoading(false)
      })
  }, [])

  /**
   * Stop reading a thread, and forget it.
   *
   * Nothing is cached anywhere, so closing one really does drop it: coming
   * back asks Google again and gets the thread as it is now rather than as it
   * was when you last looked at it.
   */
  const closeThread = useCallback((): void => {
    setReadingThread(null)
    setConversation(null)
    setThreadLoading(false)
  }, [])

  /**
   * Open a screen, or put the note back if that screen is the one already up.
   *
   * Where five functions used to clear four flags each, there is one value to
   * set — so the only thing a screen has to say for itself is which one it is
   * and what it needs fetching. Closing the thread is unconditional: leaving
   * one open behind a screen you have left means coming back to a message
   * instead of to the list you were triaging.
   */
  const toggleTodayView = useCallback((): void => {
    closeThread()
    if (mainView === 'today') {
      setMainView('editor')
      return
    }
    setMainView('today')
    // The fetch hangs off the click rather than off an effect watching the
    // view: an effect would fire a render to start a render, and would refetch
    // on anything else that changed while the screen was open.
    loadToday()
  }, [mainView, loadToday, closeThread])

  const toggleGraphView = useCallback((): void => {
    closeThread()
    // The one screen with nothing to fetch on the way in. Its own effect
    // rebuilds the layout whenever the vault changes underneath it.
    setMainView(mainView === 'graph' ? 'editor' : 'graph')
  }, [mainView, closeThread])

  const loadMail = useCallback((): void => {
    setMailLoading(true)
    setMailAt(new Date())
    // From the index, so this works with no network: which threads you have
    // already written about is a fact about your own notes.
    void window.bureau.getThreadNotes().then(setThreadNotes)
    void window.bureau
      .getMail()
      .then((found) => {
        setMail(found)
        // A fetch is how a dead connection is discovered, so the sidebar is
        // asked again rather than left naming an account that cannot read.
        if (found.state === 'error') void window.bureau.getGoogleStatus().then(setGoogleStatus)
      })
      .finally(() => {
        setMailLoading(false)
      })
  }, [])

  /**
   * Leave the mail view for the note, the way a meeting already does: you
   * asked to write about something, so the writing goes in front of you.
   */
  const openAttachedNote = useCallback(
    (note: VaultNote | null): void => {
      if (note === null) return
      closeThread()
      showNote(note)
    },
    [closeThread, showNote],
  )

  const openThread = useCallback((thread: MailThread): void => {
    // Asked again on the way in, so a note written a minute ago in another
    // view is one this thread already knows about.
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

  const toggleMailView = useCallback((): void => {
    closeThread()
    if (mainView === 'mail') {
      setMainView('editor')
      return
    }
    setMainView('mail')
    loadMail()
  }, [mainView, loadMail, closeThread])

  const theme = config?.theme ?? 'dark'
  const hotkeyOverrides = config?.hotkeys ?? EMPTY_HOTKEYS

  /**
   * Settings takes the main area, so opening it closes whatever had it. The
   * paths are asked for on the way in rather than on startup: nothing else
   * needs them, and a screen nobody has opened should cost nothing.
   */
  const openSettingsView = useCallback((): void => {
    closeThread()
    if (mainView === 'settings') {
      setMainView('editor')
      return
    }
    setMainView('settings')
    void window.bureau.getPaths().then(setPaths)
  }, [mainView, closeThread])

  /**
   * Open the drawer.
   *
   * The tally is fetched from the click rather than from an effect watching a
   * flag, the same as Today and Mail — oxlint refuses setState called
   * synchronously inside an effect, and the reason is sound.
   *
   * The catch is not defensive habit. This channel is newer than the app, so a
   * hot-reloaded window can be a build ahead of the main process answering it,
   * and an unknown channel rejects. Landing on null shows the colophon without
   * its figures, which is the right amount of broken.
   */
  const openColophon = useCallback((): void => {
    closeThread()
    // Opened rather than toggled, unlike the four with a button: the only way
    // in is to type its name, and typing it again means you want it.
    setMainView('colophon')
    void window.bureau
      .getTally()
      .then(setTally)
      .catch(() => {
        setTally(null)
      })
  }, [closeThread])

  const google = useMemo(
    () => describeGoogleAccount(googleStatus, connecting),
    [googleStatus, connecting],
  )

  /**
   * Connecting hands you to the browser and waits. Disconnecting only forgets
   * the tokens here — it does not revoke anything at Google's end, and saying
   * otherwise would be a lie about somebody else's account.
   */
  const onGoogle = useCallback((kind: GoogleActionKind): void => {
    if (kind === 'recheck') {
      // Main re-reads the config file when asked for the status, so this is
      // the whole of "I have added the client id now".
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

  /**
   * Delete a note. Main asks first and moves it to the Recycle Bin.
   *
   * Anything unwritten for that note is dropped before the file goes, or the
   * debounce would fire afterwards and write the note back out again.
   */
  const deleteNote = useCallback((note: VaultNote): void => {
    void window.bureau.deleteNote(note.path).then((gone) => {
      if (!gone) return
      if (pending.current?.path === note.path) pending.current = null
    })
  }, [])

  /**
   * Formatting, from the toolbar or from the keyboard.
   *
   * One function rather than two callers doing the same null check, because
   * both surfaces act on the same editor and there is no note open to format
   * when there is no view.
   */
  const format = useCallback((action: FormatAction): void => {
    const view = editorView.current
    if (view !== null) applyFormat(view, action)
  }, [])

  /**
   * The draft on the clipboard, read out of the editor rather than out of the
   * last save, so that what you copy is what is on the screen.
   *
   * Returns whether there was anything to copy, which is what lets the button
   * say so. Bureau cannot send this: it is a paragraph, and the sending is
   * yours to do.
   */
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
        id: 'note.daily',
        label: "Today's note",
        hotkey: { key: 'd', ctrl: true },
        run: openToday,
      },
      {
        id: 'today.open',
        // Named against the daily note, which is also called Today and is a
        // different thing: one is what you wrote, this is what is on.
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
        /*
         * Not in the list. Type its name in full and it appears; see
         * `revealed` in commands.ts, which explains why the match is exact and
         * why this is the one place the app hides something on purpose.
         */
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
        /*
         * Ctrl-B is bold in every editor there has ever been, so the sidebar
         * gives it up and takes the binding VS Code uses for the same job.
         */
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

  /**
   * The same commands, wearing your keys.
   *
   * Applied once here so nothing downstream has to know that overrides exist:
   * the palette, the key handler and the settings table all read
   * `command.hotkey` and all get the right answer.
   */
  const commands = useMemo(
    // The same false positive as the one below: oxlint follows the command
    // list back to a function that would one day read a ref, and calls copying
    // that list a ref read. Mapping over an array dereferences nothing.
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
      // Defended, unlike the two above it, because this field is newer than
      // the main process a developer may still have running: main does not
      // hot-reload and the window does, so the window can be a version ahead
      // of what is answering it. Missing means nothing is nested, which is
      // true of a vault that has never been asked.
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
    /*
     * Two requests, deliberately not awaited together.
     *
     * The text is the note. When it was last edited is a line of small print
     * under the title. Asking for both in one Promise.all made the small print
     * able to stop the note opening at all — one rejected call and the editor
     * sat on "Opening…" for ever. Nothing decorative may ever be in the way of
     * the note itself.
     */
    /*
     * An empty note and a note that could not be read are not the same thing,
     * and treating them as one is how a notes app destroys a note: show an
     * empty editor for a file that is locked or briefly missing, and the first
     * keystroke saves nothing over everything.
     *
     * Main already tells the two apart — null means it could not be read, and
     * an empty file reads back as an empty string. This is the window finally
     * listening to the difference.
     */
    const load = async (): Promise<void> => {
      const contents = await window.bureau.readNote(selected.path)
      if (cancelled) return
      if (contents === null) {
        // Nothing pending can belong to a note we cannot read.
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

  /**
   * The file on disk is the truth.
   *
   * If the note you have open is edited outside the app, what is on screen is
   * out of date, so anything unwritten is dropped and the file is read again.
   * That is the rule stated plainly: where the app and the file disagree, the
   * file is right and the app reloads.
   */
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
    // notes is in here because a link written in another note changes this
    // answer without this note being touched at all.
  }, [selected, notes])

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const found = await window.bureau.getFlags()
        if (!cancelled) setNoticed(found)
      } catch {
        // Newer than the running main process, exactly as the tally is: in
        // development the window hot-reloads and main does not, so a channel
        // main has never heard of rejects. An empty panel is the right amount
        // of missing.
        if (!cancelled) setNoticed([])
      }
    }
    void load()
    return () => {
      cancelled = true
    }
    // Every rule reads the whole vault, so any change to it changes the answer.
  }, [notes])

  // Losing focus or the page being torn down are good moments to stop holding
  // unwritten text; quitting is handled by main asking us directly, below.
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

  // Capture phase, so a binding still works while CodeMirror has the keyboard.
  useEffect(() => {
    if (vaultPath === null) return

    const onKeyDown = (event: KeyboardEvent): void => {
      // A key being recorded is being named, not pressed.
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

  /**
   * The theme, put on the document itself.
   *
   * One attribute on the root, which the stylesheet answers with a block of
   * redefined tokens. Nothing else in the window knows which theme it is in,
   * which is the whole point of naming roles rather than colours.
   */
  useEffect(() => {
    document.documentElement.dataset['theme'] = theme
  }, [theme])

  const saveSettings = useCallback((patch: SettingsPatch): void => {
    void window.bureau.saveSettings(patch).then(setConfig)
  }, [])

  /**
   * Record the next key press as this command's shortcut.
   *
   * Deliberately not a text field you type "Ctrl+K" into: the thing being
   * recorded is a key press, so pressing it is the honest way to say which one
   * you mean, and it is the only way that cannot be spelled wrong.
   */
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
      // While a key is being recorded, no command may run: you are naming a
      // key, not pressing one.
      event.preventDefault()
      event.stopPropagation()

      if (event.key === 'Escape') {
        stopRecording()
        return
      }

      const wanted = hotkeyFromEvent(event)
      // A modifier on its own is the beginning of a shortcut, not one.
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

  /** The notes list as a tree, from what each note says its parent is. */
  const tree = useMemo(() => noteTree(notes, parents, linkTargets), [notes, parents, linkTargets])

  /** The nesting as paths, for asking whether a drop would make a loop. */
  const nesting = useMemo(
    () => resolveParents(notes, parents, linkTargets),
    [notes, parents, linkTargets],
  )

  /**
   * Nest one note under another, or take it back out.
   *
   * Anything unwritten goes to disk first. Main rewrites one line of the
   * child's frontmatter and tells the window, and the window reloads a note it
   * has open — so an unflushed keystroke would otherwise be a keystroke thrown
   * away by a drag that had nothing to do with it.
   */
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

  /** What each command answers to, in words, for anything that names a key. */
  const keyLabels = useMemo(() => hotkeyLabels(commands), [commands])

  /**
   * The settings screen as data, rebuilt whenever anything it shows changes.
   *
   * Everything here is either a value the screen displays or something it can
   * ask the app to do. Which settings exist, and in what order, is decided in
   * `settings-rows.ts` — this only supplies the answers.
   */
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
            // The status is a function of the client id, so it is worth asking
            // again the moment one is typed in rather than at the next launch.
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
      // oxlint follows commands -> newNote -> flush -> pending.current and calls
      // this a ref read during render. It is not: reading an array that holds a
      // function which would later read a ref dereferences nothing. Confirmed
      // by taking flush() out of that chain, which silences the rule on its own.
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
        // A command may open the other overlay; that runs after this closes it.
        commands.find((command) => command.id === id)?.run()
        return
      }
      if (wasSearch) {
        // Land on the line that matched, not the top of the note.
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

  /**
   * What goes in the main area, in the order the screens cover each other.
   *
   * A function rather than a chain of ternaries eight deep. Each screen is
   * one line you can read on its own, and the editor is last because it is
   * what is there when nothing is covering it — including the three states
   * on the way to it: no note chosen, a note that could not be read, and a
   * note still being read.
   */
  const mainArea = (): ReactElement => {
    if (mainView === 'colophon') {
      return (
        <Colophon
          tally={tally}
          onClose={() => {
            setMainView('editor')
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
        onOpenLink={(url) => {
          window.bureau.openExternal(url)
        }}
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
            saveState={saveState}
            draft={{ present: hasDraft, onCopy: copyDraft }}
            keys={keyLabels}
            onFormat={format}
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
              One column, two things in it. The panel is drawn when it has
              something to say: flags are about the vault and stand alone,
              backlinks need a note to be about.
            */}
            {config.backlinksVisible && (noticed.length > 0 || selected !== null) && (
              <aside className="panel" aria-label="Worth noticing, and what links here">
                <Noticed flags={noticed} onOpen={openAt} />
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
          // Search is answered by main, so the overlay reports the query
          // instead of filtering the list it was handed.
          onQuery={overlay === 'search' ? setQuery : undefined}
        />
      )}
    </div>
  )
}
