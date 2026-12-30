import {
  type Book,
  type Card,
  type Chapter,
  furthestRead,
  type Id,
  type Mystery,
  type Op,
} from '@epigraph/shared';
import type { DeviceRows } from './types';

/**
 * The local effect of one operation, before the server has seen it. The server's rows replace the result
 * with the next sync. Returns new maps for the types that changed and leaves `rows` as it was.
 *
 * Not everything can be shown early: ticking a chapter does not bring back hidden rows, and revealed or
 * restored content comes from the server.
 */
export const applyOp = (rows: DeviceRows, op: Op): DeviceRows => {
  const next: DeviceRows = { ...rows };
  const patch = <T extends keyof DeviceRows>(
    type: T,
    id: Id,
    change: (row: DeviceRows[T] extends Map<Id, infer R> ? R : never) => object,
  ) => {
    const row = next[type].get(id);
    if (!row) return;
    const copy = new Map(next[type] as Map<Id, unknown>);
    copy.set(id, { ...row, ...change(row as never) });
    next[type] = copy as DeviceRows[T];
  };
  const put = <T extends keyof DeviceRows>(
    type: T,
    row: DeviceRows[T] extends Map<Id, infer R> ? R : never,
  ) => {
    const copy = new Map(next[type] as Map<Id, unknown>);
    copy.set((row as { id: Id }).id, row);
    next[type] = copy as DeviceRows[T];
  };
  const remove = (type: keyof DeviceRows, id: Id) => {
    const copy = new Map(next[type] as Map<Id, unknown>);
    copy.delete(id);
    next[type] = copy as never;
  };
  const scopeOf = (bookId: Id) => {
    const seriesId = next.book.get(bookId)?.seriesId ?? null;
    return { seriesId, bookId: seriesId ? null : bookId };
  };
  const chaptersOf = (bookId: Id) => [...next.chapter.values()].filter((row) => row.bookId === bookId);
  const setRead = (bookId: Id, ids: Id[], read: boolean) => {
    for (const id of ids) {
      patch('chapter', id, (chapter: Chapter) =>
        chapter.read === read
          ? {}
          : {
              read,
              readAt: read ? op.at : null,
              recapState: read ? 'queued' : 'none',
              ...(read ? {} : hideTitle(chapter)),
            },
      );
    }
    const chapters = chaptersOf(bookId);
    // Rows of another series hold the book but none of its chapters.
    if (chapters.length > 0) {
      patch('book', bookId, () => ({
        chaptersRead: chapters.filter((chapter) => chapter.read).length,
        furthestChapterId: furthestRead(chapters)?.id ?? null,
      }));
    }
    if (read) return;
    // The title of a part stands on each of its chapters and shows while one of them is read.
    if ([...next.settings.values()].every((settings) => !settings.showUnreadTitles)) {
      const open = new Set(chapters.filter((chapter) => chapter.read).map((chapter) => chapter.part));
      for (const { id, part, partTitleHidden } of chapters) {
        if (part !== null && !partTitleHidden && !open.has(part)) {
          patch('chapter', id, () => ({ partTitle: null, partTitleHidden: true }));
        }
      }
    }
    hideDependents(next, new Set(ids));
  };
  const hideTitle = (chapter: Chapter) => {
    const settings = [...next.settings.values()][0];
    return settings?.showUnreadTitles || chapter.title === null ? {} : { title: null, titleHidden: true };
  };

  switch (op.type) {
    case 'read.tick':
      setRead(op.payload.bookId, op.payload.chapterIds, true);
      break;
    case 'read.untick':
      setRead(op.payload.bookId, op.payload.chapterIds, false);
      break;
    case 'read.tick_up_to': {
      const target = next.chapter.get(op.payload.chapterId);
      const ids = chaptersOf(op.payload.bookId)
        .filter((chapter) => target && !chapter.read && chapter.ord <= target.ord)
        .map((chapter) => chapter.id);
      setRead(op.payload.bookId, ids, true);
      break;
    }
    case 'card.edit_summary': {
      const { cardId, summary, chapterIds } = op.payload;
      // Null brings back the book's text, which only the server has.
      patch('card', cardId, (card: Card) => ({
        summary: summary ?? card.summary,
        edited: { ...card.edited, summary: summary !== null },
        textDeps: { ...card.textDeps, summary: chapterIds ?? card.textDeps.summary },
      }));
      break;
    }
    case 'card.edit_name': {
      const { cardId, name } = op.payload;
      patch('card', cardId, (card: Card) => ({
        name: name ?? card.name,
        edited: { ...card.edited, name: name !== null },
        textDeps: { ...card.textDeps, name: depsOfNames(card) },
      }));
      break;
    }
    case 'card.edit_aliases': {
      const { cardId, aliases } = op.payload;
      patch('card', cardId, (card: Card) => ({
        aliases: aliases ?? card.aliases,
        edited: { ...card.edited, aliases: aliases !== null },
        textDeps: { ...card.textDeps, aliases: depsOfNames(card) },
      }));
      break;
    }
    case 'card.set_hero':
      patch('card', op.payload.cardId, () => ({ heroImageId: op.payload.imageId }));
      break;
    case 'book.set_hero': {
      const { bookId, imageId } = op.payload;
      // Only the server can make the new background picture. The colours are known already.
      const image = imageId ? next.image.get(imageId) : undefined;
      const colours = image ?? next.image.get(next.book.get(bookId)?.cover?.imageId ?? '');
      patch('book', bookId, (book) => ({
        hero: image
          ? { imageId: image.id, files: image.files, width: image.width, height: image.height }
          : null,
        palette: colours?.palette ?? book.palette,
      }));
      break;
    }
    case 'note.add': {
      const { noteId, ...note } = op.payload;
      put('note', { id: noteId, ...note, createdAt: op.at, updatedAt: op.at });
      break;
    }
    case 'note.edit':
      patch('note', op.payload.noteId, () => ({ text: op.payload.text, updatedAt: op.at }));
      break;
    case 'note.delete':
      remove('note', op.payload.noteId);
      break;
    case 'mystery.add': {
      const { mysteryId, bookId, question, cardIds } = op.payload;
      put('mystery', newMystery(mysteryId, question, op.at, { ...scopeOf(bookId), cardIds }));
      break;
    }
    case 'mystery.edit_question':
      patch('mystery', op.payload.mysteryId, () => ({ question: op.payload.question, updatedAt: op.at }));
      break;
    case 'mystery.delete':
      remove('mystery', op.payload.mysteryId);
      break;
    case 'mystery.write_theory':
      patch('mystery', op.payload.mysteryId, () => ({ theory: op.payload.theory, updatedAt: op.at }));
      break;
    case 'mystery.set_status': {
      const { mysteryId, status, answer } = op.payload;
      patch('mystery', mysteryId, () => ({
        status,
        statusSetByReader: status,
        readerAnswer: status === 'solved' ? answer : null,
        updatedAt: op.at,
      }));
      break;
    }
    case 'mystery.accept_answer':
      patch('mystery', op.payload.mysteryId, (mystery: Mystery) => ({
        status: 'solved',
        statusSetByReader: null,
        answers: mystery.answers.map((answer) =>
          answer.id === op.payload.answerId ? { ...answer, state: 'accepted' as const } : answer,
        ),
      }));
      break;
    case 'mystery.reject_answer':
      patch('mystery', op.payload.mysteryId, (mystery: Mystery) => {
        const answers = mystery.answers.filter((answer) => answer.id !== op.payload.answerId);
        const solved = answers.some((answer) => answer.state === 'accepted');
        return { answers, status: mystery.statusSetByReader ?? (solved ? 'solved' : 'open') };
      });
      break;
    case 'clue.add': {
      const { clueId, mysteryId, ...clue } = op.payload;
      patch('mystery', mysteryId, (mystery: Mystery) => ({
        clues: sortClues(next, [
          ...mystery.clues,
          {
            id: clueId,
            ...clue,
            // A quote is text of the book, so it hides with its chapter.
            deps: clue.quote ? [clue.chapterId] : [],
            origin: 'user',
            addedAt: op.at,
          },
        ]),
        updatedAt: op.at,
      }));
      break;
    }
    case 'clue.delete':
      patch('mystery', op.payload.mysteryId, (mystery: Mystery) => ({
        clues: mystery.clues.filter((clue) => clue.id !== op.payload.clueId),
      }));
      break;
    case 'question.save_as_mystery': {
      const { questionId, mysteryId, clueIds } = op.payload;
      const question = next.question.get(questionId);
      if (!question) break;
      const clues = question.answer?.kind === 'not_revealed' ? question.answer.clues : [];
      put('mystery', {
        ...newMystery(mysteryId, question.text, op.at, { ...scopeOf(question.bookId), cardIds: [] }),
        clues: sortClues(
          next,
          clues.flatMap(({ chapterId, quote }, index) => {
            const id = clueIds[index];
            return id
              ? [
                  {
                    id,
                    chapterId,
                    deps: [chapterId],
                    text: quote,
                    quote,
                    origin: 'ai' as const,
                    addedAt: op.at,
                  },
                ]
              : [];
          }),
        ),
      });
      patch('question', questionId, () => ({ mysteryId }));
      break;
    }
    case 'picture.rate': {
      const { imageId, liked, faults, note } = op.payload;
      patch('image', imageId, ({ rating }) => ({
        rating:
          liked === null ? null : { liked, faults, note, redraw: liked ? null : (rating?.redraw ?? null) },
      }));
      break;
    }
    case 'recap.remove_picture':
      patch('recap', op.payload.recapId, (recap) =>
        recap.body
          ? {
              body: {
                ...recap.body,
                blocks: recap.body.blocks.filter((block) => block.id !== op.payload.blockId),
              },
            }
          : {},
      );
      break;
    case 'recap.set_picture': {
      const { recapId, blockId, imageId } = op.payload;
      patch('recap', recapId, (recap) =>
        recap.body
          ? {
              body: {
                ...recap.body,
                blocks: recap.body.blocks.map((block) =>
                  block.id === blockId && block.type === 'picture' ? { ...block, imageId } : block,
                ),
              },
            }
          : {},
      );
      break;
    }
    case 'seen.mark': {
      const { targetType, targetIds } = op.payload;
      for (const id of targetIds) patch(targetType, id, () => ({ seenAt: op.at }));
      break;
    }
    case 'position.dismiss':
      for (const row of next.position.values()) {
        if (row.bookId === op.payload.bookId) patch('position', row.id, () => ({ dismissed: true }));
      }
      break;
    case 'place.save': {
      const { bookId } = op.payload;
      const known = next.place.get(bookId);
      if (!known || known.at <= op.at) put('place', { id: bookId, ...op.payload, at: op.at });
      break;
    }
    case 'bookmark.add': {
      const { bookmarkId, ...bookmark } = op.payload;
      put('bookmark', { id: bookmarkId, ...bookmark, createdAt: op.at });
      break;
    }
    case 'bookmark.delete':
      remove('bookmark', op.payload.bookmarkId);
      break;
    case 'settings.update':
      for (const id of next.settings.keys()) patch('settings', id, () => op.payload);
      break;
    case 'recap.restore_picture':
    case 'held.reveal':
      break;
  }
  return next;
};

/** A new name can hold any of the names that the form showed. The server finds out which one. */
const depsOfNames = ({ textDeps }: Card): Id[] => [...new Set([...textDeps.name, ...textDeps.aliases])];

const newMystery = (
  id: Id,
  question: string,
  at: string,
  scope: Pick<Mystery, 'seriesId' | 'bookId' | 'cardIds'>,
): Mystery => ({
  id,
  ...scope,
  question,
  origin: 'user',
  deps: [],
  status: 'open',
  statusSetByReader: null,
  readerAnswer: null,
  theory: null,
  clues: [],
  answers: [],
  createdAt: at,
  updatedAt: at,
  seenAt: at,
});

const sortClues = (rows: DeviceRows, clues: Mystery['clues']): Mystery['clues'] => {
  const ord = (chapterId: Id) => rows.chapter.get(chapterId)?.ord ?? Number.MAX_SAFE_INTEGER;
  return [...clues].sort((a, b) => ord(a.chapterId) - ord(b.chapterId));
};

/** Hides everything that needs one of the unticked chapters. */
const hideDependents = (rows: DeviceRows, unticked: ReadonlySet<Id>): void => {
  const isRead = (deps: Id[]) => !deps.some((id) => unticked.has(id));
  const stays = ({ deps }: { deps: Id[] }) => isRead(deps);
  const isHidden = (imageId: Id | undefined) => {
    const image = rows.image.get(imageId ?? '');
    return image !== undefined && !stays(image);
  };
  // The page goes back to the cover. Its small background picture comes from the server.
  if ([...rows.book.values()].some((book) => isHidden(book.hero?.imageId))) {
    rows.book = new Map(
      [...rows.book].map(([id, book]): [Id, Book] => {
        if (!isHidden(book.hero?.imageId)) return [id, book];
        const palette = rows.image.get(book.cover?.imageId ?? '')?.palette ?? null;
        return [id, { ...book, hero: null, palette, backdrop: null }];
      }),
    );
  }
  if ([...rows.book.values()].some(({ story }) => story && !stays(story))) {
    rows.book = new Map(
      [...rows.book].map(([id, book]): [Id, Book] => [
        id,
        book.story && !stays(book.story) ? { ...book, story: null } : book,
      ]),
    );
  }
  rows.recap = new Map([...rows.recap].filter(([, row]) => stays(row)));
  rows.relationship = new Map([...rows.relationship].filter(([, row]) => stays(row)));
  rows.image = new Map([...rows.image].filter(([, row]) => stays(row)));
  rows.question = new Map(
    [...rows.question].map(([id, row]) => [id, stays(row) ? row : { ...row, state: 'hidden', answer: null }]),
  );
  rows.card = new Map(
    [...rows.card].flatMap(([id, card]): [Id, Card][] => {
      const facts = card.facts.filter(stays);
      const latest = facts.at(-1);
      // The older names and summary are on the server. Until they arrive, no text is better than a spoiler, and
      // a card without a name is no card.
      if (!latest || !isRead(card.textDeps.name)) return [];
      const keepsAliases = isRead(card.textDeps.aliases);
      const keepsSummary = isRead(card.textDeps.summary);
      if (facts.length === card.facts.length && keepsAliases && keepsSummary) return [[id, card]];
      return [
        [
          id,
          {
            ...card,
            facts,
            latestChapterId: latest.chapterId,
            ...(!keepsAliases && { aliases: [] }),
            ...(!keepsSummary && { summary: '' }),
          },
        ],
      ];
    }),
  );
  rows.mystery = new Map(
    [...rows.mystery].flatMap(([id, mystery]): [Id, Mystery][] => {
      if (!stays(mystery)) return [];
      const answers = mystery.answers.filter(stays);
      const solved = answers.some((answer) => answer.state === 'accepted');
      const status = mystery.statusSetByReader ?? (solved ? 'solved' : 'open');
      return [[id, { ...mystery, clues: mystery.clues.filter(stays), answers, status }]];
    }),
  );
};
