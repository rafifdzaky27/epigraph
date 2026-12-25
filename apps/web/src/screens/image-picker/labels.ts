import { type Chapter, chapterLabel, type Image, type PictureCandidate } from '@epigraph/shared';

/** The line under a picture: who made it, or where it is from. */
export const credit = (
  picture: Pick<Image | PictureCandidate, 'origin' | 'artist' | 'sourceName'>,
): string => {
  if (picture.origin === 'ai') return 'AI generated';
  if (picture.origin === 'book') return 'From the book';
  if (picture.origin === 'link') return picture.artist ?? picture.sourceName ?? 'Pasted link';
  return picture.artist ?? 'Unknown artist';
};

/** For lists of stored pictures. Those of the book differ by their chapter, not by where they are from. */
export const captionOf = (image: Image, chapters: readonly Chapter[]): string => {
  const chapter = image.origin === 'book' && chapters.find(({ id }) => id === image.chapterId);
  return image.description ?? (chapter ? chapterLabel(chapter) : credit(image));
};
