import {
  type Card,
  type Chapter,
  chapterLabel,
  completeMarks,
  furthestRead,
  type Id,
  nextToRead,
  readChapters,
} from '@epigraph/shared';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { useMemo } from 'react';
import {
  type EarlierStory,
  imageSource,
  type PreviouslyItem,
  useBookImages,
  useCards,
  useImage,
  useLeftBehind,
  useMysteries,
  usePreviously,
  useRecap,
  useStorySoFar,
  useUpdatedCards,
} from '../../data';
import { paths } from '../../routes';
import {
  CardGrid,
  CardRow,
  CardTile,
  ChapterSource,
  FadingPicture,
  PictureNameButton,
  RichTextView,
  RowList,
  RowPortrait,
  Section,
  StatusMessage,
  TextLink,
  useNamedTexts,
  useThumb,
} from '../../ui';
import { FailedRecap } from '../chapter-recap/RecapStatus';
import { MysteryRows, useWorkWaits } from '../chapter-recap/shared';
import { proposedAnswer } from '../mysteries/summary';
import styles from './book-home.module.css';
import { chapterInSentence } from './position';

interface SectionProps {
  bookId: Id;
  chapters: readonly Chapter[];
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const RecapProgress = ({ bookId, chapters }: SectionProps) => {
  const waits = useWorkWaits();
  const read = readChapters(chapters);
  const open = read.filter(({ recapState }) => recapState === 'queued' || recapState === 'running');
  const [first] = open;
  if (first) {
    const subject = open.length === 1 ? capital(chapterInSentence(first)) : `${open.length} chapters`;
    const verb = open.length === 1 ? 'is' : 'are';
    return (
      <StatusMessage icon={waits !== null ? ClockIcon : HourglassMediumIcon}>
        {`${subject} ${verb} ${waits !== null ? 'waiting to be' : 'being'} summarised.${waits ?? ''}`}
      </StatusMessage>
    );
  }
  const last = read.at(-1);
  const failed = read.filter(({ recapState }) => recapState === 'failed');
  const [broken] = failed;
  if (broken) {
    const subject = failed.length === 1 ? capital(chapterInSentence(broken)) : `${failed.length} chapters`;
    return (
      <FailedRecap jobIds={failed.flatMap(({ recapJobId }) => recapJobId ?? [])}>
        {`${subject} could not be summarised.`}
      </FailedRecap>
    );
  }
  if (last?.recapState === 'held') {
    return (
      <StatusMessage
        icon={EyeSlashIcon}
        secondary={{ label: 'Review', to: paths.chapterRecap(bookId, last.id) }}
      >
        {`The ${chapterLabel(last)} recap may contain a spoiler, so it is hidden.`}
      </StatusMessage>
    );
  }
  return null;
};

/** The first mention of each card opens it. */
const useMarkedSummaries = (bookId: Id, items: readonly PreviouslyItem[]) => {
  const cards = useCards(bookId);
  return useMemo(() => {
    const seen = new Set<string>();
    return items.map(({ chapter, summary }) => ({
      chapter,
      value: completeMarks({ text: summary, marks: [] }, cards ?? [], seen),
    }));
  }, [cards, items]);
};

const NONE: PreviouslyItem[] = [];

const Previously = ({ bookId, chapters, hasEarlier }: SectionProps & { hasEarlier: boolean }) => {
  const items = usePreviously(bookId) ?? NONE;
  const paragraphs = useMarkedSummaries(bookId, items);
  const latest = items.at(-1)?.chapter;
  const hasNews = chapters.some(({ read, recapState }) => read && !['none', 'ready'].includes(recapState));
  if (!latest && !hasNews) return null;
  return (
    <Section title={nextToRead(chapters) ? 'Previously on' : 'The last chapters'}>
      <RecapProgress bookId={bookId} chapters={chapters} />
      {paragraphs.map(({ chapter, value }) => (
        <div key={chapter.id} className={styles.chapter}>
          <ChapterSource to={paths.chapterRecap(bookId, chapter.id)} label={chapterLabel(chapter)} />
          <p className="t-recap">
            <RichTextView value={value} bookId={bookId} />
          </p>
        </div>
      ))}
      {latest && (
        <TextLink
          to={paths.chapterRecap(bookId, latest.id)}
        >{`Read the ${chapterLabel(latest)} recap`}</TextLink>
      )}
      {hasEarlier && <TextLink to={paths.storySoFar(bookId)}>What happened before this book</TextLink>}
    </Section>
  );
};

/** The end of the last book, for the first chapters of the next one. */
const StorySoFar = ({ bookId, latest: { book, story } }: { bookId: Id; latest: EarlierStory }) => {
  const last = story.parts.at(-1)?.text;
  const texts = useNamedTexts(
    bookId,
    useMemo(() => (last ? [{ text: last, marks: [] }] : []), [last]),
  );
  return (
    <Section title="The story so far">
      <div className={styles.end}>
        <p className="t-small">
          {book.chaptersRead < book.chaptersTotal
            ? `${book.title}, up to ${story.upTo}`
            : `The end of ${book.title}`}
        </p>
        {texts.map((value) => (
          <p key={value.text} className="t-recap">
            <RichTextView value={value} bookId={bookId} />
          </p>
        ))}
      </div>
      <TextLink to={paths.storySoFar(bookId)}>Read what happened before this book</TextLink>
    </Section>
  );
};

/** The threads of the story that the latest chapters leave alone. */
const LeftBehind = ({ bookId }: { bookId: Id }) => {
  const people = useLeftBehind(bookId);
  if (!people?.length) return null;
  return (
    <Section title="Where you left the others" space={26}>
      {people.map(({ card, chapter, summary }) => (
        <div key={card.id} className={styles.chapter}>
          <ChapterSource
            to={paths.chapterRecap(bookId, chapter.id)}
            label={`${card.name}, last in ${chapterLabel(chapter)}`}
          />
          <p className="t-recap">{summary}</p>
        </div>
      ))}
    </Section>
  );
};

const SHOWN_NOW = 6;

const NowCard = ({ bookId, card }: { bookId: Id; card: Card }) => (
  <CardTile name={card.name} imageUrl={useThumb(card.heroImageId)} to={paths.cardDetail(bookId, card.id)} />
);

/** The cards of the chapter that the reader has just finished: people first, and among them those with a face. */
const useNow = ({ bookId, chapters }: SectionProps): Card[] => {
  const ids = useRecap(furthestRead(chapters)?.id ?? '')?.recap?.body?.cardIds;
  const cards = useCards(bookId);
  const images = useBookImages(bookId);
  return useMemo(() => {
    const visible = new Set(images?.filter(({ blurOnly }) => !blurOnly).map(({ id }) => id));
    const place = ({ kind, heroImageId }: Card) =>
      (kind === 'character' ? 0 : 2) + (heroImageId && visible.has(heroImageId) ? 0 : 1);
    return (ids ?? [])
      .flatMap((id) => cards?.find((card) => card.id === id) ?? [])
      .sort((a, b) => place(a) - place(b) || b.facts.length - a.facts.length)
      .slice(0, SHOWN_NOW);
  }, [ids, cards, images]);
};

const WhoIsWho = ({ bookId, chapters, cards }: SectionProps & { cards: readonly Card[] }) => {
  const latest = furthestRead(chapters);
  if (!latest || cards.length === 0) return null;
  return (
    <Section title={`Who is who in ${chapterLabel(latest)}`} space={30} gap={14}>
      <CardGrid>
        {cards.map((card) => (
          <li key={card.id}>
            <NowCard bookId={bookId} card={card} />
          </li>
        ))}
      </CardGrid>
      <TextLink to={paths.cards(bookId)}>See everyone so far</TextLink>
    </Section>
  );
};

const OPEN_MYSTERIES = 3;

const OpenMysteries = ({ bookId, chapters }: SectionProps) => {
  // One with a suggested answer waits in Mysteries for a yes or a no.
  const mysteries = useMysteries(bookId, { view: 'open' })?.filter((mystery) => !proposedAnswer(mystery));
  if (!mysteries?.length) return null;
  return (
    <Section title="Open mysteries" space={26}>
      <MysteryRows bookId={bookId} mysteries={mysteries.slice(0, OPEN_MYSTERIES)} chapters={chapters} />
    </Section>
  );
};

const UPDATED_CARDS = 3;
const newsOf = (card: Card) => card.facts.at(-1)?.text ?? card.summary;

const UpdatedCards = ({ bookId, above }: { bookId: Id; above: readonly Card[] }) => {
  const updated = useUpdatedCards(bookId, UPDATED_CARDS + SHOWN_NOW) ?? [];
  const cards = updated.filter(({ id }) => !above.some((card) => card.id === id)).slice(0, UPDATED_CARDS);
  const candidate = cards.find((card) => card.heroImageId);
  const image = useImage(candidate?.heroImageId ?? null);
  const featured = image && !image.blurOnly ? candidate : undefined;
  const others = cards.filter((card) => card !== featured);
  if (cards.length === 0) return null;
  return (
    <Section title="Updated cards" space={38} gap={featured ? 0 : 13}>
      {featured && image && (
        <div className={styles.featured}>
          <FadingPicture src={imageSource(image, 'screen')} alt="" variant="inset" />
          <div className={styles.featuredName}>
            <PictureNameButton name={featured.name} to={paths.cardDetail(bookId, featured.id)} />
          </div>
          <p className="t-body">{newsOf(featured)}</p>
        </div>
      )}
      <RowList gap={14}>
        {others.map((card) => (
          <CardRow
            key={card.id}
            name={card.name}
            sentence={newsOf(card)}
            picture={<RowPortrait name={card.name} imageId={card.heroImageId} />}
            to={paths.cardDetail(bookId, card.id)}
          />
        ))}
      </RowList>
    </Section>
  );
};

/** After so many chapters the new book has a story of its own, and the page is one link. */
const FIRST_CHAPTERS = 3;

export const Sections = ({ bookId, chapters }: SectionProps) => {
  const now = useNow({ bookId, chapters });
  const earlier = useStorySoFar(bookId)?.at(-1);
  const isBeginning = readChapters(chapters).length < FIRST_CHAPTERS;
  if (!furthestRead(chapters) && !earlier) {
    return (
      <Section title="What you will find here">
        <p className="t-body">
          Recaps, cards and mysteries appear here chapter by chapter, as you mark them as read.
        </p>
      </Section>
    );
  }
  return (
    <>
      {earlier && isBeginning && <StorySoFar bookId={bookId} latest={earlier} />}
      <Previously bookId={bookId} chapters={chapters} hasEarlier={earlier !== undefined && !isBeginning} />
      <LeftBehind bookId={bookId} />
      <WhoIsWho bookId={bookId} chapters={chapters} cards={now} />
      <OpenMysteries bookId={bookId} chapters={chapters} />
      <UpdatedCards bookId={bookId} above={now} />
    </>
  );
};
