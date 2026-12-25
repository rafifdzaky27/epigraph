import type { Image } from '@epigraph/shared';
import { imageSource, useChapters } from '../../data';
import { PictureTile, TileGrid } from '../../ui';
import styles from './image-picker.module.css';
import { captionOf } from './labels';

interface Props {
  /** Left out where a control above already says it. */
  title?: string;
  images: Image[];
  coverId: string | null;
  inUseId: string | null;
  onChoose(image: Image): void;
}

export const StoredPictures = ({ title, images, coverId, inUseId, onChoose }: Props) => {
  const chapters = useChapters(images[0]?.bookId ?? '') ?? [];
  if (images.length === 0) return null;
  return (
    <section className={styles.section}>
      {title && <h2 className="t-name">{title}</h2>}
      <TileGrid>
        {images.map((image) => (
          <PictureTile
            key={image.id}
            src={imageSource(image, 'thumb')}
            alt={`Use this picture: ${captionOf(image, chapters)}`}
            line={image.id === coverId ? 'Cover' : captionOf(image, chapters)}
            sourceUrl={image.sourceUrl}
            selected={image.id === inUseId}
            mark="badge"
            onSelect={() => onChoose(image)}
          />
        ))}
      </TileGrid>
    </section>
  );
};
