import type { Card, CardFact, Id } from '@epigraph/shared';
import { imageSource, useCard, useImage, useRecap } from '../../data';
import { paths } from '../../routes';
import { Button, Portrait } from '../../ui';
import { KIND_NAMES } from '../card-detail/words';
import { useChapterName } from '../chapter-name';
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

const useNameOf = (chapterId: Id | undefined) => useChapterName(useRecap(chapterId ?? '')?.chapter);

/** Where the reader met them, also when that was in another book of the series. */
const Since = ({ facts }: { facts: readonly CardFact[] }) => {
  const name = useNameOf(facts[0]?.chapterId);
  return name ? <p className="t-small">{`Known since ${name}`}</p> : null;
};

const LEARNED = 3;

const Fact = ({ fact }: { fact: CardFact }) => {
  const name = useNameOf(fact.chapterId);
  return (
    <li>
      <p className="t-body">{fact.text}</p>
      {name && <p className="t-small">{name}</p>}
    </li>
  );
};

/** The newest facts, each with the chapter that told it. The card has the others. */
const Learned = ({ facts }: { facts: readonly CardFact[] }) =>
  facts.length > 0 ? (
    <section className={styles.learned} aria-label="Learned last">
      <h3 className="t-heading">Learned last</h3>
      <ul>
        {facts
          .slice(-LEARNED)
          .reverse()
          .map((fact) => (
            <Fact key={fact.id} fact={fact} />
          ))}
      </ul>
    </section>
  ) : null;

interface CardPanelProps {
  bookId: Id;
  cardId: Id;
  /** The name as the book writes it here, which is often the short one. */
  word: string;
  isBeside: boolean;
  canAsk: boolean;
  onAsk(name: string): void;
  onClose(): void;
}

/** Who that was. Everything comes from the chapters that are marked as read, as on the card itself. */
export const CardPanel = ({ bookId, cardId, word, isBeside, canAsk, onAsk, onClose }: CardPanelProps) => {
  const card = useCard(cardId)?.card;
  const image = useImage(card?.heroImageId ?? null);
  if (!card) return null;
  const line = lineOf(card);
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
          <Since facts={card.facts} />
        </div>
      </div>
      <Learned facts={card.facts} />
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
