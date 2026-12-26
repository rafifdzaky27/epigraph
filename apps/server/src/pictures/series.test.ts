import { describe, expect, it } from 'vitest';
import { createSeriesLibrary } from '../testing/series';
import { portraitsIn } from './portraits';
import { recapsOf, spreadPictures } from './recap-pictures';
import { knownFacts, subjectOf, wishSubject } from './subject';

const range = (last: number) => Array.from({ length: last }, (_, index) => index + 1);

/** Corvin has no scar in book 1. He gets one in chapter 2 of book 2, and a picture that shows it. */
const setUp = () => {
  const library = createSeriesLibrary();
  const { addSeries, addBook, addCard, addFact, addImage, giveImage, addRecap, chapter, tick } = library;
  const seriesId = addSeries();
  const [one, two] = [addBook(seriesId, 1), addBook(seriesId, 2)];
  tick(one, ...range(5));
  tick(two, 1, 2);
  const corvin = addCard({ seriesId }, 'Corvin', chapter(one, 1));
  addFact(corvin, chapter(one, 1), 'He has red hair', true);
  addFact(corvin, chapter(two, 1), 'He wears a green coat', true);
  addFact(corvin, chapter(two, 2), 'A long scar runs over his cheek', true);
  const young = addImage(one, [chapter(one, 1)], 'Corvin with red hair');
  const scarred = addImage(two, [chapter(one, 1), chapter(two, 2)], 'Corvin with a scar');
  giveImage(corvin, young, { fit: 4 });
  giveImage(corvin, scarred, { isHero: true });
  const recapId = addRecap(one, 5, 'Corvin climbs the harbour wall.');
  const recap = { id: recapId, bookId: one.id, chapterId: chapter(one, 5) };
  const wish = {
    subject: 'scene' as const,
    caption: 'Corvin on the wall',
    search: 'Corvin wall',
    cardId: null,
    deps: [chapter(one, 1)],
  };
  return { ...library, seriesId, one, two, corvin, young, scarred, recap, wish };
};

describe('a picture of book 1 that is made again while the reader is in book 2', () => {
  it('is ordered and judged without anything from book 2', () => {
    const { db, ownerId, recap, wish, two } = setUp();
    const subject = wishSubject(db, ownerId, recap, wish);
    for (const options of [{}, { withCustoms: true }]) {
      const known = knownFacts(db, ownerId, subject, options);
      expect(known.text).toContain('red hair');
      expect(`${known.text} ${known.words}`).not.toMatch(/scar|green coat/);
      expect(known.chapterIds.filter((id) => two.chapters.includes(id))).toEqual([]);
    }
  });

  it('shows people as they looked then', () => {
    const { db, ownerId, recap, wish, young } = setUp();
    const portraits = portraitsIn(db, ownerId, wishSubject(db, ownerId, recap, wish), 'codex');
    expect(portraits.map(({ imageId }) => imageId)).toEqual([young]);
  });

  it('leaves the ticks as they were', () => {
    const { db, ownerId, recap, wish } = setUp();
    const reads = () => db.prepare('SELECT * FROM reads ORDER BY chapter_id').all();
    const before = reads();
    knownFacts(db, ownerId, wishSubject(db, ownerId, recap, wish));
    expect(reads()).toEqual(before);
  });

  it('never gets a picture of a later book in exchange', () => {
    const { db, ownerId, corvin, young, scarred, one, addRecap } = setUp();
    // The same face twice in a row, so one of them has to go.
    const [first, second] = [3, 4].map((number) =>
      addRecap(one, number, 'Corvin waits.', [{ imageId: young, caption: 'Corvin waits', cardId: corvin }]),
    );
    spreadPictures(db, ownerId);
    for (const id of [first, second]) {
      const body = db.prepare('SELECT body FROM recaps WHERE id = ?').pluck().get(id) as string;
      expect(body).not.toContain(scarred);
      expect(body).not.toContain('scar');
    }
  });

  it('keeps a picture that the reader chose', () => {
    const { db, ownerId, corvin, young, scarred, one, addRecap } = setUp();
    const recapId = addRecap(one, 3, 'Corvin waits.', [
      { imageId: young, caption: 'Corvin waits', cardId: corvin },
    ]);
    const body = JSON.parse(
      db.prepare('SELECT body FROM recaps WHERE id = ?').pluck().get(recapId) as string,
    );
    const blockId = body.blocks[1].id;
    db.prepare('INSERT INTO recap_edits (recap_id, block_id, image_id, at) VALUES (?, ?, ?, ?)').run(
      recapId,
      blockId,
      scarred,
      '2026-01-01T00:00:00.000Z',
    );
    spreadPictures(db, ownerId);
    const { recaps } = recapsOf(db, ownerId, one.id);
    expect(recaps.find(({ id }) => id === recapId)?.edits.get(blockId)).toBe(scarred);
  });
});

describe('a picture for a card', () => {
  it('uses everything that is ticked in all books, and hides with it', () => {
    const { db, ownerId, corvin, two, chapter } = setUp();
    const subject = subjectOf(db, ownerId, { type: 'card', cardId: corvin });
    expect(knownFacts(db, ownerId, subject).text).toContain('scar');
    expect(subject.lookDeps).toEqual([chapter(two, 1), chapter(two, 2)]);
  });

  it('knows nothing of a chapter in book 2 that is not ticked', () => {
    const { db, ownerId, corvin, two, untick, chapter } = setUp();
    untick(two, 2);
    const subject = subjectOf(db, ownerId, { type: 'card', cardId: corvin });
    const known = knownFacts(db, ownerId, subject);
    expect(known.text).toContain('green coat');
    expect(`${known.text} ${known.words}`).not.toContain('scar');
    expect(subject.lookDeps).toEqual([chapter(two, 1)]);
  });

  it('asks for no later chapter when the reader is in the first book', () => {
    const { db, ownerId, corvin, two, untick } = setUp();
    untick(two, 1, 2);
    expect(subjectOf(db, ownerId, { type: 'card', cardId: corvin }).lookDeps).toEqual([]);
  });
});

describe('the face of a card', () => {
  it('is the older one again when the later book is unticked, and comes back with it', () => {
    const { row, corvin, young, scarred, two, tick, untick } = setUp();
    expect(row('card', corvin)?.heroImageId).toBe(scarred);
    untick(two, 2);
    expect(row('card', corvin)?.heroImageId).toBe(young);
    tick(two, 2);
    expect(row('card', corvin)?.heroImageId).toBe(scarred);
  });

  it('is never a poor or a doubtful picture', () => {
    const { db, row, corvin, young, two, untick } = setUp();
    untick(two, 2);
    db.prepare('UPDATE card_images SET fit = 2 WHERE image_id = ?').run(young);
    expect(row('card', corvin)?.heroImageId).toBeNull();
    db.prepare('UPDATE card_images SET fit = 4 WHERE image_id = ?').run(young);
    db.prepare('UPDATE images SET doubtful = 1 WHERE id = ?').run(young);
    expect(row('card', corvin)?.heroImageId).toBeNull();
  });

  it('stays empty when the reader took it away', () => {
    const { db, row, corvin, two, untick } = setUp();
    db.prepare('UPDATE cards SET user_hero_removed = 1 WHERE id = ?').run(corvin);
    expect(row('card', corvin)?.heroImageId).toBeNull();
    untick(two, 2);
    expect(row('card', corvin)?.heroImageId).toBeNull();
  });
});

describe('a novella at 2.5 that is read after book 3', () => {
  it('knows books 1 and 2, and nothing of book 3', () => {
    const { db, ownerId, seriesId, corvin, addBook, addFact, addRecap, chapter, tick, wish } = setUp();
    const three = addBook(seriesId, 3);
    const novella = addBook(seriesId, 2.5);
    tick(three, 1);
    tick(novella, 1);
    addFact(corvin, chapter(three, 1), 'His hair turned white', true);
    addFact(corvin, chapter(novella, 1), 'He carries a lantern', true);
    const recapId = addRecap(novella, 1, 'Corvin rows out.');
    const recap = { id: recapId, bookId: novella.id, chapterId: chapter(novella, 1) };
    const known = knownFacts(db, ownerId, wishSubject(db, ownerId, recap, wish));
    expect(known.text).toMatch(/lantern/);
    expect(known.text).toMatch(/scar/);
    expect(`${known.text} ${known.words}`).not.toContain('white');
  });
});
