import type { PlacesDiagram } from '@epigraph/shared';
import { ArrowUpIcon } from '@phosphor-icons/react/dist/csr/ArrowUp';
import { useMemo } from 'react';
import { Lines, ScrollBox, Surface, useWidth } from './Drawing';
import styles from './diagrams.module.css';
import { along, centred, connect, type Point, textWidth } from './geometry';
import { LineLabel, type OpenCard, PointNode, type PointStyle, pointBoxes, WithCard } from './Node';
import { layoutPlaces } from './places-layout';

const LOOK: PointStyle = { dot: 14, size: 15.5, maxWidth: 108, side: 'below' };
const ROW = 104;
/** Columns down to this width still hold a name. Below it the sketch scrolls, with roomier columns. */
const NARROWEST = 96;
const ROOMY = 128;

export const PlaceSketch = ({
  places,
  links,
  label,
  onOpenCard,
}: Pick<PlacesDiagram, 'places' | 'links'> & { label: string; onOpenCard: OpenCard }) => {
  const [ref, available] = useWidth<HTMLDivElement>();
  const { cols, rows, cells, compass, words } = useMemo(
    () => layoutPlaces({ places, links }),
    [places, links],
  );
  const share = Math.min(175, available / cols);
  const col = cols > 1 && share < NARROWEST ? ROOMY : share;
  const look = { ...LOOK, maxWidth: Math.min(LOOK.maxWidth, col - 8) };
  const names = new Map(places.map((place) => [place.id, place.label]));
  const at = (id: string): Point => {
    const cell = cells.get(id) ?? { x: 0, y: 0 };
    return { x: (cell.x + 0.5) * col, y: 22 + cell.y * ROW };
  };
  const drawn = links.map(({ from, to, distance }, index) => {
    const a = at(from);
    const b = at(to);
    const text = [distance, words[index]].filter(Boolean).join(', ');
    // The middle of what is left between the lower edge of one name and the point below it.
    const [upper, lower] = a.y <= b.y ? [a, b] : [b, a];
    const middle = along(upper, lower, upper.y === lower.y ? 0.5 : 0.62);
    const box = text ? centred(middle, Math.min(textWidth(text, 14) + 8, col * 1.4), 20) : undefined;
    const segments = connect(a, b, {
      a: pointBoxes(a, names.get(from) ?? '', look),
      b: pointBoxes(b, names.get(to) ?? '', look),
      gaps: box ? [box] : [],
    });
    return { key: `${from}|${to}|${index}`, text, box, segments };
  });
  const size = { width: col * cols, height: (rows - 1) * ROW + 94 };
  return (
    <div ref={ref}>
      {compass && (
        <p className={styles.compass}>
          <ArrowUpIcon size={16} weight="bold" aria-hidden />
          North
        </p>
      )}
      <ScrollBox label={label} content={size}>
        <Surface
          {...size}
          lines={<Lines segments={drawn.flatMap(({ segments }) => segments)} kind="place" />}
        >
          {drawn.map(
            ({ key, text, box }) =>
              box && (
                <LineLabel key={key} box={box}>
                  {text}
                </LineLabel>
              ),
          )}
          {places.map((place) => (
            <WithCard key={place.id} cardId={place.cardId} onOpenCard={onOpenCard}>
              {(opens) => <PointNode at={at(place.id)} name={place.label} look={look} opens={opens} />}
            </WithCard>
          ))}
        </Surface>
      </ScrollBox>
    </div>
  );
};
