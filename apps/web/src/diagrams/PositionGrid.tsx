import type { PositionsDiagram } from '@epigraph/shared';
import { ArrowUpIcon } from '@phosphor-icons/react/dist/csr/ArrowUp';
import { useId } from 'react';
import { cx } from '../ui';
import { Surface, useWidth } from './Drawing';
import styles from './diagrams.module.css';
import { connect, type Point } from './geometry';
import { MaybeTap, type OpenCard, PointNode, type PointStyle, pointBoxes, WithCard } from './Node';

type Item = PositionsDiagram['items'][number];

const SHAPES = { person: 'dot', group: 'ring', object: 'square', place: 'frame' } as const;
const KINDS = { person: 'Person', group: 'Group', object: 'Object', place: 'Place' } as const;

/** Below this width a name has no room next to its neighbours. Then the points get numbers and a key. */
const NAMED_CELL = 84;

export const PositionGrid = ({
  cols: statedCols,
  rows: statedRows,
  topLabel,
  items,
  moves,
  label,
  onOpenCard,
}: Omit<PositionsDiagram, 'type' | 'unknown'> & { label: string; onOpenCard: OpenCard }) => {
  const [ref, available] = useWidth<HTMLElement>();
  const arrow = useId();
  // An item outside the stated grid still has to be on the drawing.
  const cols = Math.max(statedCols, ...items.map(({ col }) => col + 1));
  const rows = Math.max(statedRows, ...items.map(({ row }) => row + 1));
  const width = Math.min(available, 480);
  const cell = (width - 4) / cols;
  const named = cell >= NAMED_CELL;
  const look: PointStyle = { dot: 13, size: 15.5, maxWidth: cell - 6, side: 'below' };
  const step = named ? 68 : Math.max(28, Math.min(40, cell));
  const dot = named ? 13 : 22;

  const mates = (item: Item) => items.filter(({ col, row }) => col === item.col && row === item.row);
  const deepest = Math.max(...items.map((item) => mates(item).length));
  const rowHeight = step * deepest + (named ? 8 : 0);
  const at = (item: Item): Point => ({
    x: 2 + (item.col + 0.5) * cell,
    y: 10 + item.row * rowHeight + mates(item).indexOf(item) * step + (named ? 13 : step / 2),
  });
  /** Items with the same name share a number, for example eight times "guard". */
  const entries = [
    ...new Map(items.map((item) => [`${item.kind}|${item.label}|${item.cardId}`, item])).values(),
  ];
  const numberOf = (item: Item) =>
    entries.findIndex(
      (entry) => entry.kind === item.kind && entry.label === item.label && entry.cardId === item.cardId,
    ) + 1;
  const kinds = [...new Set(items.map(({ kind }) => kind))];
  const byId = new Map(items.map((item) => [item.id, item]));
  const steps = moves.flatMap((move, index) => {
    const from = byId.get(move.from);
    const to = byId.get(move.to);
    return from && to ? [{ key: `${move.from}|${move.to}|${index}`, label: move.label, from, to }] : [];
  });
  const boxes = (item: Item) => {
    const point = at(item);
    return named ? pointBoxes(point, item.label, look) : [{ x: point.x - 14, y: point.y - 14, w: 28, h: 28 }];
  };
  const height = rows * rowHeight + 20;

  return (
    <section ref={ref} aria-label={label}>
      {topLabel && (
        <p className={styles.topLabel} style={{ maxWidth: width }}>
          <ArrowUpIcon size={16} weight="bold" aria-hidden />
          {topLabel}
        </p>
      )}
      <Surface
        width={width}
        height={height}
        lines={
          <>
            <defs>
              <marker
                id={arrow}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto"
              >
                <path d="M0 0L10 5L0 10z" className={styles.arrowHead} />
              </marker>
            </defs>
            <rect className={styles.frameLine} x="0.75" y="0.75" width={width - 1.5} height={height - 1.5} />
            {steps.map(({ key, from, to }) => (
              <g key={key}>
                {connect(at(from), at(to), { a: boxes(from), b: boxes(to) }).map(([a, b]) => (
                  <path
                    key={a.x}
                    className={styles.move}
                    d={`M${a.x} ${a.y}L${b.x} ${b.y}`}
                    markerEnd={`url(#${arrow})`}
                  />
                ))}
              </g>
            ))}
          </>
        }
      >
        {items.map((item) =>
          named ? (
            <WithCard key={item.id} cardId={item.cardId} onOpenCard={onOpenCard}>
              {(opens) => (
                <PointNode
                  at={at(item)}
                  name={item.label}
                  look={look}
                  opens={opens}
                  shape={SHAPES[item.kind]}
                />
              )}
            </WithCard>
          ) : (
            <span
              key={item.id}
              aria-hidden
              className={cx(styles.number, styles[SHAPES[item.kind]])}
              style={{ left: at(item).x - dot / 2, top: at(item).y - dot / 2 }}
            >
              {numberOf(item)}
            </span>
          ),
        )}
      </Surface>
      {!named && (
        <ol className={styles.key}>
          {entries.map((item) => (
            <li key={item.id}>
              <WithCard cardId={item.cardId} onOpenCard={onOpenCard}>
                {(opens) => (
                  <MaybeTap opens={opens} className={cx(styles.keyRow, opens && styles.keyLink)}>
                    <span className={cx(styles.number, styles[SHAPES[item.kind]])}>{numberOf(item)}</span>
                    <span>{item.label}</span>
                  </MaybeTap>
                )}
              </WithCard>
            </li>
          ))}
        </ol>
      )}
      {kinds.length > 1 && (
        <p className={styles.kinds}>
          {kinds.map((kind) => (
            <span key={kind}>
              <span className={cx(styles.dot, styles[SHAPES[kind]])} aria-hidden />
              {KINDS[kind]}
            </span>
          ))}
        </p>
      )}
      {steps.length > 0 && (
        <ul className={styles.moves}>
          {steps.map(({ key, from, to, label: word }) => (
            <li key={key}>
              {from.label} to {to.label}
              {word && `: ${word}`}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
