# Bureau

A bureau is both a writing desk full of pigeonholes you stuff things into, and
an agency that does work on your behalf. That is the whole idea: you dump, it
organises. It starts as a notes app and grows into an executive assistant —
notes first, then calendar, then mail.

## The docs, in the order to read them

The reasoning is the point of this project, so it is written down rather than
carried around in somebody's head. Four files, and `git log`:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — what it is, the two rules
  everything is measured against, and why each folder exists.
- [docs/PLAN.md](docs/PLAN.md) — what order it gets built in, the working
  agreements, and the decisions each milestone had to settle first.
- [docs/DESIGN.md](docs/DESIGN.md) — what it looks like and why. The stylesheet
  answers to this file.
- [docs/HANDOFF.md](docs/HANDOFF.md) — where the project actually is, and the
  gotchas that would each cost an hour to rediscover. Paste it into a new chat
  to pick the work up.

`git log` is the last of them, and not the least: the commit messages carry the
_why_ for every change and are written to be read.

The rest of this file is the setup runbook — everything needed to get this
building on a machine that has never seen it. It lives here rather than in a
fifth file under `docs/`, because `ARCHITECTURE.md` fences that directory for
the reasoning and this is operational, and because growing a file that already
said `npm install` beats adding one.

---

## Setting up a machine

### 1. What has to be there first

| Thing   | Version this is known to work on | Check it        |
| ------- | -------------------------------- | --------------- |
| Node.js | **24.19.0**                      | `node -v`       |
| npm     | **11.17.0**                      | `npm -v`        |
| Git     | any recent                       | `git --version` |
| Windows | 11                               | —               |

**Node is the one to get right.** There is no `engines` field in
`package.json`, so nothing stops you installing on the wrong version — it will
simply fail later and somewhere less obvious. Node 24 is what every commit in
this repo has been built and tested on. Node 22 will probably work and has not
been tried; anything older will not, because the tooling here is recent.

**Windows is not incidental.** This is a Windows app, not a cross-platform one
that currently runs on Windows, and four things assume it: credentials are
encrypted with DPAPI through Electron's `safeStorage`, the icon is built as a
`.ico`, packaging targets NSIS, and the title-bar overlay is a Windows feature.
It would run on macOS or Linux in development and several things would be wrong.

### 2. Getting the code onto it

From the zip:

```bash
cd ~/Downloads && unzip bureau-2026-08-23.zip -d bureau
```

The zip carries `.git`, so the full history comes with it and `git log` works
immediately. That is deliberate: half the reasoning in this project lives in
commit messages.

Or, if a remote ever exists:

```bash
git clone <url> bureau
```

Either way, confirm you have the whole thing before installing anything:

```bash
git -C bureau log --oneline -1 && git -C bureau status --short
```

The log line should name a commit and `status` should print nothing at all. A
dirty tree on a machine that has never opened the project means the copy went
wrong.

### 3. Install

```bash
npm install
```

Roughly 600 MB in `node_modules`, most of it Electron. `package-lock.json` is
committed and `lockfileVersion` is 3, so this resolves to the same versions
every other machine got. Use `npm ci` instead if you want that guaranteed
rather than merely likely — it refuses to update the lockfile.

Two warnings during install are expected and neither is a problem: Electron
downloads a binary on first install, and `electron-builder` reports that
`author` is missing from `package.json`.

### 4. Prove the machine is set up correctly

This is the step that matters, and it is one command:

```bash
npm run check
```

That is typecheck, lint, formatting and tests in sequence — `tsc -b`, then
`oxlint src resources --type-aware`, then `prettier --check .`, then
`vitest run`. It is the same command every commit in this repo was required to
pass before it was made.

Green looks like this, and the count is the part to compare:

```
Test Files  25 passed (25)
     Tests  1062 passed (1062)
```

A different number of tests means the checkout is not at the commit you think
it is. Failures at this point are almost always the environment rather than the
code, and the four likely causes are in _When it goes wrong_ below.

The versions the checkout expects, if you want to confirm the install rather
than trust it:

```bash
node -e "for (const n of ['electron','typescript','vite','vitest','oxlint','electron-builder']) console.log(n, require('./node_modules/'+n+'/package.json').version)"
```

| Package          | Expected |
| ---------------- | -------- |
| electron         | 43.4.1   |
| typescript       | 7.0.2    |
| vite             | 7.3.6    |
| vitest           | 4.1.11   |
| oxlint           | 1.79.0   |
| electron-builder | 26.15.3  |

### 5. Run it

```bash
npm run dev
```

The window opens on the vault it last used, or asks you to pick a folder if it
has never run here. It suggests `Documents\Bureau` and creates it if you accept.

**Point it at a vault you already have and nothing needs importing.** The notes
were always just `.md` files; the app indexes them on startup and that is the
whole of it.

**The renderer hot-reloads and the main process does not.** A change under
`src/main` or `src/preload` needs a full restart, and the window will happily
call an IPC channel the running main process has never heard of — which is
exactly how a note once got stuck on "Opening…" for ever.

**Stopping the dev server does not stop Electron:**

```bash
taskkill /F /IM electron.exe
```

Do that before starting it again, or you get two Bureaus fighting over one
vault. There is a single-instance lock, but it only applies within one copy.

### 6. Build the installer

```bash
npm run package
```

Produces `release/Bureau Setup 0.1.0.exe` — a per-user NSIS installer, about
100 MB, needing no administrator. Installing it puts Bureau in
`%LOCALAPPDATA%\Programs\Bureau` with a desktop shortcut and a Start Menu
entry, and it appears in Add or Remove Programs like anything else.

**It is unsigned, knowingly.** SmartScreen will say "Windows protected your PC"
for the first few runs; _More info → Run anyway_. A certificate is a few
hundred pounds a year and was not worth it for one user.

**The installed copy and `npm run dev` are separate programs sharing one
vault.** They keep separate settings, because they read different `userData`
directories — so the installed copy asks for a vault folder on first run and
does not inherit your theme, your shortcuts or your Google account.

### 7. Google, only if you want the calendar and mail

Everything in the notes app works without this. Skip it until you want Today
and Mail, and note that neither survives being set up wrong in a way that says
so clearly — `docs/HANDOFF.md` has the failures in the order they arrive.

The short version: make an OAuth client in a Google Cloud project, put its
client id on Bureau's Settings screen, and connect from there. Four things that
each cost an hour the first time:

- The client must be a **Desktop app**, or a Web application whose client
  secret you write into `config.json` by hand. Bureau signs in with PKCE and
  sends no secret unless the file holds one.
- The **Gmail API must be enabled** in the project, separately from the
  Calendar API. Granting the mail scope is not the same thing.
- The client secret can **only** be set by editing the file. That is
  deliberate: `ARCHITECTURE.md` argues a desktop app cannot keep a secret, so a
  field for it would invite treating it as one.
- Editing that file with Notepad writes a **byte order mark**. The app strips
  it now, but write UTF-8 without one if you have the choice.

Tokens are encrypted with DPAPI and written to `google-tokens.bin` in
`userData`. They belong to the Windows account that created them and are
useless anywhere else, so **the connection does not travel between machines** —
set it up again on each one. The OAuth client is in Testing status, so the
refresh token expires every seven days and you reconnect; that is an ordinary
outcome rather than a fault, and the app treats it as one.

### 8. Where the app keeps things

Nothing here is in the repo, and nothing here syncs:

| What                                    | Where                                            |
| --------------------------------------- | ------------------------------------------------ |
| Your notes                              | the vault folder you picked — yours, plain `.md` |
| Vault path, theme, shortcuts, client id | `config.json` in Electron's `userData`           |
| Google tokens                           | `google-tokens.bin`, same place, DPAPI-encrypted |

The Settings screen names all three paths, which is faster than guessing.

---

## When it goes wrong

The failures that are the environment rather than the code, and what each one
actually is:

**`npm run check` fails at typecheck on a fresh install.** Almost always the
Node version. `node -v` should say 24; TypeScript 7 and the tooling around it
are recent enough to care.

**Lint fails with something about tsgolint or a missing binary.** TypeScript 7
has no compiler JS API, so typescript-eslint cannot run at all. Linting is
`oxlint` plus `oxlint-tsgolint`, which does type-aware rules through
typescript-go — and it is a separate binary that has to have installed
properly. Reinstall rather than debug it.

**`npm run package` fails with `EPERM` renaming something in electron-builder's
cache.** A virus scanner holding a file it has just written, not a
misconfiguration. Run it again; the packaging up to that point is already on
disk.

**The app opens but the window is blank.** A main-process change without a
restart, or two copies running. `taskkill /F /IM electron.exe` and start again.

**Two Bureaus are fighting over one vault.** Same fix. The single-instance lock
covers one copy, not the installed app and the dev server at once.

---

## The one command per situation

| Situation                             | Command                        |
| ------------------------------------- | ------------------------------ |
| First time on this machine            | `npm install`                  |
| Prove it is set up                    | `npm run check`                |
| Write in it                           | `npm run dev`                  |
| Before calling anything done          | `npm run check`                |
| Make the installer                    | `npm run package`              |
| Redraw the icon after editing the SVG | `npm run icon`                 |
| Electron will not let go              | `taskkill /F /IM electron.exe` |
