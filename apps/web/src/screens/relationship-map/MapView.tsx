import type { Card, Id } from '@epigraph/shared';
import { useMemo } from 'react';
import { Lines, Surface, useWidth } from '../../diagrams/Drawing';
import { PointNode } from '../../diagrams/Node';
import { Portrait, useThumb } from '../../ui';
import type { Relation } from '../card-detail/words';
import { layoutAround } from './map-layout';
import { ZoomPane } from './ZoomPane';

const Face = ({ card }: { card: Card }) => (
  <Portrait name={card.name} imageUrl={useThumb(card.heroImageId)} />
);

export interface RelationMapProps {
  subject: Card;
  relations: Relation[];
  /** What the window leaves for the map. It gets higher when that is needed to show everyone. */
  height: number;
  /** Where a tap on somebody leads. */
  linkTo: (cardId: Id) => string;
}

/** One person in the middle and everyone directly related to them. */
export const RelationMap = ({ subject, relations, height, linkTo }: RelationMapProps) => {
  const [ref, width] = useWidth<HTMLDivElement>();
  const drawing = useMemo(
    () =>
      layoutAround(
        subject,
        relations.map(({ other, labels }) => ({ id: other.id, name: other.name, label: labels[0] ?? '' })),
        { width, height },
      ),
    [subject, relations, width, height],
  );
  const cards = new Map([subject, ...relations.map(({ other }) => other)].map((card) => [card.id, card]));
  const left = relations.length + 1 - drawing.nodes.length;
  return (
    <div ref={ref}>
      <ZoomPane
        key={subject.id}
        label={`Map of the relationships of ${subject.name}. The same people are listed below.`}
        content={drawing}
        focus={drawing.nodes[0]?.at ?? { x: 0, y: 0 }}
        maxHeight={Math.max(height, drawing.height)}
      >
        <Surface
          width={drawing.width}
          height={drawing.height}
          lines={drawing.lines.map(({ to, segments }) => (
            <Lines key={to} segments={segments} kind="subject" />
          ))}
        >
          {drawing.nodes.map(({ id, name, at, look, detail }) => {
            const card = cards.get(id);
            return (
              <PointNode
                key={id}
                at={at}
                name={name}
                look={look}
                detail={detail}
                opens={{ to: linkTo(id) }}
                tone="accent"
                bold={id === subject.id}
                picture={card && <Face card={card} />}
              />
            );
          })}
        </Surface>
      </ZoomPane>
      {left > 0 && (
        <p className="t-small">
          The map shows {relations.length - left} of {relations.length} people. The list has everyone.
        </p>
      )}
    </div>
  );
};
