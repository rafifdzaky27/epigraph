import { type Card, chapterLabel, type Id, type Mystery } from '@epigraph/shared';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useCards, useChapters, useMysteries } from '../../data';
import type { MysteryFilter } from '../../data/types';
import { paths } from '../../routes';
import {
  Button,
  EmptyState,
  Folded,
  ListItem,
  ListRow,
  QuietLine,
  RowList,
  SearchField,
  Tabs,
} from '../../ui';
import styles from './mysteries.module.css';
import { ChapterRef, MysteryPicture, MysterySummary, useChapter } from './parts';
import { acceptedAnswer, hasNewClue, proposedAnswer, summaryChapterId, summaryLine } from './summary';

export type MysteryViewName = NonNullable<MysteryFilter['view']>;

const VIEWS = [
  { value: 'open', label: 'Open' },
  { value: 'solved', label: 'Solved' },
  { value: 'mine', label: 'Mine' },
] as const;

const EMPTY: Record<MysteryViewName, { title: string; detail: string }> = {
  open: {
    title: 'No open mysteries.',
    detail: 'They appear as you tick chapters, or you can write your own.',
  },
  solved: {
    title: 'Nothing is solved yet.',
    detail: 'A mystery moves here when you mark it as solved or accept a suggested answer.',
  },
  mine: {
    title: 'You have not added a mystery yet.',
    detail: 'Save one from an answer in Ask, or write your own.',
  },
};

/** A shorter list is read faster than searched. */
const SEARCH_FROM = 8;

const queryOf = (view: MysteryViewName) => (view === 'open' ? '' : `?view=${view}`);

/** The filter lives in the address, so that it survives opening a mystery and coming back. */
export const useViewParam = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const given = params.get('view');
  const view: MysteryViewName = given === 'solved' || given === 'mine' ? given : 'open';
  return {
    view,
    query: queryOf(view),
    setView: (next: MysteryViewName) => navigate({ search: queryOf(next) }, { replace: true }),
  };
};

export const addAddress = (bookId: Id, view: MysteryViewName) =>
  `${paths.mysteries(bookId)}?new=1${view === 'open' ? '' : `&view=${view}`}`;

const useSummary = (mystery: Mystery) => {
  const chapter = useChapter(summaryChapterId(mystery));
  return summaryLine(mystery, chapter ? chapterLabel(chapter) : null);
};

/** After many chapters at once nearly every mystery is new. Then a mark on each would say nothing. */
const isTelling = (mysteries: readonly Mystery[]) =>
  mysteries.filter(hasNewClue).length * 2 <= mysteries.length;

interface RowProps {
  mystery: Mystery;
  cards: readonly Card[] | undefined;
  isNew: boolean;
  to: string;
}

const Row = ({ mystery, cards, isNew, to }: RowProps) => (
  <ListRow
    title={mystery.question}
    detail={<MysterySummary mystery={mystery} line={useSummary(mystery)} />}
    picture={<MysteryPicture mystery={mystery} cards={cards} />}
    isNew={isNew}
    to={to}
  />
);

/** A suggested answer waits for a yes or a no, and that matters more than the number of clues. */
const useColumnLine = (mystery: Mystery) => {
  const line = useSummary(mystery);
  return proposedAnswer(mystery) ? 'May be solved' : line;
};

const ColumnRow = ({ mystery, isNew, to, current }: Omit<RowProps, 'cards'> & { current: boolean }) => (
  <ListItem
    title={mystery.question}
    detail={useColumnLine(mystery)}
    isNew={isNew}
    current={current}
    to={to}
  />
);

const Solved = ({ mystery, to }: { mystery: Mystery; to: string }) => {
  const accepted = acceptedAnswer(mystery);
  const answer = mystery.readerAnswer ?? accepted?.text;
  const source = mystery.readerAnswer ? undefined : accepted?.sources.at(-1);
  return (
    <div className={styles.solved}>
      <Link to={to} className={styles.question}>
        {mystery.question}
      </Link>
      {answer && <p className="t-reading">{answer}</p>}
      {source && <ChapterRef chapterId={source.chapterId} />}
    </div>
  );
};

/** A question and the answer that was suggested for it. The mystery itself asks whether it is right. */
const Review = ({ mystery, to }: { mystery: Mystery; to: string }) => (
  <ListRow title={mystery.question} detail={proposedAnswer(mystery)?.text} to={to} />
);

/** Says that more may arrive, while a chapter of the book is being worked on. */
const Working = ({ bookId }: { bookId: Id }) => {
  const chapters = useChapters(bookId);
  const busy = chapters?.some(
    (chapter) => chapter.read && (chapter.recapState === 'queued' || chapter.recapState === 'running'),
  );
  return busy ? <QuietLine>New clues arrive when your chapters are summarised.</QuietLine> : null;
};

const Empty = ({ bookId, view }: { bookId: Id; view: MysteryViewName }) => (
  <EmptyState
    {...EMPTY[view]}
    action={
      <Button variant="outline" icon={PlusIcon} to={addAddress(bookId, view)}>
        Add mystery
      </Button>
    }
  />
);

/** The whole list, for phones and the narrow layouts. */
/** Finds mysteries by a word of the question or of the last clue, or by the name of a card. */
const useSearch = (cards: readonly Card[] | undefined) => {
  const [search, setSearch] = useState('');
  const names = new Map(cards?.map((card) => [card.id, card.name]));
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const isFound = ({ question, cardIds, clues }: Mystery) => {
    const text = [question, clues.at(-1)?.text, ...cardIds.map((id) => names.get(id))]
      .join(' ')
      .toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return { search, setSearch, isFound };
};

export const MysteryList = ({ bookId }: { bookId: Id }) => {
  const { view, query, setView } = useViewParam();
  const mysteries = useMysteries(bookId, { view });
  const to = (mystery: Mystery) => `${paths.mysteryDetail(bookId, mystery.id)}${query}`;
  const cards = useCards(bookId);
  const review = view === 'open' ? (mysteries ?? []).filter(proposedAnswer) : [];
  const { search, setSearch, isFound } = useSearch(cards);
  const unsolved = (mysteries ?? []).filter((mystery) => !review.includes(mystery));
  const listed = unsolved.filter(isFound);
  const marks = isTelling(listed);
  return (
    <>
      <header className={styles.header}>
        <h1 className="t-screen">Mysteries</h1>
        <Tabs label="Filter" size="row" options={VIEWS} value={view} onChange={setView} />
      </header>
      <div className={styles.listBody}>
        <Working bookId={bookId} />
        {unsolved.length > SEARCH_FROM && (
          <SearchField placeholder="Search by word or name" value={search} onChange={setSearch} />
        )}
        {unsolved.length > 0 && listed.length === 0 && (
          <p className="t-reading" role="status">{`No mystery here for "${search.trim()}".`}</p>
        )}
        {review.length > 0 && !search.trim() && (
          <Folded id={`${bookId}:may-be-solved`} label={`${review.length} may be solved`}>
            <RowList>
              {review.map((mystery) => (
                <Review key={mystery.id} mystery={mystery} to={to(mystery)} />
              ))}
            </RowList>
          </Folded>
        )}
        {mysteries?.length === 0 && <Empty bookId={bookId} view={view} />}
        {mysteries && mysteries.length > 0 && (
          <>
            <RowList gap={view === 'solved' ? 20 : 13}>
              {listed.map((mystery) =>
                view === 'solved' ? (
                  <Solved key={mystery.id} mystery={mystery} to={to(mystery)} />
                ) : (
                  <Row
                    key={mystery.id}
                    mystery={mystery}
                    cards={cards}
                    isNew={marks && hasNewClue(mystery)}
                    to={to(mystery)}
                  />
                ),
              )}
            </RowList>
            <div>
              <Button variant="outline" icon={PlusIcon} to={addAddress(bookId, view)}>
                Add mystery
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
};

/** The list column beside an open mystery. */
export const MysteryColumn = ({ bookId, currentId }: { bookId: Id; currentId?: Id | undefined }) => {
  const { view, query } = useViewParam();
  const navigate = useNavigate();
  const lists = {
    open: useMysteries(bookId, { view: 'open' }),
    solved: useMysteries(bookId, { view: 'solved' }),
    mine: useMysteries(bookId, { view: 'mine' }),
  };
  const { search, setSearch, isFound } = useSearch(useCards(bookId));
  const all = lists[view] ?? [];
  const listed = all.filter(isFound);
  const marks = isTelling(all);
  // The open mystery always belongs to the filter. Without any, the page says that it is empty.
  const setView = (next: MysteryViewName) => {
    const list = lists[next] ?? [];
    const shown = list.find((mystery) => mystery.id === currentId) ?? list[0];
    const address = shown ? paths.mysteryDetail(bookId, shown.id) : paths.mysteries(bookId);
    navigate(`${address}${queryOf(next)}`, { replace: true });
  };
  return (
    <>
      <div className={styles.columnHead}>
        <h2 className="t-heading">Mysteries</h2>
        <Tabs label="Filter" options={VIEWS} value={view} onChange={setView} />
        <div>
          <Button variant="outline" icon={PlusIcon} to={addAddress(bookId, view)}>
            Add mystery
          </Button>
        </div>
        {all.length > SEARCH_FROM && <SearchField placeholder="Search" value={search} onChange={setSearch} />}
        {all.length > 0 && listed.length === 0 && (
          <p className="t-body" role="status">{`No mystery here for "${search.trim()}".`}</p>
        )}
      </div>
      {listed.map((mystery) => (
        <ColumnRow
          key={mystery.id}
          mystery={mystery}
          isNew={marks && hasNewClue(mystery)}
          current={mystery.id === currentId}
          to={`${paths.mysteryDetail(bookId, mystery.id)}${query}`}
        />
      ))}
    </>
  );
};

export const EmptyDetail = ({ bookId }: { bookId: Id }) => {
  const { view } = useViewParam();
  return (
    <div className={styles.listBody}>
      <Working bookId={bookId} />
      <Empty bookId={bookId} view={view} />
    </div>
  );
};
