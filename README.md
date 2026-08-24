# Bureau

A notes app in the shape of a pigeonhole desk, growing into an executive
assistant. Electron + React + TypeScript, on Windows.

A bureau is both a writing desk full of slots you stuff things into and an
agency that does work on your behalf. That is the idea: you dump, it organises.

## What it does

Notes are `.md` files in a folder you own. The app indexes them in memory —
there is no database, and deleting the index costs you the second it takes to
rebuild.

- Live-preview markdown editing, atomic debounced saves, a file watcher so
  outside edits appear inside.
- `[[wikilinks]]` with autocomplete, backlinks, tags, full-text search, an
  unresolved-links list, and a graph of the vault.
- A command palette, quick switcher, formatting toolbar, and rebindable
  shortcuts.
- A daily note from a template in the vault, carrying yesterday's unfinished
  tasks forward.
- Notes nest by naming a parent in their own frontmatter. Nothing on disk moves.
- Attachments: paste, drop, or the paperclip. Images render inline; other files
  open in the OS.
- Google Calendar and Gmail, read-only. A Today view, a list of threads waiting
  on a reply, and a draft reply Bureau writes into a note and cannot send.
- Observations computed from the index — a task carried across three days, a
  thread waiting a week — shown above the backlinks.

Dark by default, light as a setting. 1,062 tests.

## Two rules everything is measured against

**Capture everything, sort later.** Anything goes in with one keystroke and no
decision about what it is. No type to pick, no folder to choose. Structure is
computed afterwards from the text you already wrote. A feature that adds a
decision at capture time is wrong, or belongs later in the flow.

**Sorting never touches the file tree.** Derived organisation lives in the index
and in what is shown. Moving, renaming or rewriting a file is a suggestion you
accept, never a background action. Delete the index and every file is still
exactly where you left it.

## Setting up a machine

### What has to be there first

| Thing   | Known to work on | Check           |
| ------- | ---------------- | --------------- |
| Node.js | 24.19.0          | `node -v`       |
| npm     | 11.17.0          | `npm -v`        |
| Git     | any recent       | `git --version` |
| Windows | 11               | —               |

Node is the one to get right; there is no `engines` field, so nothing stops you
installing on the wrong version — it fails later and less obviously. Windows is
assumed rather than incidental: credentials use DPAPI via Electron's
`safeStorage`, the icon builds as a `.ico`, packaging targets NSIS, and the
title-bar overlay is a Windows feature.

### Install and prove it

```bash
npm install
```

```bash
npm run check
```

`check` is typecheck, lint, formatting and tests in sequence. Green looks like:

```
Test Files  25 passed (25)
     Tests  1062 passed (1062)
```

A different test count means the checkout is not where you think it is.

### Run it

```bash
npm run dev
```

It asks for a vault folder on first run and suggests `Documents\Bureau`. Point
it at a folder you already have and nothing needs importing.

The renderer hot-reloads; the main process does not, so changes under
`src/main` or `src/preload` need a restart. Stopping the dev server does not
stop Electron:

```bash
taskkill /F /IM electron.exe
```

### Build the installer

```bash
npm run package
```

Produces `release/Bureau Setup 0.1.0.exe` — a per-user NSIS installer needing no
administrator. It is unsigned, so SmartScreen objects for the first few runs.

The installed copy and the dev server keep separate settings, because they read
different `userData` directories, while sharing whatever vault you point them at.

### Google, only if you want the calendar and mail

Everything else works without it. Make an OAuth client in a Google Cloud
project, put the client id on the Settings screen, and connect. Four things that
each cost an hour the first time:

- The client must be a **Desktop app**, or a Web application whose client secret
  you write into `config.json` by hand. Bureau signs in with PKCE and sends no
  secret unless the file holds one.
- The **Gmail API must be enabled** in the project, separately from the Calendar
  API. Granting the mail scope is not the same thing.
- The client secret is settable **only** by editing the file. A desktop app
  cannot keep a secret, so a field for it would invite treating it as one.
- Editing that file with Notepad writes a **byte order mark**.

Scopes are `calendar.readonly`, `gmail.readonly` and `userinfo.email`. Nothing
is cached to disk. Tokens are DPAPI-encrypted into `userData` and belong to the
Windows account that made them, so the connection does not travel between
machines. The OAuth client is in Testing status, so the refresh token expires
every seven days and you reconnect.

## Layout

```
src/
  main/      The Node process. The only code allowed to touch the disk.
  preload/   The bridge. A fixed list of allowed messages.
  renderer/  The window. React. Never touches the disk directly.
  shared/    Types both sides agree on. Imports nothing.
```

`main` owns the vault and the network; it is a separate process because giving
a browser window filesystem access would mean a bug in a markdown renderer
could read the whole drive. `preload` exists so the window has neither full Node
access nor none. `shared` exists so a change to the shape of a note is a compile
error on both sides rather than a runtime mismatch.

Inside `renderer`: `editor/` for CodeMirror wiring, `panels/` for the side
surfaces, `overlays/` for the palette and switcher. No `utils/`, no `services/`,
no `connectors/` until there is a second provider.

## Security posture

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- The renderer makes no network requests and loads no remote content. Main makes
  every call and hands back data.
- Note text is never rendered as raw HTML. HTML mail is flattened to text, so
  remote images and tracking pixels are never fetched.
- The window may display files from the vault and nowhere else, over a single
  `bureau-file:` scheme main controls. `file:` in the image policy would be
  every file on the machine.
- No secret is written in plain text, and no secret is ever written into the
  vault.

## Commands

| Situation                  | Command                        |
| -------------------------- | ------------------------------ |
| First time on this machine | `npm install`                  |
| Prove it is set up         | `npm run check`                |
| Write in it                | `npm run dev`                  |
| Make the installer         | `npm run package`              |
| Redraw the icon            | `npm run icon`                 |
| Electron will not let go   | `taskkill /F /IM electron.exe` |

## Stack

Electron for filesystem access and `safeStorage`. TypeScript because the types
are the contract between the two processes. React for a small amount of stateful
UI. CodeMirror 6 for the editor. chokidar because Node's own watcher is
unreliable on Windows. Vite via electron-vite. Nothing else until something
cannot be done without it.
