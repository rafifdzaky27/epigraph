import type { Card, Id } from '@epigraph/shared';
import { imageSource, useCards, useImage } from '../../data';
import { paths } from '../../routes';
import { ListItem, Tabs } from '../../ui';
import styles from './Cards.module.css';
import { isUpdated, SORT_OPTIONS, sortCards, useCardsView } from './view';

const Row = ({ card, bookId, current }: { card: Card; bookId: Id; current: boolean }) => {
  const image = useImage(card.heroImageId);
  return (
    <ListItem
      title={card.name}
      imageUrl={image ? imageSource(image, 'thumb') : undefined}
      detail={isUpdated(card) ? 'Updated' : undefined}
      current={current}
      to={paths.cardDetail(bookId, card.id)}
    />
  );
};

/** The list beside an open card. It keeps the filter of the grid. */
export const CardList = ({ bookId, currentId }: { bookId: Id; currentId: Id }) => {
  const [view, change] = useCardsView(bookId);
  const all = useCards(bookId);
  const found = useCards(bookId, {
    ...(view.kind !== 'all' && { kind: view.kind }),
    search: view.search,
  });
  if (!all || !found) return null;
  // A card reached through a relationship may be outside the filter. Then the list shows every card.
  const cards = sortCards(found.some((card) => card.id === currentId) ? found : all, view.sort);
  return (
    <>
      <div className={styles.listHead}>
        <h2 className="t-heading">Cards</h2>
        <Tabs
          label="Sort"
          sort
          options={SORT_OPTIONS}
          value={view.sort}
          onChange={(sort) => change({ sort })}
        />
      </div>
      <ul>
        {cards.map((card) => (
          <li key={card.id}>
            <Row card={card} bookId={bookId} current={card.id === currentId} />
          </li>
        ))}
      </ul>
    </>
  );
};
