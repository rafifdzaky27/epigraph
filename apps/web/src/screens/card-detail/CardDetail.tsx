import type { Id, Image } from '@epigraph/shared';
import { ArrowsOutIcon } from '@phosphor-icons/react/dist/csr/ArrowsOut';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { type CardView, imageSource, useCard, useImage, useOps } from '../../data';
import { paths } from '../../routes';
import {
  Button,
  cx,
  EmptyState,
  FadingPicture,
  ListRow,
  Page,
  RowList,
  Section,
  SpoilerCover,
  TextLink,
  useIsWide,
} from '../../ui';
import { CardList } from '../cards/CardList';
import { isUpdated } from '../cards/view';
import styles from './CardDetail.module.css';
import { CardNotes } from './CardNotes';
import { EditCard } from './EditCard';
import { changesOf, type Draft, draftOf, type Problems, problemsOf } from './edit';
import { CardViewer, Gallery, useReveal } from './Pictures';
import { Timeline } from './Timeline';
import { KIND_NAMES, pictureSource, relationshipLine, SUMMARY_HEADINGS } from './words';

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
      <FadingPicture src={imageSource(image, 'screen')} alt={alt} variant="card" />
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
  const [editing, setEditing] = useState<{ before: Draft; draft: Draft } | null>(null);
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

  // A field that was put back to the book's text follows the card again.
  const { name: ownName, aliases: ownAliases, summary: ownSummary } = card.edited;
  const flags = useRef(card.edited);
  useEffect(() => {
    const was = flags.current;
    flags.current = { name: ownName, aliases: ownAliases, summary: ownSummary };
    const restored = (['name', 'aliases', 'summary'] as const).filter(
      (field) => was[field] && !flags.current[field],
    );
    if (restored.length === 0) return;
    const now = draftOf(card);
    const book: Partial<Draft> = Object.fromEntries(restored.map((field) => [field, now[field]]));
    setEditing(
      (state) => state && { before: { ...state.before, ...book }, draft: { ...state.draft, ...book } },
    );
  }, [card, ownName, ownAliases, ownSummary]);

  const save = () => {
    if (!editing) return;
    const found = problemsOf(editing.draft, editing.before);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    for (const op of changesOf(card.id, editing.draft, editing.before)) dispatch(op);
    setEditing(null);
  };

  const picture = hero && hero.id !== failed ? hero : null;
  const side = wide && picture !== null && !editing;
  const heroElement = picture && (
    <HeroPicture key={picture.id} image={picture} name={card.name} onFailed={() => setFailed(picture.id)} />
  );
  const edited = ownName || ownAliases || ownSummary;

  return (
    <Page
      title={card.name}
      back={{ label: 'Cards', to: paths.cards(bookId) }}
      list={<CardList bookId={bookId} currentId={card.id} />}
      listLabel="Cards"
      column={wide && !side ? 'reading' : 'left'}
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
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className={cx(side && styles.textColumn)}>
        {editing ? (
          <EditCard
            card={card}
            draft={editing.draft}
            problems={problems}
            onChange={(change) => setEditing({ ...editing, draft: { ...editing.draft, ...change } })}
          />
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
                    {pictureSource(picture)}
                  </span>
                )}
              </div>
              {card.aliases.length > 0 && <p className="t-small">Also called {card.aliases.join(', ')}</p>}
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

            <Timeline bookId={bookId} facts={card.facts} />

            <Section title="Relationships">
              {relationships.length === 0 ? (
                <p className={styles.soft}>No relationships yet.</p>
              ) : (
                <>
                  <RowList>
                    {relationships.map(({ relationship, other, direction }) => (
                      <ListRow
                        key={relationship.id}
                        title={other.name}
                        detail={relationshipLine(relationship, direction, card.name)}
                        to={paths.cardDetail(bookId, other.id)}
                      />
                    ))}
                  </RowList>
                  <div>
                    <TextLink to={paths.relationshipMap(bookId, card.id)}>Open relationship map</TextLink>
                  </div>
                </>
              )}
            </Section>

            <Section title="Mysteries">
              {mysteries.length === 0 ? (
                <p className={styles.soft}>No mysteries yet.</p>
              ) : (
                <RowList>
                  {mysteries.map((mystery) => (
                    <ListRow
                      key={mystery.id}
                      title={mystery.question}
                      detail={mystery.status === 'solved' ? 'Solved' : 'Open'}
                      to={paths.mysteryDetail(bookId, mystery.id)}
                    />
                  ))}
                </RowList>
              )}
            </Section>

            <Gallery
              card={card}
              bookId={bookId}
              addTile={picture !== null}
              onOpen={(image) => setViewing(image.id)}
            />

            <CardNotes bookId={bookId} cardId={card.id} notes={notes} />

            <div className={styles.actions} ref={actions}>
              <Button
                variant="outline"
                icon={PencilSimpleIcon}
                onClick={() => {
                  setProblems({});
                  setEditing({ before: draftOf(card), draft: draftOf(card) });
                }}
              >
                Edit
              </Button>
              <Button variant="outline" icon={ImageIcon} to={paths.imagePicker(bookId, { cardId: card.id })}>
                {picture ? 'Change picture' : 'Add picture'}
              </Button>
              {picture && !picture.blurOnly && (
                <Button variant="outline" icon={ArrowsOutIcon} onClick={() => setViewing(picture.id)}>
                  View full screen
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
      </Page>
    );
  }
  return <Detail key={cardId} bookId={bookId} view={view} />;
};
