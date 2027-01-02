# Epigraph: product requirements

| | |
| --- | --- |
| Status | For review by the owner |
| Version | 1.0, 27 December 2026 |
| Product | In daily use by one reader since 25 December 2026 |
| Sources | The approved requirements of 25 December 2026, the code on `main`, [ARCHITECTURE.md](ARCHITECTURE.md), [DECISIONS.md](DECISIONS.md), [AI-COMPARISON.md](AI-COMPARISON.md) |

This document says what Epigraph is for, what it must do and how it is built. When it disagrees with `DECISIONS.md`, `DECISIONS.md` wins.

**Status words:** *Done* is live and tested. *Partly* is live with a gap that is named. *Later* is agreed but not built.

## Contents

1. [Summary](#1-summary)
2. [Goals and scope](#2-goals-and-scope)
3. [Stakeholders](#3-stakeholders)
4. [Use cases](#4-use-cases)
5. [Functional requirements](#5-functional-requirements)
6. [Non-functional requirements](#6-non-functional-requirements)
7. [Spoiler rules](#7-spoiler-rules)
8. [Architecture](#8-architecture)
9. [Activity diagrams](#9-activity-diagrams)
10. [States](#10-states)
11. [Data model](#11-data-model)
12. [AI services](#12-ai-services)
13. [Interfaces](#13-interfaces)
14. [Security and privacy](#14-security-and-privacy)
15. [Matrices](#15-matrices)
16. [Decisions](#16-decisions)
17. [Known gaps and what comes later](#17-known-gaps-and-what-comes-later)
18. [Glossary](#18-glossary)

## 1. Summary

**Problem.** Long fantasy and science fiction novels have many characters, invented words and open questions. Readers lose the plot, cannot picture the world, and risk a spoiler with every web search. A long chat with a general AI helps, but recaps, family trees and mysteries get buried in it, its pictures often do not fit, and nothing stops it from telling what comes later.

**Product.** Epigraph is a private companion for reading a novel, in its own reading screen or beside another reading app. The reader uploads an EPUB and ticks the chapters they have finished. Epigraph then writes recaps, keeps cards of people and places, tracks mysteries, answers questions and finds or draws pictures.

**The promise.** It uses only the chapters that are ticked. Everything else that was made from the book stays hidden on the server. Pages that were not read yet can only be opened as pages.

## 2. Goals and scope

### Goals

| ID | Goal | How we know |
| --- | --- | --- |
| G1 | Continue a novel without opening another AI chat | The reader follows a whole book with Epigraph alone |
| G2 | No spoilers | No text of an unticked chapter reaches an AI, and a device shows it only as pages of the book. Tests check it at every reading position |
| G3 | Help the imagination | Recaps show the scene, the place or the creature, not only faces |
| G4 | Feel instant | Every screen opens from data on the device, also offline |
| G5 | No new monthly cost | Only subscriptions the owner has already, a free quota and the owner's own server |
| G6 | Not tied to one AI | Each kind of AI work can change its service with a setting |

### Scope

| In scope | Out of scope | Later |
| --- | --- | --- |
| EPUB files without DRM, also to read them in the app | | Open source release |
| One reader, several devices | DRM and paper books | Demo for a friend, without live AI |
| Recaps, Ask, cards, map, mysteries, notes, pictures | Asking while offline | Book packs: export and import between friends |
| Books of one series share cards and mysteries | Sign-up, payment, user management | AI packages, spoiler guard levels, a paid API or a self-hosted model |
| Reading position from KOReader-compatible apps | Native phone apps | |

### Assumptions and constraints

- The reader owns the book file. Books, covers and pictures never enter the repository.
- The AI already knows famous novels. Leaving text out is not enough, so its answers are checked too.
- The subscription limits are shared with other programs of the owner. Work must wait and go on without losing anything.
- The server can lose power at any moment.
- Fan art is stored for private use only. A public version needs other rules for it.

## 3. Stakeholders

One person holds the first four roles today. They are kept apart because their interests differ, and because a public version would split them.

| Stakeholder | What they want | Influence | Interest | How we involve them |
| --- | --- | --- | --- | --- |
| Reader | No spoilers, quick help, fitting pictures | High | High | Uses the app daily, reports what is wrong |
| Product owner | A useful product, no new cost | High | High | Decides scope, looks and priorities |
| Developer | Clear rules, code that can be changed safely | High | High | Works from this document and `DECISIONS.md` |
| Operator | A server that heals itself, backups, simple updates | Medium | High | `deploy/README.md`, watchdog, status in Settings |
| AI providers (Anthropic, OpenAI) | Use within their terms and limits | High | Low | Only their own programs and logins are used |
| Cloudflare | Use within the free plan | High | Low | Tunnel, Access, optional image service |
| Fan artists | Credit, no redistribution | Medium | Medium | Artist and source are stored, pictures stay private |
| Authors and publishers | Their text is not spread | Medium | Medium | The text stays on the owner's server and devices, and goes only to the chosen AI |
| Friend with a demo (later) | Try it with their own book progress | Low | Medium | Demo without live AI |
| Open source users (later) | Easy install, their own AI account | Low | Medium | Neutral architecture is prepared |

### Stakeholder map

```mermaid
quadrantChart
    title Influence and interest
    x-axis Low interest --> High interest
    y-axis Low influence --> High influence
    quadrant-1 Work with closely
    quadrant-2 Keep satisfied
    quadrant-3 Watch
    quadrant-4 Keep informed
    Reader: [0.93, 0.90]
    Product owner: [0.80, 0.96]
    Developer: [0.72, 0.80]
    Operator: [0.82, 0.60]
    AI providers: [0.18, 0.88]
    Cloudflare: [0.28, 0.72]
    Fan artists: [0.42, 0.40]
    Authors and publishers: [0.36, 0.56]
    Friend with demo: [0.58, 0.20]
    Open source users: [0.68, 0.32]
```

### Responsibilities (RACI)

R does the work, A answers for it, C is asked, I is told.

| Activity | Product owner | Developer | Operator | Reader |
| --- | --- | --- | --- | --- |
| Decide scope and priorities | A, R | C | I | C |
| Choose the look | A, R | C | I | C |
| Build and test | A | R | C | I |
| Change a spoiler rule | A | R | I | C |
| Change the AI for a kind of work | A | R | C | I |
| Deploy and roll back | I | C | A, R | I |
| Back up and restore | I | C | A, R | I |
| Sign in to an AI or to Cloudflare | A, R | I | C | |
| Judge recaps and pictures | A | C | | R |

## 4. Use cases

### Actors

| Actor | Kind | Description |
| --- | --- | --- |
| Reader | Person | Reads novels and uses the app on phone, tablet and laptop |
| Operator | Person | Installs, updates and repairs the server |
| Reading app | System | Sends the reading position with the KOReader sync protocol |
| Text AI | System | Writes recaps, answers questions, checks them for spoilers and judges fan art |
| Drawing AI | System | Orders drawings, draws them and checks them |
| Picture search | System | SearXNG, which asks several search engines |

### Use case diagram

```mermaid
flowchart LR
    reader(("Reader"))
    app(("Reading app"))
    operator(("Operator"))
    text(("Text AI"))
    draw(("Drawing AI"))
    search(("Picture search"))

    subgraph epigraph["Epigraph"]
        uc1(["UC-01 Add a book"])
        uc2(["UC-02 Tick chapters"])
        uc3(["UC-03 Accept a reading position"])
        uc4(["UC-04 Read a recap"])
        uc5(["UC-05 Ask a question"])
        uc6(["UC-06 Look up a card or relationship"])
        uc7(["UC-07 Edit a card"])
        uc8(["UC-08 Choose a picture"])
        uc9(["UC-09 Track a mystery"])
        uc10(["UC-10 Write a note"])
        uc11(["UC-11 See limits and change settings"])
        uc12(["UC-12 Connect a reading app"])
        uc13(["UC-13 Remove a book"])
        uc19(["UC-19 Read the book"])
        uc14(["UC-14 Write a recap"])
        uc15(["UC-15 Illustrate recaps and cards"])
        uc16(["UC-16 Check for spoilers"])
        uc17(["UC-17 Update the server"])
        uc18(["UC-18 Back up and restore"])
    end

    reader --- uc1 & uc2 & uc3 & uc4 & uc5 & uc6 & uc7 & uc8 & uc9 & uc10 & uc11 & uc12 & uc13 & uc19
    app --- uc3
    operator --- uc17 & uc18
    uc2 -. "starts" .-> uc14
    uc3 -. "extends" .-> uc2
    uc19 -. "extends" .-> uc2
    uc14 -. "includes" .-> uc16
    uc5 -. "includes" .-> uc16
    uc14 -. "starts" .-> uc15
    uc5 -. "can lead to" .-> uc9
    uc14 --- text
    uc16 --- text
    uc15 --- draw
    uc15 --- search
    uc8 --- search
    uc8 --- draw
```

Mermaid has no use case shape. Circles are actors, rounded boxes are use cases.

### Use case descriptions

#### UC-01 Add a book

| | |
| --- | --- |
| Actor | Reader |
| Goal | Get a novel into the library with the right chapters and the present position |
| Before | The reader is signed in and has an EPUB without DRM, at most 100 MB |
| Main flow | 1. The reader chooses the file. 2. The server reads the chapters, the cover and the pictures. 3. The app shows the chapter list with hidden titles. 4. The reader corrects kinds or numbers if needed. 5. The reader confirms the series and the number that the file or the internet suggests, chooses others, or says that there is none. 6. The reader answers "Where are you now?" 7. The reader chooses how much AI the book may use, with an estimate for each mode. 8. The book appears in Library, and recaps are queued in reading order |
| Other flows | 2a. DRM, a damaged file or no chapters: the reason is shown and nothing is kept. 2b. The same file exists: the app offers the book that is there. 6a. "I have not started yet": nothing is ticked and no AI runs |
| After | The book is active and on every device |

#### UC-02 Tick chapters

| | |
| --- | --- |
| Actor | Reader |
| Goal | Tell Epigraph what has been read, also with gaps |
| Before | An active book |
| Main flow | 1. The reader ticks one chapter, or everything up to a chapter. 2. The device shows what is known at once. 3. The server queues a recap for each ticked chapter that has none |
| Other flows | 1a. The reader unticks: everything that depends on the chapter disappears on every device, and a waiting recap is cancelled. 1b. Ticked again: it comes back without new AI work. 2a. Offline: the change waits on the device |
| After | Only content whose chapters are all ticked is visible |

#### UC-03 Accept a reading position

| | |
| --- | --- |
| Actors | Reading app, Reader |
| Goal | Save the reader from ticking by hand |
| Before | UC-12 is done and the book is known |
| Main flow | 1. The reading app sends its position. 2. The server finds the chapter that is open. 3. Home suggests ticking the chapters before it. 4. The reader accepts |
| Other flows | 1a. The document is unknown: the position is kept until the book is added. 4a. The reader dismisses it: no suggestion until a new position arrives |
| After | A position alone never ticks a chapter |

#### UC-04 Read a recap

| | |
| --- | --- |
| Actor | Reader |
| Goal | Understand what happened, who was there and why |
| Before | The chapter is ticked and its recap is ready |
| Main flow | 1. The reader opens the chapter. 2. The recap shows what happens in titled parts with pictures, who is in the chapter, what is easy to miss, and what may be unclear. 3. A marked name opens its card, a marked question its mystery |
| Other flows | 1a. Not ready: the page names the state and the time when work goes on. 1b. Held by the spoiler check: it stays hidden until the reader confirms. 2a. A picture does not fit: the reader changes or removes it |
| After | Nothing changes, except choices about pictures |

#### UC-05 Ask a question

| | |
| --- | --- |
| Actors | Reader, Text AI |
| Goal | Get an answer from the chapters that were read |
| Before | At least one chapter is ticked and the device is online |
| Main flow | 1. The reader writes a question. 2. The server collects passages, cards and recaps of ticked chapters. 3. The AI answers with quotes. 4. Code compares the quotes with the book. 5. A second call checks for spoilers. 6. The answer appears with its chapters |
| Other flows | 3a. Not revealed yet: a fixed sentence and checked clues appear, and the reader can save them as a mystery. 5a. The check finds something: the answer is made again or held back. 3b. The limit is reached: the question waits and the time is shown |
| After | The question and its answer are kept and follow the ticks |

#### UC-06 Look up a card or relationship

| | |
| --- | --- |
| Actor | Reader |
| Goal | Remember who or what something is |
| Main flow | 1. The reader opens Cards or taps a marked name. 2. The card shows its picture, summary, scenes, development by chapter, relationships, mysteries and notes. 3. The reader opens the map to see how people belong together |
| Other flows | 1a. The card has no visible fact: it does not appear at all |

#### UC-07 Edit a card

| | |
| --- | --- |
| Actor | Reader |
| Goal | Correct or complete a card |
| Main flow | 1. The reader changes the name, the aliases or the summary. 2. The device stores it and sends it later. 3. The AI never overwrites it |
| Other flows | 1a. The reader goes back to the text from the book. 2a. Two devices changed the same field: the last change wins |

#### UC-08 Choose a picture

| | |
| --- | --- |
| Actors | Reader, Picture search, Drawing AI |
| Goal | A better picture for a card, a recap or the book |
| Main flow | 1. The reader opens the picker. 2. The app searches for fan art and checks each result. 3. Clear results are shown, doubtful ones are blurred. 4. The reader chooses one. 5. A copy is stored with its artist and source |
| Other flows | 2a. Nothing fits: the reader generates four pictures. 3a. The reader confirms and sees a blurred one. 4a. The reader pastes a link. 2b. The quota is used up: the app says when it is free again. 1a. The reader dislikes the picture that is there and says why: the app draws a new one with these words, and the reader chooses between both |

#### UC-09 Track a mystery

| | |
| --- | --- |
| Actor | Reader |
| Goal | Keep an open question with its clues |
| Main flow | 1. A mystery comes from a recap, from an answer or from the reader. 2. Later chapters add clues with quotes. 3. The AI suggests an answer when the book gives one. 4. The reader accepts it, and the mystery is solved |
| Other flows | 3a. The reader rejects the suggestion. 2a. The reader adds a clue or a theory. 4a. The chapter of the answer is unticked: the mystery opens again |

#### UC-10 Write a note

| | |
| --- | --- |
| Actor | Reader |
| Goal | Keep own thoughts beside a book, chapter, card or mystery |
| Main flow | 1. The reader writes. 2. The note is stored on the device at once and synced |
| Other flows | 2a. Another device changed the same note: both texts are kept |

#### UC-11 See limits and change settings

| | |
| --- | --- |
| Actor | Reader |
| Goal | Know what the app is waiting for, and set it up |
| Main flow | 1. Settings shows the used share of each AI, the reset times, the queue, the picture quota and the reading app. 2. The reader changes the text size, unread titles or which pictures are shown |
| Other flows | 1a. A login has ended: the steps to sign in on the server are shown |

#### UC-12 Connect a reading app

| | |
| --- | --- |
| Actors | Reader, Reading app |
| Goal | Let the reading app send its position |
| Main flow | 1. The reader makes a sync key. 2. The app shows the address, name and key once. 3. The reader enters them in the reading app |
| Other flows | 1a. A new key replaces the old one at once |

#### UC-13 Remove a book

| | |
| --- | --- |
| Actor | Reader |
| Goal | Take a book off every device |
| Before | The device is online |
| Main flow | 1. The reader chooses Remove book. 2. The app asks. 3. Ticks are deleted, jobs are cancelled and the book leaves every device |
| Other flows | 2a. The reader keeps it. 3a. A mistake: the rows are still in the database and can be repaired by hand |

#### UC-19 Read the book

| | |
| --- | --- |
| Actors | Reader |
| Goal | Read on, with the companion one tap away |
| Before | The book was added |
| Main flow | 1. Home opens the book at the last place. 2. The reader turns pages. 3. A tap on a name shows its card up to the read chapters. 4. At the end of a chapter the reader marks it as read and goes on |
| Other flows | Another device is further: the app offers its place. Turned on without marking: nothing is ticked. No connection: the text is on the device |
| After | Place and bookmarks are on every device. A tick starts the recap |

#### UC-14 Write a recap (system)

| | |
| --- | --- |
| Actors | Text AI. Started by UC-02 |
| Main flow | 1. The job sends one chapter with the visible cards and mysteries. 2. The AI returns the recap, facts, relationships, clues and picture wishes, with quotes. 3. Code drops what has no matching quote. 4. UC-16 checks it. 5. Everything is published in one transaction. 6. UC-15 starts |
| Other flows | 1a. The limit is near: the job waits until the reset. 2a. Failure: three tries in all, then "Try again" |

#### UC-15 Illustrate recaps and cards (system)

| | |
| --- | --- |
| Actors | Picture search, Text AI, Drawing AI |
| Main flow | See [the activity diagram](#93-find-or-draw-a-picture) |

#### UC-16 Check for spoilers (system)

| | |
| --- | --- |
| Actor | Text AI |
| Main flow | A second call compares every sentence with the chapters it came from. It returns verdicts only, never reasons, because a reason could be a spoiler itself |
| Other flows | Marked parts are written again or held back |

#### UC-17 Update the server and UC-18 Back up and restore

| | |
| --- | --- |
| Actor | Operator |
| Main flow | One command builds, backs up, copies, starts and checks the new version. A backup runs every night, and a restore test every Sunday |
| Other flows | The new version does not answer: the previous one is started again |

## 5. Functional requirements

Priority follows MoSCoW: **M** must, **S** should, **C** could.

| ID | Requirement | Priority | Status | Use case |
| --- | --- | --- | --- | --- |
| **Books and progress** | | | | |
| FR-01 | Upload an EPUB and split it into prologue, chapters, interludes and parts | M | Done | UC-01 |
| FR-02 | Refuse DRM, damaged and duplicate files with a clear reason | M | Done | UC-01 |
| FR-03 | Let the reader correct the kind and number of a chapter before the book is added | S | Done | UC-01 |
| FR-04 | Tick single chapters, several at once, and everything up to a point. Gaps are allowed | M | Done | UC-02 |
| FR-05 | Hide everything that depends on an unticked chapter, and bring it back without AI work | M | Done | UC-02 |
| FR-06 | Hide titles of unread chapters and parts until the reader asks for them | M | Done | UC-02 |
| FR-07 | Accept positions from a reading app and suggest ticks, never tick alone | S | Done | UC-03, UC-12 |
| FR-08 | Group books in a series that shares cards, mysteries and questions | S | Done: tested with invented books, also with numbers such as 2.5 and books added out of order, and used with a real second book | UC-01 |
| FR-47 | Tell the earlier books of a series on one page, "The story so far", when the reader begins the next one | S | Partly: built and tested. The text was tried with a real first book and an invented second one | UC-01 |
| FR-50 | Choose Low, Medium or High AI use for a book, with an estimate before and the use so far after | S | Done, the estimates wait for a first whole book | UC-01, UC-11 |
| FR-09 | Remove a book after a confirmation | S | Done | UC-13 |
| **Recaps** | | | | |
| FR-10 | Write a recap by itself after a chapter is ticked | M | Done | UC-14 |
| FR-11 | Explain in titled parts: what happens, who is there, what is easy to miss, what may be unclear | M | Done | UC-04 |
| FR-12 | Show "Previously on" from the latest three read chapters | S | Done | UC-04 |
| FR-13 | Draw diagrams from checked facts for families, positions, order and places | S | Done | UC-04 |
| FR-14 | Improve old recaps by themselves when the format gets better, and keep the old one until then | C | Done | UC-14 |
| **Ask** | | | | |
| FR-15 | Answer free questions with the chapters they come from | M | Done | UC-05 |
| FR-16 | Say "not revealed" with a fixed sentence and checked quotes, and offer to save a mystery | M | Done | UC-05, UC-09 |
| FR-17 | Cancel, retry and keep earlier questions | S | Done | UC-05 |
| **Cards and map** | | | | |
| FR-18 | Keep cards for characters, places, groups, creatures, objects and terms | M | Done | UC-06 |
| FR-19 | Update cards with each chapter, and show the development by chapter | M | Done | UC-06 |
| FR-20 | Edit name, aliases and summary. The AI never overwrites them | M | Done | UC-07 |
| FR-21 | Show relationships, a family tree and a map | S | Done | UC-06 |
| FR-22 | Link two cards that turn out to be one person without merging them | M | Done | UC-06 |
| FR-23 | Show the scenes that a card appears in | S | Done | UC-06 |
| **Pictures** | | | | |
| FR-24 | Search fan art first. Draw only when none fits | M | Done | UC-15 |
| FR-25 | Check every picture for the right subject, quality and spoilers | M | Done | UC-15 |
| FR-26 | Show the event, place or creature in a recap, not only a portrait | M | Done | UC-04, UC-15 |
| FR-27 | Draw people as they look on their cards | S | Done | UC-15 |
| FR-48 | Draw the land, plants, animals and buildings of the book, read from its text before the first drawing | M | Done | UC-15 |
| FR-28 | Blur doubtful pictures until the reader confirms. The clear file is not sent before | M | Done | UC-08 |
| FR-29 | Choose, generate, paste or remove a picture | S | Done | UC-08 |
| FR-51 | Like or dislike a picture. A liked one stays. Regenerate a disliked one with what the reader says is wrong | S | Done | UC-08 |
| FR-30 | Store artist and source with each picture that has them | M | Done | UC-08 |
| FR-31 | Use the cover and pictures inside the EPUB. Open them with their chapter | S | Done | UC-01 |
| FR-32 | Never give the same picture to two cards | S | Done | UC-15 |
| FR-33 | Let the reader hide AI pictures or all pictures | S | Done | UC-11 |
| **Mysteries and notes** | | | | |
| FR-34 | Collect open questions with clues by chapter | M | Done | UC-09 |
| FR-35 | Suggest an answer when the book gives one. The reader decides | M | Partly: a few answered mysteries stay open without a suggestion | UC-09 |
| FR-36 | Let the reader add mysteries, clues, theories and a solution | S | Done | UC-09 |
| FR-37 | Notes on a book, chapter, card or mystery, never changed by AI | M | Done | UC-10 |
| **System** | | | | |
| FR-38 | Work offline with everything that is already there, and send changes later | M | Partly: pictures that were not loaded before show an empty box | All |
| FR-39 | Keep several devices the same without losing text of the reader | M | Done | All |
| FR-40 | Show the true limits, the queue and the time when work goes on | M | Done | UC-11 |
| FR-49 | Warn when the nightly backup or its weekly test did not work, and before the AI login ends | S | Done | UC-11 |
| FR-41 | Pause at a limit and go on by itself | M | Done | UC-14, UC-15 |
| FR-46 | Add a book in the middle without using up an AI limit: recaps first, then the pictures in parts, with the expected time shown before | M | Built, tested with a simulation of 32 chapters and 150 picture jobs. Not yet used with a real new book | UC-14, UC-15 |
| FR-42 | Choose the AI for texts, for ordering and checking drawings, and for drawing, each by a setting | S | Done | |
| FR-43 | Install to the home screen of phone, tablet and laptop | S | Done | |
| FR-52 | Read the book in the app: turn pages or scroll, go on at the last place on any device, set bookmarks | M | Done | UC-19 |
| FR-53 | Open the card of a name, ask, and save a note or a mystery from the page, without AI for the names | S | Done | UC-19 |
| FR-54 | Tell each device that wants it when a limit of an AI is nearly used up, once until the reset | S | Done | UC-11 |
| FR-44 | Export a book with its content and import it at a friend's | C | Later | |
| FR-45 | Packages that trade cost for quality, and levels of the spoiler guard | C | Later | |

## 6. Non-functional requirements

| ID | Quality | Requirement | How it is checked | Status |
| --- | --- | --- | --- | --- |
| NFR-01 | Spoiler safety | No text, title, name, picture or number of an unticked chapter in any response, event or prompt | Every chapter of a test novel has a marker phrase. Tests search responses and prompts for it, partly with random reading positions | Met in tests |
| NFR-02 | Spoiler safety | Free text of the AI is checked by a second call, and by quotes in code | Trials with trick questions and labelled spoilers | Met, not perfect: AI judgement can vary |
| NFR-03 | Speed | Screens render from the device and never wait for the network | Architecture rule, browser tests with the network off | Met |
| NFR-04 | Speed | The first load on a new device feels quick | Not measured yet | Gap: reported as a bit slow |
| NFR-05 | Speed | A usual question is answered in about 10 seconds. Hard limit 120 seconds | Risk trial on 25 December 2026: 5 to 10 seconds | Not measured again since |
| NFR-06 | Reliability | Sudden power loss loses no confirmed change | WAL with `synchronous=FULL`, files renamed after sync, jobs resume. A real power cut on 26 December 2026 left the database intact | Met |
| NFR-07 | Reliability | A crash or a hanging container repairs itself | Restart policy, health check, watchdog after three failed checks | Met |
| NFR-08 | Recoverability | At most 24 hours of server data are lost. A restore is proven every week | Nightly encrypted backup, restore test on Sundays | Partly: no copy away from the server yet. The app warns when a backup or the weekly test did not work |
| NFR-09 | Security | Nothing is reachable without login. The server publishes no port | Cloudflare Access plus an own token check, tunnel only | Met |
| NFR-10 | Security | Text from books, the web or an AI can start nothing | AI programs run without tools. Parsers have size limits. Addresses of pictures are checked before a download | Met |
| NFR-11 | Privacy | Data of the reader stays on the own server, except what an AI needs for its task | [Data sent to other services](#what-other-services-receive) | Met |
| NFR-12 | Cost | No new monthly cost | Subscriptions, free quota, own server | Met |
| NFR-13 | Cost | Background work leaves room for questions | Shares of each limit window, see [Limits](#limits) | Met |
| NFR-14 | Usability | Works from 390 px phones to laptops, by touch and keyboard | Browser tests on phone and laptop sizes | Partly: no systematic test on a real iPhone or iPad |
| NFR-15 | Accessibility | No errors in the automatic check, text size can be changed, motion can be reduced | axe in the browser tests | Partly: no test with a screen reader user |
| NFR-16 | Compatibility | Current Safari, Chrome and Firefox. Installable as a web app | Chromium in tests, daily use on iPhone and iPad | Partly: Safari and Firefox are not in the tests |
| NFR-17 | Maintainability | Strict types from database to screen, one schema for both sides | TypeScript strict, Zod, 942 unit and integration tests, 6 browser tests in two screen sizes | Met |
| NFR-18 | Portability | An AI service is one class and one line | Two services for text, two for drawing, one fake for tests | Met |
| NFR-19 | Operability | One command updates, and goes back by itself when the new version does not answer | `deploy/deploy.sh` | Met |
| NFR-20 | Observability | Every AI call is logged with book, mode, task, model, effort, tokens and duration, never with story text | `ai_calls` | Met |
| NFR-21 | Scalability | One reader and tens of books | One process and one SQLite file. Every row has an owner, so more readers are possible later | Met for today |

## 7. Spoiler rules

| ID | Rule | Enforced by |
| --- | --- | --- |
| BR-01 | A row is visible when it has at least one chapter behind it and all of them are ticked | One SQL module, `db/visible*.ts` |
| BR-02 | Text of an unticked chapter is never sent to an AI. A device gets it only as the book itself, for the reading screen | Prompt builders read only through the same module. The text has its own route and its own table on the device |
| BR-03 | The AI may not use its own knowledge of the book or the web | Instructions, no tools, quote check, second check |
| BR-04 | Every claim has a source chapter, and quotes must be found in the book | Code, without AI |
| BR-05 | A name can be a spoiler. Each name has its own chapters | `card_names` with `deps` |
| BR-06 | "Not revealed" is a fixed sentence with quotes, never free text | Code |
| BR-07 | A check never says why something is a spoiler | Verdicts without reasons |
| BR-08 | In doubt a chapter counts as unread, and a picture as doubtful | Sync rules, picture check |
| BR-09 | Doubtful content is blurred on the server. The clear version is sent only after the reader confirms | `/img` checks each request |
| BR-10 | Unticking hides on every device. Ticking shows again | `rev` and the list of visible ids in each sync |
| BR-11 | A picture depends on the chapters of its subject, its name, its facts and every portrait it was drawn from | `deps` of `images` |
| BR-12 | Text of the reader is never changed by AI. It is hidden only when it repeats a hidden name or was made from hidden text | Own columns and rows |

## 8. Architecture

### 8.1 Context

```mermaid
flowchart TB
    reader(("Reader"))
    readapp["Reading app<br/>KOReader protocol"]
    subgraph cf["Cloudflare"]
        access["Access: login"]
        tunnel["Tunnel"]
    end
    epi["<b>Epigraph</b><br/>own server"]
    claude["Claude<br/>subscription"]
    codex["Codex<br/>ChatGPT plan"]
    web["Search engines and<br/>pages with fan art"]
    img["Workers AI<br/>optional"]

    reader -->|HTTPS| access
    readapp -->|HTTPS and sync key| access
    access --> tunnel --> epi
    epi -->|texts, checks, fan art| claude
    epi -->|drawings and their check| codex
    epi -->|names and words of read chapters| web
    epi -.->|drawings, when chosen| img
```

### 8.2 Containers and deployment

```mermaid
flowchart LR
    subgraph device["Phone, tablet, laptop"]
        ui["React app"]
        dexie[("IndexedDB<br/>all visible data")]
        sw["Service worker<br/>app and pictures"]
        ui <--> dexie
        ui <--> sw
    end
    subgraph server["Own server, Docker Compose"]
        cfd["cloudflared"]
        subgraph appc["app"]
            api["Hono API"]
            worker["Job worker<br/>two slots"]
            cli["Claude and Codex<br/>command line programs"]
            api --- worker
            worker --> cli
        end
        sx["SearXNG"]
        db[("SQLite and<br/>picture files")]
        api --> db
        worker --> db
        worker --> sx
    end
    backup[("Encrypted backup<br/>restic")]
    ui <-->|sync, operations, events| cfd
    cfd <--> api
    db -->|every night| backup
```

- No port is published. Only `cloudflared` talks to the outside for visitors.
- SearXNG can be reached only by the app.
- The containers run without extra rights. The app runs as its own user on a read-only file system.

### 8.3 Server modules

```mermaid
flowchart TB
    http["http, app<br/>routes and validation"]
    auth["auth"]
    sync["sync, events"]
    ops["ops<br/>changes of the reader"]
    books["books, epub"]
    pipe["pipeline<br/>recap, audit, question, review"]
    pics["pictures<br/>search, check, draw"]
    jobs["jobs<br/>queue, limits"]
    ai["ai<br/>AiEngine"]
    kos["kosync"]
    vis["db/visible<br/>the only way to derived content"]
    sql[("SQLite")]

    http --> auth & sync & ops & books & kos
    http --> pipe & pics
    ops --> jobs
    books --> jobs
    jobs --> pipe & pics
    pipe --> ai
    pics --> ai
    sync --> vis
    pipe --> vis
    pics --> vis
    ops --> vis
    vis --> sql
```

`packages/shared` holds the schemas, routes and pure helpers for both sides. [MODULES.md](MODULES.md) lists every module.

### 8.4 Sync between devices

```mermaid
sequenceDiagram
    actor R as Reader
    participant D as Device
    participant S as Server
    participant O as Other device
    R->>D: Unticks a chapter
    D->>D: Applies it to IndexedDB, hides content
    D->>S: POST /api/ops with an id for the operation
    S->>S: Applies it once, gives new rev numbers
    S-->>D: Result for each operation
    S-->>O: Event: something changed
    O->>S: GET /api/sync since my last rev
    S-->>O: Changed rows and the ids that are visible
    O->>O: Deletes every row that is not listed
```

### 8.5 A question

```mermaid
sequenceDiagram
    actor R as Reader
    participant A as App
    participant Q as Job queue
    participant V as Visible data
    participant T as Text AI
    R->>A: Asks
    A->>Q: Job with the highest priority
    Q->>V: Passages, cards and recaps of ticked chapters
    Q->>T: Question with this material only
    T-->>Q: Answer with quotes, or "not revealed"
    Q->>Q: Compares quotes with the book
    Q->>T: Second call: anything the reader cannot know?
    T-->>Q: Verdicts without reasons
    Q-->>A: Answer, or fixed sentence with clues
    A-->>R: Shown with its chapters
```

## 9. Activity diagrams

### 9.1 From a tick to a finished recap

```mermaid
flowchart TB
    start([Start]) --> tick["Reader ticks a chapter"]
    tick --> show["Device shows what is known"]
    show --> has{"Recap exists?"}
    has -->|yes| visible["Content becomes visible"] --> done([End])
    has -->|no| queue["Server queues a recap"]
    queue --> limit{"Room in the AI limit?"}
    limit -->|no| wait["Wait, show the time"] --> limit
    limit -->|yes| write["Text AI writes the recap with quotes"]
    write --> quote["Code drops what has no matching quote"]
    quote --> audit["Second call checks for spoilers"]
    audit --> ok{"Clean?"}
    ok -->|no| rewrite["Rewrite the marked parts once, or leave them out"]
    rewrite --> left{"Anything safe left?"}
    left -->|no| hold["Hold it back, reader may confirm"] --> done
    left -->|yes| still
    ok -->|yes| still{"Chapter still ticked?"}
    still -->|no| drop["Publish nothing"] --> done
    still -->|yes| publish["Publish recap, cards, clues, relationships together"]
    publish --> pictures["Find pictures"] --> done
```

### 9.2 Ask

```mermaid
flowchart TB
    start([Start]) --> ask["Reader asks"]
    ask --> read{"Any chapter ticked?"}
    read -->|no| tell["Ask to tick a chapter first"] --> done([End])
    read -->|yes| fit{"Do all read chapters fit in one request?"}
    fit -->|yes| all["Take them whole"]
    fit -->|no| find["Find fitting passages by words and cards"]
    all --> answer["Text AI answers with quotes"]
    find --> answer
    answer --> known{"Revealed so far?"}
    known -->|no| fixed["Fixed sentence and checked clues"]
    fixed --> save{"Save as mystery?"}
    save -->|yes| mystery["Create the mystery"] --> done
    save -->|no| done
    known -->|yes| check["Quote check and spoiler check"]
    check --> clean{"Clean?"}
    clean -->|yes| show["Show it with its chapters"] --> done
    clean -->|no| again["Answer again or hold back"] --> done
```

### 9.3 Find or draw a picture

```mermaid
flowchart TB
    start([Start]) --> need["A recap or card needs a picture"]
    need --> searched["Search fan art with words of read chapters"]
    searched --> named["Drop results that name neither the work nor anybody in it"]
    named --> small["Small AI looks at all"]
    small --> main["Main AI looks at the best three"]
    main --> safe{"Surely safe, right and good?"}
    safe -->|yes| store["Store a copy with artist and source"] --> show["Show it"] --> done([End])
    safe -->|no| brief["Drawing AI writes the order: looks, clothes, age of the world"]
    brief --> face{"People with a card picture?"}
    face -->|yes| refs["Send up to four portraits"] --> draw["Draw"]
    face -->|no| draw
    draw --> check["Compare with the order and the facts"]
    check --> good{"Right and without mistakes?"}
    good -->|yes| show
    good -->|no| tries{"Third try?"}
    tries -->|no, tell the mistake| brief
    tries -->|yes| none["No picture. Better than a wrong one"] --> done
```

### 9.4 Add a book

```mermaid
flowchart TB
    start([Start]) --> file["Reader chooses an EPUB"]
    file --> valid{"Readable, without DRM, new?"}
    valid -->|no| reason["Show the reason"] --> done([End])
    valid -->|yes| parse["Server reads chapters, cover and pictures"]
    parse --> list["Reader checks the list, titles hidden"]
    list --> series["Reader confirms the series and the number, or none"]
    series --> where{"Started reading?"}
    where -->|yes| ticks["Reader marks the position"] --> confirm["Book becomes active"]
    where -->|no| confirm
    confirm --> jobs["Recaps for ticked chapters are queued"] --> done
```

### 9.5 Update the server

```mermaid
flowchart TB
    start([Start]) --> tests["Types, lint and tests"]
    tests --> pass{"All pass?"}
    pass -->|no| fix["Fix"] --> tests
    pass -->|yes| commit["Commit and push"]
    commit --> build["Build the image, copy it over SSH"]
    build --> backup["Back up"]
    backup --> run["Start and migrate"]
    run --> health{"Answers with its commit?"}
    health -->|yes| done([End])
    health -->|no| back["Start the previous version"] --> done
```

## 10. States

### Job

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: a slot is free
    running --> done
    running --> queued: limit, restart or a failed try
    queued --> paused: AI limit or login
    paused --> queued: reset or new login
    running --> failed: tries used up
    failed --> queued: Try again
    queued --> cancelled: chapter unticked or book removed
    running --> cancelled: chapter unticked or book removed
    done --> [*]
    cancelled --> [*]
```

### Recap of a chapter

```mermaid
stateDiagram-v2
    [*] --> none
    none --> queued: ticked
    queued --> running
    running --> ready: checked and published
    running --> held: spoiler check
    running --> failed
    failed --> queued: Try again
    held --> ready: reader confirms
    queued --> none: unticked
```

`ready` content is still hidden while a chapter behind it is not ticked.

### Mystery

```mermaid
stateDiagram-v2
    [*] --> open
    open --> suggested: the AI proposes an answer
    suggested --> solved: reader accepts
    suggested --> open: reader rejects
    open --> solved: reader writes the answer
    solved --> open: reader reopens, or the chapter of the answer is unticked
```

## 11. Data model

SQLite with 42 tables, besides `migrations` and those of the full text search. The diagrams show the keys and the most important columns. All rows of the reader have `owner_id`, which is left out below unless it is part of the key. Ids are UUIDv7. `apps/server/migrations/0001_init.sql` explains each column.

### 11.1 Reading and visibility

```mermaid
erDiagram
    users ||--|| settings : "has"
    users ||--o{ series : "owns"
    users ||--o{ books : "owns"
    series |o--o{ books : "contains"
    books ||--|{ chapters : "is split into"
    chapters ||--o{ passages : "is searched by"
    users ||--o{ reads : "ticks"
    chapters ||--o{ reads : "is ticked in"
    chapters ||--o{ deps : "is needed by"
    books |o--o{ kosync_progress : "position in"

    users {
        text id PK
        text email UK
        int rev "grows with each change"
        text kosync_key_hash
    }
    settings {
        text id PK
        int show_unread_titles
        text pictures "all, no_ai, none"
    }
    series {
        text id PK
        text name
    }
    books {
        text id PK
        text series_id FK
        int series_number
        real series_place
        text state "draft, active"
        text title
        text file_sha256
        text cover_image_id FK
        text spine_file_id FK
        json palette
        text deleted_at
    }
    chapters {
        text id PK
        text book_id FK
        int ord "reading order"
        text kind
        int number
        text title
        text recap_state
        text text
    }
    passages {
        int id PK
        text chapter_id FK
        text text
    }
    reads {
        text owner_id PK
        text chapter_id PK
        text at
    }
    deps {
        text entity PK "kind of row"
        text entity_id PK
        text chapter_id PK
    }
    kosync_progress {
        text id PK
        text document
        text chapter_id FK
        real percentage
        int dismissed
    }
```

`deps.entity_id` points to a recap, card name, card fact, card summary, relationship, mystery, clue, mystery answer, question, picture or story of a book. It has no foreign key, because the table depends on `entity`.

### 11.2 Recaps and cards

```mermaid
erDiagram
    chapters ||--o| recaps : "is told in"
    books ||--o{ book_stories : "is told in short by"
    chapters ||--o{ world_facts : "describes"
    recaps ||--o{ recap_edits : "changed by reader"
    cards ||--|{ card_names : "is called"
    cards ||--o{ card_facts : "is known by"
    cards ||--o{ card_summaries : "is described by"
    chapters ||--o{ card_facts : "proves"
    cards ||--o{ relationships : "from"
    cards ||--o{ relationships : "to"

    recaps {
        text id PK
        text chapter_id FK
        json body "blocks with marks"
        json wishes "pictures it needs"
        int held
        text pictures_state
    }
    recap_edits {
        text recap_id PK
        text block_id PK
        int removed
        text image_id FK
    }
    cards {
        text id PK
        text series_id FK
        text book_id FK
        text kind
        text user_name "from the reader"
        text hero_image_id FK
        text user_hero_image_id FK
    }
    world_facts {
        text id PK
        text chapter_id FK
        text place "or everywhere"
        text text
        text quote
    }
    book_stories {
        text id PK
        text book_id FK
        text written_by "ai or recaps"
        text body
    }
    card_names {
        text id PK
        text card_id FK
        text name
        text role "main or alias"
    }
    card_facts {
        text id PK
        text card_id FK
        text chapter_id FK
        text text
        text quote
        int visual
    }
    card_summaries {
        text id PK
        text card_id FK
        text text
        text origin "ai, user"
    }
    relationships {
        text id PK
        text from_card_id FK
        text to_card_id FK
        text type
        text label
        text chapter_id FK
    }
```

### 11.3 Mysteries, questions and notes

```mermaid
erDiagram
    mysteries ||--o{ clues : "has"
    mysteries ||--o{ mystery_answers : "may be solved by"
    mysteries ||--o{ mystery_cards : "is about"
    cards ||--o{ mystery_cards : "is part of"
    chapters ||--o{ clues : "gives"
    books ||--o{ questions : "is asked about"
    mysteries |o--o{ questions : "saved from"
    books ||--o{ notes : "holds"

    mysteries {
        text id PK
        text question
        text origin "ai, user"
        text user_status
        text user_theory
    }
    clues {
        text id PK
        text mystery_id FK
        text chapter_id FK
        text text
        text quote
    }
    mystery_answers {
        text id PK
        text mystery_id FK
        text text
        text user_state
    }
    mystery_cards {
        text mystery_id PK
        text card_id PK
    }
    questions {
        text id PK
        text book_id FK
        text text
        text state
        json answer
        json scope "chapters it used"
        text mystery_id FK
    }
    notes {
        text id PK
        text target_type "book, chapter, card, mystery"
        text target_id
        text text
    }
```

### 11.4 Pictures

```mermaid
erDiagram
    files ||--o{ images : "stored as"
    images ||--o{ card_images : "shown on"
    cards ||--o{ card_images : "shows"
    images ||--o{ image_references : "drawn from"
    books ||--o{ picture_requests : "asked for"
    images ||--o| picture_ratings : "rated"
    picture_requests ||--o{ picture_ratings : "draws again"
    picture_requests ||--o{ picture_candidates : "found"
    picture_requests ||--o{ picture_references : "based on"
    images |o--o{ picture_candidates : "chosen as"
    cards ||--o{ picture_verdicts : "was compared with"
    cards ||--o| picture_rounds : "was searched in"
    cards |o--o{ refused_drawings : "was refused"

    files {
        text id PK
        text sha256
        text mime
        int bytes
    }
    images {
        text id PK
        text origin "book, fanart, ai, link"
        int doubtful
        text description
        text artist
        text source_url
        text drawn_by
        text blur_file_id FK
        text screen_file_id FK
        text original_file_id FK
    }
    card_images {
        text card_id PK
        text image_id PK
        text role
        int fit "1 to 5"
    }
    image_references {
        text image_id PK
        text reference_image_id PK
    }
    picture_ratings {
        text image_id PK
        json target
        int liked
        json faults
        text note
        text request_id FK
    }
    refused_drawings {
        text id PK
        text card_id FK "null for a scene"
        text ordered
        text reason
    }
    picture_requests {
        text id PK
        text kind "search, generate"
        json target
        text state
    }
    picture_candidates {
        text id PK
        text request_id FK
        text origin
        int doubtful
        text image_id FK
    }
    picture_references {
        text request_id PK
        text image_id PK
    }
    picture_verdicts {
        text card_id PK
        text address PK
        int is_final
    }
    picture_rounds {
        text card_id PK
        int rounds
        int undrawn
    }
```

### 11.5 Running the server

```mermaid
erDiagram
    users ||--o{ jobs : "waits for"
    users ||--o{ ai_calls : "uses"
    users ||--o{ ops : "sends"
    users ||--o{ last_changes : "changed last"
    jobs |o--o{ ai_calls : "makes"

    jobs {
        text id PK
        text kind
        int priority
        int ord
        text state
        text target_id
        text dedupe_key
        int attempts
        text run_after
        text error
    }
    ai_calls {
        text id PK
        text job_id
        text engine
        text task
        text model
        int input_tokens
        int output_tokens
        int duration_ms
    }
    engine_state {
        text engine PK
        text state
        json windows "share used, reset time"
    }
    ops {
        text op_id PK
        text type
        json payload
        text status
    }
    last_changes {
        text owner_id PK
        text change PK
        text target_id PK
        text at
    }
```

Small tables that are not drawn: `picture_searches`, `picture_uses`, `picture_refusal`, `picture_usage` (search memory and daily quota).

## 12. AI services

### Which AI does what

| Work | Setting | Possible | In use | Why |
| --- | --- | --- | --- | --- |
| Recaps, answers, second check | `AI_ENGINE` | Claude, Codex | Claude | Only Claude has passed the spoiler trials for texts |
| Judging fan art | `AI_ENGINE` | Claude, Codex | Claude | Codex let through a wrong picture or lost too many good ones |
| Ordering and checking drawings | `DRAWING_AI_ENGINE` | Claude, Codex | Codex | Passed its test, and saves the Claude limit |
| Drawing | `PICTURE_ENGINE` | Cloudflare Workers AI, Codex | Codex | Better pictures, keeps faces |
| Tests and development | `AI_ENGINE=fake` | Fixed answers | | Costs nothing |

Rules, answer formats, quote checks and spoiler checks belong to Epigraph and are the same for every service. A service takes over a kind of work only after it passed the same labelled test. [AI-COMPARISON.md](AI-COMPARISON.md) has the results.

### Limits

| Window | Questions | Recaps and their pictures | Improvements and small cards |
| --- | --- | --- | --- |
| Claude session (5 hours) | until 100% | wait from 80%, pictures from 50% while more than ten jobs for them wait | the same |
| Claude week | until 100% | wait from 95%, in the last 36 hours before its reset from 98% | wait from 88%, or when Epigraph used about 20% itself. Neither counts in the last 36 hours |
| Codex, both windows | not used | drawings wait from 80%, or from 50% of the session while many wait, those that the reader asks for from 97% | wait from 80% |

The values are constants in `packages/shared/src/status.ts` and `apps/server/src/pictures/painter.ts`.

## 13. Interfaces

### HTTP

`packages/shared/src/api.ts` is the exact description. Both sides validate with it.

| Group | Routes | Purpose |
| --- | --- | --- |
| Data | `GET /api/sync`, `POST /api/ops`, `GET /api/events`, `GET /api/status`, `GET /api/session` | Everything the device stores and changes |
| Reading | `GET /api/books/:id/text` and the pictures of the book | The reading screen |
| Books | `/api/books`, `/api/books/:id/draft`, `/api/books/:id/confirm`, `/api/series`, `/api/books/:id/series`, `/api/books/:id/series-suggestion`, `/api/chapters/:id/reveal-title` | Upload, chapter check, series, removal, titles |
| Ask | `/api/questions`, `/:id`, `/:id/cancel`, `/:id/retry` | Questions |
| Pictures | `/api/pictures/search`, `/generate`, `/latest`, `/link`, `/requests/:id`, `/candidates/:id/reveal`, `/candidates/:id/choose`, `GET /img/:id` | Picker and files |
| Work | `POST /api/jobs/:id/retry` | Try again |
| Reading app | `/kosync/*`, `POST /api/kosync/key` | KOReader sync protocol |
| Operation | `GET /healthz`, `GET /auth/renew` | Health and a new login |

### Screens

| Screen | Shows | Use cases |
| --- | --- | --- |
| Library | Books on a shelf | UC-01 |
| Add book | Upload, chapter check, series, position | UC-01 |
| Book home | Position, Previously on, quick question, mysteries, changed cards. In the first chapters of a later book also the end of the book before | UC-02, UC-03, UC-13 |
| The story so far | The earlier books of the series in short, and where everyone is | UC-01 |
| Chapters | All chapters by part, ticks, recap state | UC-02 |
| Chapter recap | The explained chapter | UC-04 |
| Reader | The book itself, with cards, Ask, notes, mysteries and bookmarks | UC-02, UC-05, UC-06, UC-09, UC-10, UC-19 |
| Ask | Questions and answers | UC-05 |
| Cards, Card detail | People and things | UC-06, UC-07 |
| Relationship map | Families and connections | UC-06 |
| Image picker | Fan art, generated pictures, links | UC-08 |
| Mysteries, Mystery detail | Open and solved questions | UC-09 |
| Notes | All own notes | UC-10 |
| Settings | Limits, queue, reading app, display | UC-11, UC-12 |

## 14. Security and privacy

### Who may do what

| | Visitor without login | Reader | Reading app | Job worker | Operator |
| --- | --- | --- | --- | --- | --- |
| Open the app | no | yes | no | no | with a login of its own |
| Read visible content | no | yes | no | yes | on the server |
| Read hidden content through the app | no | no | no | no | no |
| Change ticks, notes, cards | no | yes | no | no | |
| Send a reading position | no | no | yes, with token and key | no | |
| Publish recaps and pictures | no | no | no | yes | |
| Change the AI or its login | no | no | no | no | yes |

The operator can read the database on the server. That is the owner today.

### What other services receive

| Service | Receives | Never receives |
| --- | --- | --- |
| Claude | Text of ticked chapters, visible cards, the question, pictures to judge, photos of book spines | Unticked chapters, notes, names or email of the reader |
| Codex | Visible facts, the order for a drawing, card portraits, the drawing to check | Whole chapters while Claude writes the texts |
| Wikidata | Title of a book that names no series itself | Text of the book, chapters, who asks |
| Search engines, through SearXNG | Title, author and words of read chapters | Text of the book, who asks |
| Pages with fan art | A request for one picture from the server | Anything about the reader beyond the address of the server |
| Cloudflare | All traffic between device and server | The stored database and files |

### Threats

| Threat | Protection |
| --- | --- |
| Somebody finds the address | Cloudflare Access, and the server checks the token itself |
| Another web page sends changes in the reader's name | Own origin and a request header are required |
| A harmful EPUB | Size limits before unpacking, no external entities, no scripts |
| A picture link to the home network | Addresses are checked before and after redirects |
| Words in a book or on a page that give the AI orders | No terminal, web or plugins for the AI, fixed answer format, quote check |
| Secrets in the repository or log | Settings files only on the server, no story text or secret in logs |
| The sync key leaks | It can only send positions, is stored as a hash and can be replaced |
| The server is lost | Encrypted backup. A copy at another place is still open |

## 15. Matrices

### Traceability

Tests are under `apps/server/src` and `apps/web/src` unless stated.

| Goal | Requirements | Use cases | Code | Tests |
| --- | --- | --- | --- | --- |
| G1 | FR-01 to FR-03 | UC-01 | `epub`, `books`, `screens/add-book` | `epub.test`, `books.test`, `AddBook.test`, e2e `reading` |
| G2 | FR-04 to FR-06, FR-22, FR-28, NFR-01, NFR-02 | UC-02, UC-16 | `db/visible*`, `ops`, `pipeline/audit` | `visible.test`, `sync.property.test`, `ops.test`, `untick.test`, e2e `reading` |
| G1 | FR-07 | UC-03, UC-12 | `kosync` | `kosync.test`, e2e `screens` |
| G1, G3 | FR-10 to FR-14 | UC-04, UC-14 | `pipeline/recap`, `publish`, `diagrams` | `recap.test`, `chapter-recap.test`, `DiagramView.test`, `layouts.test` |
| G1, G4 | FR-52, FR-53 | UC-19 | `books/text`, `epub`, `screens/reader` | `reader.test`, `reader-logic.test`, e2e `reader` |
| G1, G2 | FR-15 to FR-17 | UC-05 | `pipeline/question` | `question.test`, `passages.test`, `Ask.test` |
| G1 | FR-18 to FR-23 | UC-06, UC-07 | `pipeline/items`, `review`, `screens/cards`, `relationship-map` | `recap.test`, `cards.test`, `map.test`, `RelationshipMap.test` |
| G3 | FR-24 to FR-33, FR-48, FR-51 | UC-08, UC-15 | `pictures` | `pictures.test`, `world.test`, `codex.test`, `named.test`, `same.test`, `resume.test`, `image-picker.test`, `picture-rating.test` |
| G1 | FR-34 to FR-37 | UC-09, UC-10 | `ops`, `screens/mysteries`, `notes` | `ops.test`, `mysteries.test`, `notes.test` |
| G4 | FR-38, FR-39, FR-43, NFR-03 | All | `data/device`, `pwa`, `sync` | `sync.test`, `faults.test`, `old-version.test`, `sw.test`, `update.test` |
| G5 | FR-40, FR-41, FR-46, FR-49, FR-50, NFR-12, NFR-13 | UC-11 | `jobs`, `settings` | `queue.test`, `settings.test`, `backup.test` |
| G6 | FR-42, NFR-18 | | `ai`, `pictures/painter` | `claude-cli-engine.test`, `codex-engine.test`, `config.test` |

### Who creates and changes which data

C creates, R reads, U changes, D hides or deletes.

| Data | Reader | Text AI job | Picture job | Reading app | Operator |
| --- | --- | --- | --- | --- | --- |
| Book, chapters | C R U D | R | R | | R |
| Ticks | C R D | R | R | | |
| Recap | R, hides pictures | C U | U pictures | | |
| Card name, summary | R U | C U | R | | |
| Card facts, relationships | R | C D | R | | |
| Mystery, clues | C R U D | C | R | | |
| Question | C R | U | | | |
| Note | C R U D | | | | |
| Picture | C R D | | C R D | | |
| Reading position | R, dismisses | | | C U | |
| Settings | R U | | R | | |
| AI login, server settings | sees the state | | | | C U D |

### Where each feature works

| Feature | Phone | Tablet | Laptop | Offline |
| --- | --- | --- | --- | --- |
| Recaps, cards, mysteries, map | yes | list and detail side by side | list and detail side by side | yes |
| Notes, ticks, edits | yes | yes | yes | yes, sent later |
| Pictures | yes | yes | yes | those already loaded |
| Reading | one page | two pages when wide | two pages, panels over one side | yes, once the book was loaded |
| Ask | yes | yes | yes | earlier answers only |
| Upload, picture search, removal | yes | yes | yes | no |

### Risks

Likelihood and impact are judgements, not measurements.

| ID | Risk | Likelihood | Impact | Answer |
| --- | --- | --- | --- | --- |
| R1 | The AI hints at something later | Medium | High | Quote check, second check, fixed sentences, trials before a change of model |
| R2 | A wrong or spoiling picture gets through | Medium | Medium | Two looks, blur when in doubt, the reader can remove it |
| R3 | The rules of a subscription change | Medium | High | The AI is replaceable by a setting |
| R4 | The limit is used up | High | Low | Shares for questions, waiting work goes on by itself |
| R5 | The disk of the server fails | Low | High | Backup exists. The copy away from the server is open |
| R6 | Power loss | High | Low | Safe writes, jobs resume |
| R7 | Fan art may not be used in a public version | High if public | High | Private use now, other rules before a release |
| R8 | Search engines block the search | High | Low | Several engines, waiting, memory of results, own link |
| R9 | A login ends without notice | Medium | Medium | Shown in Settings. Library and the home of a book warn from ten days before the end |
| R10 | One person knows the system | High | Medium | These documents, tests, one-command deployment |

```mermaid
quadrantChart
    title Risks
    x-axis Unlikely --> Likely
    y-axis Little harm --> Great harm
    quadrant-1 Act now
    quadrant-2 Have a plan
    quadrant-3 Accept
    quadrant-4 Automate
    R1: [0.55, 0.90]
    R2: [0.45, 0.58]
    R3: [0.42, 0.78]
    R4: [0.90, 0.20]
    R5: [0.18, 0.88]
    R6: [0.78, 0.28]
    R7: [0.70, 0.84]
    R8: [0.82, 0.12]
    R9: [0.56, 0.42]
    R10: [0.88, 0.56]
```

## 16. Decisions

The most important ones. `DECISIONS.md` has all details.

| ID | Decision | Why | Not chosen | Price |
| --- | --- | --- | --- | --- |
| D1 | Spoiler safety in the data layer of the server | One place to get right and to test. The interface can have bugs without leaking | Hiding in the interface | Every new kind of content needs its chapters |
| D2 | Device first: IndexedDB, outbox, sync by `rev` | Instant screens, offline use | Loading each page from the server | Conflict rules are needed |
| D3 | SQLite in one process | One file, enough for one reader, easy to back up | PostgreSQL | One writer at a time |
| D4 | TypeScript with Hono | Same schemas on both sides. It measured as fast as Rust for this use | Rust | |
| D5 | React with Vite as an installable web app | One app for phone, tablet and laptop | Native apps | Depends on what Safari allows |
| D6 | Subscriptions through the official command line programs | No new monthly cost, the login stays with the maker's own program | Paid API | Limits, and a login that ends |
| D7 | AI per kind of work | Each service does what it passed | One AI for everything | Two limits to watch |
| D8 | Quotes checked by code, then a second AI call | The AI knows the book already. One check alone is not enough | Trusting instructions | More tokens |
| D9 | Full text search with cards, without a vector index | Read chapters or fitting passages go into one request. No second index has to respect the ticks | Vector search | A small extra call for questions in other words |
| D10 | Fan art first, drawing second | The reader prefers art by people | Drawing everything | Search is slow and often blocked |
| D11 | Cards are linked, never merged | Unticking must separate them again | Merging | Two cards for one person |
| D12 | Own server behind Cloudflare Access | Private, no open port, free | A hosted service | Depends on home power and on Cloudflare |
| D13 | Open source later | First it must be good for one reader | Release now | Architecture stays neutral meanwhile |

## 17. Known gaps and what comes later

### Gaps in what exists

| Gap | Effect | Belongs to |
| --- | --- | --- |
| No backup away from the server | A lost disk loses everything. Needs a Google login by the owner | NFR-08 |
| "The story so far" was not yet checked with a real second book | It was tried with a real first book and an invented second one | FR-47 |
| Warnings about the backup and the login appear only inside the app | Nobody notices while the app stays closed, or while the server is down | NFR-08, R9 |
| An empty answer of the spoiler check counts as "nothing found" | A check that did not really look is not noticed | NFR-02 |
| Some cards have no picture or no scene | Less help for the imagination | FR-23, FR-24 |
| A drawing shows only what the book describes. Where a chapter says nothing about a place, its background is plain | Pictures of such places say little | FR-48 |
| Some answered mysteries stay open | The reader must solve them by hand | FR-35 |
| A few "easy to miss" lines sound like hints | A careful reader may guess more than wanted | NFR-02 |
| First load is a bit slow, and was not measured | First impression | NFR-04 |
| No systematic test on a real iPhone or iPad, in Safari or with a screen reader | Bugs are found by the reader | NFR-14 to NFR-16 |

| The reading screen leaves out front and back matter that is not a chapter, and has no search | Maps and glossaries of a book are missing there | FR-52 |
| Hours of reading without a connection send only the last place | Nothing is lost, the way there is not known | FR-52 |

### Later, in no fixed order

1. Demo for a friend: one book, no live AI, prepared questions.
2. Book packs: export and import between friends, opened by each reader's own ticks.
3. Packages Off, Light, Standard and Full, and levels of the spoiler guard.
4. More AI services: paid APIs, OpenRouter, self-hosted models.
5. Open source release: easy install, login without Cloudflare, rules for fan art, legal review.

## 18. Glossary

| Word | Meaning |
| --- | --- |
| Tick | The reader's mark that a chapter was read |
| Card | What is known about one character, place, group, creature, object or term |
| Clue | A sentence with a quote that belongs to a mystery |
| Dependency (`deps`) | A chapter that must be ticked before a row is visible |
| Held | Kept back by the spoiler check until the reader confirms |
| Doubtful | A picture that may be a spoiler. Only a blurred copy is sent |
| `rev` | A number that grows with each change, used by the sync |
| Outbox | Changes on the device that the server has not confirmed yet |
| Order (brief) | The text from which a program draws a picture |
| Portrait | The picture of a card, sent along so that a face stays the same |
