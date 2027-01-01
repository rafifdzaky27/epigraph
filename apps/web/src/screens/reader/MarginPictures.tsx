import {
  type Chapter,
  type ChapterPages,
  chapterLabel,
  createQuoteFinder,
  type Id,
  lengthOf,
  type Recap,
} from '@epigraph/shared';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { imageSource, useRecap } from '../../data';
import { type RecapPicture, useRecapPictures } from '../chapter-recap/RecapPictures';
import type { Layout } from './layout';
import { boxOfOffset } from './measure';
import styles from './reader.module.css';

/** Where each picture of a recap belongs in the chapter: at the words that the part of the recap before it tells of. */
export const placesOf = (
  { chapterId, pieces }: ChapterPages,
  blocks: readonly { type: string; id: Id; sources?: readonly { chapterId: Id; quote: string | null }[] }[],
): Map<Id, number> => {
  const places = new Map<Id, number>();
  const texts = pieces.flatMap((piece) => (piece.type === 'text' ? piece.text : []));
  const finder = createQuoteFinder(texts.join('\n'));
  const length = lengthOf(pieces);
  const find = (quote: string): number | null => {
    const match = finder(quote);
    if (!match) return null;
    // An offset does not count the breaks between paragraphs.
    let end = 0;
    const before = texts.findIndex((text) => {
      end += text.length + 1;
      return match.start < end;
    });
    return match.start - before;
  };
  let place: number | null = null;
  blocks.forEach((block, index) => {
    if (block.type !== 'text') {
      // A recap follows the chapter, so its order is a good guess.
      if (block.type === 'picture')
        places.set(block.id, place ?? Math.round((index / blocks.length) * length));
      return;
    }
    place = null;
    for (const source of block.sources ?? []) {
      if (place === null && source.chapterId === chapterId && source.quote) place = find(source.quote);
    }
  });
  return places;
};

/** The pictures of its recap. The art of the book is on its pages already. */
export const useChapterPictures = (
  chapterId: Id,
): { recap: Recap | null | undefined; pictures: RecapPicture[] } => {
  const recap = useRecap(chapterId)?.recap;
  const all = useRecapPictures(recap?.body?.blocks ?? []);
  return { recap, pictures: all.filter(({ image }) => !image.blurOnly && image.origin !== 'book') };
};

interface MarginPicturesProps {
  row: Chapter;
  chapter: ChapterPages;
  layout: Layout;
  isPaged: boolean;
  measureKey: string;
  onOpen(pictures: readonly RecapPicture[], startAt: Id, from: string): void;
}

interface Spot {
  id: Id;
  left: number;
  top: number;
}

const GAP = 8;
/** From the edge of the window. Lines rarely fill their whole width, so there is more room on the other side. */
const FROM_EDGE = 4;

const Pictures = ({ row, chapter, layout, isPaged, measureKey, onOpen }: MarginPicturesProps) => {
  const { recap, pictures } = useChapterPictures(row.id);
  const blocks = recap?.body?.blocks;
  const places = useMemo(() => placesOf(chapter, blocks ?? []), [chapter, blocks]);
  const box = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<Spot[]>([]);
  const ids = pictures.map(({ block }) => block.id).join(' ');
  const size = Math.max(26, Math.min(layout.margin - 2, layout.margin > 50 ? 44 : 36));

  const inMargin = Math.min((layout.margin - size) / 2, layout.margin - size - FROM_EDGE);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the text only moves with a new layout.
  useLayoutEffect(() => {
    const flow = box.current?.parentElement?.querySelector<HTMLElement>('[data-flow]');
    if (!flow || !ids) return setSpots([]);
    const origin = flow.getBoundingClientRect();
    const next: Spot[] = [];
    for (const id of ids.split(' ')) {
      const at = boxOfOffset(flow, places.get(id) ?? 0);
      if (!at) continue;
      const column = isPaged ? Math.floor((at.left - origin.left + 2) / (layout.width + layout.gap)) : 0;
      const left = column * (layout.width + layout.gap) + layout.width + inMargin;
      let top = at.top - origin.top + (layout.lineHeight - size) / 2;
      const above = next.filter((spot) => spot.left === left).at(-1);
      if (above) top = Math.max(top, above.top + size + GAP);
      if (isPaged && top + size > layout.height) top = layout.height - size;
      next.push({ id, left, top });
    }
    setSpots(next);
  }, [ids, places, measureKey, size, inMargin]);

  return (
    <div ref={box}>
      {spots.map(({ id, left, top }) => {
        const picture = pictures.find(({ block }) => block.id === id);
        return (
          picture && (
            <button
              key={id}
              type="button"
              className={styles.marginPicture}
              style={{ left, top, width: size, height: size }}
              aria-label={`Picture: ${picture.block.caption}`}
              onClick={() => onOpen(pictures, id, chapterLabel(row))}
            >
              <img src={imageSource(picture.image, 'thumb')} alt="" draggable={false} />
            </button>
          )
        );
      })}
    </div>
  );
};

/** Small pictures of the recap beside the text it was made from. Only for a chapter that was read before. */
export const MarginPictures = (props: MarginPicturesProps) =>
  props.row.read && lengthOf(props.chapter.pieces) > 0 ? <Pictures {...props} /> : null;
