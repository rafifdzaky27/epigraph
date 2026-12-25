import type { Card, Id, Relationship } from '@epigraph/shared';
import { UsersIcon } from '@phosphor-icons/react/dist/csr/Users';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useCard, useRelationships } from '../../data';
import { FamilyTree } from '../../diagrams/FamilyTree';
import { paths } from '../../routes';
import {
  Button,
  ConnectionBanner,
  EmptyState,
  initialOf,
  ListItem,
  ListRow,
  Page,
  RowList,
  RowPortrait,
  ScreenTitle,
  StatusMessage,
  Tabs,
  useIsWide,
  useLayout,
  useThumb,
} from '../../ui';
import { AroundMap, WholeMap } from './MapView';
import { FILTERS, familyOf, inFilter, mostConnected, relationsOf } from './relations';
import styles from './relationship-map.module.css';

type View = 'map' | 'tree';

const VIEWS: { value: View; label: string }[] = [
  { value: 'map', label: 'Relationships' },
  { value: 'tree', label: 'Family tree' },
];

/** The map takes what the window leaves below the title, but never less than is needed to read it. */
const useMapHeight = () => {
  const [height, setHeight] = useState(window.innerHeight);
  useEffect(() => {
    const update = () => setHeight(window.innerHeight);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return Math.max(320, Math.min(720, height - 314));
};

const Family = ({
  bookId,
  subject,
  cards,
  rows,
  onOpenCard,
}: {
  bookId: Id;
  subject: Card;
  cards: ReadonlyMap<Id, Card>;
  rows: Relationship[];
  onOpenCard: (cardId: Id) => void;
}) => {
  const family = useMemo(() => familyOf(subject.id, cards, rows), [subject, cards, rows]);
  return (
    <>
      {family.links.length > 0 ? (
        <>
          <FamilyTree
            key={subject.id}
            people={family.people}
            links={family.links}
            label={`Family tree of ${subject.name}`}
            subjectId={subject.id}
            onOpenCard={onOpenCard}
          />
          <h2 className="visually-hidden">Family of {subject.name}</h2>
          <Relations bookId={bookId} subject={subject} cards={cards} rows={rows.filter(inFilter('family'))} />
        </>
      ) : (
        <StatusMessage icon={UsersIcon}>
          No parents, siblings or partners of {subject.name} are known yet.
        </StatusMessage>
      )}
      {family.rest.length > 0 && <p className="t-reading">{family.rest.join(' ')}</p>}
    </>
  );
};

const Relations = ({
  bookId,
  subject,
  cards,
  rows,
}: {
  bookId: Id;
  subject: Card;
  cards: ReadonlyMap<Id, Card>;
  rows: Relationship[];
}) => (
  <RowList gap={12}>
    {relationsOf(subject, cards, rows).map(({ other, labels }) => (
      <ListRow
        key={other.id}
        title={other.name}
        detail={labels.join(', ')}
        picture={<RowPortrait name={other.name} imageId={other.heroImageId} />}
        to={paths.cardDetail(bookId, other.id)}
      />
    ))}
  </RowList>
);

const Person = ({
  bookId,
  subject,
  cards,
  rows,
}: {
  bookId: Id;
  subject: Card;
  cards: ReadonlyMap<Id, Card>;
  rows: Relationship[];
}) => {
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const phone = useLayout() === 'phone';
  const height = useMapHeight();
  const view: View = search.get('view') === 'tree' ? 'tree' : 'map';

  const choose = (name: 'view' | 'show', value: string, standard: string) =>
    setSearch(
      (before) => {
        const next = new URLSearchParams(before);
        if (value === standard) next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: true },
    );

  // Only filters that find somebody are offered.
  const own = useMemo(
    () => rows.filter(({ fromCardId, toCardId }) => fromCardId === subject.id || toCardId === subject.id),
    [rows, subject],
  );
  const filters = FILTERS.filter(({ value }) => own.some(inFilter(value)));
  const filter = filters.find(({ value }) => value === search.get('show'))?.value ?? 'all';
  const shown = useMemo(() => rows.filter(inFilter(filter)), [rows, filter]);
  const relations = useMemo(() => relationsOf(subject, cards, shown), [subject, cards, shown]);

  return (
    <>
      <ScreenTitle
        detail={
          view === 'tree'
            ? 'The whole family'
            : phone
              ? 'Direct relationships only'
              : 'Direct and wider relationships'
        }
      >
        {subject.name}
      </ScreenTitle>
      <Tabs
        label="View"
        size="row"
        options={VIEWS}
        value={view}
        onChange={(value) => choose('view', value, 'map')}
      />
      {view === 'tree' ? (
        <Family
          bookId={bookId}
          subject={subject}
          cards={cards}
          rows={rows}
          onOpenCard={(cardId) => navigate(paths.cardDetail(bookId, cardId))}
        />
      ) : relations.length === 0 ? (
        <StatusMessage
          icon={UsersIcon}
          secondary={{ label: 'Open card', to: paths.cardDetail(bookId, subject.id) }}
        >
          No relationships of {subject.name} are known yet.
        </StatusMessage>
      ) : (
        <>
          {/* "All" and one more would show the same. */}
          {filters.length > 2 && (
            <Tabs
              label="Filter"
              options={filters}
              value={filter}
              onChange={(value) => choose('show', value, 'all')}
              wrap
            />
          )}
          {phone ? (
            <AroundMap bookId={bookId} subject={subject} relations={relations} />
          ) : (
            <WholeMap
              bookId={bookId}
              subject={subject}
              relations={relations}
              cards={cards}
              rows={shown}
              height={height}
            />
          )}
          <h2 className="visually-hidden">Relationships of {subject.name}</h2>
          <Relations bookId={bookId} subject={subject} cards={cards} rows={shown} />
        </>
      )}
    </>
  );
};

const PersonItem = ({ card, current, to }: { card: Card; current: boolean; to: string }) => (
  <ListItem
    title={card.name}
    letter={initialOf(card.name)}
    imageUrl={useThumb(card.heroImageId)}
    current={current}
    to={to}
  />
);

export const RelationshipMap = () => {
  const { bookId = '' } = useParams();
  const [search] = useSearchParams();
  const wide = useIsWide();
  const cardId = search.get('card');
  const data = useRelationships(bookId);
  const asked = useCard(cardId ?? '');
  const cards = useMemo(() => new Map(data?.cards.map((card) => [card.id, card])), [data]);
  const start = useMemo(() => data && mostConnected(data.cards, data.relationships), [data]);

  const ready = data !== undefined && (cardId === null || asked !== undefined);
  const subject = cardId === null ? start : asked?.card;

  const linkTo = (id: Id) => {
    const next = new URLSearchParams(search);
    next.set('card', id);
    return `${paths.relationshipMap(bookId)}?${next}`;
  };

  const content = () => {
    if (!ready) return null;
    if (subject) {
      return <Person bookId={bookId} subject={subject} cards={cards} rows={data.relationships} />;
    }
    if (cardId !== null) {
      return (
        <EmptyState
          title="This card cannot be shown"
          detail="It is not in the chapters you have ticked."
          action={
            <Button variant="outline" to={paths.cards(bookId)}>
              Open cards
            </Button>
          }
        />
      );
    }
    return (
      <EmptyState
        title="No relationships yet"
        detail="They appear here when the chapters you have ticked tell how people are related."
        action={
          <Button variant="outline" to={paths.chapters(bookId)}>
            Open chapters
          </Button>
        }
      />
    );
  };

  const list = data && data.cards.length > 0 && (
    <>
      <h2 className={`t-heading ${styles.listTitle}`}>People and groups</h2>
      {data.cards.map((card) => (
        <PersonItem key={card.id} card={card} current={card.id === subject?.id} to={linkTo(card.id)} />
      ))}
    </>
  );

  return (
    <Page
      title={subject ? `Relationships of ${subject.name}` : 'Relationship map'}
      back={{ label: 'Cards', to: paths.cards(bookId) }}
      column="full"
      // Shown below, where it lines up with the rest.
      banner="none"
      {...(wide && list && { list, listLabel: 'People and groups' })}
    >
      <div className={styles.content}>
        <ConnectionBanner withAi={ready && !subject} />
        {content()}
      </div>
    </Page>
  );
};
