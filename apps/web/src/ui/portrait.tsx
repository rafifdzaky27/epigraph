import type { Id } from '@epigraph/shared';
import { imageSource, useImage } from '../data';
import { cx } from './helpers';
import styles from './portrait.module.css';

/** The small copy of a picture, unless it may be a spoiler. */
export const useThumb = (imageId: Id | null | undefined): string | undefined => {
  const image = useImage(imageId ?? null);
  return image && !image.blurOnly ? imageSource(image, 'thumb') : undefined;
};

const SMALL_WORDS = new Set(['the', 'a', 'an', 'of']);

/** "The Drowned Stair" gives "D". */
export const initialOf = (name: string): string => {
  const words = name.split(/\s+/).map((word) => word.replace(/^[^\p{L}\p{N}]+/u, ''));
  const word = words.find((option) => option && !SMALL_WORDS.has(option.toLowerCase())) ?? name;
  return [...word][0]?.toUpperCase() ?? '';
};

export interface PortraitProps {
  name: string;
  imageUrl?: string | undefined;
  className?: string | undefined;
}

/** The picture of a card, or its first letter until there is one. Fills the size that the place gives it. */
export const Portrait = ({ name, imageUrl, className }: PortraitProps) =>
  imageUrl ? (
    <img src={imageUrl} alt="" loading="lazy" className={cx(styles.portrait, className)} />
  ) : (
    <span className={cx(styles.portrait, styles.blank, className)} aria-hidden>
      {initialOf(name)}
    </span>
  );

/** For rows of a list. */
export const RowPortrait = ({ name, imageId }: { name: string; imageId: Id | null }) => (
  <Portrait name={name} imageUrl={useThumb(imageId)} className={styles.inRow} />
);
