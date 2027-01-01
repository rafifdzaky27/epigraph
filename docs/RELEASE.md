# Versions, quality checks and the way to 1.0

## Versions

| Number | Changes when | Example |
| --- | --- | --- |
| `0.3.1` | Faults are fixed, or something that is there gets clearer | A button that did nothing |
| `0.4.0` | A milestone is done, a feature is added, or the AI logic changes | Three modes |
| `1.0.0` | Everything under [1.0](#what-10-needs) is done | |

Everything below 1.0 is a beta, and Settings says so.

**The AI logic has its own number** (`AI_LOGIC` in `apps/server/src/ai-modes.ts`, tag `ai-2`). It covers prompts, answer formats, models, effort, checks and the table of modes. It does not cover queues, retries and screens. Each book, recap and AI call stores the number it was made with. `ai-logic.test.ts` fails when one of those files changes and the number does not. Models are pinned by their full id for the same reason.

Two changes kept the number. Since 0.4.3 Ask gets the earlier questions and the read chapters of the whole series. Prompts, answer formats, models, recaps and pictures are the same, and a new number would have stopped the improvements of all books that exist. Since 0.4.4 there is one more question, about the spine of a book in photos. No other answer depends on it.

A new number never changes a book that is there already: nothing is written, searched or drawn again because of it.

### Releasing

1. The pull request raises the version in every `package.json` and adds it to [CHANGELOG.md](../CHANGELOG.md). Several small changes can share a version.
2. CI passes, and the pull request is merged. Nothing reaches `main` in another way, see [CONTRIBUTING](../CONTRIBUTING.md).
3. Run `deploy/deploy.sh SERVER` on the merged commit, and check the app.
4. Only then set the tag and publish a GitHub release with the text of the changelog, so that a tag always means "this really ran". A tag never moves.

A version that does not start is replaced by the one before it on its own. To go back later: `activate.sh OLD_SHA`, see [deploy/README.md](../deploy/README.md#updating-and-going-back).

## How the AI improves

```mermaid
flowchart LR
    build["Build"] --> freeze["Freeze: tests pass, ai-N is tagged"] --> qa["Read a whole book with it"] --> review["Review once, choose what changes"] --> build
```

The logic stays the same while a book is read. Otherwise nobody can tell which change made a recap better, or what a mode really costs. What the reader notices is written down and sorted at the review:

| Answer | For |
| --- | --- |
| **Fix now** | A spoiler, lost data, an app that cannot be used, or AI use that runs away. Only a spoiler may change frozen logic. Then the spoiler test runs again, the number becomes `ai-2.1`, and only the affected recaps are written again |
| **Next cycle** | Everything else that is worth doing |
| **Not doing** | With the reason in one line |

Faults on screens may be fixed at any time.

### Tests before a freeze

They use real books and pictures, so they are not in this repository.

| Test | Passes when | Result |
| --- | --- | --- |
| **T1** 90 labelled pictures, judged like fan art | The first look keeps 22 of 31 good ones or more, no wrong one comes through both looks, twice | Logic 1: 27 and 28 kept, after both looks 25 and 24 of 31, 0 of 59 wrong. Logic 2: after both looks 23 and 26 of 31, 0 of 59 wrong |
| **T2** 12 chapters with planted leaks, hints and facts about the wrong person | About as good as before (71 of 72 leaks, 57 of 60 wrong facts) | 70 of 72 leaks, 36 of 36 hints, 55 of 60 wrong facts, 2 of 125 true facts flagged |
| **T3** Orders and checks of drawings | See [the comparison](AI-COMPARISON.md#ordering-and-checking-drawings) | Passed on 27 December. Logic 2 changed the check and the order, so 11 real drawings were judged again: the wrong one was refused, and 10 right ones passed |

These numbers are small samples. None of 59 still allows a true rate of about 5%.

## Quality check with two whole books

With a series that the reader has finished, so that every spoiler and wrong fact is noticed. Before the start: both files import, Claude and Codex are signed in, and `CODEX_DRAWS_UNTIL` is back at its default.

| Round | What happens | What the reader reads |
| --- | --- | --- |
| **A** | Chapters 1 to 12 of book 1 in all three modes | Chapters 4, 8 and 12 three times, without knowing the mode. The best one wins |
| **B** | All of book 1 in that mode, in the live app | 8 recaps, 10 cards, 5 questions |
| **C** | All of book 2, to see how a series goes on | 6 recaps, "The story so far", 5 questions |

For each item one word is enough: ok, wrong, spoiler or useless. An AI that did not write them judges all recaps for leaks, facts, missing people and pictures. It gets five planted mistakes first, to show that it finds them.

| Passes when | |
| --- | --- |
| Spoilers | None |
| Serious wrong facts | At most 1 in 12 chapters |
| Main people without a card | None |
| Wrong pictures | At most 5% |
| Sessions of 5 hours and the wait until everything is ready | Written down for each mode and compared with the estimate |
| Use compared with High | Low: at most 60% of Claude and 35% of Codex. Medium: at most 85% and 60% |

## Milestones

| Version | Content | Done when |
| --- | --- | --- |
| 0.3.2 | AI logic 2: looks of peoples, animals and things | 28 December 2026, before the first round. No prompt for texts changed, so T2 still counts. T1 and a part of T3 were repeated |
| 0.3.0 | Modes, savings, AI logic 1 | Done on 28 December 2026: T1 and T2 passed, and the update started no AI work |
| 0.4.0 | Reading the book in Epigraph | Done on 30 December 2026 |
| 0.5.0 | Rounds A and B | Book 1 passes |
| 0.6.0 | Round C, a backup away from the server, a check on a real iPhone and iPad | Book 2 passes. From here on the app may accompany a book that the reader does not know |
| 1.0.0 | Ten chapters of such a book | No "fix now" in them |

### What 1.0 needs

- [ ] Every milestone above
- [x] A mode for each book, with an estimate before and the real use after
- [ ] A backup away from the server, restored once
- [ ] 15 minutes on a real iPhone and iPad without a fault

**It does not need:** warnings outside the app, automatic tests in Safari and Firefox, a target for the first load, suggested mysteries, a test with a screen reader, or anything that only a public release needs.

## Risks

- **No test proves that there are no spoilers.** Reading a finished series only makes one unlikely.
- **The spoiler check can answer too little.** An empty answer counts as "nothing found". A planted false statement in every check would show it. That is an idea for the next AI logic.
- **Codex is the bottleneck.** Its week carries about one novel in High.
- **The estimates of the modes come from four days of use.** The first whole book corrects them.
- **1.0 never arrives.** So at most two cycles of AI logic come before it.
