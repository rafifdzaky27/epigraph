import { completeMarks, type Id, type RichText, splitMarks } from '@epigraph/shared';
import { type ReactNode, useMemo } from 'react';
import { Link } from 'react-router';
import { useCard, useCards, useMystery } from '../data';
import { paths } from '../routes';
import { cx } from './helpers';
import styles from './text.module.css';

/** The large title at the top of a screen. */
export const ScreenTitle = ({ children, detail }: { children: ReactNode; detail?: ReactNode }) => (
  <header className={styles.screenTitle}>
    <h1 className="t-screen">{children}</h1>
    {detail && <p className="t-small">{detail}</p>}
  </header>
);

export interface SectionProps {
  title: string;
  /** Space between the heading and what follows. */
  gap?: number;
  /** Space above the heading. */
  space?: number;
  /** Short, at the end of the line of the heading. Nothing below moves when it comes or goes. */
  note?: ReactNode;
  children: ReactNode;
}

export const Section = ({ title, gap = 13, space = 36, note, children }: SectionProps) => (
  <section style={{ paddingTop: space, display: 'flex', flexDirection: 'column', gap }}>
    {note ? (
      <div className={styles.headingRow}>
        <h2 className="t-heading">{title}</h2>
        {note}
      </div>
    ) : (
      <h2 className="t-heading">{title}</h2>
    )}
    {children}
  </section>
);

interface MarkProps {
  bookId: Id;
  children: ReactNode;
}

/** The name of a card inside a text. Plain text when the card is not on the device. */
export const CardMark = ({ bookId, cardId, children }: MarkProps & { cardId: Id }) =>
  useCard(cardId) ? (
    <Link to={paths.cardDetail(bookId, cardId)} className={cx(styles.mark, styles.card)}>
      {children}
    </Link>
  ) : (
    children
  );

export const MysteryMark = ({ bookId, mysteryId, children }: MarkProps & { mysteryId: Id }) =>
  useMystery(mysteryId) ? (
    <Link to={paths.mysteryDetail(bookId, mysteryId)} className={cx(styles.mark, styles.mystery)}>
      {children}
    </Link>
  ) : (
    children
  );

/** Texts that are read together, in which the first mention of every known card opens it. */
export const useNamedTexts = (bookId: Id, texts: readonly RichText[]): RichText[] => {
  const cards = useCards(bookId);
  return useMemo(() => {
    const seen = new Set<string>();
    return texts.map((text) => completeMarks(text, cards ?? [], seen));
  }, [cards, texts]);
};

/** Text with marks that open cards and mysteries. Choose the type role on the element around it. */
export const RichTextView = ({ value, bookId }: { value: RichText; bookId: Id }) =>
  splitMarks(value).map(({ text, mark }, index) => {
    // The parts of a stored text never change their order.
    const key = `${index}-${text.length}`;
    if (mark?.target === 'card') {
      return (
        <CardMark key={key} bookId={bookId} cardId={mark.targetId}>
          {text}
        </CardMark>
      );
    }
    if (mark?.target === 'mystery') {
      return (
        <MysteryMark key={key} bookId={bookId} mysteryId={mark.targetId}>
          {text}
        </MysteryMark>
      );
    }
    return <span key={key}>{text}</span>;
  });

/** A part of a recap below its own title. */
export const RecapPart = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className={cx('t-recap', styles.part)}>
    <h3 className="t-name">{title}</h3>
    <div className={styles.pointBody}>{children}</div>
  </div>
);

/** One point of a recap, with a dot in front. Pictures of the point may follow the text. */
export const RecapPoint = ({ children }: { children: ReactNode }) => (
  <div className={cx('t-recap', styles.point)}>
    <div className={styles.pointBody}>{children}</div>
  </div>
);
