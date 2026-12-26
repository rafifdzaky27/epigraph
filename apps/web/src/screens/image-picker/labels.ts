import { type Chapter, chapterLabel, type Image } from '@epigraph/shared';
import { credit } from '../../ui';

/** For lists of stored pictures. Those of the book differ by their chapter, not by where they are from. */
export const captionOf = (image: Image, chapters: readonly Chapter[]): string => {
  const chapter = image.origin === 'book' && chapters.find(({ id }) => id === image.chapterId);
  return image.description ?? (chapter ? chapterLabel(chapter) : credit(image));
};
