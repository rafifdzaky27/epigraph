import { CARD_KINDS, type Card, type CardKind, type Chapter, chapterLabel, type Id } from '@epigraph/shared';
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle';
import { ListChecksIcon } from '@phosphor-icons/react/dist/csr/ListChecks';
import { useParams } from 'react-router';
import { useBook, useCards, useChapters, useOps, useStory } from '../../data';
import { matchedAlias } from '../../data/search';
import { paths } from '../../routes';
import {
  Button,
  CardGrid,
  CardTile,
  EmptyState,
  ListRow,
  Page,
  QuietLine,
  RowList,
  ScreenTitle,
  SearchField,
  Section,
  Tabs,
  TextLink,
  useThumb,
} from '../../ui';
import styles from './Cards.module.css';
import { isUpdated, SORT_OPTIONS, sortCards, useCardsView } from './view';

const PLURALS: Record<CardKind, string> = {
  character: 'Characters',
  place: 'Places',
  group: 'Groups',
  creature: 'Creatures',
  object: 'Objects',
  term: 'Terms',
};

const FILTERS = [
  { value: 'all' as const, label: 'All' },
  ...CARD_KINDS.map((kind) => ({ value: kind, label: PLURALS[kind] })),
];

interface TileProps {
  card: Card;
  bookId: Id;
  updated: boolean;
  search: string;
}

const Tile = ({ card, bookId, updated, search }: TileProps) => (
  <CardTile
    name={card.name}
    imageUrl={useThumb(card.heroImageId)}
    updated={updated}
    detail={matchedAlias(card, search) ?? undefined}
    to={paths.cardDetail(bookId, card.id)}
  />
);

const UpdatedLine = ({ cards, chapters }: { cards: Card[]; chapters: Chapter[] }) => {
  const { dispatch } = useOps();
  if (cards.length === 0) return null;
  const sources = new Set(cards.map((card) => card.latestChapterId));
  const chapter = sources.size === 1 ? chapters.find((row) => sources.has(row.id)) : undefined;
  const count = `${cards.length} ${cards.length === 1 ? 'card' : 'cards'} updated`;
  return (
    <div className={styles.updated}>
      <QuietLine
        action={{
          label: 'Mark as seen',
          onClick: () => {
            // One operation takes at most 500 ids.
            for (let at = 0; at < cards.length; at += 500) {
              const targetIds = cards.slice(at, at + 500).map((card) => card.id);
              dispatch({ type: 'seen.mark', payload: { targetType: 'card', targetIds } });
            }
          },
        }}
      >
        {chapter ? `${count} in ${chapterLabel(chapter)}.` : `${count}.`}
      </QuietLine>
    </div>
  );
};

const NoResults = ({ bookId, query }: { bookId: Id; query: string }) => (
  <div className={styles.message}>
    <p className="t-reading" role="status">
      No card for "{query}" yet.
    </p>
    <Button
      variant="outline"
      fullWidth
      icon={ChatCircleIcon}
      to={paths.ask(bookId, `Who or what is "${query}"?`)}
    >
      Ask about "{query}"
    </Button>
  </div>
);

/** Cards hold only part of the story. The recaps know in which chapter something happened. */
const InTheStory = ({ bookId, query }: { bookId: Id; query: string }) => {
  const found = useStory(bookId, query);
  if (!found?.length) return null;
  return (
    <Section title="In the recaps" space={30}>
      <RowList>
        {found.map(({ chapter, text }) => (
          <ListRow
            key={chapter.id}
            title={chapterLabel(chapter)}
            detail={text}
            to={paths.chapterRecap(bookId, chapter.id)}
          />
        ))}
      </RowList>
    </Section>
  );
};

const Grid = ({ bookId }: { bookId: Id }) => {
  const [view, change] = useCardsView(bookId);
  const query = view.search.trim();
  const all = useCards(bookId);
  const found = useCards(bookId, {
    ...(view.kind !== 'all' && { kind: view.kind }),
    search: view.search,
  });
  const everywhere = useCards(bookId, { search: view.search });
  const chapters = useChapters(bookId);
  if (!all || !found || !everywhere || !chapters) return null;

  const writing = chapters.some((row) => row.recapState === 'queued' || row.recapState === 'running');
  // After many chapters at once nearly every card is new. A mark on each would say nothing.
  const marks = all.filter(isUpdated).length * 2 <= all.length;
  const failed = chapters.some((row) => row.recapState === 'failed');
  const progress = failed ? (
    <QuietLine action={{ label: 'Open Chapters', to: paths.chapters(bookId) }}>
      A recap failed, so some cards may be missing.
    </QuietLine>
  ) : writing ? (
    <QuietLine>New cards appear when the recap is ready.</QuietLine>
  ) : null;

  const elsewhere = query ? everywhere.length - found.length : 0;

  if (all.length === 0) {
    return (
      <>
        <ScreenTitle>Cards</ScreenTitle>
        <div className={styles.message}>
          <EmptyState
            title="No cards yet."
            detail="Cards appear after your first summarised chapter."
            action={
              <Button variant="outline" fullWidth icon={ListChecksIcon} to={paths.chapters(bookId)}>
                Open Chapters
              </Button>
            }
          />
          {failed ? <QuietLine>A recap failed, so some cards may be missing.</QuietLine> : progress}
        </div>
      </>
    );
  }

  return (
    <>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <ScreenTitle>Cards</ScreenTitle>
          <TextLink to={paths.relationshipMap(bookId)}>Relationship map</TextLink>
        </div>
        <div className={styles.search}>
          <SearchField
            placeholder="Search cards and recaps"
            value={view.search}
            onChange={(search) => change({ search })}
          />
        </div>
      </div>
      <div className={styles.controls}>
        <Tabs label="Filter" wrap options={FILTERS} value={view.kind} onChange={(kind) => change({ kind })} />
        {/* A search has its own order: the best match first. */}
        {found.length > 0 && !query && (
          <Tabs
            label="Sort"
            sort
            options={SORT_OPTIONS}
            value={view.sort}
            onChange={(sort) => change({ sort })}
          />
        )}
      </div>
      {progress}
      {marks && found.length > 0 && <UpdatedLine cards={all.filter(isUpdated)} chapters={chapters} />}
      {elsewhere > 0 && view.kind !== 'all' && (
        <div className={styles.updated}>
          <QuietLine action={{ label: 'Search all kinds', onClick: () => change({ kind: 'all' }) }}>
            {found.length > 0
              ? `Only ${PLURALS[view.kind]} are searched. ${elsewhere} more in other kinds.`
              : `No card for "${query}" in ${PLURALS[view.kind]}, but ${elsewhere} in other kinds.`}
          </QuietLine>
        </div>
      )}
      {found.length > 0 ? (
        <div className={styles.grid}>
          <CardGrid>
            {(query ? found : sortCards(found, view.sort)).map((card) => (
              <li key={card.id}>
                <Tile card={card} bookId={bookId} updated={marks && isUpdated(card)} search={query} />
              </li>
            ))}
          </CardGrid>
        </div>
      ) : elsewhere > 0 ? null : query ? (
        <NoResults bookId={bookId} query={query} />
      ) : (
        <div className={styles.message}>
          <p className="t-reading" role="status">
            No {view.kind === 'all' ? 'cards' : PLURALS[view.kind].toLowerCase()} yet.
          </p>
          <Button variant="outline" fullWidth onClick={() => change({ kind: 'all' })}>
            Show all cards
          </Button>
        </div>
      )}
      {query && <InTheStory bookId={bookId} query={query} />}
    </>
  );
};

export const Cards = () => {
  const { bookId = '' } = useParams();
  const book = useBook(bookId);
  return (
    <Page title="Cards" column="full">
      {book === null ? (
        <div className={styles.message}>
          <EmptyState
            title="This book is not available."
            action={
              <Button variant="outline" to={paths.library()}>
                Open Library
              </Button>
            }
          />
        </div>
      ) : (
        book && <Grid bookId={bookId} />
      )}
    </Page>
  );
};
