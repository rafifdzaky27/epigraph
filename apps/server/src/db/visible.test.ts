import { ApiError, type Id, SYNC_TYPES, type SyncRow, SyncRow as SyncRowSchema } from '@epigraph/shared';
import { allOrds, chapters, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { describe, expect, it } from 'vitest';
import { createTestServices } from '../testing/index';
import { nextRev } from './index';
import {
  changedRows,
  promptContext,
  readChapterTexts,
  searchPassages,
  touchChapterDependents,
  visibleFile,
  visibleIds,
  visibleRow,
} from './visible';
import { insertRow, storeTinyNovel } from './visible-fixture';

const novel = (read: Iterable<number>) => {
  const { db, ownerId } = createTestServices();
  storeTinyNovel(db, ownerId, read);
  return { db, ownerId, bookId: fixtureIds.book };
};

/** The fixture dates updates by chapter only and orders cards by first mention, so both are left out. */
const comparable = (rows: SyncRow[]) =>
  rows
    .filter((row) => row.type !== 'settings')
    .map(({ type, data }) => {
      if (type === 'card') return { type, data: { ...data, updatedAt: null, seenAt: null } };
      if (type === 'mystery') {
        const { cardIds } = data;
        return { type, data: { ...data, cardIds: [...cardIds].sort(), updatedAt: null, seenAt: null } };
      }
      if (type === 'image')
        return { type, data: data.blurOnly ? { ...data, artist: null, sourceUrl: null } : data };
      return { type, data };
    })
    .sort((a, b) => (`${a.type}${a.data.id}` < `${b.type}${b.data.id}` ? -1 : 1));

const markersOutside = (read: Iterable<number>) => {
  const known = new Set(read);
  return chapters.filter((chapter) => !known.has(chapter.ord)).map((chapter) => chapter.marker);
};

describe('rows for a device', () => {
  it('match the fixture novel at every reading position', () => {
    for (let last = -1; last < chapters.length; last += 1) {
      const read = last < 0 ? [] : allOrds(last);
      const { db, ownerId, bookId } = novel(read);
      const rows = changedRows(db, ownerId, { bookId, since: 0 });
      for (const row of rows) SyncRowSchema.parse(row);
      expect(comparable(rows), `read up to ${last}`).toEqual(comparable(tinyNovelRows({ read })));

      const ids = visibleIds(db, ownerId, bookId);
      expect(Object.keys(ids)).toEqual([...SYNC_TYPES]);
      for (const type of SYNC_TYPES) {
        const own = rows.filter((row) => row.type === type).map((row) => row.id);
        expect(ids[type]?.toSorted()).toEqual(own.toSorted());
      }
    }
  });

  it('list only library types without a book and refuse an unknown book', () => {
    const { db, ownerId } = novel(allOrds());
    expect(Object.keys(visibleIds(db, ownerId, null))).toEqual(['settings', 'series', 'book']);
    expect(() => changedRows(db, ownerId, { bookId: fixtureIds.series, since: 0 })).toThrow(ApiError);
  });

  it('show one row or null', () => {
    const { db, ownerId } = novel(allOrds(2));
    expect(visibleRow(db, ownerId, 'recap', fixtureIds.recap(2))?.data.chapterId).toBe(fixtureIds.chapter(2));
    expect(visibleRow(db, ownerId, 'recap', fixtureIds.recap(3))).toBeNull();
  });

  it('give a new rev only to rows that depend on the ticked chapter', () => {
    const { db, ownerId, bookId } = novel(allOrds(4));
    const since = nextRev(db, ownerId) - 1;
    insertRow(db, 'reads', {
      owner_id: ownerId,
      chapter_id: fixtureIds.chapter(5),
      at: '2026-02-01T00:00:00.000Z',
    });
    touchChapterDependents(db, ownerId, [fixtureIds.chapter(5)], since + 1);
    const changed = changedRows(db, ownerId, { bookId, since });
    expect(changed.filter((row) => row.type === 'recap').map((row) => row.id)).toEqual([fixtureIds.recap(5)]);
    expect(changed.some((row) => row.type === 'settings')).toBe(false);
  });
});

describe('text for prompts', () => {
  it('reads ticked chapters in reading order and refuses others', () => {
    const { db, ownerId, bookId } = novel([0, 1, 3]);
    const ids = [3, 0].map(fixtureIds.chapter);
    expect(readChapterTexts(db, ownerId, ids).map(({ ord, seriesNumber }) => [ord, seriesNumber])).toEqual([
      [0, 1],
      [3, 1],
    ]);
    expect(readChapterTexts(db, ownerId, ids, bookId)[0]?.seriesNumber).toBeNull();
    expect(() => readChapterTexts(db, ownerId, [fixtureIds.chapter(2)])).toThrow('Mark the chapter');
  });

  it('finds passages in ticked chapters only, for any input', () => {
    const everything = novel(allOrds());
    for (const chapter of chapters) {
      const search = (at: ReturnType<typeof novel>) =>
        searchPassages(at.db, at.ownerId, at.bookId, chapter.marker, 20).map((found) => found.chapterId);
      expect(search(everything)[0]).toBe(fixtureIds.chapter(chapter.ord));
      expect(search(novel(allOrds(chapter.ord - 1)))).not.toContain(fixtureIds.chapter(chapter.ord));
    }
    const { db, ownerId, bookId } = everything;
    expect(searchPassages(db, ownerId, bookId, 'lamp', 2)).toHaveLength(2);
    for (const odd of ['', '?!', '"', 'lamp" OR text:*', 'NEAR(a b)', "Tessa's lamp AND NOT -x ^y", '日本']) {
      expect(() => searchPassages(db, ownerId, bookId, odd, 5)).not.toThrow();
    }
  });

  it('gives the visible knowledge without held recaps', () => {
    const read = allOrds(6);
    const { db, ownerId, bookId } = novel(read);
    db.prepare('UPDATE recaps SET held = 1 WHERE id = ?').run(fixtureIds.recap(2));
    const context = promptContext(db, ownerId, bookId);
    expect(context.recaps.map((recap) => recap.chapterId)).toEqual(
      [0, 1, 3, 4, 5, 6].map(fixtureIds.chapter),
    );
    expect(context.cards.length).toBeGreaterThan(0);
    const text = JSON.stringify(context);
    for (const marker of markersOutside(read)) expect(text).not.toContain(marker);
  });
});

describe('visibleFile', () => {
  const filesOf = (at: ReturnType<typeof novel>, image: 'cover' | 'bird' | 'tessa') =>
    at.db
      .prepare<[Id], { blur: Id; clear: Id }>(
        'SELECT blur_file_id AS blur, original_file_id AS clear FROM images WHERE id = ?',
      )
      .get(fixtureIds.image(image)) ?? { blur: '', clear: '' };

  it('follows the ticks, the blur rule and the owner', () => {
    const at = novel(allOrds(2));
    const { db, ownerId } = at;
    expect(visibleFile(db, ownerId, filesOf(at, 'cover').clear)?.mime).toBe('image/png');
    expect(visibleFile(db, ownerId, filesOf(at, 'bird').blur)).toBeNull();
    expect(visibleFile(db, ownerId, filesOf(at, 'tessa').blur)).not.toBeNull();
    expect(visibleFile(db, ownerId, filesOf(at, 'tessa').clear)).toBeNull();
    db.prepare('UPDATE images SET user_revealed_at = ? WHERE id = ?').run('2026', fixtureIds.image('tessa'));
    expect(visibleFile(db, ownerId, filesOf(at, 'tessa').clear)).not.toBeNull();
    expect(visibleFile(db, fixtureIds.user, filesOf(at, 'cover').clear)).toBeNull();
    // The uploaded book is a stored file too, but never a picture.
    const epub = db.prepare('SELECT file_id FROM books').pluck().get() as Id;
    expect(visibleFile(db, ownerId, epub)).toBeNull();
  });

  it('shows a candidate of the picker only while its chapters are ticked', () => {
    const at = novel(allOrds(2));
    const { db, ownerId, bookId } = at;
    const at0 = '2026-01-01T00:00:00.000Z';
    insertRow(db, 'picture_requests', {
      id: fixtureIds.recap(90),
      owner_id: ownerId,
      book_id: bookId,
      kind: 'search',
      target: '{}',
      target_key: 'x',
      state: 'done',
      created_at: at0,
    });
    const candidate = (n: number, chapterIds: Id[], doubtful: number) => {
      const file = (k: number) => {
        const id = fixtureIds.recap(100 + n * 2 + k);
        const sha256 = String(n * 2 + k).padStart(64, '0');
        insertRow(db, 'files', {
          id,
          owner_id: ownerId,
          sha256,
          mime: 'image/webp',
          bytes: 1,
          created_at: at0,
        });
        return id;
      };
      const [blur, clear] = [file(0), file(1)];
      insertRow(db, 'picture_candidates', {
        id: fixtureIds.recap(200 + n),
        owner_id: ownerId,
        request_id: fixtureIds.recap(90),
        ord: n,
        origin: 'fanart',
        doubtful,
        width: 1,
        height: 1,
        blur_file_id: blur,
        thumb_file_id: clear,
        screen_file_id: clear,
        original_file_id: clear,
        chapter_ids: JSON.stringify(chapterIds),
        created_at: at0,
      });
      return [visibleFile(db, ownerId, blur) !== null, visibleFile(db, ownerId, clear) !== null];
    };
    expect(candidate(0, [fixtureIds.chapter(1)], 0)).toEqual([true, true]);
    expect(candidate(1, [fixtureIds.chapter(1)], 1)).toEqual([true, false]);
    expect(candidate(2, [fixtureIds.chapter(1), fixtureIds.chapter(3)], 0)).toEqual([false, false]);
    expect(candidate(3, [], 0)).toEqual([false, false]);
  });
});
