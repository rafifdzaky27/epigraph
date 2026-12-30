# Epigraph

**A companion for reading fantasy and science fiction novels that never tells you more than you have read.**

Upload an EPUB and tick the chapters you have finished. Epigraph writes recaps, keeps cards of people and places, tracks open mysteries, answers questions and finds or draws pictures. Everything about unread chapters stays hidden on the server.

![Cards of the people, places and things in a book](docs/images/cards.webp)

<table>
  <tr>
    <td><img src="docs/images/home-phone.webp" alt="Home with the reading position and what happened before"></td>
    <td><img src="docs/images/recap-phone.webp" alt="A recap with a picture of the scene"></td>
    <td><img src="docs/images/card-phone.webp" alt="The card of a character"></td>
    <td><img src="docs/images/map-phone.webp" alt="The relationships of a character"></td>
  </tr>
  <tr>
    <td align="center"><b>Home</b><br>Where you are, and what came before</td>
    <td align="center"><b>Recaps</b><br>A chapter explained, with its scenes</td>
    <td align="center"><b>Cards</b><br>Who somebody is, so far</td>
    <td align="center"><b>Map</b><br>Who belongs to whom</td>
  </tr>
</table>

*The novel, its author and all pictures here are invented for the tests of this project.*

**Status:** beta 0.3.2, in daily use by one reader since 25 December 2026. It is not an open source release, and it is not ready for other people to install without help. [What is missing for 1.0](docs/RELEASE.md#what-10-needs)

[What it does](#what-it-does) · [Spoilers](#how-it-stays-free-of-spoilers) · [How it works](#how-it-works) · [Development](#development) · [Running it](#running-it) · [Documents](#documents)

## What it does

| Feature | In short |
| --- | --- |
| **Reader** | The book itself, page by page. A tap on a name shows its card, selected words become a question, a note or a mystery. Continues on every device, also offline |
| **Recaps** | Explains a chapter in titled parts with pictures: what happens, who is there, what is easy to miss, what may be unclear. Diagrams for families, positions, order and places |
| **Ask** | Answers questions from the chapters that were read, and names them. What the book has not told yet is "not revealed", with clues |
| **Cards** | Characters, places, groups, creatures, objects and terms, with development by chapter, scenes and relationships |
| **Map** | Family trees and connections |
| **Mysteries** | Open questions with clues, own theories and suggested answers |
| **Pictures** | Searches fan art first and draws only when none fits. Doubtful pictures are blurred until the reader confirms |
| **Series** | Books of a series share cards and mysteries. "The story so far" tells the earlier ones before the next begins |
| **Notes** | On a book, chapter, card or mystery. AI never changes them |
| **Progress** | By hand, or suggested from a reading app that speaks the KOReader sync protocol, such as Readest |
| **Offline** | Everything that is on the device can be read and edited without a connection |

### How much AI a book may use

Chosen when a book is added. The app then says how long the chapters you have read already will take. The numbers are for a usual novel of 125,000 words, all at once.

| Mode | What you get | Claude, 5-hour sessions | Codex, 5-hour sessions | Everything ready |
| --- | --- | --- | --- | --- |
| **Low** | Recaps without the scene by scene version, fan art for the main people, no drawings of cards | 0.4 | 0.4 | within 5 hours |
| **Medium** | Full recaps, drawings where the main people have no fan art | 0.6 | 0.7 | in 5 to 10 hours |
| **High** | Everything, for smaller people and things too | 0.7 | 1.3 | in 10 to 15 hours |

Recaps come first, within the first 5 hours. Who ticks one chapter at a time does not wait for a new session.

The spoiler check is the same in every mode. These are [estimates](docs/AI-COMPARISON.md#three-modes-for-a-book) until a whole book has been read with them.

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

- Every change arrives on `main` through a pull request with a green CI, see [CONTRIBUTING](CONTRIBUTING.md).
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

## Documents

| Read this | For |
| --- | --- |
| [Product requirements](docs/PRD.md) | Goals, stakeholders, use cases, requirements, diagrams, data model, matrices |
| [Architecture](docs/ARCHITECTURE.md) | The contract that every module is built against |
| [Decisions](docs/DECISIONS.md) | What wins when documents disagree |
| [Modules](docs/MODULES.md) | Where each part lives |
| [AI services compared](docs/AI-COMPARISON.md) | Cost, quality and limits of each service |
| [Contributing](CONTRIBUTING.md) | Branches, pull requests, what CI checks |
| [Versions and the way to 1.0](docs/RELEASE.md) | Numbers, quality checks, milestones |
| [Changes](CHANGELOG.md) | What each version brought |
| [Running it](deploy/README.md) | Installing, updating, backup and restore |

## Never in this repository

Book files or text, covers, fan art, drawings of real books, secrets and addresses of a private network. The pictures in `docs/images` come from `npm run shots -w @epigraph/e2e`, which opens the app with the invented novel and draws its pictures from code.
