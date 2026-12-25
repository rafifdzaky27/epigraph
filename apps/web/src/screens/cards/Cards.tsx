import { CARD_KINDS, type Card, type CardKind, type Chapter, chapterLabel, type Id } from '@epigraph/shared';
import { ListChecksIcon } from '@phosphor-icons/react/dist/csr/ListChecks';
import { QuestionIcon } from '@phosphor-icons/react/dist/csr/Question';
import { useParams } from 'react-router';
import { useBook, useCards, useChapters, useMysteries, useOps } from '../../data';
import { paths } from '../../routes';
import {
  Button,
  CardGrid,
  CardTile,
  EmptyState,
  Page,
  QuietLine,
  ScreenTitle,
  SearchField,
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

const Tile = ({ card, bookId, updated }: { card: Card; bookId: Id; updated: boolean }) => (
  <CardTile
    name={card.name}
    imageUrl={useThumb(card.heroImageId)}
    updated={updated}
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

const NoResults = ({ bookId, query, onClear }: { bookId: Id; query: string; onClear(): void }) => {
  const open = useMysteries(bookId, { view: 'open' });
  const mystery = open?.find((row) => row.question.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className={styles.message}>
      <p className="t-reading" role="status">
        No card for "{query}" yet.
      </p>
      {mystery && (
        <>
          <p className="t-body">It is still an open mystery.</p>
          <Button
            variant="outline"
            fullWidth
            icon={QuestionIcon}
            to={paths.mysteryDetail(bookId, mystery.id)}
          >
            Open {mystery.question}
          </Button>
        </>
      )}
      <Button variant="outline" fullWidth onClick={onClear}>
        Clear search
      </Button>
    </div>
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
  const chapters = useChapters(bookId);
  if (!all || !found || !chapters) return null;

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
          {progress}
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
            placeholder="Search cards"
            value={view.search}
            onChange={(search) => change({ search })}
          />
        </div>
      </div>
      <div className={styles.controls}>
        <Tabs label="Filter" options={FILTERS} value={view.kind} onChange={(kind) => change({ kind })} />
        {found.length > 0 && (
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
      {found.length > 0 ? (
        <div className={styles.grid}>
          <CardGrid>
            {sortCards(found, view.sort).map((card) => (
              <li key={card.id}>
                <Tile card={card} bookId={bookId} updated={marks && isUpdated(card)} />
              </li>
            ))}
          </CardGrid>
        </div>
      ) : query ? (
        <NoResults bookId={bookId} query={query} onClear={() => change({ search: '' })} />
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
