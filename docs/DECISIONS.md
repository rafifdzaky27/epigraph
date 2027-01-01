# Decisions that settle conflicts between the source documents

These win over the design specification and the research notes when they disagree.

## Interface

| Topic                          | Decision                                                                                                                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Breakpoints                    | Phone: width below 768 or height below 500. Medium: 768 to 1023, side navigation and one column. Wide: from 1024, list and detail. Laptop sizes from 1360. Viewport only, never device detection              |
| Way back | A screen opened by a link shows a button with the name of the screen before it, on every width, and it stays in reach while scrolling. A tab goes on where it was left, with its scroll place; tapping the open tab leads to its first screen. What was closed with the way back is forgotten (`ui/way-back.ts`) |
| Window controls on iPad        | No control in the top left 80 x 44 px from 768 up                                                                                                                                                             |
| Icons                          | Phosphor, `@phosphor-icons/react`, imported by file path. Bold for navigation, fill for the active tab, regular elsewhere                                                                                     |
| Library | A bookshelf. The book opened last stands first with its details, other books that are being read face the reader, and the rest show their spines. A spine is a photo of the real one, see [Spines](#spines). Without a photo it has the colours of the left edge of the cover, and without a cover those of the palette. Its thickness then comes from the number of parts |
| Logo | The word "Epigraph" with two bookmarks as the feet of the letters p, `ui/logo.tsx`. The bookmarks are gold in every book. The app icon is one such p |
| Font                           | Hanken Grotesk only, self-hosted from `@fontsource-variable/hanken-grotesk`                                                                                                                                   |
| Colours                        | Only through `--color-*` tokens. Palettes: default and cover, set on `<html>` from the book record. Dark only                                                                                                 |
| Background                     | The server makes one tiny blurred picture per book, at most 4 KB, stored in the book row. No shader and no live blur of a large area. `backdrop-filter` only on the glass elements named in the specification |
| Bottom bar | Almost solid, in the glass colour of the book, and the page ends in its own colour behind it. Letters of the page never mix with the labels |
| Containers                     | Content is not wrapped in cards                                                                                                                                                                               |
| Skipped chapter                | Shows `Chapter {n}` only, because its title is unread                                                                                                                                                         |
| Scope line on Ask              | Without gaps: `Answers use {first} to {last}`. With gaps: `Answers use the {n} chapters you have ticked`                                                                                                      |
| Spoiler question               | `Keep hidden` is the filled button, receives focus first and answers Escape. `Show` is outlined                                                                                                               |
| Hidden picture                 | The browser receives only a blurred copy until the reader confirms                                                                                                                                            |
| Flows without a drawing        | Follow `wide.md` section 8 and `phone-rest.md` section 12, built from existing components                                                                                                                     |
| New book without a chosen hero | The whole cover, uncropped, over its own blur                                                                                                                                                                 |

## Runtime

| Topic          | Decision                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server address | `0.0.0.0:8080` in the container, `127.0.0.1` in development mode                                                                                                   |
| Health         | `GET /healthz` returns `{"version":"<GIT_SHA>"}` after the database is open and migrated. It never calls the AI or the internet                                    |
| Paths          | `DATA_DIR` holds `epigraph.db` and `files/`. `CLAUDE_CONFIG_DIR` holds the login. Nothing else is written except `/tmp`                                            |
| Files          | Named by SHA-256, written as `.tmp`, synced, renamed, then recorded. Never changed afterwards. Unreferenced files are kept for 24 hours                            |
| Pictures       | `GET /img/<file id>`, only for visible pictures, `private, no-store`. The browser keeps no copy of its own, because the page could not remove it after an untick. The service worker stores the pictures in the Cache API, which ignores that header, and the page deletes the hidden ones |
| Sign in again  | `GET /auth/renew?next=<local path>`                                                                                                                                |
| API calls      | `X-Requested-With: XMLHttpRequest` and `redirect: "manual"`. A 401 or an opaque redirect means the session ended                                                   |
| Token check    | A missing or invalid Access token gets 403, never 401                                                                                                              |
| Long work      | `202` with a job id. The event stream sends a heartbeat every 20 seconds and only says that something changed                                                      |
| Migrations     | Only add. A rollback runs the previous version on the newer schema                                                                                                 |
| Shutdown       | Finish or requeue within 30 seconds of SIGTERM                                                                                                                     |
| Service worker | `vite-plugin-pwa` in `injectManifest` mode with `registerType: "prompt"` and `onNeedReload` handled. It never touches `/api/`, `/auth/`, `/cdn-cgi/` or `/kosync/` |
| Access settings | `AUTH_MODE=access`, `PUBLIC_URL`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUDIENCE` for the app and `ACCESS_SYNC_AUDIENCE` for the sync application. `PUBLIC_URL` is needed and starts with `https://`, because changes are accepted only from there. The key set of the team is kept for 24 hours, so logins work while its address does not answer |
| Development mode | Answers only under a name of this machine (`localhost`, `*.localhost`, `127.0.0.1`, `[::1]`), so that no web page can point its own name at it |
| Settings files on the server | In `/opt/epigraph`, mode 0600, never overwritten by a deploy: `access.env` (the Access settings above), `workers-ai.env` (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`), `tunnel.env` (`TUNNEL_TOKEN`), `searxng.env` |
| Data on the server | `/srv/epigraph/data` and `/srv/epigraph/claude`, owned by user 10001 |

## Changes from several devices

| Topic | Decision |
| --- | --- |
| Tick and untick | An untick always counts, however late it arrives. A tick that is older than the last untick of the chapter does nothing. In doubt a chapter is unread: hiding too much does no harm |
| Clocks | "Older" follows the clock of the device, cut off at the present time of the server. A device whose clock is slow may have to tick once more after an untick on another device |
| Notes and theories | Never lost. The editor says which text it started from (`was`). When another device stored a different one meanwhile, the newer stays and the other becomes a note of its own, for a theory a note on the mystery |
| Other edits | Names, aliases and the summary of a card, the question and the status of a mystery: the last change by time wins |
| An operation the server fails on | Refused with `internal` and logged without its content, so that the ones after it go on. A fault of the database, such as a full disk, refuses nothing and the device sends everything again |
| Backup warning | The backup runs outside the container. `backup.sh` and `restore.sh test` touch `backup-ok` and `backup-test-ok` in `DATA_DIR` at the end of a good run, and the server looks at their age: 28 hours and 8 days. So a failure and a timer that never ran are both noticed. Only with `AUTH_MODE=access` |
| Login warning | `claude auth status --json` names the end of the login and uses nothing of the limits. Asked together with the limits. The app warns from 10 days before, because the login can end 3 days earlier than it says |
| Restored backup | `restore.sh apply` raises every `rev` past all numbers that were ever given out, so every device loads everything again |

## Names and other texts that can be a spoiler of their own

| Topic | Decision |
| --- | --- |
| Text of the reader that repeats the book | A name or alias that holds a hidden name of the card is hidden with it. A summary keeps the chapters of the summary that was edited. Both come back with the tick |
| New card with a known name | Joins an existing card by a name that is visible at that place in the book. A hidden or later name counts only when it is the one main name the card ever had, never an alias. Otherwise there are two cards, which a later `same_as` links |
| Pictures | Need the chapters of the subject, of its name, of the facts behind them and of every name in their description. The artist and the web address are held back together with a picture that may be a spoiler |
| Picture jobs | Check the ticks before each call of the AI, the web search and the image service. A request then ends as `ai_cancelled`. The pictures of a recap start again with the next tick |

## Pictures without asking

| Topic | Decision |
| --- | --- |
| Pictures in a recap | Every recap looks for up to three. First what the AI asked for, then illustrations that the book has in the chapter, then cards that the recap names, the ones shown least often first |
| The same picture again | Only after at least six other recaps, and never while the card has one that no recap shows. At each start and whenever the pictures of a card change, the stored ones are spread again without AI, so that recaps get a main character of their chapter. What the reader changed stays |
| Caption of a picture | The name of the card as the recap writes it. Only a picture that was searched for the words of the recap keeps those words |
| First picture of a card | Every card gets one: safe fan art, or else one drawn from the facts of the card. Each is a job of the kind `recap_pictures` whose target is the card |
| Fan art before drawing | A card is searched with three sets of words, one after the other. It is drawn only when none of them finds safe fan art. A refused search waits and never leads to a drawing |
| Order | Characters first, and those with the most facts before the others. For a card with 10 facts or more up to 48 results of each search are looked at, for others 16 |
| One face for one card | A picture that is the face of a card already, or looks almost like it, is not the first picture of another. A group picture would stand for everyone in it |
| Daily quota | 20 requests a day make 80 pictures. Half of them are kept for the reader, so at most 40 cards a day are drawn. The count covers the last 24 hours, because Cloudflare frees its quota about 24 hours after the use and not at midnight UTC as documented ([report](https://github.com/cloudflare/cloudflare-docs/issues/34137)). While it refuses, it is asked once an hour, and Settings says so |
| Blocked image search | The job of a card waits half an hour and searches again, as often as needed |
| Until there is a picture | The first letter of the name stands in its place. A picture that may be a spoiler is never shown as a portrait |
| Cards screen | Picture and name only. The text is on the card. Characters come first, and among them whoever the book says most about |
| Marks for news | Left out while more than half of the cards or mysteries are new, because then they say nothing |
| Colours of a book | The page takes the average hue of the cover, the accent its most vivid part. A cover without colour gives gold |
- A card shows a picture only when something proves that it is this character, alone: the check says who is in it (`shows`) and how good it is as a small portrait (`fit`, 1 to 5). Groups, model sheets, jokes, screenshots and pictures of somebody else never stand for a card. A description that names another character is refused without the AI.
- A card shows the scenes that its person, place or thing is in, taken from the pictures of the recaps, the latest chapter first. A picture counts only when its caption or its description names the card, so a nameless figure never stands on somebody's card. The device works this out from its own rows (`selectCardScenes`), so an unticked chapter takes its scenes along.
- A drawing is checked against the words with which it was ordered, person by person. It need not prove whom it shows, as fan art must. After a refusal the next text is written with the reason. The drawing for the card of a character shows that person alone. The drawing for the card of a thing shows no person at all, because somebody who holds it becomes the main figure.
- A recap that asked for no picture counts as outdated, so its parts are written once more.
- A card whose two drawings were both refused gets another try only when `CARD_DRAWING_VERSION` rises, also when it still shows the drawing of an earlier service. The words of the order and the reason of each refusal are kept in `refused_drawings`, on the server only.
- Characters with four facts or more get their picture before the recaps are illustrated, because those drawings use it as a reference.
- Fan art stored before that is judged again at the next start and replaced where needed. The fit is kept in `card_images.fit`.
- Pictures of chapter and part titles inside an EPUB are ornaments. They are recognised by their repeated design and taken out.
- Links to fan wikis are not shown under pictures, because those pages tell the whole story. The name of the source stays.
- The first mention of every known card in a text is a link, also when the AI did not mark it.
- A card or recap shows a picture from its own first chapter on. A picture that was found while the reader was further is judged once more (`pictures/early.ts`), by an AI that gets only what was known in that chapter. When it tells nothing new there, it needs only those chapters. Otherwise a card gets one more drawing, made from what that chapter tells, and shows it as long as the other one is hidden. `EARLY_VERSION` asks once more.
- New pictures of a recap are ordered and judged with the knowledge of its chapter, not of the whole book (`asOfChapter`).
- Every kind of card gets a picture, words for ideas too. A belief or a rank has no look, so the order chooses one scene, person or thing by which a reader remembers it, and the check asks whether that is clear and contradicts nothing. The rules for spoilers stay the same.

## Review of the whole book

- A recap sees one chapter, so names, relationships and basic words of the world can stay incomplete. After three recaps, and again after eight new ones, one job (kind `recap` without a chapter) looks at all cards of the book together.
- It adds what is missing: a summary that starts with who somebody is, a better main name, relationships, cards for words of the world, suggested answers. It merges mysteries that ask the same thing. Text, names and answers from the reader are never touched.
- The program lists the cards that need a new text: all except terms with three facts or more. Left to find them itself, the AI skipped most main characters.
- When a later chapter corrects a close family tie, for example a sister who turns out to be a daughter, the older tie is removed.
- What it concludes depends on every chapter it was given, not only on the quoted one. Unticking a chapter therefore hides more than strictly needed, and never less.
- A tie is the exception, because family trees looked empty for a reader who starts again (`pipeline/ties.ts`). It is checked once more at the first chapter where both people are known, with the text and the knowledge of that moment only. When that is enough, it depends on the chapters up to there. Otherwise it stays hidden as before.
- Acknowledgments, endorsements and captions of maps are not chapters.

## Recaps that explain (version 2)

- A recap must help somebody who is lost: who is there, where they are, what they do and why. "What happens" is a list of parts with a title for each event, and up to five parts have a picture above their text.
- A picture in a recap shows the event, the place, the creature or the thing. A portrait explains nothing there, so faces stand small in "Who is in this chapter".
- "If something is unclear" answers what a reader may ask after the chapter, as far as the text does. A rule of the world is never completed by a guess.
- Fan art for a moment is searched with short words, first the moment, then what makes it special, then the place. It is judged with the text of the recap. When nothing fits and a recap has fewer than two pictures, the moment is drawn.
- Search results that name neither the work nor anybody in it are dropped before the AI sees them, unless nothing else is left. Some engines answer with recipes and spare parts. Those that share more words with the search come first.
- Before the app draws, the AI writes the text for the image service again (`pictures/brief.ts`): how the people look and what kind of world it is, from the chapters that were read. Those chapters become dependencies of the picture. Without this the service draws suits and steel beds of our time.
- The AI is a part that can be changed. `AI_ENGINE` chooses who writes recaps and answers, `DRAWING_AI_ENGINE` who orders drawings and checks them, and `PICTURE_ENGINE` who draws. The rules, the format of the answers, the quote check and the spoiler rules belong to Epigraph and are the same words for every service. A new service is one class with `AiEngine` and one line in `ai/index.ts`.
- Each service has a queue state and limits of its own. When one is used up, the work of the other goes on. A job that needs both runs as long as one of them works, and waits at the first call that the other one refuses.
- Fan art is judged by `AI_ENGINE`, also when another service checks the drawings. A drawing was ordered from ticked chapters, but fan art can show anything, so it needs the stricter eye.
- A service takes over a kind of work only after it passed the same labelled test as the one before. `docs/AI-COMPARISON.md` has the results.
- `CodexEngine` gives the rules of a task in place of Codex's own instructions (`model_instructions_file`). That keeps the style the same and halves the input. An answer after a tool call is thrown away and asked for once more.
- `PICTURE_ENGINE` chooses who draws (`pictures/painter.ts`): `cloudflare` (`pictures/workers-ai.ts`) or `codex` (`pictures/codex.ts`), the ChatGPT plan that is signed in in `CODEX_HOME`.
- Codex shows people as they look on their cards. Up to four portraits go along with a moment, chosen from the people in its caption and in the recap of its chapter, and the text calls them reference 1, 2 and so on, never by name. Somebody without a picture gets one first. The moment depends on the chapters of every portrait that was sent.
- The text for a drawing also gets how whole peoples and ranks look and dress, from the cards of groups and terms. No fact about a single person repeats such a custom, so without this the picture breaks it.
- Codex is an agent, so it runs without a terminal, web, plugins and hooks, with an empty environment and in an empty folder. The text of a book must not be able to start anything on the server.
- `drawn_by` says which service drew a picture. When Codex takes over, everything that another service drew is drawn again, cards first. The old picture stays until the new one is right. Nothing is drawn again the other way round.
- `CODEX_DRAWS_UNTIL` in the environment opens the limits of Codex further, up to 1. Above 80% many pictures no longer come in parts. The owner uses 0.97 while the app is being developed. The limits of Claude are not touched by it.
- Codex has limits of its own, which the owner uses for other work too. Drawings that nobody waits for stop at `DRAWINGS_WAIT_FROM` of either window (80%), or at half of the session while many wait, and drawings that the reader asks for at 97%. Settings shows them apart from those of Claude.
- The app looks at its own drawings for mistakes (an extra head or arm, things of another age, another action) and draws up to two times. Without a good one the recap has no drawing.
- `SEARCH_VERSION` in `pipeline/wishes.ts`: with a higher number, recaps with fewer than two pictures search once more at the next start, and lose their old drawings.
- `DRAWING_VERSION` in `pipeline/wishes.ts`: with a higher number, the drawings of recaps are made again. The old one stays until a new one comes out right.
- `JUDGE_VERSION` in `pipeline/wishes.ts`: with a higher number, the fan art of recaps is judged once more (`pictures/judge-again.ts`). It goes only when it is poor twice, because one opinion of the AI is not reliable, and it does not come back to that moment.
- Two copies of one painting are recognised by their colours, also with a frame or cut (`pictures/same.ts`). The `phash` cannot do that: such copies were 12 apart, and two different portraits 7.
- A caption goes with its picture. When a picture is exchanged, its own description becomes the caption.
- Older recaps are written again by themselves, the latest chapter first and two at a time. The old version stays until the new one is ready. Marks, notes and ticks are not touched.

## Looks of small parts

- A card holds few facts, and for a small part often none about looks. A drawing made from the card alone then invents them and can contradict the book. So before a card with fewer than three facts about looks is drawn, an AI reads its chapters and collects what they say. Every fact needs a quote that a program finds in the chapter.
- The finished drawing is compared with these facts too, not only with the card.
- The AI also gets single paragraphs from all other chapters up to the last one of the card that name the subject, in the singular or the plural. A look is often told in passing, in a chapter from which the card has no fact.
- The check names a lasting look that a drawing lacks in a field of its own (`contrary`), and code refuses the drawing. As one rule among many it was overlooked. How closely clothes fit never counts.
- What was read (`card_looks`) also goes to scenes that show such a people or animal. For a scene nothing is taken from a later chapter.
- A drawing is compared once, when it is made. New rules do not look at old drawings again: one update made 37 such jobs, and every refused drawing costs a new one. The reader can say what is wrong with a picture instead. A drawing gets two tries in every mode.

## What the reader thinks of a picture

- **Like** makes a picture the choice of the reader (`user_hero_image_id` of a card, `recap_edits` of a recap), which nothing replaces by itself. Taking the like back lets the app replace it again.
- **Dislike** stores what is wrong (`picture_ratings`): choices for the person, clothes, place, moment and style, and up to 500 characters.
- **Regenerate** is a request like `Generate image` with `instead_of`. It draws one picture on the way of the automatic ones, with the portraits and the facts of the world, and not four on the shorter way: one that knows the reason is worth more than four that do not. The words go into the order and into the check, but the facts of the book come before them.
- A second try follows when the check refuses the first. The reader then sees both, the better one first, because they may like what the check does not. A picture that may be a spoiler stays blurred, also when it shows somebody else (`mayTell`). When the second try breaks, the first is offered alone.
- It may use the share of the account that is kept for the reader (97%).
- The old picture stays until another one is chosen, and leaves the gallery of the card then. Its rating stays.
- In a recap the order and the check follow the caption of the wish (`PictureWish`), not the one under the disliked picture, which can describe fan art of another moment.
- A portrait that is disliked for the person, or without a reason, is no model for new scenes (`hasWrongFace`). A complaint about the place or the style does not remove the face.
- A rating keeps the last words only. Those of each request stand in `picture_requests.complaint`.
- Ratings hide together with their picture when a chapter is unticked.
- Nothing learns from the ratings by itself. They show which faults come again, and that is the reason for the next AI logic.

## The world behind the people

**What went wrong (27 December 2026).** People in the drawings were right, but behind them stood green meadows, leafy trees, castles and thatched cottages, although the book describes nothing like that. The program that draws knows nothing about the book and fills everything that nobody told it with old Europe. The order for a drawing held only facts about the person and the words "an old world without machines". Nobody had told it about the land. This is not a fault of one book: it happens with every novel whose world is not ours, and also with one in space or in the future.

**Why it was expensive.** It was seen only after all pictures were there, so many had to be drawn twice. One drawing takes about three times as much of the limit as one look at it.

**The rules that follow:**

- **Know first, draw afterwards.** Before the first drawing of a book an AI reads its ticked chapters once and collects what the ground, plants, animals, weather, buildings and lamps look like (`pictures/world.ts`, tables `world_facts` and `world_reads`). Every fact has a quote that a program finds in the chapter, and the place for which it holds. A later chapter is read once too, and adds only what is new.
- Every order for a drawing and every check of one gets these facts. The order may not leave the background open. Words such as "town" or "manor" bring old Europe with them, so the order says the shape of each building. The text for the painter also lists what it may not add.
- **The check must name what does not belong** (`foreign` in `AiPictureCheck`). Asked only for a low mark when something contradicts the facts, it let a castle on a far hill, church windows and snow through. Now it has to say whether it sees such a thing, and code refuses the drawing when it does.
- What one chapter tells about a town also counts for a later chapter in the same town. Half of the room in an order is kept for facts that hold everywhere.
- A drawing uses only facts from chapters up to the last one of its subject. So it tells nothing of a later land, and it can be seen as early as before. The chapters whose facts it shows become its dependencies.
- **Look before drawing again.** When a rule changes, old drawings are looked at first, and only wrong ones are made again. The old one stays until the new one is right.
- **Try a rule on a few pictures first.** A new rule for pictures runs on a copy of the data with about ten cards and five scenes, and somebody looks at the results, before a version number rises and the whole library follows.
- `world.test.ts` holds the first rule: it fails when a new book gets a drawing before its world was read.

## When the Claude limit is near or reached

- From 80% of the session limit recaps and their pictures wait for the reset, so that questions keep some room. At the full limit questions wait as well.
- **Adding a book in the middle must not use up a limit** (requirement of 27 December 2026). All recaps are written first, because they need little: about 0.5% of a session each, or 1% when the double allowance ends in January. Their pictures need much more, together more than a session. So while more than ten picture jobs wait, they stop at half of the session of each AI (`SESSION_FOR_MANY_PICTURES`) and go on after its reset. The pictures of one new chapter are fewer and keep the line of 80%. The step where the reader ticks chapters says how long it takes.
- The weekly limit has two such lines. From 88% old recaps are not written again and cards get no new pictures. From 95% new recaps wait too.
- What is left of a week is lost at its reset. In the last 36 hours the line of 88% and the own share of 20% do not count, and new recaps and waiting work run until 98%. The last 2% answer questions. The line of 80% of the session stays.
- Settings shows the real limits. The server asks `claude -p /usage`, which uses no tokens: when somebody opens the app, at most once a minute, and every five minutes while jobs wait. Events of the own calls alone get old, because other programs use the same account.
- Pictures from the web are checked in two steps. The small model looks at all of them, and the main model only at the best three that would be shown. A picture needs a clear "safe" from both. The results of a search that the reader started go to the main model alone, because the reader sees every one of them.
- The check gets only the facts that matter for the subject, how the main characters look, and the names of everybody else.
- A look that the facts leave open is the choice of the artist. A power, a glow, a sign on the skin, a special weapon, or a uniform on somebody without that rank is a doubt, and then the picture is not shown.
- For a character with fewer than ten facts only results that name the character reach the AI. A name that is also an ordinary word counts only beside the title, the series or the author.
- The AI looks at a picture only once for the same card. What it only doubted is looked at again when the card has more facts. A card is searched again at four and ten facts or with a new name, at most three times, also when it shows a drawing.
- Every place that shows waiting work says so and names the time. Work goes on by itself at the reset, and the notice disappears without news from the server.

## Books of a series

- The place of a book in its series is a decimal number of the reader's choice, such as 0.5 or 2.5 (`books.series_place`). Two books of a series cannot have the same one. An omnibus keeps its range of numbers for display.
- A recap or a card of a book knows this book up to its chapter and the ticked chapters of the books with a lower number. The order in which the books were added or read does not matter.
- A picture of a book is made with what was known in that book. Reading book 2 never draws the pictures of book 1 again.
- Moving a book, or adding an earlier one, writes no recap again. What was hidden or shown changes at once, because it follows from the chapters it depends on.
- **The story so far** tells an earlier book on one page (`pipeline/story-plan.ts`, `pipeline/story.ts`). It exists only when the series has a later book, so a single book costs nothing.
  - The page is part of the row of its book (`Book.story`), so every device has it without a connection. It depends on all chapters it knows, and one unticked chapter hides it. Ticking the chapter again brings it back without AI work.
  - First it holds the summaries of the last three recaps, which costs nothing. The AI replaces that with the whole book when the book is finished and its recaps are there, or once when the reader begins the next book before that. It needs at least four recaps.
  - The AI gets the recaps and the cards as they were known at the end of that book, never a later book and never what the reader wrote. It takes about 45 seconds and two calls.
  - The result passes the spoiler check. Only what the check refuses is written again, up to twice, and then left out. Writing the whole page again brought a new mistake each time.
  - Writing waits at the same limits as a recap. Home shows the end of the last book until three chapters of the new one are read, then only a link.
- The series comes from the file. Without it the server asks Wikidata by title and author, then the own search engine once. Both only suggest, and the reader confirms. Without `WIKIDATA_URL` and `SEARXNG_URL` nothing is asked.
- **Ask is one conversation for the whole series.** An answer uses the ticked chapters of every book of it, also of later ones, because the reader asks what they know now. The questions of all books stand in one list, and each one from another book says where it was asked.
- A card says since which chapter it is known and names the chapter of each fact, also in other books of the series. So the reader sees when they learned something.
- Outside a book, a chapter is named with its book: "Book 2.5, Chapter 3".

## Reading the book in Epigraph

| Topic | Decision |
| --- | --- |
| Why | A name, a question or a note is one tap away from the sentence. A reading app beside Epigraph can only send its position, and that link broke often. The KOReader protocol stays as it is, with no work planned on it |
| Text on the device | The device gets the text of the whole book, also of unread chapters. It is the reader's own book, and a page has to open without a connection. **Only the reading screen and its contents use it.** Everything made from the book still follows the ticks. Nothing unread goes to an AI, except the next chapter, see below |
| Source | Read from the stored EPUB when a device asks (`books/text.ts`), with the pictures of the book. `TEXT_VERSION` rises when the format changes, and devices then load it again |
| Ticks | Reading never ticks. The end of a chapter offers it, because a tick uses the AI limit. Chapters before it that are still open are ticked with it, and the button says so |
| Names | Found by code in the text, from the cards that are visible. The card shows what is known from the read chapters, not up to the open page, with the three newest facts and their chapters. A name without a card says that it is new |
| Turning pages | A swipe, the arrow keys, the wheel, or the buttons that show while a mouse moves. A tap never turns a page, because it opens names and shows the bars, and a finger rests at the edge. The sheet that folds over is made of copies of the pages (`curl.ts`, geometry in `fold.ts`), prepared while the reader reads. It follows the finger and lies still at most 300 ms after it is let go, and the next swipe does not wait for that. What the screen shows about the page is worked out when the sheet lies still |
| Panels | A sheet from below on a phone, which closes by pulling it down. From 1000 px on a panel lies over one side of the pages and never changes their layout, so the words stay where the reader left them. The mark on an open name stays inside its letters, because Safari moves every line of a page for a shadow at its edge |
| One tap on the page | Shows the bars: close, contents, text, bookmark, the number of the page and Ask. There is no slider, the contents lead to another place |
| Selected words | A tap lets go of them before it does anything else, and whatever opens does too. iOS keeps every tap for a selection that is left under a sheet |
| Ask, notes, mysteries | Use the same operations and the same limits as the other screens. The Ask panel shows all questions about the series, with the newest in sight, and shares the unsent words with the Ask screen |
| Pictures of the recap | Small in the margin of a read chapter, beside the words they belong to, and once more in a row at its end, where nobody misses them |
| The next chapter | Its recap, cards and pictures are made before its tick, while the reader reads it (`pipeline/ahead.ts`). Always one chapter: the first one after the last ticked one, in the book that was ticked last. It uses no more AI than the tick would, only earlier. A reader who stops has paid for one chapter. It waits behind all other work and at the limits of improvements |
| What is prepared stays hidden | It is stored like everything else and depends on its chapter, so no device, answer, card or count gets it before the tick. Only the job itself works on a database that shows the chapter as ticked (`db/as-if-read.ts`). A card that the reader knows gets its picture from the read chapters only. From the first tick on, everything counts as new |
| Place | An offset in the characters of a chapter, so it fits every screen and text size. It is kept on the device at every page, and sent at most every 30 seconds and when the book is closed. A place that is further on another device is offered, never taken on its own |
| Page numbers | Counted for the screen and text size at hand, one chapter at a time while the reader rests. They are estimates until then |
| Pictures of the book | White paper that touches the border is made transparent on the device (`paper.ts`), so one stored file fits every theme and works offline. Parts that are only ink turn light on a dark page. A picture that fills its page stays as it is, and the viewer shows the original |
| Not in it | Front and back matter that is not a chapter, footnotes as pop-ups, search in the text, highlights in colours |

## AI use of a book

| Topic | Decision |
| --- | --- |
| Modes | Low, Medium and High, chosen as the last step of Add book and stored in `books.ai_mode`. Fixed for the book, because a change in the middle would mix two kinds of recaps. `MODE_RULES` in `ai-modes.ts` is the only place with the differences |
| What no mode touches | Ticks, quote check, name check, spoiler check and both looks at fan art. A cheaper mode says and shows less, and is not wrong more often |
| Low | No scene by scene version. Two wishes of a recap are searched, with one set of words. Cards from four facts on get fan art and are never drawn |
| Medium | Full recaps. Cards from two facts on are searched, and from four on drawn when there is no fan art |
| High | Everything, as before the modes. Books that were there already have this mode |
| Look at the whole book | Every 25, 12 or 8 recaps, and always when the last chapter has its recap |
| Effort | `medium` for all calls of Claude, `low` for the first look at fan art |
| New logic | Work for old books starts only when their `ai_logic` is the newest one. So an update by itself starts no AI work for them |
| Estimates | In sessions of 5 hours and in weeks, because the session decides how long a reader waits. `sessionsUntilReady` counts with the shares at which work stops. The numbers are in `books/estimates.ts`, outside the frozen AI logic, so real use may correct them at any time |
| Use of a book | `ai_calls` stores book, mode, logic and effort of every call, and each drawing. Claude: tokens at API prices as a part of a week. Codex tells no tokens for drawings, so its share is an estimate for each call and drawing |

## Removing a book

- "Remove book" stands at the end of Home and always asks first. It needs a connection.
- The ticks are deleted, waiting jobs are cancelled, and the book leaves every device. Its rows stay in the database with `deleted_at`, so a mistake can be repaired by hand.
- The same file can be added again and then starts as a new book.

## Spines

An EPUB contains the front of a book and never its spine, and no service offers photos of spines. So the job `book_spine` looks for one on the web, once for each book.

| Step | How | AI |
|---|---|---|
| Search | Two searches for title and author, "book spine" and "dust jacket" | no |
| Choice of ten photos | Words of the result first, then colours shared with the cover. Copies and photos of only the front are left out | no |
| Which photo, and where | One answer about all ten, the edition of the cover first | yes |
| Exact corners | One answer about the best photo, enlarged. Up to two more when the photo was taken from the side | yes |
| Cutting out | Perspective is removed in code, 640 pixels high | no |

- A try with seven books took 7,500 to 10,000 input and 900 to 1,700 output tokens for each. A smaller model chose worse and wrote more.
- It runs after recaps and before their pictures, which can take hours for a long book. It stops at the same limits as recaps. A blocked search goes on 30 minutes later.
- A book without a result is not searched again. `spine_searched_at` marks it, and setting that to null starts a new search with the next start of the server.
- Nothing is drawn. Where the edition of the cover is not found, another edition of the same book is right too.
