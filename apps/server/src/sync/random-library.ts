import {
  type Id,
  type Op,
  type OpInput,
  RECAP_VERSION,
  type SyncResponse,
  type SyncRow,
  type SyncType,
} from '@epigraph/shared';
import * as fc from 'fast-check';
import { type Db, nextRev, transact } from '../db/index';
import { type DepEntity, setDeps } from '../db/visible';
import { insertRow } from '../db/visible-fixture';

/**
 * Random libraries for property tests. Every text names the chapters it depends on as `dep#<n>#`, and every
 * id and text of an owner carries the mark of that owner. So a leak shows up in the text of a response.
 */

/** What an arbitrary makes. */
type Made<T> = T extends fc.Arbitrary<infer V> ? V : never;

const AT = '2026-01-01T00:00:00.000Z';
const CHAPTERS = 4;
/** Two books of one series, and one book without a series. */
const BOOKS = 3;

const chapterIndex = fc.nat(BOOKS * CHAPTERS - 1);
const seriesChapter = fc.nat(2 * CHAPTERS - 1);
const deps = fc.uniqueArray(seriesChapter, { maxLength: 3 });
const pick = fc.nat(20);

export const libraryShape = fc.record({
  read: fc.uniqueArray(chapterIndex),
  excluded: fc.uniqueArray(chapterIndex, { maxLength: 2 }),
  revealedTitles: fc.uniqueArray(chapterIndex, { maxLength: 2 }),
  images: fc.array(
    fc.record({ deps, alwaysVisible: fc.boolean(), doubtful: fc.boolean(), reference: fc.boolean() }),
    { minLength: 1, maxLength: 4 },
  ),
  recaps: fc.uniqueArray(fc.record({ chapter: chapterIndex, deps, held: fc.boolean(), image: pick }), {
    maxLength: 6,
    selector: (recap) => recap.chapter,
  }),
  cards: fc.array(
    fc.record({
      names: fc.array(fc.record({ deps, alias: fc.boolean() }), { minLength: 1, maxLength: 3 }),
      facts: fc.array(fc.record({ chapter: seriesChapter, deps }), { minLength: 1, maxLength: 3 }),
      summaries: fc.array(deps, { maxLength: 2 }),
      images: fc.uniqueArray(pick, { maxLength: 2 }),
    }),
    { minLength: 2, maxLength: 4 },
  ),
  stories: fc.array(
    fc.record({
      book: fc.nat(1),
      byAi: fc.boolean(),
      deps: fc.uniqueArray(seriesChapter, { minLength: 1, maxLength: 3 }),
    }),
    {
      maxLength: 4,
    },
  ),
  relationships: fc.array(fc.record({ from: pick, to: pick, deps }), { maxLength: 4 }),
  mysteries: fc.array(
    fc.record({
      byReader: fc.boolean(),
      deps,
      clues: fc.array(fc.record({ chapter: seriesChapter, byReader: fc.boolean() }), { maxLength: 3 }),
      answers: fc.array(fc.record({ deps, accepted: fc.boolean() }), { maxLength: 2 }),
      cards: fc.uniqueArray(fc.record({ card: pick, chapter: seriesChapter }), {
        maxLength: 2,
        selector: (link) => link.card,
      }),
    }),
    { minLength: 1, maxLength: 3 },
  ),
  questions: fc.array(
    fc.record({
      deps,
      state: fc.constantFrom('done', 'held', 'queued'),
      revealed: fc.boolean(),
      mystery: fc.option(pick),
    }),
    { minLength: 1, maxLength: 3 },
  ),
});
export type LibraryShape = Made<typeof libraryShape>;

export interface Library {
  /** Occurs in every id and in every text of this owner. */
  mark: string;
  ownerId: Id;
  books: Id[];
  chapters: { id: Id; index: number; bookId: Id; included: boolean }[];
  ids: Record<
    'image' | 'recap' | 'block' | 'card' | 'mystery' | 'answer' | 'clue' | 'question' | 'file' | 'bookmark',
    Id[]
  >;
  /** By card: what the forms can offer to the reader, who may save it again. */
  forms: Map<Id, { names: string[]; summaries: { summary: string; chapterIds: Id[] }[] }>;
}

const at = <T>(list: readonly T[], index: number): T => {
  const item = list[index % list.length];
  if (item === undefined) throw new Error('Empty list');
  return item;
};

export const storeLibrary = (db: Db, ownerId: Id, owner: number, shape: LibraryShape): Library =>
  transact(db, () => {
    const mark = `019d000${owner}`;
    let count = 0;
    const id = (): Id => {
      count += 1;
      return `${mark}-0000-7000-8000-${count.toString(16).padStart(12, '0')}`;
    };
    const own = { owner_id: ownerId };
    const rev = nextRev(db, ownerId);
    const seriesId = id();
    const library: Library = {
      mark,
      ownerId,
      books: [],
      chapters: [],
      ids: {
        image: [],
        recap: [],
        block: [],
        card: [],
        mystery: [],
        answer: [],
        clue: [],
        question: [],
        file: [],
        bookmark: [],
      },
      forms: new Map(),
    };
    const { ids } = library;
    const chapterId = (index: number): Id => at(library.chapters, index).id;
    const text = (indexes: number[], label = 'text') =>
      `${label} ${mark} ${indexes.map((index) => `dep#${owner}-${index}#`).join(' ')}`;
    const setOwnDeps = (entity: DepEntity, entityId: Id, indexes: number[]) =>
      setDeps(db, entity, entityId, indexes.map(chapterId));
    const file = (): Id => {
      const fileId = id();
      const sha256 = fileId.replaceAll('-', '').padEnd(64, '0');
      insertRow(db, 'files', { id: fileId, ...own, sha256, mime: 'image/png', bytes: 1, created_at: AT });
      ids.file.push(fileId);
      return fileId;
    };

    insertRow(db, 'series', { id: seriesId, ...own, name: `series ${mark}`, rev, created_at: AT });
    for (let book = 0; book < BOOKS; book += 1) {
      const bookId = id();
      library.books.push(bookId);
      insertRow(db, 'books', {
        id: bookId,
        ...own,
        series_id: book < 2 ? seriesId : null,
        series_number: book < 2 ? book + 1 : null,
        series_place: book < 2 ? book + 1 : null,
        state: 'active',
        title: `book ${mark}`,
        file_id: file(),
        file_sha256: bookId.replaceAll('-', '').padEnd(64, '0'),
        kosync_document: bookId,
        rev,
        created_at: AT,
      });
      for (let ord = 0; ord < CHAPTERS; ord += 1) {
        const index = library.chapters.length;
        const chapter = { id: id(), index, bookId, included: !shape.excluded.includes(index) };
        library.chapters.push(chapter);
        const part = 1 + Math.floor(ord / 2);
        insertRow(db, 'chapters', {
          id: chapter.id,
          ...own,
          book_id: bookId,
          ord,
          kind: 'chapter',
          number: ord,
          title: `title#${owner}-${index}# ${mark}`,
          part_ord: part,
          part_title: `part#${owner}-${book}-${part}# ${mark}`,
          included: chapter.included ? 1 : 0,
          title_revealed: shape.revealedTitles.includes(index) ? 1 : 0,
          words: 3,
          spine_index: ord,
          rev,
          text: text([index]),
        });
        insertRow(db, 'passages', {
          ...own,
          book_id: bookId,
          chapter_id: chapter.id,
          ord: 0,
          text: text([index], 'common words'),
        });
        if (shape.read.includes(index) && chapter.included) {
          insertRow(db, 'reads', { ...own, chapter_id: chapter.id, at: AT });
        }
      }
      insertRow(db, 'kosync_progress', {
        id: id(),
        ...own,
        document: bookId,
        book_id: bookId,
        chapter_id: chapterId(book * CHAPTERS),
        progress: 'x',
        percentage: 0.5,
        at: AT,
        rev,
      });
      const place = { ...own, book_id: bookId, chapter_id: chapterId(book * CHAPTERS), offset: 10, rev };
      insertRow(db, 'reading_places', {
        id: bookId,
        ...place,
        share: 0.1,
        device_id: bookId,
        device_name: 'Tablet',
        at: AT,
      });
      const bookmark = id();
      ids.bookmark.push(bookmark);
      insertRow(db, 'bookmarks', { id: bookmark, ...place, text: 'A line', created_at: AT });
    }
    const [bookId = ''] = library.books;

    for (const image of shape.images) {
      const imageId = id();
      const needed = image.alwaysVisible ? [] : image.deps;
      insertRow(db, 'images', {
        id: imageId,
        ...own,
        book_id: bookId,
        origin: image.reference ? 'ai' : 'fanart',
        always_visible: image.alwaysVisible ? 1 : 0,
        doubtful: image.doubtful ? 1 : 0,
        description: text(needed, image.doubtful ? `secret#${imageId}#` : 'picture'),
        width: 1,
        height: 1,
        blur_file_id: file(),
        thumb_file_id: file(),
        screen_file_id: file(),
        original_file_id: file(),
        rev,
        created_at: AT,
      });
      const [reference] = ids.image;
      if (image.reference && reference) {
        insertRow(db, 'image_references', { image_id: imageId, reference_image_id: reference });
      }
      ids.image.push(imageId);
      setOwnDeps('image', imageId, needed);
    }

    for (const recap of shape.recaps) {
      const recapId = id();
      const blockId = id();
      const needed = [recap.chapter, ...recap.deps];
      const chapter = at(library.chapters, recap.chapter);
      insertRow(db, 'recaps', {
        id: recapId,
        ...own,
        book_id: chapter.bookId,
        chapter_id: chapter.id,
        body: JSON.stringify({
          version: RECAP_VERSION,
          summary: text(needed, recap.held ? `secret#${recapId}#` : 'summary'),
          blocks: [
            { type: 'text', id: id(), body: { text: text(needed), marks: [] }, sources: [] },
            {
              type: 'picture',
              id: blockId,
              imageId: at(ids.image, recap.image),
              caption: text(needed),
              cardId: null,
            },
          ],
          missed: [],
          scenes: [],
          cardIds: [],
          mysteryIds: [],
          suggestedQuestions: [],
          doubtfulPictures: 0,
        }),
        held: recap.held ? 1 : 0,
        pictures_state: 'done',
        rev,
        created_at: AT,
      });
      db.prepare('UPDATE chapters SET recap_state = ? WHERE id = ?').run(
        recap.held ? 'held' : 'ready',
        chapter.id,
      );
      ids.recap.push(recapId);
      ids.block.push(blockId);
      setOwnDeps('recap', recapId, needed);
    }

    for (const card of shape.cards) {
      const cardId = id();
      ids.card.push(cardId);
      insertRow(db, 'cards', {
        id: cardId,
        ...own,
        series_id: seriesId,
        kind: 'character',
        hero_image_id: card.images[0] === undefined ? null : at(ids.image, card.images[0]),
        rev,
        created_at: AT,
      });
      const part = (table: string, entity: DepEntity, indexes: number[], values: Record<string, string>) => {
        const partId = id();
        insertRow(db, table, { id: partId, ...own, card_id: cardId, created_at: AT, ...values });
        setOwnDeps(entity, partId, indexes);
      };
      for (const name of card.names) {
        part('card_names', 'card_name', name.deps, {
          name: text(name.deps, `name ${ids.card.length}`),
          role: name.alias ? 'alias' : 'name',
        });
      }
      for (const fact of card.facts) {
        const needed = [fact.chapter, ...fact.deps];
        part('card_facts', 'card_fact', needed, {
          text: text(needed),
          quote: text(needed),
          chapter_id: chapterId(fact.chapter),
        });
      }
      for (const needed of card.summaries) {
        part('card_summaries', 'card_summary', needed, { text: text(needed) });
      }
      library.forms.set(cardId, {
        names: card.names.map((name) => text(name.deps, `name ${ids.card.length}`)),
        summaries: card.summaries.map((needed) => ({
          summary: text(needed),
          chapterIds: needed.map(chapterId),
        })),
      });
      for (const imageId of new Set(card.images.map((image) => at(ids.image, image)))) {
        insertRow(db, 'card_images', { card_id: cardId, image_id: imageId, role: 'gallery', created_at: AT });
      }
    }

    for (const story of shape.stories) {
      const storyId = id();
      insertRow(db, 'book_stories', {
        id: storyId,
        ...own,
        book_id: at(library.books, story.book),
        written_by: story.byAi ? 'ai' : 'recaps',
        body: JSON.stringify({
          upTo: 'Chapter 1',
          parts: [{ title: text(story.deps, 'part'), text: text(story.deps) }],
          people: [{ cardId: at(ids.card, 0), text: text(story.deps) }],
        }),
        created_at: AT,
      });
      setOwnDeps('book_story', storyId, story.deps);
    }

    for (const relationship of shape.relationships) {
      const [from, to] = [at(ids.card, relationship.from), at(ids.card, relationship.to)];
      if (from === to) continue;
      const relationshipId = id();
      insertRow(db, 'relationships', {
        id: relationshipId,
        ...own,
        series_id: seriesId,
        from_card_id: from,
        to_card_id: to,
        type: 'ally',
        label: text(relationship.deps, 'l'),
        chapter_id: chapterId(relationship.deps[0] ?? 0),
        rev,
        created_at: AT,
      });
      setOwnDeps('relationship', relationshipId, relationship.deps);
    }

    for (const mystery of shape.mysteries) {
      const mysteryId = id();
      const needed = mystery.byReader ? [] : mystery.deps;
      ids.mystery.push(mysteryId);
      insertRow(db, 'mysteries', {
        id: mysteryId,
        ...own,
        series_id: seriesId,
        question: text(needed),
        origin: mystery.byReader ? 'user' : 'ai',
        rev,
        created_at: AT,
      });
      setOwnDeps('mystery', mysteryId, needed);
      for (const clue of mystery.clues) {
        const clueId = id();
        ids.clue.push(clueId);
        insertRow(db, 'clues', {
          id: clueId,
          ...own,
          mystery_id: mysteryId,
          chapter_id: chapterId(clue.chapter),
          text: clue.byReader ? `clue ${mark}` : text([clue.chapter]),
          origin: clue.byReader ? 'user' : 'ai',
          created_at: AT,
        });
        if (!clue.byReader) setOwnDeps('clue', clueId, [clue.chapter]);
      }
      for (const answer of mystery.answers) {
        const answerId = id();
        ids.answer.push(answerId);
        insertRow(db, 'mystery_answers', {
          id: answerId,
          ...own,
          mystery_id: mysteryId,
          text: text(answer.deps),
          sources: JSON.stringify([{ chapterId: chapterId(answer.deps[0] ?? 0), quote: text(answer.deps) }]),
          user_state: answer.accepted ? 'accepted' : 'proposed',
          created_at: AT,
        });
        setOwnDeps('mystery_answer', answerId, answer.deps);
      }
      const links = new Map(mystery.cards.map((link) => [at(ids.card, link.card), link.chapter]));
      for (const [cardId, chapter] of links) {
        insertRow(db, 'mystery_cards', {
          mystery_id: mysteryId,
          card_id: cardId,
          chapter_id: chapterId(chapter),
        });
      }
    }

    for (const question of shape.questions) {
      const questionId = id();
      ids.question.push(questionId);
      const [first = 0] = question.deps;
      const secret = question.state === 'held' && !question.revealed ? `secret#${questionId}#` : 'answer';
      insertRow(db, 'questions', {
        id: questionId,
        ...own,
        book_id: bookId,
        text: `question ${mark}`,
        state: question.state,
        answer:
          question.state === 'queued'
            ? null
            : JSON.stringify({
                kind: 'not_revealed',
                asOfChapterId: chapterId(first),
                clues: question.deps.map((index) => ({
                  chapterId: chapterId(index),
                  quote: text([index], secret),
                })),
              }),
        user_revealed_at: question.revealed ? AT : null,
        scope: 'Chapter 1',
        mystery_id: question.mystery === null ? null : at(ids.mystery, question.mystery),
        asked_at: AT,
        rev,
      });
      setOwnDeps('question', questionId, question.deps);
    }
    return library;
  });

/** Turns two random numbers into an operation. `library` is mostly the owner's own one. */
const operations: ((library: Library, a: number, b: number, fresh: () => Id) => OpInput)[] = [
  (l, a) => {
    const { id, bookId } = at(l.chapters, a);
    return { type: 'read.tick', payload: { bookId, chapterIds: [id] } };
  },
  (l, a) => {
    const { id, bookId } = at(l.chapters, a);
    return { type: 'read.untick', payload: { bookId, chapterIds: [id] } };
  },
  (l, a) => {
    const bookId = at(l.books, a);
    const chapterIds = l.chapters.filter((ch) => ch.bookId === bookId && ch.included).map((ch) => ch.id);
    return { type: 'read.untick', payload: { bookId, chapterIds } };
  },
  (l, a) => {
    const { id, bookId } = at(l.chapters, a);
    return { type: 'read.tick_up_to', payload: { bookId, chapterId: id } };
  },
  (l, a, b) => {
    const cardId = at(l.ids.card, a);
    const text = at([{ summary: 'mine' }, { summary: null }, ...(l.forms.get(cardId)?.summaries ?? [])], b);
    return { type: 'card.edit_summary', payload: { cardId, ...text } };
  },
  (l, a, b) => {
    const cardId = at(l.ids.card, a);
    const names = (l.forms.get(cardId)?.names ?? []).map((name) => `Old ${name}`);
    return { type: 'card.edit_name', payload: { cardId, name: at(['Mine', null, ...names], b) } };
  },
  (l, a, b) => {
    const cardId = at(l.ids.card, a);
    const aliases = b % 3 ? ['Mine too', ...(l.forms.get(cardId)?.names ?? [])] : null;
    return { type: 'card.edit_aliases', payload: { cardId, aliases } };
  },
  (l, a, b) => ({
    type: 'card.set_hero',
    payload: { cardId: at(l.ids.card, a), imageId: b % 4 ? at(l.ids.image, b) : null },
  }),
  (l, a, b) => ({
    type: 'book.set_hero',
    payload: { bookId: at(l.books, a), imageId: b % 4 ? at(l.ids.image, b) : null },
  }),
  (l, a, b, fresh) => ({
    type: 'note.add',
    payload: {
      noteId: fresh(),
      bookId: at(l.books, a),
      targetType: 'card',
      targetId: at(l.ids.card, b),
      text: 'my note',
    },
  }),
  (l, a, b, fresh) => ({
    type: 'mystery.add',
    payload: {
      mysteryId: fresh(),
      bookId: at(l.books, a),
      question: 'my question',
      cardIds: [at(l.ids.card, b)],
    },
  }),
  (l, a) => ({
    type: 'mystery.edit_question',
    payload: { mysteryId: at(l.ids.mystery, a), question: 'mine now' },
  }),
  (l, a) => ({ type: 'mystery.delete', payload: { mysteryId: at(l.ids.mystery, a) } }),
  (l, a) => ({ type: 'mystery.write_theory', payload: { mysteryId: at(l.ids.mystery, a), theory: 'maybe' } }),
  (l, a, b) => ({
    type: 'mystery.set_status',
    payload: { mysteryId: at(l.ids.mystery, a), status: b % 2 ? 'solved' : 'open', answer: 'I know' },
  }),
  (l, a, b) => ({
    type: b % 2 ? 'mystery.accept_answer' : 'mystery.reject_answer',
    payload: { mysteryId: at(l.ids.mystery, a), answerId: at([...l.ids.answer, l.mark], b) },
  }),
  (l, a, b, fresh) => ({
    type: 'clue.add',
    payload: {
      clueId: fresh(),
      mysteryId: at(l.ids.mystery, a),
      chapterId: at(l.chapters, b).id,
      text: 'my clue',
      quote: null,
    },
  }),
  (l, a, b) => ({
    type: 'clue.delete',
    payload: { mysteryId: at(l.ids.mystery, a), clueId: at([...l.ids.clue, at(l.books, 0)], b) },
  }),
  (l, a, b, fresh) => ({
    type: 'question.save_as_mystery',
    payload: {
      questionId: at(l.ids.question, a),
      mysteryId: fresh(),
      clueIds: Array.from({ length: b % 4 }, fresh),
    },
  }),
  (l, a, b) => ({
    type: b % 2 ? 'recap.remove_picture' : 'recap.restore_picture',
    payload: {
      recapId: at([...l.ids.recap, at(l.books, 0)], a),
      blockId: at([...l.ids.block, at(l.books, 0)], a),
    },
  }),
  (l, a, b) => ({
    type: 'recap.set_picture',
    payload: {
      recapId: at([...l.ids.recap, at(l.books, 0)], a),
      blockId: at([...l.ids.block, at(l.books, 0)], a),
      imageId: at(l.ids.image, b),
    },
  }),
  (l, a, b) => {
    const targetType = at(['recap', 'question', 'image'] as const, b);
    return {
      type: 'held.reveal',
      payload: { targetType, targetId: at([...l.ids[targetType], at(l.books, 0)], a) },
    };
  },
  (l, a, b) => {
    const targetType = at(['card', 'mystery'] as const, b);
    return { type: 'seen.mark', payload: { targetType, targetIds: [at(l.ids[targetType], a)] } };
  },
  (l, a) => ({ type: 'position.dismiss', payload: { bookId: at(l.books, a) } }),
  (l, a, b) => ({
    type: 'place.save',
    payload: {
      bookId: at(l.books, a),
      chapterId: at(l.chapters, b).id,
      offset: b,
      share: 0.5,
      deviceId: at(l.books, 0),
      deviceName: 'Phone',
    },
  }),
  (l, a, b, fresh) => ({
    type: 'bookmark.add',
    payload: {
      bookmarkId: fresh(),
      bookId: at(l.books, a),
      chapterId: at(l.chapters, b).id,
      offset: b,
      text: 'A line',
    },
  }),
  (l, a) => ({
    type: 'bookmark.delete',
    payload: { bookmarkId: at([...l.ids.bookmark, at(l.books, 0)], a) },
  }),
  (_, a) => ({ type: 'settings.update', payload: { showUnreadTitles: a % 2 === 0 } }),
];

export const opShapes = fc.array(
  fc.record({
    // Ticks matter most here, so they come up more often.
    kind: fc.oneof(
      { weight: 1, arbitrary: fc.nat(3) },
      { weight: 2, arbitrary: fc.nat(operations.length - 1) },
    ),
    a: pick,
    b: pick,
    foreign: fc.nat(9).map((n) => n === 0),
  }),
  { minLength: 1, maxLength: 12 },
);
export type OpShapes = Made<typeof opShapes>;

/** About one operation in ten names rows of the other owner. */
export const buildOps = (shapes: OpShapes, own: Library, other: Library): Op[] => {
  let count = 0;
  const fresh = (): Id => {
    count += 1;
    return `019e0000-0000-7000-8000-${count.toString(16).padStart(12, '0')}`;
  };
  return shapes.map(({ kind, a, b, foreign }) => {
    const input = at(operations, kind)(foreign ? other : own, a, b, fresh);
    return { opId: fresh(), at: '2026-02-01T00:00:00.000Z', ...input } as Op;
  });
};

/** What a device holds, by type and id. */
export type Device = Map<string, SyncRow>;

/** Exactly what the web app does with an answer. */
export const applySync = (device: Device, response: SyncResponse): Device => {
  const next = new Map(device);
  for (const row of response.upserts) next.set(`${row.type}:${row.id}`, row);
  for (const [type, ids] of Object.entries(response.visible ?? {})) {
    const keep = new Set(ids);
    for (const [key, row] of next) {
      if (row.type === (type as SyncType) && !keep.has(row.id)) next.delete(key);
    }
  }
  return next;
};
