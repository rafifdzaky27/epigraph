import type { Image, PictureCandidate } from '@epigraph/shared';

/** The line under a picture: who made it, or where it is from. */
export const credit = (
  picture: Pick<Image | PictureCandidate, 'origin' | 'artist' | 'sourceName'>,
): string => {
  if (picture.origin === 'ai') return 'AI generated';
  if (picture.origin === 'book') return 'From the book';
  if (picture.origin === 'link') return picture.artist ?? picture.sourceName ?? 'Pasted link';
  return picture.artist ?? 'Unknown artist';
};
