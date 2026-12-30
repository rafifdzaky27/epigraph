import {
  type Block,
  completeMarks,
  type Id,
  type Recap,
  type RecapBody,
  type RichText,
  type TextBlock,
} from '@epigraph/shared';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useCard, useCards, useChapters, useMysteries, useOps } from '../../data';
import { DiagramView } from '../../diagrams';
import { paths } from '../../routes';
import {
  CardGrid,
  CardRow,
  CardTile,
  Folded,
  QuietLine,
  RecapPart,
  RecapPoint,
  RichTextView,
  RowList,
  RowPortrait,
  SceneRow,
  Section,
  TextLink,
  useNamedTexts,
  useThumb,
} from '../../ui';
import styles from './chapter-recap.module.css';
import { HiddenPictures, Picture, PicturesToCome, RecapViewer, useRecapPictures } from './RecapPictures';
import { MysteryRows } from './shared';

const FIRST_SCENES = 3;
/** Enough to know who it is. The whole text is on the card. */
const firstSentence = (text: string) => /^.{20,}?[.!?](?=\s+\p{Lu})/su.exec(text)?.[0] ?? text;
const NO_TEXT: RichText = { text: '', marks: [] };

/** Stands for the place of the pictures that the book itself prints. They belong to the whole chapter. */
const PRINTED = 'printed';

type Visual = Exclude<Block, TextBlock>;
interface Point {
  id: Id;
  text: TextBlock | null;
  visuals: Visual[];
}

/** Each picture or diagram belongs to the text before it. */
export const pointsOf = (blocks: readonly Block[]): Point[] => {
  const points: Point[] = [];
  for (const block of blocks) {
    const last = points.at(-1);
    if (block.type === 'text') points.push({ id: block.id, text: block, visuals: [] });
    else if (last) last.visuals.push(block);
    else points.push({ id: block.id, text: null, visuals: [block] });
  }
  return points;
};

const MainPoints = ({ bookId, recap, body }: { bookId: Id; recap: Recap; body: RecapBody }) => {
  const { dispatch } = useOps();
  const navigate = useNavigate();
  const pictures = useRecapPictures(body.blocks);
  const points = useMemo(() => pointsOf(body.blocks), [body.blocks]);
  const texts = useNamedTexts(
    bookId,
    useMemo(() => points.map(({ text }) => text?.body ?? NO_TEXT), [points]),
  );
  /** The last removed picture and the point it stood under, so that it can be put back. */
  const [removed, setRemoved] = useState<{ blockId: Id; pointId: Id } | null>(null);
  /** The block whose picture is open over the whole screen. */
  const [viewing, setViewing] = useState<Id | null>(null);
  const isPrinted = (block: Visual) =>
    pictures.some((item) => item.block.id === block.id && item.image.origin === 'book');
  const isShown = (block: Visual) =>
    block.type === 'diagram' || pictures.some((item) => item.block.id === block.id && !item.image.blurOnly);
  const pictureOf = (block: Visual) => {
    const picture = pictures.find((item) => item.block.id === block.id);
    if (!picture || picture.image.blurOnly) return null;
    return (
      <div key={block.id} className={styles.visual}>
        <Picture picture={picture} bookId={bookId} recapId={recap.id} onOpen={() => setViewing(block.id)} />
      </div>
    );
  };
  const undo = removed && (
    <QuietLine
      action={{
        label: 'Undo',
        onClick: () => {
          const payload = { recapId: recap.id, blockId: removed.blockId };
          dispatch({ type: 'recap.restore_picture', payload });
          setRemoved(null);
        },
      }}
    >
      Picture removed.
    </QuietLine>
  );
  const printed = points.flatMap(({ visuals }) =>
    visuals.filter((block) => isPrinted(block) && isShown(block)),
  );
  /** In the order of the page: the printed ones stand under everything else. */
  const visuals = points.flatMap((point) => point.visuals);
  const inOrder = [...visuals.filter((block) => !isPrinted(block)), ...printed].flatMap((block) => {
    const picture = pictures.find((item) => item.block.id === block.id);
    return picture && !picture.image.blurOnly ? [picture] : [];
  });
  const remove = (blockId: Id) => {
    const point = points.find((entry) => entry.visuals.some((block) => block.id === blockId));
    const isInBook = printed.some((block) => block.id === blockId);
    dispatch({ type: 'recap.remove_picture', payload: { recapId: recap.id, blockId } });
    if (point) setRemoved({ blockId, pointId: isInBook ? PRINTED : point.id });
    setViewing(null);
  };
  return (
    <>
      <Section
        title={body.version ? 'What happens' : 'Main points'}
        gap={15}
        space={22}
        note={recap.picturesState === 'searching' && <PicturesToCome />}
      >
        {points.map((point, index) => {
          // Only pictures, and none of them can be shown: a dot without anything beside it says nothing.
          if (
            !point.text &&
            removed?.pointId !== point.id &&
            !point.visuals.some((block) => isShown(block) && !isPrinted(block))
          )
            return null;
          const text = point.text && (
            <p>
              <RichTextView value={texts[index] ?? point.text.body} bookId={bookId} />
            </p>
          );
          const title = point.text?.title;
          const content = (
            <>
              {!title && text}
              {point.visuals.map((block) => {
                if (isPrinted(block)) return null;
                if (block.type === 'diagram') {
                  return (
                    <div key={block.id} className={styles.visual}>
                      <DiagramView
                        diagram={block.diagram}
                        caption={block.caption}
                        onOpenCard={(cardId) => navigate(paths.cardDetail(bookId, cardId))}
                      />
                    </div>
                  );
                }
                return pictureOf(block);
              })}
              {removed?.pointId === point.id && undo}
              {/* First what to imagine, then what happens there. */}
              {title && text}
            </>
          );
          return title ? (
            <RecapPart key={point.id} title={title}>
              {content}
            </RecapPart>
          ) : (
            <RecapPoint key={point.id}>{content}</RecapPoint>
          );
        })}
        <HiddenPictures hidden={pictures.filter(({ image }) => image.blurOnly)} />
      </Section>
      {(printed.length > 0 || removed?.pointId === PRINTED) && (
        <Section title="Pictures in the book" gap={15}>
          {printed.map((block) => pictureOf(block))}
          {removed?.pointId === PRINTED && undo}
        </Section>
      )}
      {viewing && (
        <RecapViewer
          pictures={inOrder}
          startAt={viewing}
          bookId={bookId}
          recapId={recap.id}
          onRemove={({ id }) => remove(id)}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  );
};

const Explained = ({ bookId, explained }: { bookId: Id; explained: TextBlock[] }) => {
  const texts = useNamedTexts(
    bookId,
    useMemo(() => explained.map(({ body }) => body), [explained]),
  );
  return (
    <Section title="If something is unclear" gap={15}>
      {explained.map((block, index) => (
        <RecapPart key={block.id} title={block.title ?? ''}>
          <p>
            <RichTextView value={texts[index] ?? block.body} bookId={bookId} />
          </p>
        </RecapPart>
      ))}
    </Section>
  );
};

const Missed = ({ bookId, recapId, missed }: { bookId: Id; recapId: Id; missed: RecapBody['missed'] }) => {
  const texts = useNamedTexts(
    bookId,
    useMemo(() => missed.map(({ body }) => body), [missed]),
  );
  return (
    <Section title="You might have missed" gap={15}>
      <Folded
        id={`${recapId}:missed`}
        label={`${missed.length} small ${missed.length === 1 ? 'thing' : 'things'}`}
      >
        {missed.map((block, index) => (
          <RecapPoint key={block.id}>
            <p>
              <RichTextView value={texts[index] ?? block.body} bookId={bookId} />
            </p>
          </RecapPoint>
        ))}
      </Folded>
    </Section>
  );
};

const Scenes = ({ bookId, scenes }: { bookId: Id; scenes: RecapBody['scenes'] }) => {
  const [all, setAll] = useState(false);
  const more = scenes.length - FIRST_SCENES;
  const texts = useNamedTexts(
    bookId,
    useMemo(() => scenes.map(({ body }) => body), [scenes]),
  );
  return (
    <Section title="Scene by scene" gap={6}>
      <div>
        {(all ? scenes : scenes.slice(0, FIRST_SCENES)).map((scene, index) => (
          <div key={scene.id} className={styles.scene}>
            <SceneRow title={scene.title}>
              <RichTextView value={texts[index] ?? scene.body} bookId={bookId} />
            </SceneRow>
          </div>
        ))}
        {more > 0 && (
          <TextLink expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show fewer scenes' : `Show ${more} more ${more === 1 ? 'scene' : 'scenes'}`}
          </TextLink>
        )}
      </div>
    </Section>
  );
};

const CardCell = ({ bookId, cardId }: { bookId: Id; cardId: Id }) => {
  const card = useCard(cardId)?.card;
  const imageUrl = useThumb(card?.heroImageId);
  return card ? (
    <li>
      <CardTile name={card.name} imageUrl={imageUrl} to={paths.cardDetail(bookId, cardId)} />
    </li>
  ) : null;
};

export const RecapContent = ({ bookId, recap, body }: { bookId: Id; recap: Recap; body: RecapBody }) => {
  const cards = useCards(bookId);
  const mysteries = useMysteries(bookId);
  const chapters = useChapters(bookId);
  const here = body.cardIds.flatMap((id) => cards?.find((card) => card.id === id) ?? []);
  const people = here.filter((card) => card.kind === 'character');
  const others = here.filter((card) => card.kind !== 'character');
  const explained = body.explained ?? [];
  const short = useMemo(
    () => completeMarks({ text: body.summary, marks: [] }, cards ?? []),
    [body.summary, cards],
  );
  const open = body.mysteryIds.flatMap((id) => mysteries?.find((mystery) => mystery.id === id) ?? []);
  return (
    <>
      <Section title="In short" gap={8} space={22}>
        <p className="t-recap">
          <RichTextView value={short} bookId={bookId} />
        </p>
      </Section>
      <MainPoints bookId={bookId} recap={recap} body={body} />
      {people.length > 0 && (
        <Section title="Who is in this chapter" gap={14} space={30}>
          <RowList gap={14}>
            {people.map((card) => (
              <CardRow
                key={card.id}
                name={card.name}
                sentence={firstSentence(card.summary)}
                picture={<RowPortrait name={card.name} imageId={card.heroImageId} />}
                to={paths.cardDetail(bookId, card.id)}
              />
            ))}
          </RowList>
        </Section>
      )}
      {explained.length > 0 && <Explained bookId={bookId} explained={explained} />}
      {body.missed.length > 0 && <Missed bookId={bookId} recapId={recap.id} missed={body.missed} />}
      {body.scenes.length > 0 && <Scenes bookId={bookId} scenes={body.scenes} />}
      {others.length > 0 && (
        <Section title="Places and things in this chapter" gap={14} space={30}>
          <CardGrid>
            {others.map(({ id }) => (
              <CardCell key={id} bookId={bookId} cardId={id} />
            ))}
          </CardGrid>
        </Section>
      )}
      {open.length > 0 && (
        <Section title="Mysteries in this chapter">
          <MysteryRows bookId={bookId} mysteries={open} chapters={chapters ?? []} />
        </Section>
      )}
    </>
  );
};
