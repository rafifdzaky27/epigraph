import { type Card, chapterLabel, type Id, type Image } from '@epigraph/shared';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { useState } from 'react';
import { imageSource, useCardPictures, useCardScenes, useConnection, useImage, useOps } from '../../data';
import type { CardScene } from '../../data/types';
import { paths } from '../../routes';
import { AddPictureTile, Button, credit, GalleryPicture, PictureViewer, Section } from '../../ui';
import styles from './CardDetail.module.css';

/** All clear pictures of a card over the whole screen, beginning with the one that was tapped. */
export const CardViewer = ({ card, imageId, onClose }: { card: Card; imageId: Id; onClose(): void }) => {
  const pictures = useCardPictures(card.id);
  const { dispatch } = useOps();
  if (!pictures?.length) return null;
  return (
    <PictureViewer
      startAt={imageId}
      onClose={onClose}
      pictures={pictures.map(({ image, caption }) => ({
        id: image.id,
        src: imageSource(image, 'screen'),
        width: image.width,
        height: image.height,
        alt: image.description ?? `Picture of ${card.name}`,
        caption: caption || card.name,
        source: credit(image),
        sourceUrl: image.sourceUrl,
        detail: image.description,
        actions: card.heroImageId !== image.id && (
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
        ),
      }))}
    />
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
        source={credit(image)}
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

/** Enough to fill a phone screen. The main characters are in dozens of pictures. */
const FIRST_SCENES = 6;

const SceneTile = ({
  scene: { image, caption, chapter },
  name,
  onOpen,
}: {
  scene: CardScene;
  name: string;
  onOpen(image: Image): void;
}) => {
  const { reveal, waiting } = useReveal(image.id);
  return (
    <li>
      <GalleryPicture
        wide
        name={name}
        src={imageSource(image, 'thumb')}
        alt={caption || image.description || `Picture of ${name}`}
        source={image.origin === 'ai' ? `${chapterLabel(chapter)}, AI generated` : chapterLabel(chapter)}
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

const Scenes = ({
  scenes,
  name,
  onOpen,
}: {
  scenes: CardScene[];
  name: string;
  onOpen(image: Image): void;
}) => {
  const [all, setAll] = useState(false);
  if (scenes.length === 0) return null;
  const shown = all ? scenes : scenes.slice(0, FIRST_SCENES);
  return (
    <>
      <ul className={styles.gallery}>
        {shown.map((scene) => (
          <SceneTile key={scene.image.id} scene={scene} name={name} onOpen={onOpen} />
        ))}
      </ul>
      {shown.length < scenes.length && (
        <Button variant="outline" onClick={() => setAll(true)}>
          Show all {scenes.length} scenes
        </Button>
      )}
    </>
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
  const scenes = useCardScenes(card.id) ?? [];
  // The button at the end of the page adds pictures too, so the empty tile is only there to fill an empty place.
  const withTile = addTile && scenes.length === 0;
  if (others.length === 0 && scenes.length === 0 && !withTile) return null;
  return (
    <Section title="Images" gap={14}>
      {(others.length > 0 || withTile) && (
        <ul className={styles.gallery}>
          {others.map((entry) => (
            <Tile key={entry.imageId} imageId={entry.imageId} name={card.name} onOpen={onOpen} />
          ))}
          {withTile && (
            <li>
              <AddPictureTile to={paths.imagePicker(bookId, { cardId: card.id })} />
            </li>
          )}
        </ul>
      )}
      <Scenes scenes={scenes} name={card.name} onOpen={onOpen} />
    </Section>
  );
};
