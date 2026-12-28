import type { Id, Image } from '@epigraph/shared';
import { ArrowsOutIcon } from '@phosphor-icons/react/dist/csr/ArrowsOut';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { type CardView, imageSource, useCard, useChapters, useImage, useOps } from '../../data';
import { paths } from '../../routes';
import {
  Button,
  credit,
  cx,
  DiscardButton,
  EmptyState,
  FadingPicture,
  FoldedRows,
  ListRow,
  Page,
  QuietLine,
  RowPortrait,
  Section,
  SpoilerCover,
  TextLink,
  useDraft,
  useIsWide,
} from '../../ui';
import { CardList } from '../cards/CardList';
import { isUpdated } from '../cards/view';
import { useNoteDraft } from '../notes/draft';
import { KeptTexts } from '../notes/KeptTexts';
import { PictureRating, RedrawLine } from '../picture-rating/PictureRating';
import styles from './CardDetail.module.css';
import { CardNotes } from './CardNotes';
import { EditCard } from './EditCard';
import { addChange, type Changes, chaptersOf, draftOf, opsOf, type Problems, problemsOf } from './edit';
import { CardViewer, Gallery, useReveal } from './Pictures';
import { Timeline } from './Timeline';
import { KIND_NAMES, relationsFrom, SUMMARY_HEADINGS } from './words';

const HeroPicture = ({ image, name, onFailed }: { image: Image; name: string; onFailed(): void }) => {
  const { reveal, waiting } = useReveal(image.id);
  const alt = image.description ?? `Picture of ${name}`;
  if (image.blurOnly) {
    return (
      <div className={styles.hidden}>
        <SpoilerCover src={imageSource(image, 'screen')} variant="hero" onReveal={reveal} />
        {waiting && (
          <p className="t-small" role="status">
            {waiting}
          </p>
        )}
      </div>
    );
  }
  return (
    // Errors of the picture inside reach this element while they are captured.
    <div className={styles.hero} onErrorCapture={onFailed}>
      <FadingPicture src={imageSource(image, 'screen')} alt={alt} variant="card" focus="50% 10%" />
    </div>
  );
};

const Detail = ({ bookId, view }: { bookId: Id; view: CardView }) => {
  const { card, relationships, mysteries, notes } = view;
  const { dispatch } = useOps();
  const wide = useIsWide();
  const hero = useImage(card.heroImageId);
  const [failed, setFailed] = useState<Id | null>(null);
  const [viewing, setViewing] = useState<Id | null>(null);
  const viewed = useImage(viewing);
  const [editing, setEditing] = useState(false);
  const chapters = useChapters(bookId);
  const ticked = useMemo(() => {
    const read = chapters?.filter((chapter) => chapter.read).map((chapter) => chapter.id) ?? [];
    // Other books of the series: a card holds only what comes from ticked chapters.
    return new Set([...read, ...chaptersOf(card)]);
  }, [chapters, card]);
  const changes = useDraft<Changes>(`card.${card.id}`, ticked);
  const [problems, setProblems] = useState<Problems>({});
  const actions = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);

  const updated = isUpdated(card);
  useEffect(() => {
    if (updated) dispatch({ type: 'seen.mark', payload: { targetType: 'card', targetIds: [card.id] } });
  }, [updated, card.id, dispatch]);

  useEffect(() => {
    if (editing) wasEditing.current = true;
    else if (wasEditing.current) {
      wasEditing.current = false;
      actions.current?.querySelector('button')?.focus();
    }
  }, [editing]);

  const saved = draftOf(card);
  const draft = { ...saved, ...changes.value };
  const change = (next: Changes) => {
    const all = addChange(changes.value ?? {}, next, saved);
    const fields = Object.keys(all) as (keyof Changes)[];
    if (fields.length === 0) return changes.clear();
    // The text began with what the card says, so it is hidden together with it.
    const begun = fields.filter((field) => changes.value?.[field] === undefined);
    changes.save(all, [...new Set([...changes.deps, ...begun.flatMap((field) => card.textDeps[field])])]);
  };
  const edit = () => {
    setProblems({});
    setEditing(true);
  };
  const stopEditing = () => {
    changes.clear();
    setEditing(false);
  };
  const save = () => {
    const found = problemsOf(draft, saved);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    for (const op of opsOf(card.id, draft, saved, [...changes.deps])) dispatch(op);
    stopEditing();
  };

  const picture = hero && hero.id !== failed ? hero : null;
  const side = wide && picture !== null && !editing;
  const heroElement = picture && (
    <HeroPicture key={picture.id} image={picture} name={card.name} onFailed={() => setFailed(picture.id)} />
  );
  const edited = card.edited.name || card.edited.aliases || card.edited.summary;

  return (
    <Page
      title={card.name}
      back={{ label: 'Cards', to: paths.cards(bookId) }}
      list={<CardList bookId={bookId} currentId={card.id} />}
      listLabel="Cards"
      column={side ? 'left' : 'reading'}
      behind={
        side ? (
          <div className={cx(styles.side, picture.blurOnly && styles.sideHidden)}>{heroElement}</div>
        ) : undefined
      }
      dock={
        editing ? (
          <div className={styles.saveBar}>
            <Button variant="small" onClick={save}>
              Save
            </Button>
            <DiscardButton typed={changes.value !== null} onDiscard={stopEditing} />
          </div>
        ) : undefined
      }
    >
      <div className={cx(side && styles.textColumn)}>
        {editing ? (
          <EditCard card={card} draft={draft} problems={problems} onChange={change} />
        ) : (
          <>
            {!wide && heroElement}
            {!wide && picture && !picture.blurOnly && <div className={styles.spacer} />}
            <header className={styles.name} style={{ '--top': picture ? 0 : '14px' } as CSSProperties}>
              <h1 className="t-title">{card.name}</h1>
              <div className={styles.meta}>
                <span className={styles.kind}>{KIND_NAMES[card.kind]}</span>
                {picture && !picture.blurOnly && (
                  <span className={styles.source}>
                    <ImageIcon size={17} aria-hidden />
                    {credit(picture)}
                    {picture.origin !== 'book' && (
                      <PictureRating
                        image={picture}
                        bookId={bookId}
                        target={{ type: 'card', cardId: card.id }}
                        kind={card.kind}
                      />
                    )}
                  </span>
                )}
              </div>
              {picture && !picture.blurOnly && (
                <RedrawLine image={picture} bookId={bookId} target={{ type: 'card', cardId: card.id }} />
              )}
              {card.aliases.length > 0 && <p className="t-small">Also called {card.aliases.join(', ')}</p>}
              {changes.value && (
                <QuietLine action={{ label: 'Continue', onClick: edit }}>
                  Your changes to this card are not saved yet.
                </QuietLine>
              )}
            </header>

            <Section title={SUMMARY_HEADINGS[card.kind]} space={28} gap={10}>
              {card.summary ? (
                <p className={cx('t-reading', styles.summary)}>{card.summary}</p>
              ) : (
                <p className={styles.soft}>The summary arrives with the next sync.</p>
              )}
              {edited && (
                <p className={cx('t-small', styles.editedLine)}>
                  <PencilSimpleIcon size={17} aria-hidden />
                  Edited by you. AI will not overwrite this.
                </p>
              )}
            </Section>

            <Gallery card={card} bookId={bookId} addTile={!!hero} onOpen={(image) => setViewing(image.id)} />

            {relationships.length > 0 && (
              <Section title="Relationships">
                <FoldedRows id={`${card.id}:relationships`} shown={4} name="relationships">
                  {relationsFrom(relationships).map(({ other, labels }) => (
                    <ListRow
                      key={other.id}
                      title={other.name}
                      detail={labels.join(', ')}
                      picture={<RowPortrait name={other.name} imageId={other.heroImageId} />}
                      to={paths.cardDetail(bookId, other.id)}
                    />
                  ))}
                </FoldedRows>
                <div>
                  <TextLink to={paths.relationshipMap(bookId, card.id)}>Open relationship map</TextLink>
                </div>
              </Section>
            )}

            {mysteries.length > 0 && (
              <Section title="Mysteries">
                <FoldedRows id={`${card.id}:mysteries`} shown={3} name="mysteries">
                  {[...mysteries]
                    .sort((a, b) => Number(a.status === 'solved') - Number(b.status === 'solved'))
                    .map((mystery) => (
                      <ListRow
                        key={mystery.id}
                        title={mystery.question}
                        detail={mystery.status === 'solved' ? 'Solved' : 'Open'}
                        to={paths.mysteryDetail(bookId, mystery.id)}
                      />
                    ))}
                </FoldedRows>
              </Section>
            )}

            <Timeline bookId={bookId} cardId={card.id} facts={card.facts} />

            <CardNotes bookId={bookId} cardId={card.id} notes={notes} />

            <div className={styles.actions} ref={actions}>
              <Button variant="outline" icon={PencilSimpleIcon} onClick={edit}>
                Edit
              </Button>
              <Button variant="outline" icon={ImageIcon} to={paths.imagePicker(bookId, { cardId: card.id })}>
                {card.heroImageId ? 'Change picture' : 'Add picture'}
              </Button>
              {picture && !picture.blurOnly && (
                <Button variant="outline" icon={ArrowsOutIcon} onClick={() => setViewing(picture.id)}>
                  View full screen
                </Button>
              )}
              {picture && (
                <Button
                  variant="outline"
                  icon={TrashIcon}
                  onClick={() =>
                    dispatch({ type: 'card.set_hero', payload: { cardId: card.id, imageId: null } })
                  }
                >
                  Remove picture
                </Button>
              )}
            </div>
          </>
        )}
      </div>
      {viewed && !viewed.blurOnly && (
        <CardViewer card={card} image={viewed} onClose={() => setViewing(null)} />
      )}
    </Page>
  );
};

export const CardDetail = () => {
  const { bookId = '', cardId = '' } = useParams();
  const view = useCard(cardId);
  const note = useNoteDraft(null, { type: 'card', id: cardId });
  if (view === undefined) return null;
  if (view === null) {
    return (
      <Page title="Card" back={{ label: 'Cards', to: paths.cards(bookId) }}>
        <EmptyState
          title="This card is not available."
          detail="It may come from a chapter that is not ticked."
          action={
            <Button variant="outline" to={paths.cards(bookId)}>
              Open Cards
            </Button>
          }
        />
        <KeptTexts bookId={bookId} texts={[{ key: 'note', text: note.value?.text, clear: note.clear }]} />
      </Page>
    );
  }
  return <Detail key={cardId} bookId={bookId} view={view} />;
};
