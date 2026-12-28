import type { EntityMap, Id, SyncType } from '@epigraph/shared';
import {
  allOrds,
  chapters,
  chapterText,
  fixtureCardId,
  fixtureIds,
  recapOutputs,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { AI_LOGIC } from '../ai-modes';
import { type Db, nextRev, transact } from './index';
import { type DepEntity, setDeps } from './visible';

/** Inserts one row. For tests: table and column names come from code. */
/** A book is as new as the app, unless the row says otherwise. */
export const insertRow = (db: Db, table: string, given: Record<string, string | number | null>): void => {
  const row = table === 'books' ? { ai_logic: AI_LOGIC, ...given } : given;
  const columns = Object.keys(row);
  db.prepare(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((name) => `:${name}`).join(', ')})`,
  ).run(row);
};

const fakeId = (group: number, n: number): Id =>
  `019c0000-${group.toString(16).padStart(4, '0')}-7000-8000-${n.toString(16).padStart(12, '0')}`;

/**
 * Test helper: stores the whole fixture novel as if every chapter had been processed, and ticks the chapters
 * in `read`. A device should then get what `tinyNovelRows({ read })` describes.
 */
export const storeTinyNovel = (db: Db, ownerId: Id, read: Iterable<number> = allOrds()): void =>
  transact(db, () => {
    const all = tinyNovelRows({ read: allOrds() });
    const rows = <T extends SyncType>(type: T): EntityMap[T][] =>
      all.filter((row) => row.type === type).map((row) => row.data as EntityMap[T]);
    const rev = nextRev(db, ownerId);
    const owner = { owner_id: ownerId };
    const add = (table: string, row: Record<string, string | number | null>) => insertRow(db, table, row);
    const deps = (entity: DepEntity, id: Id, chapterIds: Id[]) => setDeps(db, entity, id, chapterIds);

    const files = new Set<Id>();
    const file = (id: Id): Id => {
      if (!files.has(id)) {
        files.add(id);
        const sha256 = id.replaceAll('-', '').padEnd(64, '0');
        add('files', {
          id,
          ...owner,
          sha256,
          mime: 'image/png',
          bytes: 1,
          created_at: '2026-01-01T00:00:00.000Z',
        });
      }
      return id;
    };
    const epub = file(fakeId(1, 1));

    for (const { id, name } of rows('series')) {
      add('series', { id, ...owner, name, rev, created_at: '2026-01-01T00:00:00.000Z' });
    }
    for (const book of rows('book')) {
      add('books', {
        id: book.id,
        ...owner,
        series_id: book.seriesId,
        series_number: book.seriesNumber,
        series_place: book.seriesNumber,
        state: 'active',
        title: book.title,
        author: book.author,
        file_id: epub,
        file_sha256: 'a'.repeat(64),
        kosync_document: 'b'.repeat(32),
        cover_image_id: book.cover?.imageId ?? null,
        palette: JSON.stringify(book.palette),
        backdrop: book.backdrop,
        rev,
        created_at: book.addedAt,
      });
    }
    const readOrds = new Set(read);
    for (const chapter of rows('chapter')) {
      const source = chapters.find((item) => item.ord === chapter.ord);
      if (!source) continue;
      add('chapters', {
        id: chapter.id,
        ...owner,
        book_id: chapter.bookId,
        ord: chapter.ord,
        kind: chapter.kind,
        number: chapter.number,
        title: chapter.title,
        part_ord: chapter.part,
        part_title: chapter.partTitle,
        words: 100,
        spine_index: chapter.ord,
        recap_state: 'ready',
        rev,
        text: chapterText(source),
      });
      source.paragraphs.forEach((text, ord) => {
        add('passages', { ...owner, book_id: chapter.bookId, chapter_id: chapter.id, ord, text });
      });
      if (readOrds.has(chapter.ord)) {
        add('reads', { ...owner, chapter_id: chapter.id, at: chapter.readAt });
      }
    }
    for (const image of rows('image')) {
      const clear = image.files.original ?? fakeId(2, Number.parseInt(image.id.slice(-4), 16));
      add('images', {
        id: image.id,
        ...owner,
        book_id: image.bookId,
        origin: image.origin,
        always_visible: image.deps.length === 0 ? 1 : 0,
        doubtful: image.blurOnly ? 1 : 0,
        chapter_id: image.chapterId,
        description: image.description ?? 'Kept back',
        artist: image.artist,
        source_name: image.sourceName,
        source_url: image.sourceUrl,
        width: image.width,
        height: image.height,
        palette: JSON.stringify(image.palette),
        blur_file_id: file(image.files.blur),
        thumb_file_id: file(clear),
        screen_file_id: file(clear),
        original_file_id: file(clear),
        rev,
        created_at: image.addedAt,
      });
      deps('image', image.id, image.deps);
    }
    for (const recap of rows('recap')) {
      add('recaps', {
        id: recap.id,
        ...owner,
        book_id: recap.bookId,
        chapter_id: recap.chapterId,
        body: JSON.stringify(recap.body),
        pictures_state: recap.picturesState,
        rev,
        created_at: recap.createdAt,
      });
      deps('recap', recap.id, recap.deps);
    }

    for (const card of rows('card')) {
      add('cards', {
        id: card.id,
        ...owner,
        series_id: card.seriesId,
        book_id: card.bookId,
        kind: card.kind,
        hero_image_id: card.heroImageId,
        seen_at: card.seenAt,
        rev,
        created_at: card.updatedAt,
      });
      for (const fact of card.facts) {
        add('card_facts', {
          id: fact.id,
          ...owner,
          card_id: card.id,
          chapter_id: fact.chapterId,
          text: fact.text,
          quote: fact.quote,
          created_at: fact.addedAt,
        });
        deps('card_fact', fact.id, fact.deps);
      }
      for (const { imageId, role } of card.images) {
        add('card_images', { card_id: card.id, image_id: imageId, role, created_at: card.updatedAt });
      }
    }
    const sources = new Map<Id, Id[]>();
    let number = 0;
    for (const { ord } of chapters) {
      const chapterId = fixtureIds.chapter(ord);
      const at = rows('recap').find((recap) => recap.chapterId === chapterId)?.createdAt ?? '';
      for (const update of recapOutputs[ord]?.cards ?? []) {
        const cardId = fixtureCardId(update.name);
        const names = [
          ...update.aliases.map((alias) => ({ name: alias.name, role: 'alias' })),
          { name: update.name, role: 'name' },
        ];
        for (const { name, role } of names) {
          const id = fakeId(3, ++number);
          add('card_names', { id, ...owner, card_id: cardId, name, role, created_at: at });
          deps('card_name', id, [chapterId]);
        }
        const used = [...(sources.get(cardId) ?? []), chapterId];
        sources.set(cardId, used);
        const id = fakeId(4, ++number);
        add('card_summaries', { id, ...owner, card_id: cardId, text: update.summary, created_at: at });
        deps('card_summary', id, used);
      }
    }
    for (const relationship of rows('relationship')) {
      add('relationships', {
        id: relationship.id,
        ...owner,
        series_id: relationship.seriesId,
        book_id: relationship.bookId,
        from_card_id: relationship.fromCardId,
        to_card_id: relationship.toCardId,
        type: relationship.type,
        label: relationship.label,
        chapter_id: relationship.chapterId,
        quote: relationship.quote,
        rev,
        created_at: '2026-01-01T00:00:00.000Z',
      });
      deps('relationship', relationship.id, relationship.deps);
    }

    for (const mystery of rows('mystery')) {
      add('mysteries', {
        id: mystery.id,
        ...owner,
        series_id: mystery.seriesId,
        book_id: mystery.bookId,
        question: mystery.question,
        origin: mystery.origin,
        seen_at: mystery.seenAt,
        rev,
        created_at: mystery.createdAt,
      });
      deps('mystery', mystery.id, mystery.deps);
      for (const { ord } of chapters) {
        for (const update of recapOutputs[ord]?.mysteries ?? []) {
          if (update.question !== mystery.question) continue;
          for (const name of update.cards) {
            db.prepare(
              'INSERT OR IGNORE INTO mystery_cards (mystery_id, card_id, chapter_id) VALUES (?, ?, ?)',
            ).run(mystery.id, fixtureCardId(name), fixtureIds.chapter(ord));
          }
        }
      }
      for (const clue of mystery.clues) {
        add('clues', {
          id: clue.id,
          ...owner,
          mystery_id: mystery.id,
          chapter_id: clue.chapterId,
          text: clue.text,
          quote: clue.quote,
          origin: clue.origin,
          created_at: clue.addedAt,
        });
        deps('clue', clue.id, clue.deps);
      }
      for (const answer of mystery.answers) {
        add('mystery_answers', {
          id: answer.id,
          ...owner,
          mystery_id: mystery.id,
          text: answer.text,
          sources: JSON.stringify(answer.sources),
          user_state: answer.state,
          created_at: answer.addedAt,
        });
        deps('mystery_answer', answer.id, answer.deps);
      }
    }
  });
