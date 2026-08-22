# Bureau

A bureau is both a writing desk full of pigeonholes you stuff things into, and
an agency that does work on your behalf. That is the whole idea: you dump, it
organises. It starts as a notes app and grows into an executive assistant —
notes first, then calendar, then mail.

## The docs, in the order to read them

The reasoning is the point of this project, so it is written down rather than
carried around in somebody's head. Four files, and a fifth while it lasts:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — what it is, the two rules
  everything is measured against, and why each folder exists.
- [docs/PLAN.md](docs/PLAN.md) — what order it gets built in, the working
  agreements, and the decisions each milestone had to settle first.
- [docs/DESIGN.md](docs/DESIGN.md) — what it looks like and why. The stylesheet
  answers to this file.
- [docs/HANDOFF.md](docs/HANDOFF.md) — where the project actually is, and the
  gotchas that would each cost an hour to rediscover. Paste it into a new chat
  to pick the work up.
- [docs/REVIEW.md](docs/REVIEW.md) — a code review paused between milestones,
  and its open items. Deleted once the list is finished.

`git log` is the last of them, and not the least: the commit messages carry the
_why_ for every change and are written to be read.

## Running it

```
npm install
npm run dev
```

## Before calling anything done

```
npm run check
```

That is typecheck, lint, formatting and tests in one command.
