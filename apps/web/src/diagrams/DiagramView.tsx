import styles from './diagrams.module.css';
import { EventOrder } from './EventOrder';
import { FamilyTree } from './FamilyTree';
import { diagramFacts } from './facts';
import type { DiagramViewProps } from './index';
import { PlaceSketch } from './PlaceSketch';
import { PositionGrid } from './PositionGrid';

const Drawing = ({ diagram, caption, onOpenCard }: DiagramViewProps) => {
  switch (diagram.type) {
    case 'family_tree':
      return (
        <FamilyTree people={diagram.people} links={diagram.links} label={caption} onOpenCard={onOpenCard} />
      );
    case 'positions':
      return <PositionGrid {...diagram} label={caption} onOpenCard={onOpenCard} />;
    case 'timeline':
      return <EventOrder events={diagram.events} label={caption} onOpenCard={onOpenCard} />;
    case 'places':
      return (
        <PlaceSketch places={diagram.places} links={diagram.links} label={caption} onOpenCard={onOpenCard} />
      );
  }
};

/** Draws any diagram of the contract. */
export const DiagramView = (props: DiagramViewProps) => {
  const { diagram, caption } = props;
  const facts = diagramFacts(diagram);
  return (
    <figure className={styles.figure}>
      <Drawing {...props} />
      {facts.length > 0 && (
        <ul className="visually-hidden">
          {facts.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      )}
      <figcaption className={styles.caption}>{caption}</figcaption>
      {diagram.unknown.length > 0 && (
        <p className="t-small">Not stated so far: {diagram.unknown.join('; ')}</p>
      )}
    </figure>
  );
};
