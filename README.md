# Bureau

A desktop notes app for Windows, built with Electron, React and TypeScript. Notes are plain Markdown files in a folder you choose, and the app adds linking, search and a read-only view of Google Calendar and Gmail on top of them.

## Features

- Live-preview Markdown editor (CodeMirror 6) with atomic, debounced saves
- A file watcher, so edits made in other editors show up in the app
- `[[wikilinks]]` with autocomplete, backlinks, tags, an unresolved-links list and a graph view
- Full-text search, a command palette, a quick switcher and rebindable shortcuts
- Daily notes from a template, with unfinished tasks carried forward from the day before
- Note nesting through a `parent` field in frontmatter, without moving files on disk
- Attachments by paste, drag and drop or file picker; images render inline
- Read-only Google Calendar and Gmail: a Today view, threads waiting on a reply, and reply drafts written into a note (the app never sends mail)
- Observations from the index, such as a task carried across three days or a thread waiting a week
- Dark and light themes

The notes folder is the source of truth. The index lives in memory and is rebuilt on startup, so there is no database to migrate or corrupt, and the app never moves or renames files on its own.

## Requirements

| Tool    | Tested with |
| ------- | ----------- |
| Node.js | 24.19.0     |
| npm     | 11.17.0     |
| Windows | 11          |

The app targets Windows: credentials are encrypted with DPAPI through Electron's `safeStorage`, the installer is NSIS, and the window uses the Windows title-bar overlay.

## Getting started

```bash
npm install
npm run check   # typecheck, lint, format check and tests
npm run dev
```

On first run the app asks for a notes folder and suggests `Documents\Bureau`. An existing folder of Markdown files works without any import step.

The renderer hot-reloads. Changes under `src/main` or `src/preload` need a restart, and stopping the dev server can leave Electron running (`taskkill /F /IM electron.exe`).

## Building the installer

```bash
npm run package
```

This produces `release/Bureau Setup 0.1.0.exe`, a per-user installer that does not need administrator rights. It is unsigned, so Windows SmartScreen will warn on the first runs.

## Google Calendar and Gmail (optional)

Everything else works without a Google account. To connect one, create an OAuth client in a Google Cloud project, enter the client ID on the Settings screen and sign in.

- Use a **Desktop app** client. Sign-in uses PKCE, and no client secret is sent unless one is set in `config.json`.
- Enable the **Gmail API** in the project separately from the Calendar API.
- A client secret can only be set by editing `config.json`, since a desktop app can't keep one secret.
- The config loader accepts files saved with a byte order mark (as Notepad does).

Requested scopes are `calendar.readonly`, `gmail.readonly` and `userinfo.email`. Tokens are encrypted with DPAPI and stored in the app's user data folder, never in the notes folder. While the OAuth client is in Testing status, Google expires the refresh token every seven days.

## Project structure

```
src/
  main/      Node process: file system, index, network
  preload/   Bridge exposing a fixed set of IPC messages
  renderer/  React UI, with no direct file or network access
  shared/    Types shared by both processes
```

Only the main process touches the disk or the network. The renderer runs sandboxed and gets data over IPC, so a bug in Markdown rendering can't reach the file system. Shared types make a change to the note shape a compile error on both sides.

## Security

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
- The renderer makes no network requests and loads no remote content
- Note text is never rendered as raw HTML, and HTML mail is converted to plain text, so remote images and tracking pixels are never loaded
- Attachments are served from the notes folder only, through a custom `bureau-file:` protocol
- Secrets are never stored in plain text or in the notes folder

## Scripts

| Command           | Purpose                                  |
| ----------------- | ---------------------------------------- |
| `npm run dev`     | Run the app in development               |
| `npm run check`   | Typecheck, lint, format check and tests  |
| `npm test`        | Run the test suite (Vitest)              |
| `npm run package` | Build the Windows installer              |
| `npm run icon`    | Regenerate the app icon                  |
