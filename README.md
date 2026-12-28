# Epigraph

A private companion for reading fantasy and science fiction novels. It explains only what the reader has already read.

Upload an EPUB, tick the chapters you have finished, and Epigraph writes recaps, keeps cards of people and places, tracks open mysteries, answers questions and finds or draws pictures. Everything about unread chapters stays hidden on the server.

**Status:** in daily use by one reader since 25 December 2026. It is not an open source release, and it is not ready for other people to install without help.

| Read this | For |
| --- | --- |
| [Product requirements](docs/PRD.md) | Goals, stakeholders, use cases, requirements, diagrams, data model, matrices |
| [Architecture](docs/ARCHITECTURE.md) | The contract that every module is built against |
| [Decisions](docs/DECISIONS.md) | What wins when documents disagree |
| [Modules](docs/MODULES.md) | Where each part lives |
| [AI services compared](docs/AI-COMPARISON.md) | Cost, quality and limits of each service |
| [Versions and the way to 1.0](docs/RELEASE.md) | Numbers, quality checks, milestones |
| [Changes](CHANGELOG.md) | What each version brought |
| [Running it](deploy/README.md) | Installing, updating, backup and restore |

## What it does

| Feature | In short |
| --- | --- |
| **Recaps** | Explains a chapter in titled parts with pictures: what happens, who is there, what is easy to miss, what may be unclear. Diagrams for families, positions, order and places |
| **Ask** | Answers questions from the chapters that were read, and names them. What the book has not told yet is "not revealed", with clues |
| **Cards** | Characters, places, groups, creatures, objects and terms, with development by chapter, scenes and relationships |
| **Map** | Family trees and connections |
| **Mysteries** | Open questions with clues, own theories and suggested answers |
| **Pictures** | Searches fan art first and draws only when none fits. Doubtful pictures are blurred until the reader confirms |
| **Notes** | On a book, chapter, card or mystery. AI never changes them |
| **Progress** | By hand, or suggested from a reading app that speaks the KOReader sync protocol, such as Readest |
| **Offline** | Everything that is on the device can be read and edited without a connection |

## How it stays free of spoilers

1. **The server decides.** Each piece of content knows the chapters it came from. It leaves the server only when all of them are ticked. One SQL module holds this rule, and everything reads through it.
2. **The AI gets read chapters only,** and has no tools and no web.
3. **Quotes are checked by code.** What cannot be found in the book is dropped.
4. **A second AI call looks for anything the reader cannot know yet.** It returns verdicts without reasons.
5. **Tests plant a marker in every chapter** of an invented novel and look for it in responses and prompts at different reading positions.

An AI can still make mistakes, because it may know a famous book already. The [known gaps](docs/PRD.md#17-known-gaps-and-what-comes-later) are written down.

## How it works

```mermaid
flowchart LR
    subgraph device["Phone, tablet, laptop"]
        ui["React app"] <--> local[("IndexedDB")]
    end
    subgraph cf["Cloudflare"]
        access["Access and Tunnel"]
    end
    subgraph server["Own server"]
        api["Hono API"] <--> db[("SQLite and files")]
        worker["Job worker"] <--> db
        worker --> search["SearXNG"]
    end
    ui <-->|sync, changes, events| access <--> api
    worker -->|recaps, answers, checks| text["Text AI"]
    worker -->|orders, drawings, checks| draw["Drawing AI"]
```

- **The device comes first.** Screens render from IndexedDB, so they open at once and work offline. Changes wait in an outbox and are sent when there is a connection.
- **AI work runs in a queue.** Questions go before pictures that the reader asks for, and those before recaps. At a limit the work waits and goes on by itself after the reset.
- **Losing power is normal.** Confirmed changes are on the disk, and interrupted work starts again.

### Stack

| Part | Built with |
| --- | --- |
| Web app | React, Vite, React Router, Dexie, installable as a PWA |
| Server | Node 22, TypeScript, Hono |
| Data | SQLite with full text search, files named by their hash |
| Shared | Zod schemas for both sides |
| Picture search | SearXNG |
| Hosting | Docker Compose, Cloudflare Tunnel and Access |
| Checks | Vitest, fast-check, Playwright with axe, Biome |

### AI services

Each kind of work has its own setting, so a service can be replaced without touching the rest.

| Work | Setting | Choices |
| --- | --- | --- |
| Recaps, answers, spoiler check, judging fan art | `AI_ENGINE` | `cli` (Claude), `codex`, `fake` |
| Ordering and checking drawings | `DRAWING_AI_ENGINE` | `cli`, `codex`. Empty: the same as `AI_ENGINE` |
| Drawing | `PICTURE_ENGINE` | `cloudflare`, `codex` |

Claude and Codex run through their own command line programs with the login of a subscription. No API key is needed for them. Only Claude has passed the spoiler trials for texts so far; see the [comparison](docs/AI-COMPARISON.md) before changing `AI_ENGINE`.

## Development

Needs Node 22.22 or newer.

```bash
npm ci
npm run dev        # server on 127.0.0.1:8080, web app on http://127.0.0.1:5173
```

Without settings the server signs in one local user and uses a fake AI, so nothing is paid and no account is needed. [`apps/server/.env.example`](apps/server/.env.example) lists the settings.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Types of all packages |
| `npm run lint`, `npm run format` | Checks the style, or fixes it |
| `npm test` | Unit and integration tests |
| `npm run build`, `npm start` | Production build and start |
| `npm run e2e` | Browser tests on the built app, in phone and laptop size. Needs `npm run build` before, and `npx playwright install chromium` once |

### Where things are

```text
apps/server       API, sync, job worker, AI and picture work
  migrations      The database, one file for each step
apps/web          The app: screens, device data, design
packages/shared   Schemas, routes and helpers for both sides
e2e               Browser tests
deploy            Container, scripts, backup, watchdog
docs              Requirements, architecture, decisions
```

### Rules for changes

- Typecheck, lint and tests pass before a commit.
- New content that comes from the book gets its chapters in `deps` and is read through `db/visible`.
- A migration that ran in production never changes. Add a new one.
- Tests use invented text only.
- A decision that differs from the documents goes into `docs/DECISIONS.md`.

## Running it

One Linux server with Docker is enough. It publishes no port; visitors come through a Cloudflare Tunnel and log in with Cloudflare Access.

```bash
deploy/deploy.sh SERVER
```

This builds the image, makes a backup, starts the new version and checks that it answers. If it does not, the previous version starts again. [deploy/README.md](deploy/README.md) has the first installation, backup, restore and what to do when something breaks.

## Never in this repository

Book files or text, covers, pictures, secrets and addresses of a private network.
