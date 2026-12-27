import { type BookStory, completeMarks, type Id } from '@epigraph/shared';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { useMemo } from 'react';
import { useParams } from 'react-router';
import { type EarlierStory, useBook, useCards, useStatus, useStorySoFar } from '../../data';
import { paths } from '../../routes';
import {
  Button,
  CardRow,
  EmptyState,
  Folded,
  Page,
  QuietLine,
  RecapPart,
  RichTextView,
  RowList,
  RowPortrait,
  ScreenTitle,
  Section,
} from '../../ui';
import { useWorkWaits } from '../chapter-recap/shared';
import styles from './story-so-far.module.css';

const nameOf = ({ book }: EarlierStory): string => `Book ${book.seriesNumber}: ${book.title}`;

const Parts = ({ bookId, parts }: { bookId: Id; parts: BookStory['parts'] }) => {
  const cards = useCards(bookId);
  const texts = useMemo(() => {
    const seen = new Set<string>();
    return parts.map(({ title, text }) => ({
      title,
      value: completeMarks({ text, marks: [] }, cards ?? [], seen),
    }));
  }, [parts, cards]);
  return texts.map(({ title, value }) => (
    <RecapPart key={value.text} title={title}>
      <p>
        <RichTextView value={value} bookId={bookId} />
      </p>
    </RecapPart>
  ));
};

/** Says what the page is while it is not the whole story yet. */
const Progress = ({ item: { book, story } }: { item: EarlierStory }) => {
  const waits = useWorkWaits();
  const jobs = useStatus()?.jobs ?? [];
  const isComing = jobs.some(
    ({ kind, targetId, state }) => kind === 'recap' && targetId === book.id && state !== 'failed',
  );
  if (story.writtenBy === 'ai' || !isComing) return null;
  return (
    <QuietLine icon={HourglassMediumIcon}>
      {`These are the last chapters. The whole story is ${waits !== null ? 'waiting to be' : 'being'} written.${waits ?? ''}`}
    </QuietLine>
  );
};

const Latest = ({ bookId, item }: { bookId: Id; item: EarlierStory }) => {
  const { book, story } = item;
  const cards = useCards(bookId);
  const people = story.people.flatMap(({ cardId, text }) => {
    const card = cards?.find(({ id }) => id === cardId);
    return card ? [{ card, text }] : [];
  });
  const isFinished = book.chaptersRead >= book.chaptersTotal;
  return (
    <>
      <Section title={nameOf(item)} gap={15}>
        {!isFinished && <p className="t-small">{`You have read it up to ${story.upTo}.`}</p>}
        <Progress item={item} />
        <Parts bookId={bookId} parts={story.parts} />
      </Section>
      {people.length > 0 && (
        <Section
          title={isFinished ? 'Where everyone is at the end' : 'Where everyone is'}
          gap={14}
          space={30}
        >
          <RowList gap={14}>
            {people.map(({ card, text }) => (
              <CardRow
                key={card.id}
                name={card.name}
                sentence={text}
                picture={<RowPortrait name={card.name} imageId={card.heroImageId} />}
                to={paths.cardDetail(bookId, card.id)}
              />
            ))}
          </RowList>
        </Section>
      )}
    </>
  );
};

/** What happened in the earlier books of the series. The one just before this book is open. */
export const StorySoFar = () => {
  const { bookId = '' } = useParams();
  const book = useBook(bookId);
  const stories = useStorySoFar(bookId);
  const latest = stories?.at(-1);
  return (
    <Page title="The story so far" back={{ label: 'Home', to: paths.bookHome(bookId) }} banner="connection">
      <ScreenTitle>The story so far</ScreenTitle>
      {book && <p className={styles.before}>{`What happened before ${book.title}`}</p>}
      {stories && stories.length > 1 && (
        <div className={styles.earlier}>
          {stories.slice(0, -1).map((item) => (
            <Folded key={item.book.id} id={`${item.book.id}:story`} label={nameOf(item)}>
              <Parts bookId={bookId} parts={item.story.parts} />
            </Folded>
          ))}
        </div>
      )}
      {latest && <Latest key={latest.book.id} bookId={bookId} item={latest} />}
      {stories && !latest && (
        <div className={styles.missing}>
          <EmptyState
            title="There is nothing to tell yet."
            detail="This page tells the earlier books of a series. It needs a recap of at least one chapter that you have read there."
            action={
              <Button variant="outline" to={paths.bookHome(bookId)}>
                Open book
              </Button>
            }
          />
        </div>
      )}
    </Page>
  );
};
