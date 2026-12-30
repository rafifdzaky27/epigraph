import type { BookPiece, BookText } from '@epigraph/shared';
import { createContext, useContext, useReducer } from 'react';
import { bookPictureSource } from '../../data';
import styles from './flow.module.css';
import type { Layout } from './layout';
import { removePaper } from './paper';

/** Whether the page is dark. `null` where nobody sees the pictures, as while pages are counted. */
export const PageIsDark = createContext<boolean | null>(null);

/** Larger pictures are shown as they are. Going through all their pixels would take too long. */
const MOST_PIXELS = 4_000_000;

/** Pictures without their paper, by address and kind of page. `null` for one that has no paper. */
const cleared = new Map<string, string | null>();

const clear = async (image: HTMLImageElement, isDark: boolean): Promise<string | null> => {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (width * height === 0 || width * height > MOST_PIXELS) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, width, height);
  if (!removePaper(pixels, isDark)) return null;
  context.putImageData(pixels, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  return blob && URL.createObjectURL(blob);
};

interface PictureProps {
  piece: Extract<BookPiece, { type: 'picture' }>;
  book: BookText;
  layout: Layout;
}

/** A picture of the book. White paper around it is taken away, so that it lies on the page. */
export const Picture = ({ piece, book, layout }: PictureProps) => {
  const isDark = useContext(PageIsDark);
  const [, update] = useReducer((count: number) => count + 1, 0);
  const source = bookPictureSource(book, piece.file);
  const key = `${source} ${isDark}`;
  const found = cleared.get(key);
  const isWaiting = isDark !== null && found === undefined;
  const settle = (url: string | null) => {
    cleared.set(key, url);
    update();
  };
  const highest = layout.height - layout.lineHeight;
  const share = Math.min(1, layout.width / piece.width, highest / piece.height);
  return (
    <button type="button" className={styles.picture} data-picture={piece.file} aria-label="Open picture">
      <img
        src={found ?? source}
        alt={piece.alt ?? ''}
        width={Math.floor(piece.width * share)}
        height={Math.floor(piece.height * share)}
        // Not seen before the paper is gone, so that it does not flash.
        style={isWaiting ? { opacity: 0 } : undefined}
        onLoad={({ currentTarget }) => {
          if (isWaiting) clear(currentTarget, isDark).then(settle, () => settle(null));
        }}
        onError={() => isWaiting && settle(null)}
        decoding="async"
        draggable={false}
      />
    </button>
  );
};
