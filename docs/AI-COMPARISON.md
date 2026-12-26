# AI services compared

Measured on 26 December 2026 with small samples: one recap per model, and about 20 Codex pictures. Use the numbers to choose, not as a promise. Limits and prices change.

**Built today:** Claude Code for text, and Cloudflare or Codex for pictures (`PICTURE_ENGINE`). Codex for text and the packages below are tested by hand or planned, and not in the app yet.

## One recap

The same request for every model: one long chapter with everything known so far, about 35,000 input tokens, medium effort. The app checks every quote against the book.

| Model | Time | Output tokens | Quotes found in the book | Weight at API prices |
| --- | --- | --- | --- | --- |
| Claude Sonnet, through Claude Code | 38 s | 5,996 | 34 of 34 | about $0.15 |
| GPT-6.2 Sol, through Codex | 270 s | 13,312 | 230 of 230 | about $0.21 |
| GPT-6 Luna, through Codex | 124 s | 6,695 | 57 of 57 | about $0.01 |

- A subscription does not bill these weights. They only show how heavy a task is. The one for Luna is derived from its Codex credit rate.
- Sol wrote far more cards and relationships than asked for, which costs time and allowance. The prompts are tuned for Claude.
- No model but Claude has passed a spoiler test here yet. A model must pass one before it writes recaps.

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

## Limits

| Service | Limit | Can the app read what is left? |
| --- | --- | --- |
| Claude subscription | A 5-hour window and a week | Yes |
| Codex, ChatGPT Plus and Business | A 5-hour window, for example 17 to 180 messages with GPT-6.2 Sol and 350 to 3,000 with GPT-6 Luna. A weekly limit may apply; its size is not published | Yes, in percent, through `codex app-server` |
| Cloudflare Workers AI | A daily free quota | Counted by the app |
| Paid API | Your own spending limit | Counted by the app (planned) |
| Self-hosted | None, only the speed of your computer | Not needed |

Source for Codex: <https://learn.chatgpt.com/docs/pricing>.

## Packages (planned)

A reader picks one package, one service for text and one for pictures. Ticked chapters, the quote check and the audit of texts are on in every package.

| Package | Texts | Pictures | Weight per novel of 75 chapters |
| --- | --- | --- | --- |
| **Off** | Your own notes and mysteries, or an imported book pack | From the book or the pack | $0 |
| **Light** | Shorter recaps, cards, Ask | Fan art without an AI check, always blurred until tapped | about $12 |
| **Standard** | The same | Fan art checked by AI, no automatic drawings | about $16 |
| **Full** | Full recaps, cards, Ask | Checked fan art, and a drawing where nobody has painted the moment | about $25 |

The weights are estimates at Claude's API prices after the planned savings. Today's version weighs about $39.50.
