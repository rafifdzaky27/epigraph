# AI services compared

Measured on 26 and 27 December 2026 with small samples: one recap per model, about 20 Codex pictures, and the labelled pictures below. Use the numbers to choose, not as a promise. Limits and prices change.

**Built today:** Claude Code or Codex for text (`AI_ENGINE`), the same two for ordering and checking drawings (`DRAWING_AI_ENGINE`), and Cloudflare or Codex for drawing (`PICTURE_ENGINE`). Tested and recommended: Claude for text and for judging fan art, Codex for everything about drawings. The packages below are planned.

## One recap

The same request for every model: one long chapter with everything known so far, about 35,000 input tokens, medium effort. The app checks every quote against the book.

| Model | Time | Output tokens | Quotes found in the book | Weight at API prices |
| --- | --- | --- | --- | --- |
| Claude Sonnet, through Claude Code | 38 s | 5,996 | 34 of 34 | about $0.15 |
| GPT-6.2 Sol, through Codex | 270 s | 13,312 | 230 of 230 | about $0.21 |
| GPT-6 Luna, through Codex | 124 s | 6,695 | 57 of 57 | about $0.01 |

- A subscription does not bill these weights. They only show how heavy a task is. The one for Luna is derived from its Codex credit rate.
- Sol wrote far more cards and relationships than asked for, which costs time and allowance. The prompts are tuned for Claude.
- No model but Claude has passed a spoiler test for texts here yet. A model must pass one before it writes recaps.

## One picture

| | Cloudflare Workers AI, `flux-2-klein-4b` | Codex with a paid ChatGPT plan |
| --- | --- | --- |
| Cost | Free quota | Part of the plan's allowance |
| Allowance | The app stops at 20 requests (80 pictures) in 24 hours | About 0.8% of the 5-hour window per picture on ChatGPT Business, when GPT-6 Luna passes on the order (about 19 pictures took 15%). 0.5 to 1% with the default model |
| Time per picture | Not measured in this test | 38 to 46 s with GPT-6 Luna and two portraits, also three at a time. 50 to 140 s with the default model |
| Three scenes, same text | Clothes and lamps of a later age, stiff poses, one extra person | Better in all three |
| Known people | Not tried with portraits in scenes | Faces stay recognisable when the pictures of their cards are sent along |

- A mistake in a reference picture is copied too, so the check after drawing stays necessary.
- Codex must be told not to crop, pad or edit. Once it filled a wrong shape with blurred borders.
- About one run in five gave no usable picture in a small test, so the app tries again.
- Codex with a free ChatGPT account cannot make pictures.

## Judging fan art

The same 75 pictures from a web search, labelled by hand. 51 must be refused, because they show somebody else or something the reader does not know yet, and 24 are good. A small model looks at all of them, and a larger one at what is left.

| First look, second look | Wrong pictures accepted | Good pictures kept |
| --- | --- | --- |
| Claude Haiku, Claude Sonnet | 0 of 51 | 16 of 24 |
| GPT-6 Luna, GPT-6.2 Sol | 1 of 51 | 11 of 24 |
| GPT-6.2 Sol alone | 4 of 51 | 20 of 24 |
| GPT-6 Luna alone | 1 of 51 | 12 of 24 |
| GPT-6.2 Sol, then Claude Haiku | 1 of 51 | 17 of 24 |

- **Codex did not pass.** Together its models throw away more good pictures. Alone, Sol let through three pictures with a glow that the labels refuse. So Claude goes on judging fan art.
- GPT-6.1 Terra was not finished: it reached its limit per minute in the test.

**Low effort is enough for the first look** (28 December 2026, 90 labelled pictures, 59 of them wrong, Claude Haiku 5.5):

| | Good pictures kept | Wrong pictures accepted | Output tokens |
| --- | --- | --- | --- |
| Low effort, two runs | 27 and 28 of 31 | 4 and 4 of 59 | about 65,000 |
| Medium effort | 22 of 31 | 5 of 59 | 85,000 |
| Low effort, then Claude Sonnet 5.5, two runs | 25 and 24 of 31 | 0 and 0 of 59 | |

## Ordering and checking drawings

A drawing is ordered with words that come only from ticked chapters, so the risk is smaller than with fan art.

| Test with GPT-6.2 Sol | Result |
| --- | --- |
| Pictures of later chapters, shown to a reader who has not ticked them | 36 of 39 refused. The other three show somebody at a desk or on a bench |
| Drawings under the text of another scene | 13 of 13 refused |
| Drawings that were good enough before | 24 of 27 accepted. A refused one is drawn again |
| Six orders for scenes | Plain words in the usual style, right portrait numbers, nothing from outside the chapters |

- **Codex passed for drawings.** Claude did not take these four tests, because its week was nearly used up, so they show that Sol is good enough and not which of the two is better.
- The rules for small differences, such as folded arms, were made clearer during the test. The second and third row were measured after that.
- An order takes 11 to 17 s and about 10,000 input tokens. Epigraph's rules replace Codex's own instructions, which halves the input.
- Reading what the world of a book looks like, once for each chapter: 55 chapters with 257,000 words took 17 calls, 537,000 input and 35,000 output tokens, and 13 minutes. That was about 15% of the 5-hour window, as much as some 15 drawings.

## Limits

| Service | Limit | Can the app read what is left? |
| --- | --- | --- |
| Claude subscription | A 5-hour window and a week | Yes |
| Codex, ChatGPT Plus and Business | A 5-hour window, for example 17 to 180 messages with GPT-6.2 Sol and 350 to 3,000 with GPT-6 Luna. A weekly limit may apply; its size is not published | Yes, in percent, through `codex app-server` |
| Cloudflare Workers AI | A daily free quota | Counted by the app |
| Paid API | Your own spending limit | Counted by the app (planned) |
| Self-hosted | None, only the speed of your computer | Not needed |

Source for Codex: <https://learn.chatgpt.com/docs/pricing>.

## Three modes for a book

Both limits count. The **5-hour session** decides how long a reader waits, and the **week** how many books fit. Estimated from the calls of 25 to 28 December 2026, without questions, for the weeks from 4 January 2027 on. Before that, Claude allows twice as much.

| All at once | Mode | Claude, sessions (week) | Codex, sessions (week) | All recaps ready | All pictures ready |
| --- | --- | --- | --- | --- | --- |
| 125,000 words, a usual novel | High | 0.7 (8%) | 1.3 (19%) | within 5 hours | in 10 to 15 hours |
| | Medium | 0.6 (6%) | 0.7 (10%) | within 5 hours | in 5 to 10 hours |
| | Low | 0.4 (4%) | 0.4 (5%) | within 5 hours | within 5 hours |
| 380,000 words, a very long one | High | 2.2 (23%) | 3.9 (58%) | in 5 to 10 hours | in 35 to 40 hours |
| | Medium | 1.8 (19%) | 2.1 (31%) | in 5 to 10 hours | in 20 to 25 hours |
| | Low | 1.2 (13%) | 1.1 (16%) | within 5 hours | in 10 to 15 hours |

- **Who ticks chapter by chapter does not wait.** A chapter of 5,000 words takes about 3% of a session of Claude and 5% of Codex in High.
- The waits are longer than the sessions, because work stops before a limit is full: recaps at 80% of a session, and more than ten waiting pictures at 50%. The rest is for questions and for the owner of the account.
- A session holds about 10.5% of a week of Claude (three sessions measured) and 15% of Codex (six sessions). Codex may be off by half.
- Before 0.3.0 the long novel took about 29% of a week of Claude and 66% of Codex.

The first whole book replaces these numbers with real ones, see [the quality check](RELEASE.md#quality-check-with-two-whole-books).

## Packages (planned)

A reader picks one package, one service for text and one for pictures. Ticked chapters, the quote check and the audit of texts are on in every package.

| Package | Texts | Pictures | Weight per novel of 75 chapters |
| --- | --- | --- | --- |
| **Off** | Your own notes and mysteries, or an imported book pack | From the book or the pack | $0 |
| **Light** | Shorter recaps, cards, Ask | Fan art without an AI check, always blurred until tapped | about $12 |
| **Standard** | The same | Fan art checked by AI, no automatic drawings | about $16 |
| **Full** | Full recaps, cards, Ask | Checked fan art, and a drawing where nobody has painted the moment | about $25 |

The weights are estimates at Claude's API prices after the planned savings. Today's version weighs about $39.50.
