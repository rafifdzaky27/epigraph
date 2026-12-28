import { ERRORS, type PictureCandidate, type PictureRequest } from '@epigraph/shared';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useEffect, useState } from 'react';
import { imageSource } from '../../data';
import { credit, cx, formatMoment, PictureTile, QuietLine, StatusMessage, TileGrid } from '../../ui';
import styles from './image-picker.module.css';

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

/** Longer than almost every search. After that the reader should not stay for it. */
const LONG_SECONDS = 45;

/** Says what happens and for how long already, because a search is silent for half a minute. */
const Searching = ({ search }: { search: PictureRequest | null | undefined }) => {
  const [openedAt] = useState(Date.now);
  const [now, setNow] = useState(openedAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // The reader may come back to a search that began earlier. The clock of the server can be ahead.
  const since = search ? Math.min(Date.parse(search.createdAt), openedAt) : openedAt;
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const isLong = seconds >= LONG_SECONDS;
  return (
    <StatusMessage icon={MagnifyingGlassIcon}>
      {search?.state === 'queued' && isLong
        ? 'The search starts as soon as other work is done.'
        : 'Looking for fan art, then checking every picture for spoilers.'}{' '}
      {isLong
        ? 'You can leave this page. The pictures will be here when you come back.'
        : 'This takes about half a minute.'}
      {/* A screen reader would say every second. */}
      <span className={styles.elapsed} aria-hidden>
        {seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}
      </span>
    </StatusMessage>
  );
};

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
              Limit reached. The search continues at {formatMoment(search.resumesAt)}.
            </StatusMessage>
          ) : (
            <Searching search={search} />
          )}
          <div className={cx(styles.placeholders, !search?.resumesAt && styles.moving)} aria-hidden>
            <span />
            <span />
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
