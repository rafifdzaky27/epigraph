import type { Id } from '@epigraph/shared';

/** Address patterns for the router. Build links with `paths`, never by hand. */
export const patterns = {
  library: '/',
  addBook: '/add',
  bookHome: '/books/:bookId',
  reader: '/books/:bookId/read',
  storySoFar: '/books/:bookId/story',
  chapters: '/books/:bookId/chapters',
  chapterRecap: '/books/:bookId/chapters/:chapterId',
  ask: '/books/:bookId/ask',
  cards: '/books/:bookId/cards',
  cardDetail: '/books/:bookId/cards/:cardId',
  imagePicker: '/books/:bookId/pictures',
  relationshipMap: '/books/:bookId/map',
  mysteries: '/books/:bookId/mysteries',
  mysteryDetail: '/books/:bookId/mysteries/:mysteryId',
  notes: '/books/:bookId/notes',
  settings: '/settings',
} as const;

export type ScreenName = keyof typeof patterns;

/** What the image picker chooses a picture for. Without one it is the hero picture of the book. */
export type PickerTarget = { cardId: Id } | { recapId: Id; blockId: Id };

const book = (bookId: Id) => `/books/${bookId}`;

export const paths = {
  library: () => '/',
  /** With a draft id, the screen continues with the chapter check. */
  addBook: (draftId?: Id) => (draftId ? `/add?draft=${draftId}` : '/add'),
  bookHome: book,
  /** Without a chapter it opens where the reader stopped. */
  reader: (bookId: Id, chapterId?: Id) => `${book(bookId)}/read${chapterId ? `?chapter=${chapterId}` : ''}`,
  storySoFar: (bookId: Id) => `${book(bookId)}/story`,
  chapters: (bookId: Id) => `${book(bookId)}/chapters`,
  chapterRecap: (bookId: Id, chapterId: Id) => `${book(bookId)}/chapters/${chapterId}`,
  /** With a question, the field is filled and not sent. */
  ask: (bookId: Id, question?: string) =>
    `${book(bookId)}/ask${question ? `?q=${encodeURIComponent(question)}` : ''}`,
  cards: (bookId: Id) => `${book(bookId)}/cards`,
  cardDetail: (bookId: Id, cardId: Id) => `${book(bookId)}/cards/${cardId}`,
  imagePicker: (bookId: Id, target?: PickerTarget) =>
    `${book(bookId)}/pictures${target ? `?${new URLSearchParams(target)}` : ''}`,
  /** With a card, the map opens on that person. */
  relationshipMap: (bookId: Id, cardId?: Id) => `${book(bookId)}/map${cardId ? `?card=${cardId}` : ''}`,
  mysteries: (bookId: Id) => `${book(bookId)}/mysteries`,
  mysteryDetail: (bookId: Id, mysteryId: Id) => `${book(bookId)}/mysteries/${mysteryId}`,
  notes: (bookId: Id) => `${book(bookId)}/notes`,
  settings: () => '/settings',
} as const satisfies Record<ScreenName, (...args: never[]) => string>;
