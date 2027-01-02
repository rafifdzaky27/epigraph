# Modules

Start here. Read `ARCHITECTURE.md` (the contract) and `DECISIONS.md` (what wins when documents disagree), then find your row below. Work only in your folder. If you need a change in `packages/shared`, `apps/server/migrations`, `apps/server/src/{services,app,main,http}` or `apps/web/src/{routes,App}`, ask the coordinator: everyone depends on those.

## Commands

| Command | What it does |
|---|---|
| `npm ci` | Installs everything. Install scripts stay blocked. The native packages work without them |
| `npm run dev` | Server on `127.0.0.1:8080` and web app on `http://127.0.0.1:5173`, which passes `/api`, `/img`, `/auth`, `/kosync` and `/healthz` on |
| `npm run typecheck`, `npm run lint`, `npm run format` | TypeScript, Biome check, Biome fix |
| `npm test` | All unit tests. One project: `npx vitest run --project server`. Names: `shared`, `server`, `web` |
| `npm run build`, `npm start` | Web app, then server bundle with the web app inside `apps/server/dist`. `npm start` runs it |
| `npm run e2e` | Playwright on the built app, so run `npm run build` before. Needs `npx playwright install chromium` once |

The server reads its settings from the environment. `apps/server/.env.example` lists them. Without any, it signs in one local user, uses the fake AI engine and writes to `apps/server/data`.

## How to build a module

- The folder already has an `index.ts` with the final signatures and comments that describe the behaviour. Bodies call `notImplemented`, and their routes answer 501. Replace the bodies, keep the signatures, and add files next to `index.ts`.
- Other modules may still answer `notImplemented` while you work. In tests, replace what you call: `createTestServices()` from `apps/server/src/testing` gives an empty in-memory database with one user, a `FakeEngine` that records prompts, a queue that records jobs, a list of published events and the HTTP app.
- Test data comes from `@epigraph/shared/fixtures/tiny-novel`. Never use text from a real book.
- Throw `ApiError` with a code from `packages/shared/src/errors.ts`. Never put story text into an error or a log.
- Change data inside `transact`. Take one `nextRev` per transaction and give it to every row you change. Publish events and call `jobs.wake()` after the transaction.

## Shared

| Module | Folder | Slot | Exports |
|---|---|---|---|
| Schemas | `packages/shared/src` | Foundation | Entities (`entities`, `content`, `diagrams`), `SyncResponse`, `Op`, `api`, `AI_SCHEMAS`, `ServerStatus`, `ServerEvent`, `ERRORS` |
| Helpers | `packages/shared/src/helpers` | Foundation | `findQuote`, `createQuoteFinder`, `normalizeText`, `chapterLabel`, `chapterHeading`, `scopeLabel`, `scopeSentence`, `suggestTicks`, `chaptersUpTo`, `furthestRead`, `nextToRead`, `skippedChapters`, `notRevealedSentence`, `chapterKey`, `parseChapterKey`, `markText`, `splitMarks`, `resolveDiagram`, `uniqueSources` |
| Fixture novel | `packages/shared/fixtures/tiny-novel` | Foundation | `chapters`, `recapOutputs`, `answerOutputs`, `buildTinyNovelEpub`, `tinyNovelRows`, `fixtureIds`, `fixtureCardId`, `fixtureMysteryId`, `fixtureImage` |

`tinyNovelRows({ read })` gives the rows a device should hold for a set of ticked chapters. Use it as the expected result for the pipeline, `db/visible` and sync. Every fixture chapter has a `marker`, a phrase that occurs in no other chapter: a spoiler test searches a response or a prompt for the markers of unread chapters. The fixture has 15 sections, so `ord` 10 is Chapter 9.

## Server, `apps/server/src`

| Module | Folder | Slot | Exports | Uses |
|---|---|---|---|---|
| Database | `db` (`index`, `migrate`) | Foundation, done | `openDb`, `migrate`, `transact`, `currentRev`, `nextRev`, `holdsName` (also as the SQL function `holds_name`) | |
| Visibility | `db/visible.ts` | S1 | `visibleSql`, `setDeps`, `changedRows`, `visibleIds`, `visibleRow`, `touchChapterDependents`, `readChapterTexts`, `searchPassages`, `promptContext`, `visibleFile` | `db` |
| Sync | `sync` | S1 | `pullChanges`, `syncRoutes` | `changedRows`, `visibleIds`, `currentRev`, `serverStatus` |
| Events | `events` | S1 | `createEventBus` (done), `eventRoutes` | `currentRev` |
| Operations | `ops` | S2 | `applyOps`, `opsRoutes` | `touchChapterDependents`, `setDeps`, `jobs.enqueue`, `jobs.cancel`, `events.publish` |
| Jobs | `jobs` | S3 | `createJobQueue`, `JobError`, `jobRoutes` | `events.publish`, `engine.status` |
| Settings and status | `settings` | S3 | `serverStatus`, `settingsRoutes` | `jobs.list`, `engine.status`, `pictureQuota`, `kosyncStatus` |
| EPUB | `epub` | S4 | `parseEpub`, `kosyncDocument` | |
| Books | `books` | S4 | `importBook`, `getDraft`, `confirmBook`, `discardDraft`, `listSeries`, `changeSeries`, `findSeries`, `revealTitle`, `bookRoutes` | `parseEpub`, `kosyncDocument`, `files.put`, `storeImage`, `touchChapterDependents`, `jobs.enqueue` |
| Files | `files` | S4 | `createFileStore` | |
| AI engine | `ai` | S5 | `AiEngine`, `createEngine`, `ClaudeCliEngine`, `FakeEngine` (done) | |
| Recap and audit | `pipeline/{recap,publish,audit}.ts` | S5 | `runRecapJob`, `publishRecap`, `auditContent` | `engine.run`, `readChapterTexts`, `promptContext`, `setDeps`, `createQuoteFinder`, `markText`, `resolveDiagram`, `jobs.enqueue` |
| Questions | `pipeline/question.ts` | S6 | `askQuestion`, `runQuestionJob`, `questionRoutes` | `engine.run`, `searchPassages`, `promptContext`, `readChapterTexts`, `auditContent`, `setDeps`, `jobs.enqueue` |
| Pictures | `pictures` | S7 | `storeImage`, `describePicture`, `pictureQuota`, the request functions, four job handlers, `pictureRoutes` with `/img` | `files.put`, `visibleFile`, `promptContext`, `engine.run`, `setDeps`, `jobs.enqueue`, `events.publish` |
| Reading app sync | `kosync` | S8 | `kosyncRoutes`, `chapterAtPosition`, `kosyncStatus`, `createKosyncKey`, `kosyncKeyRoutes` | `suggestTicks`, `nextRev`, `events.publish` |
| Notifications | `push` | | `watchLimits`, `tellLimits`, `pushRoutes` | `aiStatus`, `painterOf` |
| Login | `auth` | S8 | `ensureUser` (done), `authenticate` (dev done, access open), `authRoutes` (done) | |
| AI modes | `ai-modes.ts` | | `AI_LOGIC`, `MODE_RULES`, `rulesOf`, `modeOf`, `hasNewestLogic` | |
| HTTP helpers | `http`, `app.ts`, `web.ts`, `main.ts`, `config.ts`, `services.ts` | Foundation, done | `route`, `createApp`, `loadConfig`, `Services` | all of the above |

### Rules between server modules

- **Ticks.** `read.*` operations and `confirmBook` write `reads`, call `touchChapterDependents`, and queue a `recap` job for each ticked chapter without a recap, with `dedupeKey` `recap:<chapter id>` and `ord` for the reading order. Unticking cancels waiting recaps with the same key. The time of each untick is kept in `last_changes`, and an older tick does nothing. Skipped chapters get a new rev, so that the device sees their true state.
- **The next chapter.** `planNextChapter` queues its recap after every change of the ticks, and `withNextChapter` gives the handler a `db` that shows the chapter as ticked. `services.shownDb` is then the database with the real ticks. Whatever changes what the reader sees already, such as `spreadPictures`, uses that one. `showPrepared` makes the result news at the first tick.
- **New or known.** `publishRecap` compares a new card (name, same kind) and a new mystery (question) with all rows of the owner in the same series, hidden ones too. A match gets the new content. A name or alias of a card counts when its chapters lie before the new one and are ticked. A hidden or later name counts only when it is the single main name of the card, never as an alias, because two names on one card can be the secret of that chapter. Names from the reader never count. The hidden row is never shown to the AI for this.
- **Dependencies.** Names, facts, summaries, relationships, mysteries, clues and proposed answers each depend on the chapter they were made from. A summary also depends on every chapter whose facts were in its prompt. Recaps and answers depend on every chapter they quote. A text that uses a name also depends on the chapter that first prints it (`createNameSources`).
- **Text of the reader.** A summary of the reader is a row in `card_summaries` with origin `user` and its own dependencies. `user_name` and `user_aliases` go through `holdsHiddenNameSql` before they are shown.
- **Paused jobs.** `usage_limit` and `login_required` pause all AI jobs. `ServerStatus.ai` and `resumesAt` tell the device until when.
- **Pictures.** A picture is `doubtful` when the check was not sure. Then the device gets `blurOnly: true`, only the file id of the blurred copy, no description, artist or web address. `/img/<file id>` checks the same rule on each request. A job calls `requireTicked` directly before words of the book leave the server.

## Web, `apps/web/src`

| Module | Folder | Slot | Exports | Uses |
|---|---|---|---|---|
| Hooks | `data/index.ts`, `data/types.ts` | Foundation, done with fixture data | All hooks of `DataHooks`, `imageSource`, `request` | |
| Fixture data | `data/fixture`, `data/select.ts`, `data/apply-op.ts` | Foundation, done | `fixtureHooks`, `fixtureStore`, `applyOp`, `select*` | Fixture novel |
| Sync and outbox | `data` (new files) | W1 | A second `DataHooks` on Dexie, put into `data/index.ts` | `request`, `applyOp`, `select*` |
| Offline app | `pwa` | W1 | `registerServiceWorker`, `sw.ts` | |
| Theme and components | `theme`, `ui` | W2 | `applyTheme`, tokens, the components named in `ui/index.ts` | `splitMarks`, `imageSource` |
| Shell | `shell` | W2 | `AppShell`, `ScreenError`, `watchViewport` | `applyTheme` |
| Diagrams | `diagrams` | W3 | `DiagramView` | |
| Relationship map | `screens/relationship-map` | W3 | Screen | `useRelationships`, `useCard` |
| Library, Add book, Settings | `screens/{library,add-book,settings}` | W4 | Screens | `useLibrary`, `useBookImport`, `useStatus`, `useJobs`, `useSettings`, `useCreateKosyncKey` |
| Book home, Chapters | `screens/{book-home,chapters}` | W4 | Screens | `useBook`, `useChapters`, `usePreviously`, `useSuggestion`, `useUpdatedCards`, `useMysteries`, `useRevealTitle`, `useOps` |
| Recap, Ask, Notes | `screens/{chapter-recap,ask,notes}` | W5 | Screens | `useRecap`, `useAsk`, `useNotes`, `useImage`, `useOps`, `DiagramView` |
| Cards, Card detail, Image picker | `screens/{cards,card-detail,image-picker}` | W6 | Screens | `useCards`, `useCard`, `usePicturePicker`, `useBookImages`, `useOps` |
| Reader | `screens/reader` | 0.4.0 | Screen | `useBookText`, `usePlace`, `useBookmarks`, `useCards`, `useSending` of Ask, `useOps` |
| Mysteries, Mystery detail | `screens/{mysteries,mystery-detail}` | W6 | Screens | `useMysteries`, `useMystery`, `useOps` |

### Rules for screens

- Read with hooks, change with `useOps().dispatch({ type, payload })`, create ids with `newId()`. Never call `fetch` or Dexie in a screen.
- `undefined` means "a few milliseconds more", so show nothing. `null` means "not there for this reader".
- `Page` holds the scrolling, the space for the status bar, the navigation and the keyboard. `watchViewport` gives the styles `data-keyboard`, `--keyboard` and `--view-top`. Put buttons that must stay above the keyboard into `dock`.
- Use the text fields of `ui`. A plain `<input>` for text needs `ref={blurOnLeave}`. For a field on the next screen, call `openKeyboard` inside the tap.
- Glass is for the navigation, the Menu button and its panel only.
- Build links with `paths` from `routes.ts`. The image picker reads its target from `?card=`, or `?recap=` and `?block=`. Without them it chooses the hero picture of the book.
- The recap and answer blocks are shown in the given order. `splitMarks` cuts a text at its marks. When `useCard` or `useMystery` has no row for a mark, show plain text.
- Show pictures with `imageSource(image, variant)`. It falls back to the blurred copy by itself. `held.reveal` asks for the clear one.
- `chapterLabel` never contains a title. Use `chapterHeading` only where a title may stand, it leaves a hidden one out.
- A chapter in a card or mystery can belong to another book of the series. Its row is on the device. Compare `bookId` before you link to it.
- For another reading position in a test: `fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(4) })))`.

## Tests across modules

| Module | Folder | Slot | Contents |
|---|---|---|---|
| End to end | `e2e` | Q1 | Built server with the fake engine and an empty database for each test, on phone and laptop sizes. `reading`: the whole way of a book, with untick and offline. `screens`: accessibility and width of every screen, the reading app. `reader`: pages, bookmark, end of a chapter, offline and a second device |
| Spoilers | `apps/server/src/**/*.spoiler.test.ts` | Q1 | For every reading position: no marker of an unread chapter in any response, event or prompt |
| Deployment | `deploy` | D1 | Dockerfile, Compose, backup and restore |
