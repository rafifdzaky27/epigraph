/** The service worker stores viewed pictures here, and the page removes the ones that must be gone. */
export const PICTURE_CACHE = 'pictures-v1';
export const PICTURE_PATH = '/img/';

/** Pictures inside the text of a book. They stay as long as the text, whatever is ticked. */
export const BOOK_PICTURE_CACHE = 'book-pictures-v1';
export const BOOK_PICTURE_PATH = '/img/books/';

export const pictureCacheOf = (path: string): string =>
  path.startsWith(BOOK_PICTURE_PATH) ? BOOK_PICTURE_CACHE : PICTURE_CACHE;
