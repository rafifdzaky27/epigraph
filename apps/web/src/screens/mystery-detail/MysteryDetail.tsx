import {
  type Chapter,
  type Clue,
  chapterHeading,
  chapterLabel,
  furthestRead,
  type Id,
  newId,
} from '@epigraph/shared';
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { type FormEvent, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useChapters, useMystery, useOps } from '../../data';
import type { MysteryView } from '../../data/types';
import { paths } from '../../routes';
import {
  Button,
  ConfirmSheet,
  EmptyState,
  IconButton,
  ListRow,
  MyNotes,
  ReadingLine,
  RowList,
  ScreenTitle,
  Section,
  StatusMessage,
  TextField,
  TextLink,
} from '../../ui';
import { useViewParam } from '../mysteries/MysteryList';
import { MysteryPage } from '../mysteries/MysteryPage';
import { ChapterRef, InPlace, SelectField, TextForm, useChapter } from '../mysteries/parts';
import {
  acceptedAnswer,
  hasNewClue,
  proposedAnswer,
  summaryChapterId,
  summaryLine,
} from '../mysteries/summary';
import styles from './mystery-detail.module.css';

/** Above the reading line there is room for "7", "P" or "I1" only. */
const shortLabel = (chapter: Chapter) =>
  chapter.kind === 'chapter' && chapter.number !== null
    ? String(chapter.number)
    : `${chapterLabel(chapter).charAt(0)}${chapter.number ?? ''}`;

const ClueRow = ({ clue, onDelete }: { clue: Clue; onDelete(): void }) => {
  const chapter = useChapter(clue.chapterId);
  return (
    <div className={styles.clue}>
      <div className={styles.clueText}>
        {clue.origin === 'user' ? (
          <>
            <p>{clue.text}</p>
            {clue.quote && <blockquote className={styles.quote}>“{clue.quote}”</blockquote>}
          </>
        ) : (
          <blockquote>{clue.quote ?? clue.text}</blockquote>
        )}
      </div>
      <div className={styles.clueSide}>
        <ChapterRef chapterId={clue.chapterId} />
        {clue.origin === 'user' && (
          <IconButton
            icon={TrashIcon}
            size={18}
            label={`Delete your clue${chapter ? ` from ${chapterLabel(chapter)}` : ''}`}
            onClick={onDelete}
          />
        )}
      </div>
    </div>
  );
};

const ClueForm = ({ mysteryId, chapters, close }: { mysteryId: Id; chapters: Chapter[]; close(): void }) => {
  const { dispatch } = useOps();
  const read = chapters.filter((chapter) => chapter.read);
  const [chapterId, setChapterId] = useState(furthestRead(chapters)?.id ?? '');
  const [text, setText] = useState('');
  const [quote, setQuote] = useState('');
  const ready = text.trim() !== '' && read.some((chapter) => chapter.id === chapterId);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    dispatch({
      type: 'clue.add',
      payload: { clueId: newId(), mysteryId, chapterId, text: text.trim(), quote: quote.trim() || null },
    });
    close();
  };
  if (read.length === 0) {
    return (
      <StatusMessage secondary={{ label: 'Cancel', onClick: close }}>
        Tick a chapter first. A clue belongs to a chapter you have read.
      </StatusMessage>
    );
  }
  return (
    <form className={styles.form} onSubmit={submit}>
      <TextField label="What did you notice?" value={text} onChange={setText} maxLength={2000} multiline />
      <SelectField label="Chapter" value={chapterId} onChange={setChapterId}>
        {read.map((chapter) => (
          <option key={chapter.id} value={chapter.id}>
            {chapterHeading(chapter)}
          </option>
        ))}
      </SelectField>
      <TextField label="Quote from the book (optional)" value={quote} onChange={setQuote} maxLength={400} />
      <div className={styles.buttons}>
        <Button variant="small" type="submit" disabled={!ready}>
          Save clue
        </Button>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

const Clues = ({ view, chapters }: { view: MysteryView; chapters: Chapter[] }) => {
  const { mystery } = view;
  const { dispatch } = useOps();
  const [doomed, setDoomed] = useState<Id | null>(null);
  const byId = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const ticks = mystery.clues.flatMap((clue) => {
    const chapter = byId.get(clue.chapterId);
    return chapter ? [{ position: chapter.ord + 1, label: shortLabel(chapter) }] : [];
  });
  const furthest = furthestRead(chapters);
  return (
    <Section title="Clues so far" space={26} gap={8}>
      {ticks.length > 0 && (
        <ReadingLine
          read={furthest ? furthest.ord + 1 : 0}
          total={chapters.length}
          clues={ticks}
          label={`Clues in chapter ${[...new Set(ticks.map((tick) => tick.label))].join(', ')}`}
        />
      )}
      {mystery.clues.length === 0 ? (
        <p className={styles.help}>No clues yet.</p>
      ) : (
        <RowList gap={10}>
          {mystery.clues.map((clue) => (
            <ClueRow key={clue.id} clue={clue} onDelete={() => setDoomed(clue.id)} />
          ))}
        </RowList>
      )}
      <InPlace icon={PlusIcon} label="Add clue">
        {(close) => <ClueForm mysteryId={mystery.id} chapters={chapters} close={close} />}
      </InPlace>
      <ConfirmSheet
        open={doomed !== null}
        title="Delete this clue?"
        text="Your clue is removed for good."
        safeLabel="Keep"
        revealLabel="Delete"
        onSafe={() => setDoomed(null)}
        onReveal={() => {
          if (doomed) dispatch({ type: 'clue.delete', payload: { mysteryId: mystery.id, clueId: doomed } });
          setDoomed(null);
        }}
      />
    </Section>
  );
};

const Sources = ({ chapterIds }: { chapterIds: Id[] }) =>
  [...new Set(chapterIds)].map((chapterId) => <ChapterRef key={chapterId} chapterId={chapterId} />);

const Detail = ({ bookId, view }: { bookId: Id; view: MysteryView }) => {
  const { mystery, cards, notes } = view;
  const { dispatch } = useOps();
  const navigate = useNavigate();
  const { query } = useViewParam();
  const chapters = useChapters(bookId);
  const chapter = useChapter(summaryChapterId(mystery));
  const [deleting, setDeleting] = useState(false);
  const solved = mystery.status === 'solved';
  const proposal = proposedAnswer(mystery);
  const accepted = acceptedAnswer(mystery);
  const unseen = hasNewClue(mystery);
  const { id: mysteryId, theory } = mystery;

  useEffect(() => {
    if (unseen) dispatch({ type: 'seen.mark', payload: { targetType: 'mystery', targetIds: [mysteryId] } });
  }, [unseen, mysteryId, dispatch]);

  const subtitle = proposal ? 'Needs review' : summaryLine(mystery, chapter ? chapterLabel(chapter) : null);

  return (
    <>
      <ScreenTitle detail={subtitle}>{mystery.question}</ScreenTitle>

      {solved ? (
        <Section title="Answer" space={26} gap={6}>
          {mystery.readerAnswer ? (
            <p className={styles.answer}>{mystery.readerAnswer}</p>
          ) : accepted ? (
            <>
              <p className={styles.answer}>{accepted.text}</p>
              <Sources chapterIds={accepted.sources.map((source) => source.chapterId)} />
            </>
          ) : (
            <p className={styles.help}>No answer written down.</p>
          )}
        </Section>
      ) : proposal ? (
        <Section title="Suggested answer" space={26} gap={6}>
          <p className={styles.answer}>{proposal.text}</p>
          <Sources chapterIds={proposal.sources.map((source) => source.chapterId)} />
          <StatusMessage
            icon={CheckCircleIcon}
            primary={{
              label: 'Yes, mark as solved',
              onClick: () =>
                dispatch({ type: 'mystery.accept_answer', payload: { mysteryId, answerId: proposal.id } }),
            }}
            secondary={{
              label: 'No',
              onClick: () =>
                dispatch({ type: 'mystery.reject_answer', payload: { mysteryId, answerId: proposal.id } }),
            }}
          >
            This may be solved. Is this the answer?
          </StatusMessage>
        </Section>
      ) : (
        chapters && <Clues view={view} chapters={chapters} />
      )}

      {cards.length > 0 && (
        <Section title={cards.length === 1 ? 'Related card' : 'Related cards'} space={32} gap={10}>
          <RowList gap={8}>
            {cards.map((card) => (
              <ListRow key={card.id} title={card.name} to={paths.cardDetail(bookId, card.id)} />
            ))}
          </RowList>
        </Section>
      )}

      <Section title="My theory" space={32} gap={12}>
        {theory ? <p className={styles.theory}>{theory}</p> : <p className={styles.help}>No theory yet.</p>}
        {!solved && (
          <InPlace icon={PencilSimpleIcon} label={theory ? 'Edit theory' : 'Write a theory'}>
            {(close) => (
              <TextForm
                label="Your theory"
                initial={theory ?? ''}
                maxLength={20_000}
                allowEmpty={theory !== null}
                submitLabel="Save theory"
                onCancel={close}
                onSubmit={(text) => {
                  dispatch({ type: 'mystery.write_theory', payload: { mysteryId, theory: text || null } });
                  close();
                }}
              />
            )}
          </InPlace>
        )}
      </Section>

      <MyNotes
        notes={notes}
        onAdd={() => navigate(`${paths.notes(bookId)}?target=mystery:${mysteryId}`)}
        onOpen={(noteId) => {
          const note = notes.find((row) => row.id === noteId);
          navigate(`${paths.notes(note?.bookId ?? bookId)}?note=${noteId}`);
        }}
      />

      <div className={styles.last}>
        {!proposal && !solved && (
          <InPlace icon={CheckIcon} label="Mark as solved">
            {(close) => (
              <TextForm
                label="Answer (optional)"
                maxLength={4000}
                allowEmpty
                submitLabel="Mark as solved"
                onCancel={close}
                onSubmit={(text) => {
                  dispatch({
                    type: 'mystery.set_status',
                    payload: { mysteryId, status: 'solved', answer: text || null },
                  });
                  close();
                }}
              />
            )}
          </InPlace>
        )}
        {solved && (
          <Button
            variant="outline"
            icon={ArrowCounterClockwiseIcon}
            onClick={() =>
              dispatch({ type: 'mystery.set_status', payload: { mysteryId, status: 'open', answer: null } })
            }
          >
            Open it again
          </Button>
        )}
        {mystery.origin === 'user' && (
          <InPlace icon={PencilSimpleIcon} label="Edit question">
            {(close) => (
              <TextForm
                label="Question"
                initial={mystery.question}
                maxLength={1000}
                submitLabel="Save question"
                onCancel={close}
                onSubmit={(question) => {
                  dispatch({ type: 'mystery.edit_question', payload: { mysteryId, question } });
                  close();
                }}
              />
            )}
          </InPlace>
        )}
        <Button variant="outline" icon={TrashIcon} onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </div>
      <ConfirmSheet
        open={deleting}
        title="Delete this mystery?"
        text="It is removed for good, together with its clues."
        safeLabel="Keep"
        revealLabel="Delete"
        onSafe={() => setDeleting(false)}
        onReveal={() => {
          dispatch({ type: 'mystery.delete', payload: { mysteryId } });
          navigate(`${paths.mysteries(bookId)}${query}`, { replace: true, state: { gone: mysteryId } });
        }}
      />
    </>
  );
};

export const MysteryDetail = () => {
  const { bookId = '', mysteryId = '' } = useParams();
  const view = useMystery(mysteryId);
  const { query } = useViewParam();
  const list = `${paths.mysteries(bookId)}${query}`;
  // A mystery that was just written is stored a moment after the screen opens.
  const made = (useLocation().state as { made?: Id } | null)?.made === mysteryId;
  return (
    <MysteryPage
      bookId={bookId}
      currentId={mysteryId}
      title={view?.mystery.question ?? 'Mystery'}
      back={{ label: 'Mysteries', to: list }}
    >
      {view === null && !made ? (
        <EmptyState
          title="This mystery is not available."
          detail="It was deleted, or it belongs to a chapter that is not ticked."
          action={<TextLink to={list}>See all mysteries</TextLink>}
        />
      ) : (
        view && <Detail key={mysteryId} bookId={bookId} view={view} />
      )}
    </MysteryPage>
  );
};
