# Contributing

`main` always holds what can run on the server. Nobody pushes to it, the owner included. Every change arrives through a pull request.

## A change, step by step

1. Branch off the newest `main`. The name says what kind of change it is: `fix/way-back`, `feat/shared-shelves`, `docs/release-steps`, `chore/node-24`.
2. Commit in small steps. The subject is a sentence in the imperative that says what the change does: "Keep the place in a recap". The body says why.
3. Run the checks of the [README](README.md#development), the browser tests too. Push when they pass: every push costs about eight minutes of the monthly limit of GitHub Actions.
4. Open a pull request. Its title and description become the one commit on `main`, so write them for somebody who reads the history a year from now.
5. Both CI jobs must pass: `check` (lint, types, tests, build, browser tests) and `deploy-files` (scripts, backup and restore, image; it ends at once when nothing of that changed). They do not run again after the merge.
6. Squash and merge. GitHub deletes the branch.

One pull request does one thing. A fault found on the way gets its own.

## Before you write code

- [ARCHITECTURE](docs/ARCHITECTURE.md) and [MODULES](docs/MODULES.md) say where things belong. [DECISIONS](docs/DECISIONS.md) wins where documents differ.
- The AI logic (prompts, answer formats, models, checks) is locked while a book is tested. `ai-logic.test.ts` fails when it changes. See [RELEASE](docs/RELEASE.md#versions).
- Migrations that have run are never changed. Add a new one.
- Tests and examples use invented stories only. No text, cover or picture of a real book, no address of a server and no secret belongs in this repository.

## Releases

Versions, tags and the way to 1.0 are in [RELEASE](docs/RELEASE.md#releasing).
