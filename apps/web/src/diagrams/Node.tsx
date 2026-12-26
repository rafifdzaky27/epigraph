import type { ReactNode } from 'react';
import { useCard } from '../data';
import { cx, Tap, type Target } from '../ui';
import styles from './diagrams.module.css';
import { type Box, centred, type Point, textSize } from './geometry';

export type OpenCard = ((cardId: string) => void) | undefined;

interface WithCardProps {
  cardId: string | null;
  onOpenCard: OpenCard;
  /** Gets null when there is nothing to open, for example because the card is hidden. */
  children: (opens: Target | null) => ReactNode;
}

const FoundCard = ({
  cardId,
  onOpen,
  children,
}: { cardId: string; onOpen: (id: string) => void } & Pick<WithCardProps, 'children'>) =>
  children(useCard(cardId) ? { onClick: () => onOpen(cardId) } : null);

export const WithCard = ({ cardId, onOpenCard, children }: WithCardProps) =>
  cardId && onOpenCard ? (
    <FoundCard cardId={cardId} onOpen={onOpenCard}>
      {children}
    </FoundCard>
  ) : (
    children(null)
  );

export const MaybeTap = ({
  opens,
  className,
  children,
}: {
  opens: Target | null;
  className?: string | undefined;
  children: ReactNode;
}) =>
  opens ? (
    <Tap target={opens} className={className}>
      {children}
    </Tap>
  ) : (
    <span className={className}>{children}</span>
  );

/** How a point with a name is drawn. The layouts use the same numbers to keep lines away from the name. */
export interface PointStyle {
  dot: number;
  size: number;
  maxWidth: number;
  side: 'below' | 'right';
  /** Lines of soft text under the name, 18 px each. */
  extra?: number;
  /** Their width. */
  extraWidth?: number;
}

const GAP = { below: 3, right: 8 };

/** What a line must not cross: the point and its name. */
export const pointBoxes = (at: Point, name: string, style: PointStyle): Box[] => {
  const { w: nameWidth, h } = textSize(name, style.size, style.maxWidth, 3);
  const w = Math.max(nameWidth, style.extraWidth ?? 0);
  const height = h + (style.extra ?? 0) * 18;
  const dot = centred(at, style.dot + 4, style.dot + 4);
  const text =
    style.side === 'below'
      ? { x: at.x - w / 2 - 3, y: at.y + style.dot / 2, w: w + 6, h: height + GAP.below + 3 }
      : { x: at.x + style.dot / 2, y: at.y - height / 2, w: w + GAP.right + 3, h: height };
  return [dot, text];
};

export interface PointNodeProps {
  at: Point;
  name: string;
  look: PointStyle;
  opens: Target | null;
  tone?: 'accent' | 'soft';
  shape?: 'dot' | 'ring' | 'square' | 'frame';
  bold?: boolean;
  detail?: string | undefined;
  /** Fills the point. */
  picture?: ReactNode;
}

export const PointNode = ({
  at,
  name,
  look,
  opens,
  tone,
  shape = 'dot',
  bold,
  detail,
  picture,
}: PointNodeProps) => {
  const below = look.side === 'below';
  return (
    <div
      className={cx(styles.point, below ? styles.below : styles.right)}
      style={
        {
          left: at.x,
          top: at.y - 22,
          '--dot': `${look.dot}px`,
          '--gap': `${GAP[look.side]}px`,
          '--name-width': `${look.maxWidth}px`,
          '--detail-lines': look.extra,
          fontSize: look.size,
        } as React.CSSProperties
      }
    >
      <MaybeTap opens={opens} className={styles.pointTap}>
        <span
          className={cx(
            styles.dot,
            styles[shape],
            tone === 'soft' && styles.softDot,
            !!picture && styles.face,
          )}
          aria-hidden
        >
          {picture}
        </span>
        <span className={cx(styles.name, bold && styles.bold)}>{name}</span>
        {detail && <span className={styles.pointDetail}>{detail}</span>}
      </MaybeTap>
    </div>
  );
};

export const LineLabel = ({ box, children, soft }: { box: Box; children: string; soft?: boolean }) => (
  <span
    className={cx(styles.lineLabel, soft && styles.soft)}
    style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
  >
    <span>{children}</span>
  </span>
);
