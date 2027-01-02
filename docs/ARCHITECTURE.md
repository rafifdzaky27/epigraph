# Epigraph architecture

Epigraph is a private companion for reading novels. It explains only what the reader has already read. This document is the contract every module is built against. Change it only together with `packages/shared`. `DECISIONS.md` settles conflicts with other documents, and `MODULES.md` says who builds what.

## Stack

Node 22, TypeScript (strict), npm workspaces.

| Path              | Contents                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `packages/shared` | Zod schemas, inferred types, API routes, pure helpers. No I/O                                       |
| `apps/server`     | Hono on Node, better-sqlite3, SQL migrations, job worker in the same process                        |
| `apps/web`        | React 19, Vite, React Router, Dexie (IndexedDB), CSS Modules with custom properties, service worker |
| `e2e`             | Playwright                                                                                          |
| `deploy`          | Dockerfile, Compose, backup and restore scripts                                                     |

No other framework without a reason written here. Tests use Vitest.

| Package | Reason |
|---|---|
| `yauzl` | Reads the EPUB archive entry by entry, so sizes are checked before anything is unpacked |
| `htmlparser2` with `domutils` | Reads broken XHTML and never expands entities or loads anything |
| `sharp` | Picture variants, palette and the page background |
| `jose` | Checks Cloudflare Access tokens |
| `vite-plugin-pwa`, `workbox-*` | Lists the hashed files for the hand-written service worker |
| `fflate` | Writes the fixture EPUB and its pictures |
| `esbuild`, `tsx` | Server bundle and development server |
| Biome | Linter and formatter in one, with the recommended rules only |

## Principles

1. **Spoiler safety is enforced by the server's data layer, not by the interface.** Content whose chapters are not all ticked is never sent to a browser or to the AI. The one exception is the text of the book for the reading screen, see [Reading](#reading).
2. **Screens read only from the device.** Every screen renders from Dexie and never waits for the network. Sync happens in the background.
3. **Nothing the reader wrote is ever overwritten by AI.** User text lives in its own columns or rows.
4. **All data has an owner.** Every query is scoped by `owner_id`, although there is one user today.
5. **All AI calls go through `AiEngine`.** Changing from the Claude subscription to an API is a setting.
6. **Sudden power loss is normal.** SQLite runs with `journal_mode=WAL`, `synchronous=FULL`, `foreign_keys=ON`. Jobs are resumable. Files are written to a temporary name, synced, then renamed.

## Visibility

`reads(owner_id, chapter_id)` holds the ticks. Every derived row has dependencies in `deps(entity, entity_id, chapter_id)`. A row is visible when it has at least one dependency and every dependency is ticked. The SQL lives in one module, `apps/server/src/db/visible.ts`. No other module selects derived content for a response or a prompt.

- A recap depends on its chapter and on every chapter it cites.
- A card is a name plus facts. Each fact depends on its chapter. The visible summary is the newest visible row in `card_summaries`. A card without a visible fact is not visible.
- Clues, relationships, mystery answers, book pictures and answers to questions follow the same rule.
- Titles of unread chapters and parts are replaced by `null` unless the reader turned them on or asked for that one title. The title of a part is shown once one of its chapters is ticked. `titleHidden` tells a hidden title from a missing one.
- A name can be a spoiler of its own. Names and aliases are rows in `card_names` with their own dependencies, and the newest visible name is shown. A name or alias that the reader saved is hidden while it holds a hidden name of the book.
- Two cards that turn out to be one person are linked with the relationship `same_as` and never merged, so unticking separates them again.
- Covers and pictures the reader pasted need no dependencies.
- Unticking hides, and ticking again shows, without new AI work.
- User notes, user mysteries and user theories are always visible to their owner. When their target is hidden, only the target's name is left out. The reader's summary of a card is the exception: it was made from the text of the book, so it depends on the chapters of that text.

## Data model

The tables are in `apps/server/migrations/0001_init.sql`, which also explains each column. In short:

- **Reading:** `users`, `settings`, `series`, `books`, `chapters` (with text and place in the EPUB), `reads`, `deps`, `passages` with full text search
- **Derived:** `recaps`, `book_stories`, `cards`, `card_names`, `card_facts`, `card_summaries`, `relationships`, `mysteries`, `mystery_cards`, `clues`, `mystery_answers`, `questions`
- **Of the reader:** `notes`, `recap_edits`, columns that start with `user_`, rows with origin `user`, and `last_changes`, the time of the last change of one thing
- **Pictures:** `files`, `images`, `image_references`, `card_images`, `picture_requests`, `picture_references`, `picture_candidates`, `picture_ratings`, `picture_searches`, `picture_uses`, `picture_refusal`, `picture_rounds`, `refused_drawings`, `early_pictures`, `checked_looks`, `world_facts`, `world_reads`
- **Running:** `jobs`, `engine_state`, `ai_calls`, `ops`, `kosync_progress`, `push_keys`, `push_subscriptions`, `push_notices`

- Ids are UUIDv7 strings, created by whoever creates the row, so the device can create rows offline.
- Every synced row has `rev`, taken from one counter that increases per owner.
- Cards, relationships and mysteries belong to a series, or to the book when it has no series. `books.series_place` is the decimal place of the book, unique in its series. A chapter comes before another when its book has a lower place, or the same book and a lower `ord`. Questions belong to a book and show in all books of its series.
- "Previously on" is not stored. Every recap has a `summary` of one or two sentences, and Book home joins those of the latest three read chapters. It follows the ticks and needs no AI call.
- A mystery is solved when the reader said so, or when an accepted answer is visible. Unticking the chapter of the answer opens it again.
- A book row carries its cover, hero picture, palette and a blurred background of at most 4 KB, so Library and Book home never wait for a picture row.

## Notifications

- A device that turns them on sends its push subscription to `POST /api/push`. The server answers only after the push service of that device took a first message, so the switch never claims more than works.
- Once a minute the server compares the limits it already knows with 80% of a session and 90% of a week. It asks no AI for them. A limit is told once, until it resets.
- The content is encrypted for the one device (RFC 8291) and signed with a pair of keys that the server makes for itself (RFC 8292), with the crypto of Node alone. The push service sees neither the text nor who runs the server. Only the services of Apple, Google, Mozilla and Microsoft are accepted as an address.
- The worker of the web app writes the words, because only the device knows its time zone.

## Reading

- `GET /api/books/:id/text` returns the chapters of the book as paragraphs, headings and pictures, read from the stored EPUB. It holds unread chapters too. The device keeps it in a table of its own (`texts`), which only the hooks of the reading screen read, and removes it with the book.
- The place of the reader (`reading_places`, one row for each book) and `bookmarks` are synced rows without dependencies: they belong to the reader. The place of this device is also kept in `localStorage`, so a book opens at the page where it was closed.
- A place is a chapter and a number of characters. Page numbers exist only on the device, because they depend on the window and the size of the text.
- Pages are columns of one chapter. The chapters before and after it are laid out too, so that a turn over the end of a chapter does not wait.

## Sync

- `GET /api/sync?book=<id>&since=<rev>` returns `{ bookId, rev, upserts: [{type, id, rev, data}], visible: {type: [ids]}, status }`. The device stores the upserts and deletes every stored id that is missing from `visible`. That one rule covers unticking, deletion and locked content. Details:
  - Rows are complete for the interface: a card contains its visible facts, a mystery its visible clues and answers.
  - Settings, series and books come with every sync. The other types come only for the requested book, together with the cards, mysteries, chapters and pictures of its series. The device keeps the rows and the last `rev` per requested book.
  - `visible` lists only the types that belong to the request. It is `null` when `rev` equals `since`.
  - A tick changes what rows look like, so it gives a new `rev` to every row that depends on the chapter and to the cards and mysteries that contain such rows.
  - Derived rows carry `deps`, so the device can hide them the moment a chapter is unticked, without the server. A card also has `textDeps` for its name, aliases and summary. A card whose name is hidden disappears until the server sends the older name.
  - The answer also contains `status`: limits, queue, quota, the reading app connection and whether the backups work.
- `POST /api/ops` takes `{ ops: [{ opId, type, payload, at }] }` from the device's outbox. The server applies each `opId` once and answers with the result for each one. After a rejected operation the device drops it and syncs from 0. A refused text of the reader stays on the device until the reader dismisses it. An operation that keeps failing is found by sending smaller batches. It waits and is tried again, while the later ones and the pull go on. `DECISIONS.md` says what happens when two devices change the same thing. While operations wait in the outbox, the device applies them again on top of synced rows. The device applies the operation to Dexie first, so the interface never waits.
- `GET /api/events` is a server-sent event stream that only says that something changed: data (`sync`), job progress or limits (`status`), or a picture request. When it is closed, or when the last sync failed or left something unsent, the device syncs on focus and every 30 seconds while visible.
- An expired login is recognised by `fetch(..., { redirect: 'manual' })`, a 401 or a response that is not JSON. The app keeps working from the device and shows "Log in again".

## Jobs

One worker, one table. Priorities: question, then picture requested by the reader, then recap, then the rest. A question and a fan art search of the reader never wait behind recaps and drawings: one slot is reserved for them. Reaching the Claude limit pauses AI jobs until the reported reset time and the app shows that time. Failed jobs retry twice, then wait for "Try again".

Pipeline after a chapter is ticked: `recap` (points, missed, scenes, new card facts, relationships, clues, proposed answers, picture wishes, all with exact quotes) → quote check in code → `audit` by a second AI call → publish in one transaction → `pictures`. Chapters of one book are processed in reading order, using the visible cards and mysteries as context.

A question sends only ticked chapters. Relevant passages are found with SQLite FTS5 plus cards and recaps. When the read chapters are too long to send whole, a small AI call first names the fitting cards and search words in the language of the book, so that a question in other words or in another language finds its passages. If that call fails, the question is searched as it is. "Not revealed" answers use a fixed sentence with checked quotes and never free text from the AI.

## AI engine

The interface is in `apps/server/src/ai/engine.ts`:

```ts
interface AiEngine {
  readonly name: string
  readonly title: string
  readonly holdsAt?: number
  run<T>(request: { task: AiTask; subject: string; system: string; prompt: string; images?: ImageInput[]; schema: ZodType<T>; tier: 'main' | 'light'; signal?: AbortSignal; timeoutMs: number }): Promise<AiResult<T>>
  status(): EngineStatus
}
type AiResult<T> = { ok: true; data: T; usage: Usage } | { ok: false; reason: AiFailureReason; resetsAt: string | null; message: string }
```

`task` and `subject` are for the log, for usage and for `FakeEngine`. They are not sent. Reasons are `usage_limit`, `login_required`, `access_denied`, `temporary`, `refused`, `bad_output`, `bad_request`, `timed_out` and `cancelled`. The error code shown for one is `ai_<reason>`.

The AI never sees ids. Prompts write a chapter as `<chapter key="ch-7" label="Chapter 6">`, where the number is `ord`, and name known cards and mysteries with keys such as `card-1`. Outputs refer to those keys or to exact names. The audit returns verdicts without free text, because a reason in words could be a spoiler.

`ClaudeCliEngine` runs `claude -p` with every tool off and its own `CLAUDE_CONFIG_DIR`. `CodexEngine` runs `codex exec` with a ChatGPT plan, without a terminal, web or plugins. `FakeEngine` returns fixed data for tests and development. `ApiEngine` comes later.

`services.engine` writes recaps, answers questions and judges fan art. `services.drawingEngine` orders drawings and checks them. They are the same object when one service does both.

## Access

Cloudflare Access protects everything. `/kosync/*` has an application of its own with a service token, because a reading app cannot show a login page. The server checks the Access token itself and maps the email to a user. `/kosync/*` uses the KOReader sync protocol with its own key per user. In development `AUTH_MODE=dev` signs in one local user, and the server listens on 127.0.0.1 and answers only under a name of this machine. `AUTH_MODE=access` refuses to start with the fake AI engine.

## Never in this repository

Book files, book text, covers, fan art, generated pictures, story content in prompts, tests or fixtures, addresses of the home network, and secrets. Tests use a small invented novel, `packages/shared/fixtures/tiny-novel`.
