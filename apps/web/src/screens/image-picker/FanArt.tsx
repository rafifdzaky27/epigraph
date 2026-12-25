import { ERRORS, type PictureCandidate, type PictureRequest } from '@epigraph/shared';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { imageSource } from '../../data';
import { formatMoment, PictureTile, QuietLine, StatusMessage, TileGrid } from '../../ui';
import styles from './image-picker.module.css';
import { credit } from './labels';

interface Props {
  /** Undefined or null until a search exists. */
  search: PictureRequest | null | undefined;
  /** Why the search could not be started. */
  problem: string | null;
  offline: boolean;
  /** What is searched for, used when nothing was found. */
  name: string;
  onChoose(candidate: PictureCandidate): void;
  onReview(candidate: PictureCandidate): void;
  onSearchAgain(): void;
}

export const FanArt = ({ search, problem, offline, name, onChoose, onReview, onSearchAgain }: Props) => {
  const failure = problem ?? (search?.state === 'failed' ? ERRORS[search.error ?? 'internal'].message : null);
  const candidates = search?.candidates ?? [];
  const hidden = candidates.filter((candidate) => candidate.blurOnly);
  const sorted = [...candidates.filter((candidate) => !candidate.blurOnly), ...hidden];
  const allHidden = hidden.length > 0 && hidden.length === candidates.length;
  const first = hidden[0];

  const body = () => {
    if (failure) {
      return (
        <StatusMessage
          icon={WarningCircleIcon}
          primary={offline ? undefined : { label: 'Try again', onClick: onSearchAgain }}
        >
          {failure}
        </StatusMessage>
      );
    }
    if (offline && !search) return <p className="t-small">Fan art search needs a connection.</p>;
    if (search?.state !== 'done') {
      return (
        <>
          {search?.resumesAt ? (
            <StatusMessage icon={ClockIcon}>
              Claude limit reached. The search continues at {formatMoment(search.resumesAt)}.
            </StatusMessage>
          ) : (
            <StatusMessage icon={MagnifyingGlassIcon}>Searching for fan art.</StatusMessage>
          )}
          <div className={styles.placeholders} aria-hidden>
            <span />
            <span />
          </div>
        </>
      );
    }
    if (candidates.length === 0) return <p className="t-body">No pictures of {name} found.</p>;
    return (
      <>
        {allHidden && (
          <p className="t-body">These pictures may contain spoilers. That is common for main characters.</p>
        )}
        <TileGrid>
          {sorted.map((candidate) => (
            <PictureTile
              key={candidate.id}
              src={imageSource(candidate, candidate.blurOnly ? 'blur' : 'thumb')}
              alt={`Use this picture: ${candidate.description ?? credit(candidate)}`}
              line={candidate.blurOnly ? 'Hidden' : credit(candidate)}
              sourceUrl={candidate.blurOnly ? null : candidate.sourceUrl}
              hidden={candidate.blurOnly}
              onSelect={() => (candidate.blurOnly ? onReview(candidate) : onChoose(candidate))}
            />
          ))}
        </TileGrid>
        {first && !allHidden && (
          <QuietLine icon={EyeSlashIcon} action={{ label: 'Review', onClick: () => onReview(first) }}>
            {hidden.length} {hidden.length === 1 ? 'picture' : 'pictures'} hidden.{' '}
            {hidden.length === 1 ? 'It' : 'They'} may contain spoilers.
          </QuietLine>
        )}
      </>
    );
  };

  return (
    <section className={styles.section}>
      <h2 className="t-name">Fan art</h2>
      {body()}
      {search?.state === 'done' && !failure && !offline && (
        <QuietLine action={{ label: 'Search again', onClick: onSearchAgain }}>Not what you want?</QuietLine>
      )}
    </section>
  );
};
