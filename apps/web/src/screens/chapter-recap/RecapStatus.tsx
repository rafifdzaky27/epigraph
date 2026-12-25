import { chapterLabel, type Id } from '@epigraph/shared';
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { LockSimpleIcon } from '@phosphor-icons/react/dist/csr/LockSimple';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useState } from 'react';
import { type RecapView, useConnection, useJobs, useOps } from '../../data';
import { paths } from '../../routes';
import { ConfirmSheet, SkeletonLines, StatusMessage } from '../../ui';
import styles from './chapter-recap.module.css';
import { useWorkWaits } from './shared';

/** `Try again` for a failed recap. It needs the server, so it can fail as well. */
export const FailedRecap = ({ jobIds, children }: { jobIds: readonly Id[]; children: string }) => {
  const jobs = useJobs();
  const [state, setState] = useState<'idle' | 'sending' | 'failed'>('idle');
  const retry = async () => {
    if (!jobs || state === 'sending') return;
    setState('sending');
    try {
      for (const id of jobIds) await jobs.retry(id);
      setState('idle');
    } catch {
      setState('failed');
    }
  };
  return (
    <StatusMessage
      icon={WarningCircleIcon}
      primary={
        jobIds.length > 0
          ? { label: 'Try again', icon: ArrowClockwiseIcon, onClick: () => void retry() }
          : undefined
      }
    >
      {state === 'failed' ? `${children} The server could not be reached.` : children}
    </StatusMessage>
  );
};

/** Why there is nothing to read yet. */
export const RecapStatus = ({ bookId, view: { chapter, recap } }: { bookId: Id; view: RecapView }) => {
  const { dispatch } = useOps();
  const { syncing } = useConnection();
  const waits = useWorkWaits();
  const [asking, setAsking] = useState(false);
  const [revealed, setRevealed] = useState(false);

  if (!chapter.read) {
    return (
      <StatusMessage
        icon={LockSimpleIcon}
        primary={{
          label: 'Mark as read',
          icon: CheckIcon,
          onClick: () => dispatch({ type: 'read.tick', payload: { bookId, chapterIds: [chapter.id] } }),
        }}
      >
        {chapterLabel(chapter)} is not marked as read. Its recap is written after that.
      </StatusMessage>
    );
  }
  if (chapter.recapState === 'failed') {
    return (
      <FailedRecap jobIds={chapter.recapJobId ? [chapter.recapJobId] : []}>
        This recap could not be written.
      </FailedRecap>
    );
  }
  if (revealed) {
    return (
      <StatusMessage icon={HourglassMediumIcon}>The recap opens as soon as it has been loaded.</StatusMessage>
    );
  }
  if (chapter.recapState === 'held') {
    return (
      <>
        <StatusMessage
          icon={EyeSlashIcon}
          secondary={recap ? { label: 'Show recap', onClick: () => setAsking(true) } : undefined}
        >
          This recap may contain a spoiler, so it is hidden.
        </StatusMessage>
        <ConfirmSheet
          open={asking}
          title="Show this recap?"
          text="It may tell something that happens after this chapter."
          revealLabel="Show"
          onSafe={() => setAsking(false)}
          onReveal={() => {
            setAsking(false);
            setRevealed(true);
            if (recap) {
              dispatch({ type: 'held.reveal', payload: { targetType: 'recap', targetId: recap.id } });
            }
          }}
        />
      </>
    );
  }
  if (chapter.recapState === 'ready' && !syncing) {
    return (
      <StatusMessage icon={LockSimpleIcon} primary={{ label: 'Open chapters', to: paths.chapters(bookId) }}>
        This recap also uses a chapter that is not marked as read. It returns once that chapter is ticked.
      </StatusMessage>
    );
  }
  return (
    <div className={styles.writing}>
      {waits !== null ? (
        <StatusMessage icon={ClockIcon}>{`This recap is waiting to be written.${waits}`}</StatusMessage>
      ) : (
        <StatusMessage icon={HourglassMediumIcon}>This recap is being written.</StatusMessage>
      )}
      <SkeletonLines />
    </div>
  );
};
