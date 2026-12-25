import type { Card, Id, Image } from '@epigraph/shared';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { useState } from 'react';
import { imageSource, useConnection, useImage, useOps } from '../../data';
import { paths } from '../../routes';
import { AddPictureTile, Button, GalleryPicture, PictureViewer, Section } from '../../ui';
import styles from './CardDetail.module.css';
import { pictureSource } from './words';

/** The full-screen view of one clear picture of a card. */
export const CardViewer = ({ card, image, onClose }: { card: Card; image: Image; onClose(): void }) => {
  const { dispatch } = useOps();
  return (
    <PictureViewer
      src={imageSource(image, 'screen')}
      width={image.width}
      height={image.height}
      alt={image.description ?? `Picture of ${card.name}`}
      caption={card.name}
      source={pictureSource(image)}
      sourceUrl={image.sourceUrl}
      onClose={onClose}
    >
      {card.heroImageId !== image.id && (
        <Button
          variant="main"
          icon={ImageIcon}
          onClick={() => {
            dispatch({ type: 'card.set_hero', payload: { cardId: card.id, imageId: image.id } });
            onClose();
          }}
        >
          Use as main picture
        </Button>
      )}
    </PictureViewer>
  );
};

/** Sends the confirmation and says what happens until the clear picture has arrived. */
export const useReveal = (imageId: Id) => {
  const { dispatch } = useOps();
  const offline = useConnection().state !== 'online';
  const [asked, setAsked] = useState(false);
  return {
    reveal: () => {
      setAsked(true);
      dispatch({ type: 'held.reveal', payload: { targetType: 'image', targetId: imageId } });
    },
    waiting: asked
      ? offline
        ? 'The picture shows when you are online again.'
        : 'Getting the picture'
      : null,
  };
};

const Tile = ({ imageId, name, onOpen }: { imageId: Id; name: string; onOpen(image: Image): void }) => {
  const image = useImage(imageId);
  const { reveal, waiting } = useReveal(imageId);
  if (!image) return null;
  return (
    <li>
      <GalleryPicture
        name={name}
        src={imageSource(image, 'thumb')}
        alt={image.description ?? `Picture of ${name}`}
        source={pictureSource(image)}
        hidden={image.blurOnly}
        onOpen={image.blurOnly ? reveal : () => onOpen(image)}
      />
      {image.blurOnly && waiting && (
        <p className="t-small" role="status">
          {waiting}
        </p>
      )}
    </li>
  );
};

export const Gallery = ({
  card,
  bookId,
  addTile,
  onOpen,
}: {
  card: Card;
  bookId: Id;
  /** Offered beside a main picture. Without one, the button at the end of the page adds the first. */
  addTile: boolean;
  onOpen(image: Image): void;
}) => {
  const others = card.images.filter((entry) => entry.imageId !== card.heroImageId);
  return (
    <Section title="Images" gap={14}>
      {others.length === 0 && !addTile ? (
        <p className={styles.soft}>No pictures yet.</p>
      ) : (
        <ul className={styles.gallery}>
          {others.map((entry) => (
            <Tile key={entry.imageId} imageId={entry.imageId} name={card.name} onOpen={onOpen} />
          ))}
          {addTile && (
            <li>
              <AddPictureTile to={paths.imagePicker(bookId, { cardId: card.id })} />
            </li>
          )}
        </ul>
      )}
    </Section>
  );
};
