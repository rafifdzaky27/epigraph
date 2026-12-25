import type { Card, Id, Relationship } from '@epigraph/shared';
import { useMemo } from 'react';
import { useCards } from '../../data';
import { Lines, Surface, useWidth } from '../../diagrams/Drawing';
import { LineLabel, PointNode } from '../../diagrams/Node';
import { paths } from '../../routes';
import { Portrait, useThumb } from '../../ui';
import { capital } from '../card-detail/words';
import { layoutAround, layoutWhole, MAX_AROUND, type MapDrawing } from './map-layout';
import { neighbourhood, type Relation } from './relations';
import { ZoomPane } from './ZoomPane';

interface MapProps {
  bookId: Id;
  subject: Card;
  relations: Relation[];
}

const Face = ({ name, imageId }: { name: string; imageId: Id | null }) => (
  <Portrait name={name} imageUrl={useThumb(imageId)} />
);

const Drawn = ({
  drawing,
  height,
  bookId,
  subject,
  relations,
}: MapProps & { drawing: MapDrawing; height: number }) => {
  const cards = new Map([subject, ...(useCards(bookId) ?? [])].map((card) => [card.id, card]));
  const direct = new Set(relations.map(({ other }) => other.id));
  const focus = drawing.nodes.find(({ id }) => id === subject.id)?.at ?? { x: 0, y: 0 };
  return (
    <ZoomPane
      key={subject.id}
      label={`Map of the relationships of ${subject.name}. The same people are listed below.`}
      content={drawing}
      focus={focus}
      maxHeight={height}
    >
      <Surface
        width={drawing.width}
        height={drawing.height}
        lines={drawing.lines.map((line) => (
          <Lines
            key={`${line.from}|${line.to}`}
            segments={line.segments}
            kind={line.subject ? 'subject' : 'quiet'}
          />
        ))}
      >
        {drawing.lines.map(
          ({ from, to, label, subject: own }) =>
            label && (
              <LineLabel key={`${from}|${to}`} box={label.box} soft={!own}>
                {label.text}
              </LineLabel>
            ),
        )}
        {drawing.nodes.map(({ id, name, at, look, detail }) => (
          <PointNode
            key={id}
            at={at}
            name={name}
            look={look}
            detail={detail}
            opens={{ to: paths.cardDetail(bookId, id) }}
            tone={id === subject.id || direct.has(id) ? 'accent' : 'soft'}
            bold={id === subject.id}
            picture={<Face name={name} imageId={cards.get(id)?.heroImageId ?? null} />}
          />
        ))}
      </Surface>
    </ZoomPane>
  );
};

/** For phones: one person and the direct relationships. */
export const AroundMap = (props: MapProps) => {
  const { subject, relations } = props;
  const [ref, width] = useWidth<HTMLDivElement>();
  const drawing = useMemo(
    () =>
      layoutAround(
        subject,
        relations.map(({ other, labels }) => ({ id: other.id, name: other.name, label: labels[0] ?? '' })),
        Math.min(width, 420),
      ),
    [subject, relations, width],
  );
  return (
    <div ref={ref}>
      <Drawn {...props} drawing={drawing} height={drawing.height} />
      {relations.length > MAX_AROUND && (
        <p className="t-small">
          The map shows {MAX_AROUND} of {relations.length} people. The list has everyone.
        </p>
      )}
    </div>
  );
};

export interface WholeMapProps extends MapProps {
  cards: ReadonlyMap<Id, Card>;
  rows: Relationship[];
  height: number;
}

/** For larger windows: also the people behind the direct relationships. */
export const WholeMap = ({ cards, rows, height, ...props }: WholeMapProps) => {
  const { subject, relations } = props;
  const { drawing, steps } = useMemo(() => {
    const { ids, steps } = neighbourhood(subject.id, rows);
    const people = ids.flatMap((id) => cards.get(id) ?? []);
    const own = new Map(relations.map(({ other, labels }) => [other.id, labels[0] ?? '']));
    const pairs = new Map<string, { from: Id; to: Id; label: string }>();
    for (const { fromCardId: from, toCardId: to, label } of rows) {
      const key = [from, to].sort().join('|');
      if (pairs.has(key)) continue;
      const other = from === subject.id ? to : to === subject.id ? from : null;
      pairs.set(key, { from, to, label: (other && own.get(other)) || capital(label) });
    }
    return { drawing: layoutWhole(subject.id, people, [...pairs.values()]), steps };
  }, [subject, relations, cards, rows]);
  return (
    <div>
      <Drawn {...props} drawing={drawing} height={height} />
      {steps !== null && (
        <p className="t-small">
          {steps === 1
            ? 'The map shows direct relationships only. Open someone else to see theirs.'
            : `The map shows people up to ${steps} steps away. Open someone else to see theirs.`}
        </p>
      )}
    </div>
  );
};
