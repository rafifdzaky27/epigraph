# Changelog

Every version here has run on the server. The tag `vX.Y.Z` names its commit. The AI logic has its own number, see [versions](docs/RELEASE.md#versions).

## 0.4.6 (3 January 2027), AI logic 2

- Epigraph can send a notification when Claude or Codex is nearly used up: from 80% of a session and 90% of a week. It names the share and the time of the reset in the time zone of the device, and comes once for each limit until that resets.
- It is off until it is turned on in Settings, under This device, on each device. On an iPhone or iPad the app has to be on the Home Screen. A first message shows at once that it works.
- It costs no AI: the server looks only at the numbers that it has already.

## 0.4.5 (3 January 2027), AI logic 2

- Leaving the app while a page is being turned, as a swipe to another app does, no longer leaves half a page empty on the iPad. The sheet lies down when the app is left or the window changes its size.
- A page that lies still is drawn with the rest of the screen. It had a layer of its own, as wide as three chapters, of which iPadOS could forget parts.

## 0.4.4 (1 January 2027), AI logic 2

- Books that stand sideways on the shelf show a photo of their real spine. The app looks for it once, by itself, when a book is added, and for the books that are already there. It prefers the edition of the cover.
- The search, the choice by colours and the cutting cost no AI. Two small answers of the AI find the spine in the photos, and it waits while the AI is needed for reading.
- Where no photo is found, the spine has the colours of the left edge of the cover, as a jacket would, with the title on top.
- Recaps, cards, Ask and pictures keep AI logic 2. The question about spines is new and changes none of their answers.

## 0.4.3 (1 January 2027), AI logic 2

- The next chapter is made ready while it is read: recap, cards and pictures. Nothing of it shows before the chapter is marked as read, and then it is there at once. One chapter ahead at most, so it uses no more AI than before, only earlier.
- Ask is one conversation for the whole series. Answers use every read chapter of all its books, and the questions of all books stand together.
- The card of a name in the reader says since which chapter it is known, also when that was in an earlier book, and lists the newest facts with their chapters.
- The pictures of a read chapter stand in a row at its end too. The small ones in the margin were easy to miss.
- Ask keeps AI logic 2, although it sees more now. Prompts, formats and models are the same.

## 0.4.2 (1 January 2027), AI logic 2

- Turning a page is faster. The fold follows the finger, the sheet lies still at most 0.3 seconds after it is let go (before: 0.46), and the next swipe does not wait for it. The browser has less to draw and to copy.
- Words that were selected by accident while a card opened kept every tap for themselves, and the app seemed frozen. Whatever opens now lets go of them, and so does a tap on the page.
- In Safari all lines of a page moved down a little when the card of a name near its edge was open.
- One tap shows the number of the page without a slider. The contents lead to another place.
- Ask in the reader shows the earlier questions about the book, and keeps what was typed but not sent.

## 0.4.1 (30 December 2026), AI logic 2

- A page turns like a sheet of paper. It follows the finger, folds over with its shadow, and falls back when it is let go early. On two pages the back of the sheet carries the next page. Where the device asks for less motion, pages slide as before.
- A tap at the edge of a page no longer turns it. A tap opens a name, or shows and hides the bars. Swipes, the arrow keys, the wheel and the buttons for a mouse turn pages.
- The contents and the other sheets of the reader close when they are pulled down, anywhere on them once their list is at its top. The tabs stay in place above the list.
- On tablets and laptops a panel lies over one side of the pages. Before, it squeezed two pages into one and moved the text. It opens on the side away from the word that was tapped.
- Names had no dotted line in some versions of Safari.
- In some versions of Safari a chapter was not divided into pages where only one page fits, and ran out of the window.

## 0.4.0 (30 December 2026), AI logic 2

**The book itself can be read in Epigraph.** Home has a large button for it: "Start reading" or "Continue reading".

- The whole book is one piece. A swipe, a tap at the edge or an arrow key turns the page, also over the end of a chapter. Scrolling is a choice in the text settings.
- Names with a card have a dotted line. A tap shows a large card from below: portrait, role and what is known so far. No AI is used for it. A name that is new in the chapter says that its card comes after the tick.
- The end of a chapter offers to mark it as read, and only that starts the AI. Turning on marks nothing.
- One tap sets a bookmark, and the list of them stands beside the contents. Titles of unread chapters stay hidden there.
- Selected words can be asked about, or saved as a note or a mystery.
- Chapters that were read show the pictures of their recap small in the margin.
- Three themes, ten sizes of text, spacing, margins and two typefaces. Tablets and laptops show two pages, and panels stand beside them.
- Drawings of the book lie on the page: the white paper around them is transparent, and loose ink turns light in the dark theme.
- Everything works without a connection once the book was loaded. The place and the bookmarks are the same on every device, and the app asks before it jumps to the place of another one.

## 0.3.8 (30 December 2026), AI logic 2

- The app says what is wrong: no connection, a server that does not answer, or a fault in Epigraph itself. Before, it always said "No connection".
- The app opens with the book that was open last. Library is in the menu.
- Pictures load before somebody looks at them, so that they are there without a connection. First the small ones, then the large ones of recaps and cards. Not with data saver, and not on a device that is short of space.
- The first load of a book is about five times smaller, because the server compresses its answers.
- Coming back to the app on an iPad measures and paints the background again. It could stay cut off.
- The filters of Cards and of the relationship map stay in one row that scrolls sideways.
- The notice about pictures on the way stands beside the heading of a recap, so that the text does not jump when it goes away.
- A swipe up or down closes a picture, as in other photo apps. The button stays.
- The progress line no longer looks like something to drag.

## 0.3.7 (30 December 2026), AI logic 2

- A picture with a long description no longer cuts the connection. Its caption was longer than a recap may hold, and the server then sent nothing at all.
- One broken entry can no longer stop the sync. The server leaves it out, names it in its log and sends the rest.

## 0.3.6 (28 December 2026), AI logic 2

- The way back leads to the screen the reader came from, at the same line. It stays in reach while scrolling, and wide windows, Ask, Notes and Settings have it too.
- A tab goes on where it was left, also after a reload. Tapping the open tab leads to its first screen.
- Swipe left and right through all pictures of a card or a recap. Arrow keys and buttons do the same. Hidden pictures are left out.
- A fan art search says what it does and for how long already. Before, the page looked empty until the pictures came.
- A fan art search no longer waits behind the pictures of a recap. It shares its place with questions, so a question can wait up to half a minute for it when recaps run at the same time.
- Settings say that Claude tells its usage only when the app uses it.

## 0.3.5 (28 December 2026), AI logic 2

- A card whose new drawing was refused twice is not drawn again after every restart of the server. It keeps its old picture, and the reader can regenerate it.
- The server keeps why the check refused a drawing, to see which faults come again. The reader never sees this.

## 0.3.4 (28 December 2026), AI logic 2

What two reviews of Regenerate found, one of the AI logic and one of its use, before the logic is locked.

- A new picture for a recap is ordered and checked by the moment that the recap wants. Before, the words under the disliked picture counted, which can describe the wrong moment.
- A picture that may tell something new stays blurred, also when it does not show the right person.
- A face that the reader called wrong is no longer copied into new scenes.
- After a refusal without a reason the second drawing gets new words. The same words were drawn twice before, and never came out right.
- When the second try breaks, the reader gets the first one, and nothing is paid for again.
- An older answer from a device that was offline no longer replaces a newer one.
- The words of every Regenerate are kept, not only the last ones.
- A card keeps its early picture for somebody who starts the book again, also after a Regenerate.
- The page no longer says "Limit reached" when it only waits for another try.
- The test that guards the AI logic now watches every file that holds words for the AI.

## 0.3.3 (28 December 2026), AI logic 2

**New**

- Like and dislike for every picture of a card or a recap that is not from the book.
- A liked picture stays. The app never puts another one in its place by itself.
- Dislike asks what is wrong: a few choices and a line of text. **Regenerate** draws a new picture with this answer, and the check refuses one with the same fault. The old picture stays until the reader chooses the new one.
- Every answer is kept with the number of the AI logic, so that faults that come again can be found.

## 0.3.2 (28 December 2026), AI logic 2

The last change of the AI logic before the first [quality check](docs/RELEASE.md#quality-check-with-two-whole-books).

- The looks of a people, an animal or a thing are now read from every chapter up to the last one of its card, also where the book speaks of many of them. Before, a people with patterned skin was drawn with ordinary skin, because the chapter that describes it was never read.
- A drawing without a lasting look, such as the pattern of a skin or the number of legs, is refused.
- Scenes show peoples and animals as the chapters describe them, also when their cards say little.
- Orders say the outline of big things that people carry or ride. A flat bridge was drawn as a roof.
- Drawings of peoples, animals and ideas were to be compared with the book once more. That was called off the same day, because it costs too much.
- A drawing gets two tries instead of three.
- CI is green again: the check of the scripts, and one browser test that sometimes failed.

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
