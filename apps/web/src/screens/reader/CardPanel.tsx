import { type Card, type Chapter, chapterLabel, furthestRead, type Id } from '@epigraph/shared';
import { imageSource, useCard, useImage } from '../../data';
import { paths } from '../../routes';
import { Button, Portrait } from '../../ui';
import { KIND_NAMES } from '../card-detail/words';
import { Panel } from './Panel';
import styles from './panel.module.css';

const SENTENCES = 2;
/** "Dr. Venn" and "J. Marsh" do not end one. */
const SENTENCE_END =
  /(?<!(?<![\p{L}\p{N}])(?:Dr|Mr|Mrs|Ms|St|Lt|Sgt|Capt|Col|Gen|Prof|\p{Lu}))[.!?]["”’)]*\s+(?=\p{Lu}|["“‘])/gu;

/** The first sentences of a summary. The card has the rest. */
export const beginOf = (summary: string): string => {
  const ends = [...summary.matchAll(SENTENCE_END)];
  const end = ends[SENTENCES - 1];
  return end ? summary.slice(0, end.index + end[0].trimEnd().length) : summary;
};

const lineOf = ({ kind, aliases }: Card): string | null =>
  kind === 'character'
    ? aliases.length > 0
      ? `Also ${aliases.slice(0, 2).join(', ')}`
      : null
    : KIND_NAMES[kind];

interface CardPanelProps {
  bookId: Id;
  cardId: Id;
  /** The name as the book writes it here, which is often the short one. */
  word: string;
  chapters: readonly Chapter[];
  isBeside: boolean;
  canAsk: boolean;
  onAsk(name: string): void;
  onClose(): void;
}

/** Who that was. Everything comes from the chapters that are marked as read, as on the card itself. */
export const CardPanel = ({
  bookId,
  cardId,
  word,
  chapters,
  isBeside,
  canAsk,
  onAsk,
  onClose,
}: CardPanelProps) => {
  const card = useCard(cardId)?.card;
  const image = useImage(card?.heroImageId ?? null);
  if (!card) return null;
  const line = lineOf(card);
  const last = furthestRead(chapters);
  const buttons = (
    <div className={styles.buttons}>
      <Button variant="small" fullWidth to={paths.cardDetail(bookId, card.id)}>
        Open card
      </Button>
      {canAsk && (
        <Button variant="outline" fullWidth onClick={() => onAsk(word)}>
          {`Ask about ${word.length > 14 ? 'this' : word}`}
        </Button>
      )}
    </div>
  );
  return (
    <Panel title={card.name} isTitleHidden isBeside={isBeside} onClose={onClose} foot={buttons}>
      <div className={styles.card}>
        <Portrait
          name={card.name}
          imageUrl={image && !image.blurOnly ? imageSource(image, 'screen') : undefined}
          className={styles.portrait}
        />
        <div className={styles.words}>
          {!isBeside && <p className="t-heading">{card.name}</p>}
          {line && <p className="t-small">{line}</p>}
          <p className={`t-body ${styles.summary}`}>{beginOf(card.summary)}</p>
          {last && <p className="t-small">{`Known up to ${chapterLabel(last)}`}</p>}
        </div>
      </div>
    </Panel>
  );
};

/** For a name that no card has yet. */
export const NewNamePanel = ({
  name,
  isBeside,
  onClose,
}: {
  name: string;
  isBeside: boolean;
  onClose(): void;
}) => (
  <Panel title={name} isBeside={isBeside} onClose={onClose}>
    <p className="t-body">New in this chapter. A card appears after you mark the chapter as read.</p>
  </Panel>
);
