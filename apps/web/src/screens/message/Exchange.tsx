import { type AiStatus, bookName, type Chapter, furthestRead, type Question } from '@epigraph/shared';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { type CSSProperties, useState } from 'react';
import { useBook, useConnection, useOps } from '../../data';
import type { ConnectionState } from '../../data/types';
import { paths } from '../../routes';
import { ConfirmSheet, formatMoment, QuietLine, ReadingLine, StatusMessage } from '../../ui';
import { Answer } from './Answer';
import styles from './message.module.css';
import { NotRevealed } from './NotRevealed';

/** The line over the chapters that are being searched, and what is going on. */
const Thinking = ({ chapters }: { chapters: Chapter[] }) => {
  const last = furthestRead(chapters);
  const read = last ? chapters.findIndex((chapter) => chapter.id === last.id) + 1 : 0;
  const share = chapters.length > 0 ? (read / chapters.length) * 100 : 0;
  return (
    <>
      <div className={styles.thinking} style={{ '--read': `${share}%` } as CSSProperties}>
        <ReadingLine
          read={read}
          total={chapters.length}
          searching={[0, read]}
          label="Searching the chapters you have read"
        />
      </div>
      <p className="t-body" role="status">
        Looking through your chapters. This takes 5 to 10 seconds.
      </p>
    </>
  );
};

const NOT_SENT: Partial<Record<ConnectionState, string>> = {
  offline: 'No connection. ',
  down: 'The server is not answering. ',
};

export interface UnsentExchangeProps {
  text: string;
  sending: boolean;
  chapters: Chapter[];
  onSend(): void;
  /** Moves the text back into the question field. */
  onEdit?: (() => void) | undefined;
}

export const UnsentExchange = ({ text, sending, chapters, onSend, onEdit }: UnsentExchangeProps) => {
  const { state } = useConnection();
  return (
    <article className={styles.exchange}>
      <h2 className="t-question">{text}</h2>
      {sending ? (
        <Thinking chapters={chapters} />
      ) : (
        <StatusMessage
          icon={WarningCircleIcon}
          primary={{ label: 'Try again', onClick: onSend }}
          secondary={onEdit && { label: 'Edit question', onClick: onEdit }}
        >
          {NOT_SENT[state] ?? ''}This question was not sent.
        </StatusMessage>
      )}
    </article>
  );
};

export interface ExchangeProps {
  question: Question;
  bookId: string;
  chapters: Chapter[];
  ai: AiStatus | undefined;
  onCancel(questionId: string): Promise<void>;
  onRetry(questionId: string): Promise<void>;
}

export const Exchange = ({ question, bookId, chapters, ai, onCancel, onRetry }: ExchangeProps) => {
  const offline = useConnection().state === 'offline';
  const { dispatch } = useOps();
  // The conversation belongs to the series, so it also has questions from the other books.
  const other = useBook(question.bookId === bookId ? '' : question.bookId);
  const [confirming, setConfirming] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [failed, setFailed] = useState(false);

  const attempt = (action: (id: string) => Promise<void>) => () => {
    setFailed(false);
    action(question.id).catch(() => setFailed(true));
  };
  const retry = { label: 'Try again', onClick: attempt(onRetry) };

  const name = ai?.name ?? 'Claude';
  const paused = () => {
    if (ai?.state === 'usage_limit') {
      const at = question.resumesAt ?? ai.resetsAt;
      return (
        <StatusMessage icon={ClockIcon}>
          {at
            ? `The limit of ${name} is used up. Your question will run at ${formatMoment(at)}.`
            : `The limit of ${name} is used up. Your question will run after it resets.`}
        </StatusMessage>
      );
    }
    if (ai?.state === 'login_required') {
      return (
        <StatusMessage icon={UserCircleIcon} primary={{ label: 'Open settings', to: paths.settings() }}>
          {name} needs you to log in again. Your question will run after that.
        </StatusMessage>
      );
    }
    if (ai && ai.state !== 'ok') {
      return (
        <StatusMessage icon={WarningCircleIcon}>
          {name} is not available right now. Your question will run on its own.
        </StatusMessage>
      );
    }
    return null;
  };

  const body = () => {
    switch (question.state) {
      case 'queued':
      case 'running':
        return (
          <>
            {(question.state === 'queued' && paused()) ||
              (offline ? (
                <p className="t-body" role="status">
                  The answer will show when you are back online.
                </p>
              ) : (
                <Thinking chapters={chapters} />
              ))}
            <QuietLine action={{ label: 'Stop', onClick: attempt(onCancel) }}>
              You do not have to wait here.
            </QuietLine>
          </>
        );
      case 'done':
        if (!question.answer) return null;
        return question.answer.kind === 'answered' ? (
          <Answer blocks={question.answer.blocks} bookId={bookId} />
        ) : (
          <NotRevealed question={question} answer={question.answer} chapters={chapters} />
        );
      case 'failed':
        return (
          <StatusMessage icon={WarningCircleIcon} primary={retry}>
            {question.error === 'ai_cancelled'
              ? 'You stopped this question.'
              : 'This question could not be answered.'}
          </StatusMessage>
        );
      case 'held':
        return (
          <>
            <StatusMessage
              icon={EyeSlashIcon}
              primary={{ ...retry, label: 'Ask again' }}
              secondary={{ label: 'Show answer', onClick: () => setConfirming(true) }}
            >
              The answer was held back because it may contain a spoiler.
            </StatusMessage>
            {revealed && <QuietLine>The answer appears once the server has replied.</QuietLine>}
          </>
        );
      case 'hidden':
        return (
          <StatusMessage icon={EyeSlashIcon}>
            This answer uses a chapter that is no longer ticked. It returns when you tick it again.
          </StatusMessage>
        );
    }
  };

  return (
    <article className={styles.exchange}>
      <div>
        <h2 className="t-question">{question.text}</h2>
        {other && <p className="t-small">{`Asked in ${bookName(other)}`}</p>}
      </div>
      <div className={styles.body} aria-live="polite">
        {body()}
      </div>
      {failed && (
        <p className="t-small" role="alert">
          That did not work. Check your connection and try again.
        </p>
      )}
      <ConfirmSheet
        open={confirming}
        title="Show this answer?"
        text="It may tell you something from a chapter you have not read."
        revealLabel="Show"
        onSafe={() => setConfirming(false)}
        onReveal={() => {
          dispatch({ type: 'held.reveal', payload: { targetType: 'question', targetId: question.id } });
          setConfirming(false);
          setRevealed(true);
        }}
      />
    </article>
  );
};
