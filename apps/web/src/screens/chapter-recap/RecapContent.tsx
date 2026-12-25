import type { Block, Id, Recap, RecapBody, TextBlock } from '@epigraph/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { imageSource, useCard, useCards, useChapters, useImage, useMysteries, useOps } from '../../data';
import { DiagramView } from '../../diagrams';
import { paths } from '../../routes';
import { CardNameCell, QuietLine, RecapPoint, RichTextView, SceneRow, Section, TextLink } from '../../ui';
import styles from './chapter-recap.module.css';
import { Picture, PictureLine, useRecapPictures } from './RecapPictures';
import { MysteryRows } from './shared';

const FIRST_SCENES = 3;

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

const TextPoint = ({ bookId, block }: { bookId: Id; block: TextBlock }) => (
  <p>
    <RichTextView value={block.body} bookId={bookId} />
  </p>
);

const MainPoints = ({ bookId, recap, body }: { bookId: Id; recap: Recap; body: RecapBody }) => {
  const { dispatch } = useOps();
  const navigate = useNavigate();
  const pictures = useRecapPictures(body.blocks);
  /** The last removed picture and the point it stood under, so that it can be put back. */
  const [removed, setRemoved] = useState<{ blockId: Id; pointId: Id } | null>(null);
  return (
    <Section title="Main points" gap={15} space={22}>
      {pointsOf(body.blocks).map((point) => (
        <RecapPoint key={point.id}>
          {point.text && <TextPoint bookId={bookId} block={point.text} />}
          {point.visuals.map((block) => {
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
            const picture = pictures.find((item) => item.block.id === block.id);
            if (!picture || picture.image.blurOnly) return null;
            return (
              <div key={block.id} className={styles.visual}>
                <Picture
                  picture={picture}
                  bookId={bookId}
                  recapId={recap.id}
                  onRemove={() => {
                    const payload = { recapId: recap.id, blockId: block.id };
                    dispatch({ type: 'recap.remove_picture', payload });
                    setRemoved({ blockId: block.id, pointId: point.id });
                  }}
                />
              </div>
            );
          })}
          {removed?.pointId === point.id && (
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
          )}
        </RecapPoint>
      ))}
      <PictureLine recap={recap} hidden={pictures.filter(({ image }) => image.blurOnly)} />
    </Section>
  );
};

const Scenes = ({ bookId, scenes }: { bookId: Id; scenes: RecapBody['scenes'] }) => {
  const [all, setAll] = useState(false);
  const more = scenes.length - FIRST_SCENES;
  return (
    <Section title="Scene by scene" gap={6}>
      <div>
        {(all ? scenes : scenes.slice(0, FIRST_SCENES)).map((scene) => (
          <div key={scene.id} className={styles.scene}>
            <SceneRow title={scene.title}>
              <RichTextView value={scene.body} bookId={bookId} />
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
  const image = useImage(card?.heroImageId ?? null);
  return card ? (
    <CardNameCell
      name={card.name}
      imageUrl={image && !image.blurOnly ? imageSource(image, 'thumb') : undefined}
      to={paths.cardDetail(bookId, cardId)}
    />
  ) : null;
};

export const RecapContent = ({ bookId, recap, body }: { bookId: Id; recap: Recap; body: RecapBody }) => {
  const cards = useCards(bookId);
  const mysteries = useMysteries(bookId);
  const chapters = useChapters(bookId);
  const known = new Set(cards?.map((card) => card.id));
  const cardIds = body.cardIds.filter((id) => known.has(id));
  const here = body.mysteryIds.flatMap((id) => mysteries?.find((mystery) => mystery.id === id) ?? []);
  return (
    <>
      <MainPoints bookId={bookId} recap={recap} body={body} />
      {body.missed.length > 0 && (
        <Section title="You might have missed" gap={15}>
          {body.missed.map((block) => (
            <RecapPoint key={block.id}>
              <TextPoint bookId={bookId} block={block} />
            </RecapPoint>
          ))}
        </Section>
      )}
      {body.scenes.length > 0 && <Scenes bookId={bookId} scenes={body.scenes} />}
      {cardIds.length > 0 && (
        <Section title="Cards in this chapter" gap={6} space={30}>
          <div className={styles.cards}>
            {cardIds.map((id) => (
              <CardCell key={id} bookId={bookId} cardId={id} />
            ))}
          </div>
        </Section>
      )}
      {here.length > 0 && (
        <Section title="Mysteries in this chapter">
          <MysteryRows bookId={bookId} mysteries={here} chapters={chapters ?? []} />
        </Section>
      )}
    </>
  );
};
