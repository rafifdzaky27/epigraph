import { type EntityMap, type Id, newId, type SyncType } from '@epigraph/shared';
import { changedRows, setDeps, visibleRow } from '../db/visible';
import { insertRow } from '../db/visible-fixture';
import { createTestServices } from './index';

const AT = '2026-01-01T00:00:00.000Z';

export interface TestBook {
  id: Id;
  place: number | null;
  /** By `ord`. */
  chapters: Id[];
}

/** A library with several books, written straight into the database. All texts are invented. */
export const createSeriesLibrary = (options: Parameters<typeof createTestServices>[0] = {}) => {
  const test = createTestServices(options);
  const { db, ownerId } = test;
  const owner = { owner_id: ownerId };
  let count = 0;

  const addFile = (): Id => {
    const id = newId();
    count += 1;
    const sha256 = String(count).padStart(64, '0');
    insertRow(db, 'files', { id, ...owner, sha256, mime: 'image/jpeg', bytes: 1, created_at: AT });
    return id;
  };
  const addSeries = (name = 'Harrow Quay'): Id => {
    const id = newId();
    insertRow(db, 'series', { id, ...owner, name, rev: 1, created_at: AT });
    return id;
  };
  const addBook = (seriesId: Id | null, place: number | null, title = `Book at ${place}`): TestBook => {
    const id = newId();
    insertRow(db, 'books', {
      id,
      ...owner,
      series_id: seriesId,
      series_number: place === null ? null : Math.max(1, Math.floor(place)),
      series_place: place,
      state: 'active',
      title,
      author: 'Mara Lind',
      file_id: addFile(),
      file_sha256: id.replaceAll('-', '').padEnd(64, '0'),
      kosync_document: '',
      rev: 1,
      created_at: AT,
    });
    const chapters = Array.from({ length: 5 }, (_, ord) => {
      const chapterId = newId();
      insertRow(db, 'chapters', {
        id: chapterId,
        ...owner,
        book_id: id,
        ord,
        kind: 'chapter',
        number: ord + 1,
        title: `Title ${ord + 1}`,
        words: 10,
        spine_index: ord,
        recap_state: 'ready',
        rev: 1,
        text: `Chapter ${ord + 1} of ${title}. Corvin walked along the harbour wall.`,
      });
      return chapterId;
    });
    return { id, place, chapters };
  };
  const chapter = (book: TestBook, number: number): Id => {
    const id = book.chapters[number - 1];
    if (!id) throw new Error(`No chapter ${number}`);
    return id;
  };
  const tick = (book: TestBook, ...numbers: number[]) => {
    for (const number of numbers) {
      insertRow(db, 'reads', { ...owner, chapter_id: chapter(book, number), at: AT });
    }
  };
  const untick = (book: TestBook, ...numbers: number[]) => {
    for (const number of numbers) {
      db.prepare('DELETE FROM reads WHERE chapter_id = ?').run(chapter(book, number));
    }
  };

  const addCard = (home: { seriesId: Id | null; bookId?: Id }, name: string, from: Id): Id => {
    const id = newId();
    const bookId = home.seriesId ? null : (home.bookId ?? null);
    insertRow(db, 'cards', {
      id,
      ...owner,
      series_id: home.seriesId,
      book_id: bookId,
      kind: 'character',
      rev: 1,
      created_at: AT,
    });
    const nameId = newId();
    insertRow(db, 'card_names', { id: nameId, ...owner, card_id: id, name, role: 'name', created_at: AT });
    setDeps(db, 'card_name', nameId, [from]);
    return id;
  };
  const addFact = (cardId: Id, chapterId: Id, text: string, isLook = false): Id => {
    const id = newId();
    insertRow(db, 'card_facts', {
      id,
      ...owner,
      card_id: cardId,
      chapter_id: chapterId,
      text,
      visual: isLook ? 1 : 0,
      created_at: AT,
    });
    setDeps(db, 'card_fact', id, [chapterId]);
    return id;
  };
  const addSummary = (cardId: Id, chapterId: Id, text: string): Id => {
    const id = newId();
    insertRow(db, 'card_summaries', { id, ...owner, card_id: cardId, text, created_at: AT });
    setDeps(db, 'card_summary', id, [chapterId]);
    return id;
  };
  const addImage = (
    book: TestBook,
    needs: Id[],
    description: string,
    data: Record<string, string> = {},
  ): Id => {
    const id = newId();
    const file = addFile();
    insertRow(db, 'images', {
      id,
      ...owner,
      book_id: book.id,
      origin: 'fanart',
      description,
      width: 800,
      height: 800,
      blur_file_id: file,
      thumb_file_id: file,
      screen_file_id: file,
      original_file_id: file,
      rev: 1,
      created_at: AT,
      ...data,
    });
    setDeps(db, 'image', id, needs);
    return id;
  };
  const giveImage = (cardId: Id, imageId: Id, { isHero = false, fit = 5 } = {}) => {
    insertRow(db, 'card_images', {
      card_id: cardId,
      image_id: imageId,
      role: 'gallery',
      fit,
      created_at: AT,
    });
    if (isHero) db.prepare('UPDATE cards SET hero_image_id = ? WHERE id = ?').run(imageId, cardId);
  };
  const addRecap = (
    book: TestBook,
    number: number,
    text: string,
    pictures: { imageId: Id; caption: string; cardId?: Id }[] = [],
    cardIds: Id[] = [],
  ): Id => {
    const id = newId();
    const chapterId = chapter(book, number);
    insertRow(db, 'recaps', {
      id,
      ...owner,
      book_id: book.id,
      chapter_id: chapterId,
      body: JSON.stringify({
        version: 2,
        summary: text,
        blocks: [
          { id: newId(), type: 'text', body: { text, marks: [] }, sources: [] },
          ...pictures.map(({ imageId, caption, cardId = null }) => ({
            id: newId(),
            type: 'picture',
            imageId,
            caption,
            cardId,
          })),
        ],
        cardIds,
        suggestedQuestions: [],
      }),
      wishes: '[]',
      pictures_state: 'done',
      rev: 1,
      created_at: AT,
    });
    setDeps(db, 'recap', id, [chapterId]);
    return id;
  };
  const row = <T extends SyncType>(type: T, id: Id): EntityMap[T] | null =>
    (visibleRow(db, ownerId, type, id)?.data as EntityMap[T] | undefined) ?? null;
  const rows = (book: TestBook, since = 0) => changedRows(db, ownerId, { bookId: book.id, since });

  return {
    ...test,
    addSeries,
    addBook,
    chapter,
    tick,
    untick,
    addCard,
    addFact,
    addSummary,
    addImage,
    giveImage,
    addRecap,
    row,
    rows,
  };
};
