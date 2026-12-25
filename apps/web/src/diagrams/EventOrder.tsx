import type { TimelineDiagram } from '@epigraph/shared';
import { useCard } from '../data';
import styles from './diagrams.module.css';
import type { OpenCard } from './Node';

const CardLink = ({ cardId, onOpen }: { cardId: string; onOpen: (cardId: string) => void }) => {
  const view = useCard(cardId);
  if (!view) return null;
  return (
    <button type="button" className={styles.eventCard} onClick={() => onOpen(cardId)}>
      {view.card.name}
    </button>
  );
};

export const EventOrder = ({
  events,
  label,
  onOpenCard,
}: Pick<TimelineDiagram, 'events'> & { label: string; onOpenCard: OpenCard }) => (
  <ol className={styles.events} aria-label={label}>
    {events.map((event) => (
      <li key={event.id}>
        <p className={styles.eventLabel}>{event.label}</p>
        {event.when && <p className="t-small">{event.when}</p>}
        {onOpenCard && event.cardIds.length > 0 && (
          <div className={styles.eventCards}>
            {event.cardIds.map((cardId) => (
              <CardLink key={cardId} cardId={cardId} onOpen={onOpenCard} />
            ))}
          </div>
        )}
      </li>
    ))}
  </ol>
);
