import type { Image, PictureCandidate, PictureRequest } from '@epigraph/shared';
import { BookOpenIcon } from '@phosphor-icons/react/dist/csr/BookOpen';
import { imageSource } from '../../data';
import { cx, PictureTile, ReferencesUsed } from '../../ui';
import styles from './image-picker.module.css';

export const References = ({ request }: { request: PictureRequest }) =>
  request.references.length > 0 ? (
    <ReferencesUsed
      references={request.references.map((image) => ({
        id: image.id,
        imageUrl: imageSource(image, image.blurOnly ? 'blur' : 'thumb'),
        artist: image.artist,
        sourceUrl: image.sourceUrl,
      }))}
    />
  ) : (
    <p className={styles.textOnly}>
      <BookOpenIcon size={24} aria-hidden />
      Made from the book text only
    </p>
  );

/** The new picture as large as it will be, because the reader judges just that, and the old one to compare. */
export const Redrawn = ({
  shown,
  instead,
}: {
  shown: PictureCandidate | undefined;
  instead: Image | null | undefined;
}) => (
  <div className={styles.redrawn}>
    {shown && (
      <img
        src={imageSource(shown, 'screen')}
        alt={shown.description ?? 'The new picture'}
        width={shown.width}
        height={shown.height}
      />
    )}
    {instead && (
      <figure>
        <img
          src={imageSource(instead, 'thumb')}
          alt={instead.description ?? ''}
          width={instead.width}
          height={instead.height}
        />
        <figcaption className="t-small">The picture you have now</figcaption>
      </figure>
    )}
  </div>
);

interface Props {
  candidates: PictureCandidate[];
  chosenId: string | null;
  onChoose(candidate: PictureCandidate): void;
  onReview(candidate: PictureCandidate): void;
}

export const Options = ({ candidates, chosenId, onChoose, onReview }: Props) => (
  <div className={styles.options}>
    {candidates.map((candidate, index) => {
      const chosen = candidate.id === chosenId;
      return (
        <div key={candidate.id} className={cx(candidate.closeToReference && styles.close)}>
          <PictureTile
            shape="square"
            src={imageSource(candidate, candidate.blurOnly ? 'blur' : 'thumb')}
            alt={candidate.description ?? `Option ${index + 1}`}
            line={candidate.blurOnly ? 'Hidden' : 'AI generated'}
            hidden={candidate.blurOnly}
            selected={chosen}
            onSelect={() => (candidate.blurOnly ? onReview(candidate) : onChoose(candidate))}
          />
          {candidate.closeToReference && <p className={styles.note}>Very close to the reference</p>}
          {chosen && <p className={styles.chosen}>Chosen</p>}
        </div>
      );
    })}
  </div>
);
