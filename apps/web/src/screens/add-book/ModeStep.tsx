import {
  type AiMode,
  type BookDraft,
  type DraftChapter,
  SESSION_HOURS,
  sessionsUntilReady,
} from '@epigraph/shared';
import { ChoiceRow, shareText } from '../../ui';
import styles from './AddBook.module.css';

const MODES: Record<AiMode, { name: string; gives: string }> = {
  low: {
    name: 'Low',
    gives:
      'Recaps without the scene by scene version, and fewer pictures. Cards get fan art when there is some, and nothing is drawn for them.',
  },
  medium: {
    name: 'Medium',
    gives: 'Full recaps with pictures. Cards that come up often are drawn when there is no fan art.',
  },
  high: {
    name: 'High',
    gives:
      'Full recaps, the longest search for fan art, and a picture for almost every card, drawn when there is none.',
  },
};

/** "within 5 hours" for the first session, "in 10 to 15 hours" for the third. */
const hours = (session: number): string =>
  session === 1
    ? `within ${SESSION_HOURS} hours`
    : `in ${(session - 1) * SESSION_HOURS} to ${session * SESSION_HOURS} hours`;

const readyText = (chapters: number, { recaps, pictures }: ReturnType<typeof sessionsUntilReady>): string => {
  const name = chapters === 1 ? 'Your chapter' : `Your ${chapters} chapters`;
  if (recaps === pictures) return `${name}: ready ${hours(recaps)}.`;
  // The unit of the first time holds for the second one too.
  return `${name}: recaps ${hours(recaps)}, all pictures ${hours(pictures).replace(' hours', '')}.`;
};

const wordsOf = (chapters: DraftChapter[]) => chapters.reduce((sum, { words }) => sum + words, 0);

/** The last step. What is chosen here holds for the whole book. */
export const ModeStep = ({
  draft: { estimates, services },
  story,
  read,
  value,
  onChange,
}: {
  draft: BookDraft;
  /** The chapters of the book, without title pages and the like. */
  story: DraftChapter[];
  /** Those that get their recaps now, all at once. */
  read: DraftChapter[];
  value: AiMode;
  onChange(value: AiMode): void;
}) => {
  const { modes, recapsOfText, session } = estimates;
  const isOneService = services.text === services.pictures;
  const now = wordsOf(read) / Math.max(1, wordsOf(story));
  return (
    <div className={styles.step}>
      <fieldset>
        <legend className="t-reading">How much AI should this book use?</legend>
        {modes.map(({ mode, text, pictures }) => {
          const ready = sessionsUntilReady({
            chapters: read.length,
            recaps: (now * text * recapsOfText) / session.text,
            searches: (now * text * (1 - recapsOfText)) / session.text,
            drawings: (now * pictures) / session.pictures,
            isOneService,
          });
          const wholeBook = isOneService
            ? shareText(services.text, text + pictures, session.text)
            : `${shareText(services.text, text, session.text)} and ${shareText(services.pictures, pictures, session.pictures)}`;
          return (
            <ChoiceRow
              key={mode}
              group="ai-mode"
              name={MODES[mode].name}
              detail={MODES[mode].gives}
              more={[
                ...(read.length > 0 ? [readyText(read.length, ready)] : []),
                `Whole book: ${wholeBook}.`,
              ]}
              checked={value === mode}
              onSelect={() => onChange(mode)}
            />
          );
        })}
      </fieldset>
      <p className="t-small">
        These are estimates. A session is the {SESSION_HOURS} hours after which the AI gives a new allowance.
        Epigraph stops before one is full, so you can still ask questions, and goes on by itself. A new
        chapter needs only a small part of a session.
      </p>
      <p className="t-small">
        Your choice stays the same until the last chapter. Spoiler checks are equally strict in all three.
      </p>
    </div>
  );
};
