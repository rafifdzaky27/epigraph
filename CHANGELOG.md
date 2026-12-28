# Changelog

Every version here has run on the server. The tag `vX.Y.Z` names its commit. The AI logic has its own number, see [versions](docs/RELEASE.md#versions).

## 0.3.1 (28 December 2026), AI logic 1

- Add book tells how long the chapters you have read already will take in each mode, and counts in sessions of 5 hours as well as in weeks.
- So does the line about the use of a book at the end of Home.

## 0.3.0 (28 December 2026), AI logic 1

**New**

- Three modes for the AI use of a book: Low, Medium and High. The last step of Add book shows what each one gives and its estimated share of a week. The choice holds for the whole book. Books from before go on as High.
- The end of Home shows what a book has used so far.
- Settings shows the version and the number of the AI logic.

**Less AI for the same result**

- The first look at fan art works with low effort. In a test with 90 labelled pictures it kept 27 and 28 of 31 good ones (22 with medium effort), and none of 59 wrong ones came through both looks, twice.
- The second look happens once for each wish or card, at the best of all searches.
- Searches of a recap are stored one by one, so a limit in the middle loses nothing.
- What the text says about somebody's looks is read once.
- When only the spoiler check fails, only the check is repeated.
- A new AI logic starts no work for books that were added with an earlier one.

**Fixed**

- Dialogue in a clue no longer has two pairs of quotation marks.
- Each step of Add book starts at its top.

## 0.1.0 (25 to 28 December 2026)

The first version in daily use: recaps, Ask, cards, map and family tree, mysteries, notes, pictures, series, sync with Readest, offline use, backup with warnings.

Fixed on the last day:

- A family tie shows from the chapter where both people are known, not only after the latest one.
- Clues show whole sentences of the book.
- A finished recap is kept when a limit stops its check.
- The apostrophe behind a highlighted name is visible again.
- A picture that cannot load leaves no broken box.
- An update sends only what changed, which takes a minute on a slow line.
