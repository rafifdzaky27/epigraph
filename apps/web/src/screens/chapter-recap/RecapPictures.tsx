import type { Block, Id, Image, PictureBlock, Recap } from '@epigraph/shared';
import { CardsIcon } from '@phosphor-icons/react/dist/csr/Cards';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { useState } from 'react';
import { imageSource, useCard, useImage, useOps } from '../../data';
import { paths } from '../../routes';
import {
  Button,
  ConfirmSheet,
  credit,
  InlinePicture,
  PictureTile,
  PictureViewer,
  QuietLine,
  Sheet,
  TileGrid,
} from '../../ui';
import { PictureRating, RedrawLine } from '../picture-rating/PictureRating';

export type RecapPicture = { block: PictureBlock; image: Image };

/** The pictures of a recap that are on the device. One hook for each of the `MAX_RECAP_VISUALS`. */
export const useRecapPictures = (blocks: readonly Block[]): RecapPicture[] => {
  const pictures = blocks.filter((block) => block.type === 'picture');
  const images = [
    useImage(pictures[0]?.imageId ?? null),
    useImage(pictures[1]?.imageId ?? null),
    useImage(pictures[2]?.imageId ?? null),
    useImage(pictures[3]?.imageId ?? null),
    useImage(pictures[4]?.imageId ?? null),
  ];
  return pictures.flatMap((block, index) => {
    const image = images[index];
    return image ? [{ block, image }] : [];
  });
};

/** What the server stores with a picture of the book that nobody has described. It says nothing to a reader. */
const EMPTY_CAPTION = 'An illustration in this chapter';

const shownAs = ({ block, image }: RecapPicture) => ({
  src: imageSource(image, 'screen'),
  width: image.width,
  height: image.height,
  alt: image.description ?? '',
  caption: block.caption === EMPTY_CAPTION ? '' : block.caption,
  source: credit(image),
});

interface PictureProps {
  picture: RecapPicture;
  bookId: Id;
  recapId: Id;
  onOpen(): void;
}

export const Picture = ({ picture, bookId, recapId, onOpen }: PictureProps) => {
  const { block, image } = picture;
  const rated = { image, bookId, target: { type: 'recap_block', recapId, blockId: block.id } } as const;
  return (
    <>
      <InlinePicture {...shownAs(picture)} kind={image.origin === 'book' ? 'book' : 'scene'} onOpen={onOpen}>
        {image.origin !== 'book' && <PictureRating {...rated} />}
      </InlinePicture>
      <RedrawLine {...rated} />
    </>
  );
};

interface ViewerProps {
  /** The clear ones, in the order of the page. */
  pictures: readonly RecapPicture[];
  /** The block that was tapped. */
  startAt: Id;
  bookId: Id;
  recapId: Id;
  onRemove(block: PictureBlock): void;
  onClose(): void;
}

const OpenCard = ({ cardId, bookId }: { cardId: Id; bookId: Id }) => {
  const card = useCard(cardId)?.card;
  return card ? (
    <Button variant="main" icon={CardsIcon} to={paths.cardDetail(bookId, card.id)}>
      Open card
    </Button>
  ) : null;
};

/** The pictures of a recap over the whole screen, one after the other. */
export const RecapViewer = ({ pictures, startAt, bookId, recapId, onRemove, onClose }: ViewerProps) => {
  if (pictures.length === 0) return null;
  return (
    <PictureViewer
      startAt={startAt}
      onClose={onClose}
      pictures={pictures.map((picture) => {
        const { block, image } = picture;
        const shown = shownAs(picture);
        return {
          ...shown,
          id: block.id,
          alt: shown.alt || shown.caption,
          sourceUrl: image.sourceUrl,
          detail: image.description,
          actions: (
            <>
              {block.cardId && <OpenCard cardId={block.cardId} bookId={bookId} />}
              <Button
                variant="outline"
                compact
                to={paths.imagePicker(bookId, { recapId, blockId: block.id })}
              >
                Change picture
              </Button>
              <Button variant="outline" compact onClick={() => onRemove(block)}>
                Remove from recap
              </Button>
            </>
          ),
        };
      })}
    />
  );
};

const count = (n: number) => (n === 1 ? '1 picture' : `${n} pictures`);

/** Stands above the parts, so that a chapter without pictures yet does not look finished. */
export const PicturesToCome = ({ recap }: { recap: Recap }) =>
  recap.picturesState === 'searching' ? (
    <QuietLine icon={ImageIcon}>More pictures are on the way. You can already read the recap.</QuietLine>
  ) : null;

/** Says that some pictures are hidden. */
export const HiddenPictures = ({ hidden }: { hidden: readonly RecapPicture[] }) => {
  const [reviewing, setReviewing] = useState(false);
  const [asking, setAsking] = useState<Id | null>(null);
  const { dispatch } = useOps();
  // Others were left out completely. Nothing can be done about those here, so they are not mentioned.
  const total = hidden.length;
  return (
    <>
      {total > 0 && (
        <QuietLine icon={EyeSlashIcon} action={{ label: 'Review', onClick: () => setReviewing(true) }}>
          {count(total)} hidden. {total === 1 ? 'It' : 'They'} may contain spoilers.
        </QuietLine>
      )}
      <Sheet
        open={reviewing && hidden.length > 0}
        onClose={() => setReviewing(false)}
        title="Hidden pictures"
      >
        <TileGrid>
          {hidden.map(({ block, image }) => (
            <PictureTile
              key={block.id}
              src={imageSource(image, 'blur')}
              alt=""
              line="Hidden"
              hidden
              onSelect={() => setAsking(image.id)}
            />
          ))}
        </TileGrid>
      </Sheet>
      <ConfirmSheet
        open={asking !== null}
        title="Show this picture?"
        text="It may contain spoilers."
        revealLabel="Show"
        onSafe={() => setAsking(null)}
        onReveal={() => {
          if (asking) dispatch({ type: 'held.reveal', payload: { targetType: 'image', targetId: asking } });
          setAsking(null);
        }}
      />
    </>
  );
};
