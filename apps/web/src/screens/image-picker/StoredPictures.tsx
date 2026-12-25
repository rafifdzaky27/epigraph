import type { Image } from '@epigraph/shared';
import { imageSource } from '../../data';
import { PictureTile, TileGrid } from '../../ui';
import styles from './image-picker.module.css';
import { credit } from './labels';

interface Props {
  title: string;
  images: Image[];
  coverId: string | null;
  inUseId: string | null;
  onChoose(image: Image): void;
}

export const StoredPictures = ({ title, images, coverId, inUseId, onChoose }: Props) =>
  images.length > 0 && (
    <section className={styles.section}>
      <h2 className="t-name">{title}</h2>
      <TileGrid>
        {images.map((image) => (
          <PictureTile
            key={image.id}
            src={imageSource(image, 'thumb')}
            alt={`Use this picture: ${image.description ?? credit(image)}`}
            line={image.id === coverId ? 'Cover' : (image.description ?? credit(image))}
            sourceUrl={image.sourceUrl}
            selected={image.id === inUseId}
            mark="badge"
            onSelect={() => onChoose(image)}
          />
        ))}
      </TileGrid>
    </section>
  );
