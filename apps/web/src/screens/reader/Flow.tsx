import type { BookPiece, BookText, ChapterPages, TextStyle } from '@epigraph/shared';
import { type CSSProperties, memo, type ReactNode, type Ref, useMemo } from 'react';
import { bookPictureSource } from '../../data';
import { cx } from '../../ui';
import styles from './flow.module.css';
import type { Layout } from './layout';
import { createLines, findNames, type NameIndex } from './names';

type TextPiece = Extract<BookPiece, { type: 'text' }>;
type PicturePiece = Extract<BookPiece, { type: 'picture' }>;

/** A name in the text. `hasLine` is false where the same one has a line just before. */
interface ShownName {
  start: number;
  end: number;
  cardId: string;
  hasLine: boolean;
}

/** A paragraph in runs that look the same. It holds its own characters and nothing else, see `measure.ts`. */
const runsOf = ({ text, styles: looks = [] }: TextPiece, names: readonly ShownName[]): ReactNode => {
  if (looks.length === 0 && names.length === 0) return text;
  const cuts = new Set([0, text.length]);
  for (const [start, end] of looks) cuts.add(start).add(end);
  for (const { start, end } of names) cuts.add(start).add(end);
  const at = [...cuts].filter((cut) => cut <= text.length).sort((a, b) => a - b);
  return at.slice(0, -1).map((start, index) => {
    const end = at[index + 1] as number;
    const words = text.slice(start, end);
    const look = looks.filter(([from, to]) => from <= start && to >= end).map(([, , style]) => style);
    const name = names.find((mark) => mark.start <= start && mark.end >= end);
    if (look.length === 0 && !name) return words;
    const className = cx(...look.map((style: TextStyle) => styles[style]), name?.hasLine && styles.name);
    if (!name) {
      return (
        <span key={start} className={className}>
          {words}
        </span>
      );
    }
    // Every mention opens the card on a tap. The keyboard only stops at those with a line.
    const button = name.hasLine && name.start === start ? { role: 'button', tabIndex: 0 } : {};
    return (
      <span key={start} className={className || undefined} data-card={name.cardId} {...button}>
        {words}
      </span>
    );
  });
};

const Picture = ({ piece, book, layout }: { piece: PicturePiece; book: BookText; layout: Layout }) => {
  const highest = layout.height - layout.lineHeight;
  const share = Math.min(1, layout.width / piece.width, highest / piece.height);
  return (
    <button type="button" className={styles.picture} data-picture={piece.file} aria-label="Open picture">
      <img
        src={bookPictureSource(book, piece.file)}
        alt={piece.alt ?? ''}
        width={Math.floor(piece.width * share)}
        height={Math.floor(piece.height * share)}
        decoding="async"
        draggable={false}
      />
    </button>
  );
};

interface BodyProps {
  chapter: ChapterPages;
  /** "Chapter 59" */
  label: string;
  book: BookText;
  layout: Layout;
  names: NameIndex;
}

/** Everything that the book prints for a chapter. Its own component, because a chapter has hundreds of paragraphs. */
const Body = memo(({ chapter, label, book, layout, names }: BodyProps) => {
  const { pieces, title, subtitles, part } = chapter;
  const shown = useMemo(() => {
    const hasLine = createLines();
    let offset = 0;
    return pieces.map((piece) => {
      const start = offset;
      if (piece.type !== 'text') return { start, names: [] };
      offset += piece.text.length;
      const found = piece.heading ? [] : findNames(piece.text, names);
      return {
        start,
        names: found.map((mark) => ({ ...mark, hasLine: hasLine(mark.cardId, start + mark.start) })),
      };
    });
  }, [pieces, names]);
  // The art of a chapter stands above its title.
  const first = pieces.findIndex(({ type }) => type !== 'picture');
  const show = (piece: BookPiece, index: number) => {
    if (piece.type === 'picture') return <Picture key={index} piece={piece} book={book} layout={layout} />;
    if (piece.type === 'break') {
      return (
        <div key={index} className={styles.break} aria-hidden>
          ⁂
        </div>
      );
    }
    const { start = 0, names: marks = [] } = shown[index] ?? {};
    const before = pieces[index - 1];
    const isFirst = index === Math.max(0, first) || before?.type === 'break';
    return (
      <p
        key={index}
        data-at={start}
        className={cx(
          styles.text,
          piece.heading && styles.heading,
          piece.align && styles[piece.align],
          piece.inset && styles.inset,
          piece.gap && styles.gap,
          (piece.flush || isFirst) && styles.flush,
        )}
      >
        {runsOf(piece, marks)}
      </p>
    );
  };
  const art = first < 0 ? pieces.length : first;
  return (
    <>
      {part && (
        <p className={styles.part}>
          {`Part ${part.number}`}
          {part.title && <span>{part.title}</span>}
        </p>
      )}
      {pieces.slice(0, art).map(show)}
      <header className={cx(styles.opening, (part || art > 0) && styles.below)}>
        {title && <p className={styles.label}>{label}</p>}
        <h2>{title ?? label}</h2>
        {subtitles.map((line) => (
          <p key={line} className={styles.subtitle}>
            {line}
          </p>
        ))}
      </header>
      {pieces.slice(art).map((piece, index) => show(piece, art + index))}
    </>
  );
});

export interface FlowProps extends BodyProps {
  ref?: Ref<HTMLDivElement> | undefined;
  /** Side by side in columns, or one below the other. */
  isPaged: boolean;
  /** What stands after the last line. */
  end: ReactNode;
}

/** One chapter, laid out. */
export const Flow = ({ ref, isPaged, end, ...body }: FlowProps) => {
  const { across, width, gap, height } = body.layout;
  const box: CSSProperties = isPaged
    ? { width: across * width + (across - 1) * gap, height, columnCount: across, columnGap: gap }
    : { width };
  return (
    <div
      ref={ref}
      className={cx(styles.flow, isPaged && styles.paged)}
      style={box}
      data-flow={body.chapter.chapterId}
    >
      <Body {...body} />
      <div className={styles.end} data-end>
        {end}
      </div>
    </div>
  );
};
