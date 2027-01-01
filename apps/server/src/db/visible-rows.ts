import type {
  AnswerBody,
  BookPicture,
  BookStory,
  Card,
  CardImage,
  EntityMap,
  Id,
  Image,
  ImageFiles,
  Mystery,
  Palette,
  PictureFault,
  PicturesShown,
  Question,
  RecapBody,
  Rev,
  Source,
  StoryBody,
  SyncRowOf,
  SyncType,
} from '@epigraph/shared';
import { normalizeText } from '@epigraph/shared';
import { calmTitle } from './calm-title';
import { holdsName } from './holds-name';
import type { Db } from './index';
import {
  activeBookSql,
  type DepEntity,
  holdsHiddenNameSql,
  POSITION,
  visibleCardSql,
  visibleClueSql,
  visibleImageSql,
  visibleMysterySql,
  visibleSql,
  visibleSummarySql,
} from './visible-sql';

/** Turns table rows into the rows of a device. Used only by `visible.ts`. */

/** The requested book and its series. Null means the library types only. */
export interface Scope {
  bookId: Id;
  seriesId: Id | null;
}

type Params = Record<string, string | number | null>;

interface Table {
  name: string;
  columns: string;
  /** What the owner may see. */
  visible: string;
  /** What belongs to the requested book. */
  scope: string;
}

const SCOPE_BOOKS = `(
  SELECT b.id FROM books b WHERE ${activeBookSql('b')} AND (b.id = :bookId OR b.series_id = :seriesId)
)`;
const IN_SERIES = '(t.series_id = :seriesId OR t.book_id = :bookId)';

const TABLES: Record<SyncType, Table> = {
  settings: { name: 'settings', columns: 't.*', visible: 'TRUE', scope: 'TRUE' },
  series: { name: 'series', columns: 't.*', visible: 't.deleted_at IS NULL', scope: 'TRUE' },
  book: { name: 'books', columns: 't.*', visible: activeBookSql('t'), scope: 'TRUE' },
  chapter: {
    name: 'chapters',
    // Every column except the text.
    columns: `t.id, t.book_id, t.ord, t.kind, t.number, t.title, t.part_ord, t.part_title, t.title_revealed,
      t.recap_state, t.recap_error, t.recap_job_id, t.rev`,
    visible: `t.included = 1 AND EXISTS (SELECT 1 FROM books b WHERE b.id = t.book_id AND ${activeBookSql('b')})`,
    scope: `t.book_id IN ${SCOPE_BOOKS}`,
  },
  recap: {
    name: 'recaps',
    columns: 't.*',
    // A section can turn out to be no part of the story.
    visible: `(${visibleSql('recap', 't.id')}
      AND EXISTS (SELECT 1 FROM chapters ch WHERE ch.id = t.chapter_id AND ch.included = 1))`,
    scope: 't.book_id = :bookId',
  },
  card: {
    name: 'cards',
    columns: `t.*,
      CASE WHEN t.user_name IS NOT NULL AND NOT ${holdsHiddenNameSql('t.user_name', 't')}
        THEN t.user_name END AS shown_name,
      (SELECT json_group_array(a.value ORDER BY a.key) FROM json_each(t.user_aliases) a
        WHERE NOT ${holdsHiddenNameSql('a.value', 't')}) AS shown_aliases`,
    visible: visibleCardSql('t'),
    scope: IN_SERIES,
  },
  relationship: {
    name: 'relationships',
    columns: 't.*',
    visible: `t.deleted_at IS NULL AND ${visibleSql('relationship', 't.id')}
      AND EXISTS (SELECT 1 FROM cards c WHERE c.id = t.from_card_id AND ${visibleCardSql('c')})
      AND EXISTS (SELECT 1 FROM cards c WHERE c.id = t.to_card_id AND ${visibleCardSql('c')})`,
    scope: IN_SERIES,
  },
  mystery: { name: 'mysteries', columns: 't.*', visible: visibleMysterySql('t'), scope: IN_SERIES },
  question: {
    name: 'questions',
    columns: `t.*, ${visibleSql('question', 't.id')} AS answer_visible,
      (SELECT m.id FROM mysteries m WHERE m.id = t.mystery_id AND ${visibleMysterySql('m')}) AS shown_mystery_id`,
    visible: 'TRUE',
    // One conversation for the whole series.
    scope: `t.book_id IN ${SCOPE_BOOKS}`,
  },
  note: { name: 'notes', columns: 't.*', visible: 't.deleted_at IS NULL', scope: 't.book_id = :bookId' },
  image: {
    name: 'images',
    columns: 't.*',
    visible: visibleImageSql('t'),
    scope: `t.book_id IN ${SCOPE_BOOKS}`,
  },
  position: {
    name: 'kosync_progress',
    columns: 't.*',
    visible: `t.chapter_id IS NOT NULL AND t.id = (
      SELECT p.id FROM kosync_progress p
      WHERE p.owner_id = :ownerId AND p.book_id = t.book_id AND p.chapter_id IS NOT NULL
      ORDER BY p.at DESC, p.id DESC LIMIT 1
    )`,
    scope: 't.book_id = :bookId',
  },
  place: { name: 'reading_places', columns: 't.*', visible: 'TRUE', scope: 't.book_id = :bookId' },
  // The reader set them on pages they had open, so ticks do not matter.
  bookmark: {
    name: 'bookmarks',
    columns: 't.*',
    visible: 't.deleted_at IS NULL',
    scope: 't.book_id = :bookId',
  },
};

const scopeParams = (scope: Scope | null): Params => ({
  bookId: scope?.bookId ?? null,
  seriesId: scope?.seriesId ?? null,
});

export const selectIds = (db: Db, ownerId: Id, type: SyncType, scope: Scope | null): Id[] => {
  const table = TABLES[type];
  return db
    .prepare<[Params], Id>(
      `SELECT t.id FROM ${table.name} t WHERE t.owner_id = :ownerId AND ${table.scope} AND ${table.visible}`,
    )
    .pluck()
    .all({ ownerId, ...scopeParams(scope) });
};

export const selectChanged = <T extends SyncType>(
  db: Db,
  ownerId: Id,
  type: T,
  scope: Scope | null,
  since: Rev,
): SyncRowOf<T>[] =>
  select(db, ownerId, type, `t.rev > :since AND ${TABLES[type].scope}`, { since, ...scopeParams(scope) });

export const selectOne = <T extends SyncType>(db: Db, ownerId: Id, type: T, id: Id): SyncRowOf<T> | null =>
  select(db, ownerId, type, 't.id = :id', { id })[0] ?? null;

const select = <T extends SyncType>(
  db: Db,
  ownerId: Id,
  type: T,
  condition: string,
  params: Params,
): SyncRowOf<T>[] => {
  const table = TABLES[type];
  const raw = db
    .prepare<[Params], RawRows[T]>(
      `SELECT ${table.columns} FROM ${table.name} t
       WHERE t.owner_id = :ownerId AND ${condition} AND ${table.visible} ORDER BY t.id`,
    )
    .all({ ownerId, ...params });
  if (raw.length === 0) return [];
  const data = BUILDERS[type](createReader(db, ownerId), raw);
  return data.map((item, index) => ({ type, id: item.id, rev: raw[index]?.rev, data: item }) as SyncRowOf<T>);
};

interface Dependencies {
  chapterIds: Id[];
  /** Place of the last chapter in the series. */
  last: number;
}

/** Reads the parts of many rows at once. */
interface Reader {
  /** `sql` may use `:ownerId`, and `:ids` as a list: `IN (SELECT value FROM json_each(:ids))`. */
  all<R>(sql: string, ids: Iterable<Id | null>): R[];
  /** In reading order. Every id has an entry. */
  deps(entity: DepEntity, ids: Id[]): (id: Id) => Dependencies;
  /** Only the `last` of `deps`, for rows with so many dependencies that reading them all takes long. */
  places(entity: DepEntity, ids: Id[]): (id: Id) => Pick<Dependencies, 'last'>;
}

const createReader = (db: Db, ownerId: Id): Reader => {
  const all = <R>(sql: string, ids: Iterable<Id | null>): R[] =>
    db.prepare<[Params], R>(sql).all({ ownerId, ids: JSON.stringify([...ids]) });
  return {
    all,
    deps(entity, ids) {
      const found = new Map<Id, Dependencies>();
      const rows = all<{ entity_id: Id; chapter_id: Id; position: number }>(
        `SELECT d.entity_id, d.chapter_id, ${POSITION} AS position
         FROM deps d JOIN chapters ch ON ch.id = d.chapter_id JOIN books b ON b.id = ch.book_id
         WHERE d.entity = '${entity}' AND d.entity_id IN (SELECT value FROM json_each(:ids))
         ORDER BY position`,
        ids,
      );
      for (const row of rows) {
        const entry = found.get(row.entity_id) ?? { chapterIds: [], last: 0 };
        entry.chapterIds.push(row.chapter_id);
        entry.last = row.position;
        found.set(row.entity_id, entry);
      }
      return (id) => found.get(id) ?? { chapterIds: [], last: 0 };
    },
    places(entity, ids) {
      const rows = all<{ entity_id: Id; last: number }>(
        `SELECT d.entity_id, max(${POSITION}) AS last
         FROM deps d JOIN chapters ch ON ch.id = d.chapter_id JOIN books b ON b.id = ch.book_id
         WHERE d.entity = '${entity}' AND d.entity_id IN (SELECT value FROM json_each(:ids))
         GROUP BY d.entity_id`,
        ids,
      );
      const found = new Map(rows.map((row) => [row.entity_id, row]));
      return (id) => found.get(id) ?? { last: 0 };
    },
  };
};

const parseJson = <T>(text: string): T => JSON.parse(text) as T;

const groupBy = <R>(rows: R[], key: (row: R) => Id): ((id: Id) => R[]) => {
  const groups = new Map<Id, R[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return (id) => groups.get(id) ?? [];
};

const latest = (times: string[]): string => times.sort().at(-1) ?? '';

/** Columns of a table row. JSON columns are text and flags are 0 or 1. */
interface RawRows {
  settings: { id: Id; rev: Rev; show_unread_titles: number; pictures: PicturesShown };
  series: { id: Id; rev: Rev; name: string };
  book: {
    id: Id;
    rev: Rev;
    series_id: Id | null;
    series_place: number | null;
    title: string;
    author: string | null;
    cover_image_id: Id | null;
    user_hero_image_id: Id | null;
    palette: string | null;
    backdrop: string | null;
    spine_file_id: Id | null;
    spine_width: number | null;
    spine_height: number | null;
    created_at: string;
  };
  chapter: {
    id: Id;
    rev: Rev;
    book_id: Id;
    ord: number;
    kind: EntityMap['chapter']['kind'];
    number: number | null;
    title: string | null;
    part_ord: number | null;
    part_title: string | null;
    title_revealed: number;
    recap_state: EntityMap['chapter']['recapState'];
    recap_error: EntityMap['chapter']['recapError'];
    recap_job_id: Id | null;
  };
  recap: {
    id: Id;
    rev: Rev;
    book_id: Id;
    chapter_id: Id;
    body: string;
    held: number;
    user_revealed_at: string | null;
    pictures_state: EntityMap['recap']['picturesState'];
    created_at: string;
  };
  card: {
    id: Id;
    rev: Rev;
    series_id: Id | null;
    book_id: Id | null;
    kind: Card['kind'];
    user_aliases: string | null;
    /** The name and the aliases of the reader without those that hold a hidden name of the book. */
    shown_name: string | null;
    shown_aliases: string;
    user_hero_image_id: Id | null;
    user_hero_removed: number;
    hero_image_id: Id | null;
    seen_at: string | null;
    created_at: string;
  };
  relationship: {
    id: Id;
    rev: Rev;
    series_id: Id | null;
    book_id: Id | null;
    from_card_id: Id;
    to_card_id: Id;
    type: EntityMap['relationship']['type'];
    label: string;
    chapter_id: Id;
    quote: string | null;
  };
  mystery: {
    id: Id;
    rev: Rev;
    series_id: Id | null;
    book_id: Id | null;
    question: string;
    origin: Mystery['origin'];
    user_status: Mystery['statusSetByReader'];
    user_answer: string | null;
    user_theory: string | null;
    seen_at: string | null;
    created_at: string;
  };
  question: {
    id: Id;
    rev: Rev;
    book_id: Id;
    text: string;
    state: Exclude<Question['state'], 'hidden'>;
    answer: string | null;
    answer_visible: number;
    user_revealed_at: string | null;
    scope: string;
    shown_mystery_id: Id | null;
    error: Question['error'];
    job_id: Id | null;
    asked_at: string;
  };
  note: {
    id: Id;
    rev: Rev;
    book_id: Id;
    target_type: EntityMap['note']['targetType'];
    target_id: Id;
    text: string;
    created_at: string;
    updated_at: string;
  };
  image: {
    id: Id;
    rev: Rev;
    book_id: Id;
    origin: Image['origin'];
    doubtful: number;
    user_revealed_at: string | null;
    chapter_id: Id | null;
    description: string | null;
    artist: string | null;
    source_name: string | null;
    source_url: string | null;
    width: number;
    height: number;
    palette: string | null;
    close_to_reference: number;
    created_at: string;
  } & FileColumns;
  position: {
    id: Id;
    rev: Rev;
    book_id: Id;
    chapter_id: Id;
    percentage: number;
    device: string | null;
    at: string;
    dismissed: number;
  };
  place: {
    id: Id;
    rev: Rev;
    book_id: Id;
    chapter_id: Id;
    offset: number;
    share: number;
    device_id: Id;
    device_name: string;
    at: string;
  };
  bookmark: {
    id: Id;
    rev: Rev;
    book_id: Id;
    chapter_id: Id;
    offset: number;
    text: string;
    created_at: string;
  };
}

interface FileColumns {
  blur_file_id: Id;
  thumb_file_id: Id;
  screen_file_id: Id;
  original_file_id: Id;
}

const isBlurOnly = (image: { doubtful: number; user_revealed_at: string | null }): boolean =>
  image.doubtful === 1 && image.user_revealed_at === null;

const filesOf = (image: FileColumns, blurOnly: boolean): ImageFiles => ({
  blur: image.blur_file_id,
  thumb: blurOnly ? null : image.thumb_file_id,
  screen: blurOnly ? null : image.screen_file_id,
  original: blurOnly ? null : image.original_file_id,
});

const paletteOf = (text: string | null): Palette | null => (text === null ? null : parseJson<Palette>(text));

/** The outside of a book tells nothing about the story, so it never hides. */
const spineOf = ({ spine_file_id: id, spine_width: width, spine_height: height }: RawRows['book']) =>
  id === null || width === null || height === null
    ? null
    : { files: { blur: id, thumb: id, screen: id, original: id }, width, height };

const buildBooks = (read: Reader, books: RawRows['book'][]): EntityMap['book'][] => {
  const images = new Map(
    read
      .all<RawRows['image']>(
        `SELECT i.* FROM images i WHERE i.owner_id = :ownerId
         AND i.id IN (SELECT value FROM json_each(:ids)) AND ${visibleImageSql('i')}`,
        books.flatMap((book) => [book.cover_image_id, book.user_hero_image_id]),
      )
      .map((image) => [image.id, image]),
  );
  const pictureOf = (id: Id | null): BookPicture | null => {
    const image = id === null ? undefined : images.get(id);
    if (!image) return null;
    const { width, height } = image;
    return { imageId: image.id, files: filesOf(image, isBlurOnly(image)), width, height };
  };
  const ids = books.map((book) => book.id);
  const counts = new Map(
    read
      .all<{ book_id: Id; total: number; done: number }>(
        `SELECT ch.book_id, count(*) AS total, count(r.chapter_id) AS done
         FROM chapters ch LEFT JOIN reads r ON r.owner_id = :ownerId AND r.chapter_id = ch.id
         WHERE ch.included = 1 AND ch.book_id IN (SELECT value FROM json_each(:ids)) GROUP BY ch.book_id`,
        ids,
      )
      .map((row) => [row.book_id, row]),
  );
  const furthest = new Map(
    read
      .all<{ book_id: Id; id: Id }>(
        `SELECT ch.book_id, ch.id FROM chapters ch JOIN reads r ON r.owner_id = :ownerId AND r.chapter_id = ch.id
         WHERE ch.included = 1 AND ch.book_id IN (SELECT value FROM json_each(:ids)) ORDER BY ch.ord`,
        ids,
      )
      .map((row) => [row.book_id, row.id]),
  );
  const storyRows = read.all<{ id: Id; book_id: Id; written_by: BookStory['writtenBy']; body: string }>(
    `SELECT s.id, s.book_id, s.written_by, s.body FROM book_stories s
     WHERE s.owner_id = :ownerId AND s.book_id IN (SELECT value FROM json_each(:ids))
       AND ${visibleSql('book_story', 's.id')}
     ORDER BY s.written_by = 'ai',
       (SELECT count(*) FROM deps d WHERE d.entity = 'book_story' AND d.entity_id = s.id), s.id`,
    ids,
  );
  const storyDeps = read.deps(
    'book_story',
    storyRows.map(({ id }) => id),
  );
  // The last one of a book wins: that of the AI, and among those the one that knows the most chapters.
  const stories = new Map(
    storyRows.map(({ id, book_id, written_by, body }): [Id, BookStory] => [
      book_id,
      { ...parseJson<StoryBody>(body), writtenBy: written_by, deps: storyDeps(id).chapterIds },
    ]),
  );
  return books.map((book) => {
    const hero = pictureOf(book.user_hero_image_id);
    // The stored colours and background show the hero picture, so they hide together with it.
    const heroHidden = book.user_hero_image_id !== null && hero === null;
    const coverPalette = images.get(book.cover_image_id ?? '')?.palette ?? null;
    return {
      id: book.id,
      seriesId: book.series_id,
      seriesNumber: book.series_place,
      title: book.title,
      author: book.author,
      cover: pictureOf(book.cover_image_id),
      spine: spineOf(book),
      hero,
      palette: paletteOf(heroHidden ? coverPalette : book.palette),
      backdrop: heroHidden ? null : book.backdrop,
      chaptersTotal: counts.get(book.id)?.total ?? 0,
      chaptersRead: counts.get(book.id)?.done ?? 0,
      furthestChapterId: furthest.get(book.id) ?? null,
      story: stories.get(book.id) ?? null,
      addedAt: book.created_at,
    };
  });
};

const buildChapters = (read: Reader, chapters: RawRows['chapter'][]): EntityMap['chapter'][] => {
  const showAll = read.all<{ on: number }>(
    'SELECT show_unread_titles AS "on" FROM settings WHERE owner_id = :ownerId',
    [],
  )[0]?.on;
  const bookIds = new Set(chapters.map((chapter) => chapter.book_id));
  const readAt = new Map(
    read
      .all<{ id: Id; at: string }>(
        `SELECT ch.id, r.at FROM chapters ch JOIN reads r ON r.owner_id = :ownerId AND r.chapter_id = ch.id
         WHERE ch.book_id IN (SELECT value FROM json_each(:ids))`,
        bookIds,
      )
      .map((row) => [row.id, row.at]),
  );
  const partKey = (bookId: Id, part: number | null) => `${bookId}:${part}`;
  // A part shows its title after one of its chapters was read, or after the reader asked for a title in it.
  const openParts = new Set(
    read
      .all<{ book_id: Id; part_ord: number }>(
        `SELECT DISTINCT ch.book_id, ch.part_ord FROM chapters ch
         WHERE ch.book_id IN (SELECT value FROM json_each(:ids)) AND ch.part_ord IS NOT NULL AND ch.included = 1
           AND (ch.title_revealed = 1
             OR EXISTS (SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = ch.id))`,
        bookIds,
      )
      .map((row) => partKey(row.book_id, row.part_ord)),
  );
  return chapters.map((chapter) => {
    const at = readAt.get(chapter.id) ?? null;
    const showTitle = at !== null || showAll === 1 || chapter.title_revealed === 1;
    const showPart =
      chapter.part_ord === null || showAll === 1 || openParts.has(partKey(chapter.book_id, chapter.part_ord));
    return {
      id: chapter.id,
      bookId: chapter.book_id,
      ord: chapter.ord,
      kind: chapter.kind,
      number: chapter.number,
      title: showTitle ? calmTitle(chapter.title) : null,
      // That a chapter has no title gives nothing away, and there is nothing to ask for.
      titleHidden: !showTitle && chapter.title !== null,
      part: chapter.part_ord,
      partTitle: showPart && chapter.part_ord !== null ? chapter.part_title : null,
      partTitleHidden: !showPart,
      read: at !== null,
      readAt: at,
      recapState: at === null ? 'none' : chapter.recap_state,
      recapError: at === null ? null : chapter.recap_error,
      recapJobId: at === null ? null : chapter.recap_job_id,
    };
  });
};

const buildRecaps = (read: Reader, recaps: RawRows['recap'][]): EntityMap['recap'][] => {
  const ids = recaps.map((recap) => recap.id);
  const deps = read.deps('recap', ids);
  const edits = groupBy(
    read.all<{ recap_id: Id; block_id: Id; removed: number; image_id: Id | null }>(
      'SELECT * FROM recap_edits WHERE recap_id IN (SELECT value FROM json_each(:ids))',
      ids,
    ),
    (edit) => edit.recap_id,
  );
  const bodyOf = (recap: RawRows['recap']): RecapBody => {
    const body = parseJson<RecapBody>(recap.body);
    const changes = new Map(edits(recap.id).map((edit) => [edit.block_id, edit]));
    return {
      ...body,
      blocks: body.blocks.flatMap((block) => {
        const change = block.type === 'picture' ? changes.get(block.id) : undefined;
        if (!change) return [block];
        if (change.removed === 1) return [];
        return change.image_id === null ? [block] : [{ ...block, imageId: change.image_id }];
      }),
    };
  };
  return recaps.map((recap) => ({
    id: recap.id,
    bookId: recap.book_id,
    chapterId: recap.chapter_id,
    deps: deps(recap.id).chapterIds,
    body: recap.held === 1 && recap.user_revealed_at === null ? null : bodyOf(recap),
    picturesState: recap.pictures_state,
    createdAt: recap.created_at,
  }));
};

/** As `USABLE_FIT` of the picture check. */
const USABLE = 3;

const buildCards = (read: Reader, cards: RawRows['card'][]): Card[] => {
  const ids = cards.map((card) => card.id);
  const childrenSql = (table: string, entity: DepEntity, visible = visibleSql(entity, 'x.id')) =>
    `SELECT x.* FROM ${table} x WHERE x.owner_id = :ownerId
     AND x.card_id IN (SELECT value FROM json_each(:ids)) AND ${visible} ORDER BY x.id`;

  const factRows = read.all<{
    id: Id;
    card_id: Id;
    chapter_id: Id;
    text: string;
    quote: string | null;
    created_at: string;
  }>(childrenSql('card_facts', 'card_fact'), ids);
  const nameRows = read.all<{
    id: Id;
    card_id: Id;
    name: string;
    role: 'name' | 'alias';
    created_at: string;
  }>(childrenSql('card_names', 'card_name'), ids);
  const summaryRows = read.all<{
    id: Id;
    card_id: Id;
    text: string;
    origin: 'ai' | 'user';
    created_at: string;
  }>(childrenSql('card_summaries', 'card_summary', visibleSummarySql('x')), ids);
  const imageRows = read.all<{
    card_id: Id;
    image_id: Id;
    role: CardImage['role'];
    fit: number | null;
    doubtful: 0 | 1;
  }>(
    `SELECT x.card_id, x.image_id, x.role, x.fit, i.doubtful FROM card_images x JOIN images i ON i.id = x.image_id
     WHERE x.card_id IN (SELECT value FROM json_each(:ids)) AND ${visibleImageSql('i')}
     ORDER BY x.created_at, x.image_id`,
    ids,
  );
  const heroes = new Set(
    read
      .all<{ id: Id }>(
        `SELECT i.id FROM images i WHERE i.owner_id = :ownerId
         AND i.id IN (SELECT value FROM json_each(:ids)) AND ${visibleImageSql('i')}`,
        cards.flatMap((card) => [card.user_hero_image_id, card.hero_image_id]),
      )
      .map((row) => row.id),
  );

  const idsOf = (rows: { id: Id }[]) => rows.map((row) => row.id);
  const factDeps = read.deps('card_fact', idsOf(factRows));
  const nameDeps = read.deps('card_name', idsOf(nameRows));
  // Rows arrive ordered by id, and sorting is stable, so the id decides between equal places.
  const inOrder = <R extends { id: Id; card_id: Id }>(
    rows: R[],
    deps: (id: Id) => Pick<Dependencies, 'last'>,
  ) =>
    groupBy(
      [...rows].sort((a, b) => deps(a.id).last - deps(b.id).last),
      (row) => row.card_id,
    );
  const facts = inOrder(factRows, factDeps);
  const names = inOrder(nameRows, nameDeps);
  // Each summary rests on all chapters before it, so only the shown ones may read their dependencies.
  const summaries = inOrder(summaryRows, read.places('card_summary', idsOf(summaryRows)));
  const shownSummaries = new Map(
    ids.map((id) => {
      const book = summaries(id).findLast((row) => row.origin === 'ai');
      return [id, { book, shown: summaries(id).findLast((row) => row.origin === 'user') ?? book }];
    }),
  );
  const summaryDeps = read.deps(
    'card_summary',
    [...shownSummaries.values()].flatMap(({ shown }) => shown?.id ?? []),
  );
  const images = groupBy(imageRows, (row) => row.card_id);

  return cards.map((card) => {
    const ownFacts = facts(card.id);
    const ownNames = names(card.id);
    const { book: bookSummary, shown: summary } = shownSummaries.get(card.id) ?? {};
    const bookName = (ownNames.findLast((row) => row.role === 'name') ?? ownNames.at(-1))?.name;
    const name = card.shown_name ?? bookName ?? '';
    const bookAliases = new Set(ownNames.map((row) => row.name));
    bookAliases.delete(name);
    const aliases = card.user_aliases === null ? [...bookAliases] : parseJson<string[]>(card.shown_aliases);
    /** Where the book first gives this name, or else each name that the text holds. */
    const depsOfName = (text: string): Id[] => {
      const same = ownNames.find((row) => row.name === text);
      const held = same
        ? [same]
        : ownNames
            .filter((row) => holdsName(text, row.name))
            .flatMap((row) => ownNames.find((first) => holdsName(first.name, row.name)) ?? []);
      return held.flatMap((row) => nameDeps(row.id).chapterIds);
    };
    /** A picture from a later book hides with its chapters. Then an older one is the face again. */
    const older = images(card.id)
      .filter(({ role, fit, doubtful }) => role === 'gallery' && doubtful === 0 && (fit ?? USABLE) >= USABLE)
      .sort((a, b) => (b.fit ?? 0) - (a.fit ?? 0))[0]?.image_id;
    const hero =
      [card.user_hero_image_id, card.hero_image_id].find((id) => id !== null && heroes.has(id)) ??
      (card.hero_image_id === null ? null : older);
    return {
      id: card.id,
      seriesId: card.series_id,
      bookId: card.book_id,
      kind: card.kind,
      name,
      aliases,
      summary: summary?.text ?? '',
      edited: {
        name: card.shown_name !== null,
        aliases: card.user_aliases !== null,
        summary: summary?.origin === 'user',
      },
      textDeps: {
        name: [...new Set(depsOfName(name))],
        aliases: [...new Set(aliases.flatMap(depsOfName))],
        summary: summary ? summaryDeps(summary.id).chapterIds : [],
      },
      heroImageId: card.user_hero_removed === 1 ? null : (hero ?? null),
      images: images(card.id).map((row) => ({ imageId: row.image_id, role: row.role })),
      facts: ownFacts.map((fact) => ({
        id: fact.id,
        chapterId: fact.chapter_id,
        deps: factDeps(fact.id).chapterIds,
        text: fact.text,
        quote: fact.quote,
        addedAt: fact.created_at,
      })),
      latestChapterId: ownFacts.at(-1)?.chapter_id ?? '',
      updatedAt: latest(
        [...ownFacts, ...ownNames, ...(bookSummary ? [bookSummary] : [])].map((row) => row.created_at),
      ),
      seenAt: card.seen_at,
    };
  });
};

const buildMysteries = (read: Reader, mysteries: RawRows['mystery'][]): Mystery[] => {
  const ids = mysteries.map((mystery) => mystery.id);
  const deps = read.deps('mystery', ids);
  const cards = groupBy(
    read.all<{ mystery_id: Id; card_id: Id }>(
      `SELECT x.mystery_id, x.card_id FROM mystery_cards x JOIN cards c ON c.id = x.card_id
       WHERE x.mystery_id IN (SELECT value FROM json_each(:ids)) AND ${visibleCardSql('c')}
         AND (x.chapter_id IS NULL
           OR EXISTS (SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = x.chapter_id))
       ORDER BY x.card_id`,
      ids,
    ),
    (row) => row.mystery_id,
  );
  const clueRows = read.all<{
    id: Id;
    mystery_id: Id;
    chapter_id: Id;
    text: string;
    quote: string | null;
    origin: Mystery['origin'];
    created_at: string;
  }>(
    `SELECT x.* FROM clues x JOIN chapters ch ON ch.id = x.chapter_id JOIN books b ON b.id = ch.book_id
     WHERE x.owner_id = :ownerId AND x.mystery_id IN (SELECT value FROM json_each(:ids))
       AND x.deleted_at IS NULL AND ${visibleClueSql('x')}
     ORDER BY ${POSITION}, x.id`,
    ids,
  );
  const answerRows = read.all<{
    id: Id;
    mystery_id: Id;
    text: string;
    sources: string;
    user_state: 'proposed' | 'accepted';
    created_at: string;
  }>(
    `SELECT x.* FROM mystery_answers x
     WHERE x.owner_id = :ownerId AND x.mystery_id IN (SELECT value FROM json_each(:ids))
       AND x.user_state <> 'rejected' AND ${visibleSql('mystery_answer', 'x.id')}
     ORDER BY x.id DESC`,
    ids,
  );
  const clueDeps = read.deps(
    'clue',
    clueRows.map((row) => row.id),
  );
  const answerDeps = read.deps(
    'mystery_answer',
    answerRows.map((row) => row.id),
  );
  const clues = groupBy(clueRows, (row) => row.mystery_id);
  const answers = groupBy(answerRows, (row) => row.mystery_id);

  return mysteries.map((mystery) => {
    const ownClues = clues(mystery.id);
    // Two chapters can give the same answer, and each one is stored, so that it stays without the other.
    const ownAnswers = answers(mystery.id)
      .sort((a, b) => Number(b.user_state === 'accepted') - Number(a.user_state === 'accepted'))
      .filter(
        (answer, index, all) =>
          all.findIndex(({ text }) => normalizeText(text) === normalizeText(answer.text)) === index,
      );
    const accepted = ownAnswers.some((answer) => answer.user_state === 'accepted');
    return {
      id: mystery.id,
      seriesId: mystery.series_id,
      bookId: mystery.book_id,
      question: mystery.question,
      origin: mystery.origin,
      deps: mystery.origin === 'user' ? [] : deps(mystery.id).chapterIds,
      status: mystery.user_status ?? (accepted ? 'solved' : 'open'),
      statusSetByReader: mystery.user_status,
      readerAnswer: mystery.user_answer,
      theory: mystery.user_theory,
      cardIds: cards(mystery.id).map((row) => row.card_id),
      clues: ownClues.map((clue) => ({
        id: clue.id,
        chapterId: clue.chapter_id,
        deps: clue.origin === 'ai' ? clueDeps(clue.id).chapterIds : clue.quote ? [clue.chapter_id] : [],
        text: clue.text,
        quote: clue.quote,
        origin: clue.origin,
        addedAt: clue.created_at,
      })),
      answers: ownAnswers.map((answer) => ({
        id: answer.id,
        text: answer.text,
        sources: parseJson<Source[]>(answer.sources),
        deps: answerDeps(answer.id).chapterIds,
        state: answer.user_state,
        addedAt: answer.created_at,
      })),
      createdAt: mystery.created_at,
      updatedAt: latest([mystery, ...ownClues, ...ownAnswers].map((row) => row.created_at)),
      seenAt: mystery.seen_at,
    };
  });
};

const questionState = (question: RawRows['question']): Question['state'] => {
  if (question.state !== 'done' && question.state !== 'held') return question.state;
  if (question.answer_visible === 0) return 'hidden';
  return question.user_revealed_at === null ? question.state : 'done';
};

const buildQuestions = (read: Reader, questions: RawRows['question'][]): Question[] => {
  const deps = read.deps(
    'question',
    questions.map((question) => question.id),
  );
  return questions.map((question) => {
    const state = questionState(question);
    return {
      id: question.id,
      bookId: question.book_id,
      text: question.text,
      state,
      answer: state === 'done' && question.answer ? parseJson<AnswerBody>(question.answer) : null,
      deps: state === 'hidden' ? [] : deps(question.id).chapterIds,
      scope: question.scope,
      mysteryId: question.shown_mystery_id,
      error: question.error,
      // Pauses begin and end without a new rev, so the device reads them from the jobs in the status.
      resumesAt: null,
      jobId: question.job_id,
      askedAt: question.asked_at,
    };
  });
};

const buildImages = (read: Reader, images: RawRows['image'][]): Image[] => {
  const ids = images.map((image) => image.id);
  const deps = read.deps('image', ids);
  const references = groupBy(
    read.all<{ image_id: Id; reference_image_id: Id }>(
      `SELECT image_id, reference_image_id FROM image_references
       WHERE image_id IN (SELECT value FROM json_each(:ids)) ORDER BY reference_image_id`,
      ids,
    ),
    (row) => row.image_id,
  );
  const ratings = new Map(
    read
      .all<{
        image_id: Id;
        liked: 0 | 1;
        faults: string;
        note: string | null;
        state: string | null;
        chosen: 0 | 1;
      }>(
        `SELECT t.image_id, t.liked, t.faults, t.note, q.state,
           EXISTS (SELECT 1 FROM picture_candidates c WHERE c.request_id = q.id AND c.image_id IS NOT NULL) AS chosen
         FROM picture_ratings t LEFT JOIN picture_requests q ON q.id = t.request_id
         WHERE t.image_id IN (SELECT value FROM json_each(:ids))`,
        ids,
      )
      .map((row) => [row.image_id, row]),
  );
  const ratingOf = (id: Id): Image['rating'] => {
    const row = ratings.get(id);
    if (!row) return null;
    const { liked, faults, note, state, chosen } = row;
    const isOpen = liked === 0 && state !== null && chosen === 0;
    return {
      liked: liked === 1,
      faults: parseJson<PictureFault[]>(faults),
      note,
      redraw: !isOpen ? null : state === 'done' ? 'ready' : state === 'failed' ? 'failed' : 'drawing',
    };
  };
  return images.map((image) => {
    const blurOnly = isBlurOnly(image);
    const referenceImageIds = references(image.id).map((row) => row.reference_image_id);
    return {
      id: image.id,
      bookId: image.book_id,
      origin: image.origin,
      blurOnly,
      files: filesOf(image, blurOnly),
      deps: deps(image.id).chapterIds,
      chapterId: image.chapter_id,
      description: blurOnly ? null : image.description,
      // It can be a piece of the title of the web page.
      artist: blurOnly ? null : image.artist,
      sourceName: image.source_name,
      // Web addresses often contain the title of a picture.
      sourceUrl: blurOnly ? null : image.source_url,
      width: image.width,
      height: image.height,
      palette: paletteOf(image.palette),
      generated:
        image.origin === 'ai'
          ? {
              referenceImageIds,
              closeToReference: image.close_to_reference === 1,
              textOnly: referenceImageIds.length === 0,
            }
          : null,
      rating: ratingOf(image.id),
      addedAt: image.created_at,
    };
  });
};

const BUILDERS: { [T in SyncType]: (read: Reader, rows: RawRows[T][]) => EntityMap[T][] } = {
  settings: (_, rows) =>
    rows.map((row) => ({
      id: row.id,
      showUnreadTitles: row.show_unread_titles === 1,
      pictures: row.pictures,
    })),
  series: (_, rows) => rows.map(({ id, name }) => ({ id, name })),
  book: buildBooks,
  chapter: buildChapters,
  recap: buildRecaps,
  card: buildCards,
  relationship: (read, rows) => {
    const deps = read.deps(
      'relationship',
      rows.map((row) => row.id),
    );
    return rows.map((row) => ({
      id: row.id,
      seriesId: row.series_id,
      bookId: row.book_id,
      fromCardId: row.from_card_id,
      toCardId: row.to_card_id,
      type: row.type,
      label: row.label,
      chapterId: row.chapter_id,
      quote: row.quote,
      deps: deps(row.id).chapterIds,
    }));
  },
  mystery: buildMysteries,
  question: buildQuestions,
  note: (_, rows) =>
    rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      targetType: row.target_type,
      targetId: row.target_id,
      text: row.text,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
  image: buildImages,
  position: (_, rows) =>
    rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      chapterId: row.chapter_id,
      percentage: row.percentage,
      device: row.device,
      at: row.at,
      dismissed: row.dismissed === 1,
    })),
  place: (_, rows) =>
    rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      chapterId: row.chapter_id,
      offset: row.offset,
      share: row.share,
      deviceId: row.device_id,
      deviceName: row.device_name,
      at: row.at,
    })),
  bookmark: (_, rows) =>
    rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      chapterId: row.chapter_id,
      offset: row.offset,
      text: row.text,
      createdAt: row.created_at,
    })),
};
