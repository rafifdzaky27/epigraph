import type { Card, Id } from '@epigraph/shared';
import { useCards } from '../../data';
import { matchedAlias } from '../../data/search';
import { paths } from '../../routes';
import { initialOf, ListItem, Tabs, useThumb } from '../../ui';
import styles from './Cards.module.css';
import { isUpdated, SORT_OPTIONS, sortCards, useCardsView } from './view';

interface RowProps {
  card: Card;
  bookId: Id;
  current: boolean;
  updated: boolean;
  search: string;
}

const Row = ({ card, bookId, current, updated, search }: RowProps) => (
  <ListItem
    title={card.name}
    letter={initialOf(card.name)}
    imageUrl={useThumb(card.heroImageId)}
    detail={matchedAlias(card, search) ?? (updated ? 'Updated' : undefined)}
    current={current}
    to={paths.cardDetail(bookId, card.id)}
  />
);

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
  const isFound = found.some((card) => card.id === currentId);
  const search = isFound ? view.search.trim() : '';
  const cards = search ? found : sortCards(isFound ? found : all, view.sort);
  // Right after a jump nearly every card is new, and a mark on all of them says nothing.
  const marks = all.filter(isUpdated).length * 2 <= all.length;
  return (
    <>
      <div className={styles.listHead}>
        <h2 className="t-heading">Cards</h2>
        {!search && (
          <Tabs
            label="Sort"
            sort
            options={SORT_OPTIONS}
            value={view.sort}
            onChange={(sort) => change({ sort })}
          />
        )}
      </div>
      <ul>
        {cards.map((card) => (
          <li key={card.id}>
            <Row
              card={card}
              bookId={bookId}
              current={card.id === currentId}
              updated={marks && isUpdated(card)}
              search={search}
            />
          </li>
        ))}
      </ul>
    </>
  );
};
