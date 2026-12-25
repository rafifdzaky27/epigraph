import type { PictureCandidate, PictureRequest } from '@epigraph/shared';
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
