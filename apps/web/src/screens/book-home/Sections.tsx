import {
  type Card,
  type Chapter,
  chapterLabel,
  furthestRead,
  type Id,
  markText,
  readChapters,
} from '@epigraph/shared';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { useMemo } from 'react';
import {
  imageSource,
  type PreviouslyItem,
  useCards,
  useImage,
  useMysteries,
  usePreviously,
  useRecap,
  useUpdatedCards,
} from '../../data';
import { paths } from '../../routes';
import {
  CardGrid,
  CardRow,
  CardTile,
  FadingPicture,
  PictureNameButton,
  RichTextView,
  RowList,
  RowPortrait,
  Section,
  StatusMessage,
  TextLink,
  useThumb,
} from '../../ui';
import { FailedRecap } from '../chapter-recap/RecapStatus';
import { MysteryRows, useWorkWaits } from '../chapter-recap/shared';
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
      <StatusMessage icon={waits ? ClockIcon : HourglassMediumIcon}>
        {`${subject} ${verb} ${waits ? 'waiting to be' : 'being'} summarised.`}
      </StatusMessage>
    );
  }
  // An older one is marked in the chapter list. Here only the chapter just finished matters.
  const last = read.at(-1);
  if (last?.recapState === 'failed') {
    return (
      <FailedRecap jobId={last.recapJobId}>
        {`${capital(chapterInSentence(last))} could not be summarised.`}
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
    const requests = (cards ?? []).map((card) => ({
      phrase: card.name,
      target: 'card' as const,
      targetId: card.id,
    }));
    const seen = new Set<string>();
    return items.map(({ chapter, summary }) => ({
      id: chapter.id,
      value: markText(summary, requests, seen),
    }));
  }, [cards, items]);
};

const NONE: PreviouslyItem[] = [];

const Previously = ({ bookId, chapters }: SectionProps) => {
  const items = usePreviously(bookId) ?? NONE;
  const paragraphs = useMarkedSummaries(bookId, items);
  const latest = items.at(-1)?.chapter;
  const hasNews = chapters.some(({ read, recapState }) => read && !['none', 'ready'].includes(recapState));
  if (!latest && !hasNews) return null;
  return (
    <Section title="Previously on">
      <RecapProgress bookId={bookId} chapters={chapters} />
      {paragraphs.map(({ id, value }) => (
        <p key={id} className="t-recap">
          <RichTextView value={value} bookId={bookId} />
        </p>
      ))}
      {latest && (
        <TextLink
          to={paths.chapterRecap(bookId, latest.id)}
        >{`Read the ${chapterLabel(latest)} recap`}</TextLink>
      )}
    </Section>
  );
};

const SHOWN_NOW = 6;

const NowCard = ({ bookId, card }: { bookId: Id; card: Card }) => (
  <CardTile name={card.name} imageUrl={useThumb(card.heroImageId)} to={paths.cardDetail(bookId, card.id)} />
);

/** Faces of the chapter that the reader has just finished. */
const WhoIsWho = ({ bookId, chapters }: SectionProps) => {
  const latest = furthestRead(chapters);
  const ids = useRecap(latest?.id ?? '')?.recap?.body?.cardIds ?? [];
  const cards = useCards(bookId);
  const shown = ids.flatMap((id) => cards?.find((card) => card.id === id) ?? []).slice(0, SHOWN_NOW);
  if (!latest || shown.length === 0) return null;
  return (
    <Section title={`Who is who in ${chapterLabel(latest)}`} space={30} gap={14}>
      <CardGrid>
        {shown.map((card) => (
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
  const mysteries = useMysteries(bookId, { view: 'open' });
  if (!mysteries?.length) return null;
  return (
    <Section title="Open mysteries" space={26}>
      <MysteryRows bookId={bookId} mysteries={mysteries.slice(0, OPEN_MYSTERIES)} chapters={chapters} />
    </Section>
  );
};

const UPDATED_CARDS = 3;
const newsOf = (card: Card) => card.facts.at(-1)?.text ?? card.summary;

const UpdatedCards = ({ bookId }: { bookId: Id }) => {
  const cards = useUpdatedCards(bookId, UPDATED_CARDS) ?? [];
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

export const Sections = ({ bookId, chapters }: SectionProps) => (
  <>
    <Previously bookId={bookId} chapters={chapters} />
    <WhoIsWho bookId={bookId} chapters={chapters} />
    <OpenMysteries bookId={bookId} chapters={chapters} />
    <UpdatedCards bookId={bookId} />
  </>
);
