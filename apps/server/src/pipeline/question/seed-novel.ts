import type { Id } from '@epigraph/shared';
import {
  allOrds,
  chapters,
  chapterText,
  fixtureId,
  fixtureIds,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import type { Db } from '../../db/index';
import { setDeps } from '../../db/visible';

/**
 * Puts the whole fixture novel into the test database, the unread chapters and everything made from them
 * too, so that a test shows that they are left out. `text` changes a chapter before it is stored.
 */
export const seedNovel = (
  db: Db,
  ownerId: Id,
  read: number[],
  text: (ord: number) => string = (ord) => chapterText(chapters[ord] as (typeof chapters)[number]),
): void => {
  const at = '2026-01-01T00:00:00.000Z';
  const { series, book, image, chapter } = fixtureIds;
  const file = fixtureId('file', 1);
  const insert = (table: string, row: Record<string, string | number | null>) => {
    const columns = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${columns}) VALUES (${columns.map((name) => `@${name}`)})`).run(row);
  };
  const own = { owner_id: ownerId, created_at: at };
  insert('files', { ...own, id: file, sha256: 'a'.repeat(64), mime: 'image/webp', bytes: 1 });
  insert('series', { ...own, id: series, name: 'Harrow Quay', rev: 1 });
  insert('books', {
    ...own,
    id: book,
    series_id: series,
    series_number: 1,
    series_place: 1,
    state: 'active',
    title: 'The Lamp on Gull Rock',
    file_id: file,
    file_sha256: 'a'.repeat(64),
    kosync_document: 'a',
    rev: 1,
  });
  for (const { ord, kind, number, title, part } of chapters) {
    insert('chapters', {
      id: chapter(ord),
      owner_id: ownerId,
      book_id: book,
      ord,
      kind,
      number,
      title,
      part_ord: part,
      words: 1,
      spine_index: ord,
      rev: 1,
      text: text(ord),
    });
    text(ord)
      .split('\n\n')
      .forEach((paragraph, index) => {
        insert('passages', {
          owner_id: ownerId,
          book_id: book,
          chapter_id: chapter(ord),
          ord: index,
          text: paragraph,
        });
      });
  }
  setReads(db, ownerId, read);

  // Later summaries and names replace earlier ones, so every position adds what is new in it.
  let extra = 1000;
  const named = new Set<string>();
  for (const last of allOrds()) {
    const newest = [chapter(last)];
    for (const { type, data } of tinyNovelRows({ read: allOrds(last) })) {
      if (type === 'card' && data.latestChapterId === chapter(last)) {
        const known = db.prepare('SELECT 1 FROM cards WHERE id = ?').get(data.id);
        if (!known) insert('cards', { ...own, id: data.id, series_id: series, kind: data.kind, rev: 1 });
        const summary = fixtureId('other', extra++);
        insert('card_summaries', { ...own, id: summary, card_id: data.id, text: data.summary });
        setDeps(db, 'card_summary', summary, newest);
        for (const name of [data.name, ...data.aliases]) {
          if (named.has(`${data.id}|${name}`)) continue;
          named.add(`${data.id}|${name}`);
          const id = fixtureId('other', extra++);
          insert('card_names', {
            ...own,
            id,
            card_id: data.id,
            name,
            role: name === data.name ? 'name' : 'alias',
          });
          setDeps(db, 'card_name', id, newest);
        }
      }
    }
  }
  for (const { type, data } of tinyNovelRows({ read: allOrds(), acceptAnswer: true })) {
    if (type === 'card') {
      for (const fact of data.facts) {
        insert('card_facts', {
          ...own,
          id: fact.id,
          card_id: data.id,
          chapter_id: fact.chapterId,
          text: fact.text,
          quote: fact.quote,
        });
        setDeps(db, 'card_fact', fact.id, fact.deps);
      }
    }
    if (type === 'relationship') {
      insert('relationships', {
        ...own,
        id: data.id,
        series_id: series,
        from_card_id: data.fromCardId,
        to_card_id: data.toCardId,
        type: data.type,
        label: data.label,
        chapter_id: data.chapterId,
        quote: data.quote,
        rev: 1,
      });
      setDeps(db, 'relationship', data.id, data.deps);
    }
    if (type === 'recap') {
      const body = JSON.stringify(data.body);
      insert('recaps', {
        ...own,
        id: data.id,
        book_id: book,
        chapter_id: data.chapterId,
        body,
        pictures_state: 'done',
        rev: 1,
      });
      setDeps(db, 'recap', data.id, data.deps);
    }
    if (type === 'mystery') {
      insert('mysteries', {
        ...own,
        id: data.id,
        series_id: series,
        question: data.question,
        origin: 'ai',
        rev: 1,
      });
      setDeps(db, 'mystery', data.id, data.deps);
      for (const { id, chapterId, text: clue, quote, deps } of data.clues) {
        const row = {
          ...own,
          id,
          mystery_id: data.id,
          chapter_id: chapterId,
          text: clue,
          quote,
          origin: 'ai',
        };
        insert('clues', row);
        setDeps(db, 'clue', id, deps);
      }
      for (const { id, text: answer, sources, deps } of data.answers) {
        const row = { ...own, id, mystery_id: data.id, text: answer, sources: JSON.stringify(sources) };
        insert('mystery_answers', { ...row, user_state: 'accepted' });
        setDeps(db, 'mystery_answer', id, deps);
      }
    }
  }

  const files = { blur_file_id: file, thumb_file_id: file, screen_file_id: file, original_file_id: file };
  insert('images', {
    ...own,
    ...files,
    id: image('bird'),
    book_id: book,
    origin: 'book',
    chapter_id: chapter(3),
    description: 'Sketch of a tall bird',
    width: 480,
    height: 360,
    rev: 1,
  });
  setDeps(db, 'image', image('bird'), [chapter(3)]);
};

export const setReads = (db: Db, ownerId: Id, ords: number[]): void => {
  db.prepare('DELETE FROM reads WHERE owner_id = ?').run(ownerId);
  const add = db.prepare(
    "INSERT INTO reads (owner_id, chapter_id, at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')",
  );
  for (const ord of ords) add.run(ownerId, fixtureIds.chapter(ord));
};
