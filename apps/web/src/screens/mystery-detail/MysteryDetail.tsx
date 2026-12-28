import {
  type Card,
  type Chapter,
  type Clue,
  chapterHeading,
  chapterLabel,
  furthestRead,
  type Id,
  newId,
  type RichText,
} from '@epigraph/shared';
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useChapters, useMystery, useOps } from '../../data';
import type { MysteryView } from '../../data/types';
import { paths } from '../../routes';
import {
  Button,
  CardGrid,
  CardTile,
  ConfirmSheet,
  DiscardButton,
  EmptyState,
  IconButton,
  MyNotes,
  quoted,
  ReadingLine,
  RichTextView,
  RowList,
  ScreenTitle,
  Section,
  StatusMessage,
  TextField,
  TextLink,
  useDraft,
  useNamedTexts,
  useThumb,
} from '../../ui';
import { useChapterName } from '../chapter-name';
import { useViewParam } from '../mysteries/MysteryList';
import { MysteryPage } from '../mysteries/MysteryPage';
import {
  ChapterRef,
  type Editor,
  InPlace,
  SelectField,
  type TextDraft,
  TextForm,
  useChapter,
  useEditor,
} from '../mysteries/parts';
import {
  acceptedAnswer,
  hasNewClue,
  proposedAnswer,
  summaryChapterId,
  summaryLine,
} from '../mysteries/summary';
import { KeptTexts } from '../notes/KeptTexts';
import styles from './mystery-detail.module.css';

/** Above the reading line there is room for "7", "P" or "I1" only. */
const shortLabel = (chapter: Chapter) =>
  chapter.kind === 'chapter' && chapter.number !== null
    ? String(chapter.number)
    : `${chapterLabel(chapter).charAt(0)}${chapter.number ?? ''}`;

const ClueRow = ({
  bookId,
  clue,
  text,
  onDelete,
}: {
  bookId: Id;
  clue: Clue;
  /** The text of the clue, with links to cards. */
  text: RichText;
  onDelete(): void;
}) => {
  const chapterName = useChapterName(useChapter(clue.chapterId));
  return (
    <div className={styles.clue}>
      <div className={styles.clueText}>
        <p>
          <RichTextView value={text} bookId={bookId} />
        </p>
        {clue.quote && (clue.origin === 'user' || clue.quote !== clue.text) && (
          <blockquote className={styles.quote}>{quoted(clue.quote)}</blockquote>
        )}
      </div>
      <div className={styles.clueSide}>
        <ChapterRef chapterId={clue.chapterId} />
        {clue.origin === 'user' && (
          <IconButton
            icon={TrashIcon}
            size={18}
            label={`Delete your clue${chapterName ? ` from ${chapterName}` : ''}`}
            onClick={onDelete}
          />
        )}
      </div>
    </div>
  );
};

interface ClueDraft {
  text: string;
  quote: string;
  /** Null until the reader has written or chosen something. */
  chapterId: Id | null;
}

const ClueForm = ({
  mysteryId,
  chapters,
  editor,
}: {
  mysteryId: Id;
  chapters: Chapter[];
  editor: Editor<ClueDraft>;
}) => {
  const { dispatch } = useOps();
  const read = chapters.filter((chapter) => chapter.read);
  const draft = editor.value ?? { text: '', quote: '', chapterId: null };
  const { text, quote } = draft;
  // The chosen chapter may have been unticked since.
  const chosen = read.find((chapter) => chapter.id === draft.chapterId) ?? furthestRead(chapters);
  const chapterId = chosen?.id ?? '';
  const change = (next: Partial<ClueDraft>) =>
    editor.save({ ...draft, chapterId: draft.chapterId ?? chapterId, ...next });
  const ready = text.trim() !== '' && chapterId !== '';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    dispatch({
      type: 'clue.add',
      payload: { clueId: newId(), mysteryId, chapterId, text: text.trim(), quote: quote.trim() || null },
    });
    editor.close();
  };
  if (read.length === 0) {
    return (
      <StatusMessage secondary={editor.value ? undefined : { label: 'Cancel', onClick: editor.close }}>
        Tick a chapter first. A clue belongs to a chapter you have read.
      </StatusMessage>
    );
  }
  return (
    <form className={styles.form} onSubmit={submit}>
      <TextField
        label="What did you notice?"
        value={text}
        onChange={(value) => change({ text: value })}
        maxLength={2000}
        multiline
      />
      <SelectField label="Chapter" value={chapterId} onChange={(id) => change({ chapterId: id })}>
        {read.map((chapter) => (
          <option key={chapter.id} value={chapter.id}>
            {chapterHeading(chapter)}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Quote from the book (optional)"
        value={quote}
        onChange={(value) => change({ quote: value })}
        maxLength={400}
      />
      <div className={styles.buttons}>
        <Button variant="small" type="submit" disabled={!ready}>
          Save clue
        </Button>
        <DiscardButton typed={text !== '' || quote !== ''} onDiscard={editor.close} />
      </div>
    </form>
  );
};

const Clues = ({
  bookId,
  view,
  chapters,
  editor,
}: {
  bookId: Id;
  view: MysteryView;
  chapters: Chapter[];
  editor: Editor<ClueDraft>;
}) => {
  const { mystery } = view;
  const texts = useNamedTexts(
    bookId,
    useMemo(() => mystery.clues.map(({ text }) => ({ text, marks: [] })), [mystery.clues]),
  );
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
          {mystery.clues.map((clue, index) => (
            <ClueRow
              key={clue.id}
              bookId={bookId}
              clue={clue}
              text={texts[index] ?? { text: clue.text, marks: [] }}
              onDelete={() => setDoomed(clue.id)}
            />
          ))}
        </RowList>
      )}
      <InPlace editor={editor} icon={PlusIcon} label="Add clue">
        <ClueForm mysteryId={mystery.id} chapters={chapters} editor={editor} />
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

const RelatedCard = ({ card, to }: { card: Card; to: string }) => (
  <CardTile name={card.name} imageUrl={useThumb(card.heroImageId)} to={to} />
);

const Sources = ({ chapterIds }: { chapterIds: Id[] }) =>
  [...new Set(chapterIds)].map((chapterId) => <ChapterRef key={chapterId} chapterId={chapterId} />);

const Detail = ({ bookId, view }: { bookId: Id; view: MysteryView }) => {
  const { mystery, cards, notes } = view;
  const { dispatch } = useOps();
  const navigate = useNavigate();
  const { query } = useViewParam();
  const chapters = useChapters(bookId);
  const chapterName = useChapterName(useChapter(summaryChapterId(mystery)));
  const [deleting, setDeleting] = useState(false);
  const solved = mystery.status === 'solved';
  const proposal = proposedAnswer(mystery);
  const accepted = acceptedAnswer(mystery);
  const answerText = (accepted ?? proposal)?.text ?? '';
  const [answer = { text: answerText, marks: [] }] = useNamedTexts(
    bookId,
    useMemo(() => [{ text: answerText, marks: [] }], [answerText]),
  );
  const unseen = hasNewClue(mystery);
  const { id: mysteryId, theory } = mystery;
  const clueEditor = useEditor<ClueDraft>(`mystery.clue.${mysteryId}`);
  const theoryEditor = useEditor<TextDraft>(`mystery.theory.${mysteryId}`);
  const answerEditor = useEditor<TextDraft>(`mystery.answer.${mysteryId}`);
  const questionEditor = useEditor<TextDraft>(`mystery.question.${mysteryId}`);

  useEffect(() => {
    if (unseen) dispatch({ type: 'seen.mark', payload: { targetType: 'mystery', targetIds: [mysteryId] } });
  }, [unseen, mysteryId, dispatch]);

  const subtitle = proposal ? 'Needs review' : summaryLine(mystery, chapterName);

  return (
    <>
      <ScreenTitle detail={subtitle}>{mystery.question}</ScreenTitle>

      {solved ? (
        <Section title="Answer" space={26} gap={6}>
          {mystery.readerAnswer ? (
            <p className={styles.answer}>{mystery.readerAnswer}</p>
          ) : accepted ? (
            <>
              <p className={styles.answer}>
                <RichTextView value={answer} bookId={bookId} />
              </p>
              <Sources chapterIds={accepted.sources.map((source) => source.chapterId)} />
            </>
          ) : (
            <p className={styles.help}>No answer written down.</p>
          )}
        </Section>
      ) : proposal ? (
        <Section title="Suggested answer" space={26} gap={6}>
          <p className={styles.answer}>
            <RichTextView value={answer} bookId={bookId} />
          </p>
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
      ) : null}
      {/* An answer that arrives takes the place of the clues, but never of a clue that is being written. */}
      {chapters && ((!solved && !proposal) || clueEditor.isOpen) && (
        <Clues bookId={bookId} view={view} chapters={chapters} editor={clueEditor} />
      )}

      {cards.length > 0 && (
        <Section title={cards.length === 1 ? 'Related card' : 'Related cards'} space={32} gap={10}>
          <CardGrid>
            {cards.map((card) => (
              <li key={card.id}>
                <RelatedCard card={card} to={paths.cardDetail(bookId, card.id)} />
              </li>
            ))}
          </CardGrid>
        </Section>
      )}

      <Section title="My theory" space={32} gap={12}>
        {theory ? <p className={styles.theory}>{theory}</p> : <p className={styles.help}>No theory yet.</p>}
        {(!solved || theoryEditor.isOpen) && (
          <InPlace
            editor={theoryEditor}
            icon={PencilSimpleIcon}
            label={theory ? 'Edit theory' : 'Write a theory'}
          >
            <TextForm
              editor={theoryEditor}
              label="Your theory"
              initial={theory ?? ''}
              maxLength={20_000}
              allowEmpty={theory !== null}
              submitLabel="Save theory"
              onSubmit={(text, was) =>
                dispatch({
                  type: 'mystery.write_theory',
                  payload: { mysteryId, theory: text || null, was: was || null },
                })
              }
            />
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
        {((!proposal && !solved) || answerEditor.isOpen) && (
          <InPlace editor={answerEditor} icon={CheckIcon} label="Mark as solved">
            <TextForm
              editor={answerEditor}
              label="Answer (optional)"
              maxLength={4000}
              allowEmpty
              submitLabel="Mark as solved"
              onSubmit={(text) =>
                dispatch({
                  type: 'mystery.set_status',
                  payload: { mysteryId, status: 'solved', answer: text || null },
                })
              }
            />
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
          <InPlace editor={questionEditor} icon={PencilSimpleIcon} label="Edit question">
            <TextForm
              editor={questionEditor}
              label="Question"
              initial={mystery.question}
              maxLength={1000}
              submitLabel="Save question"
              onSubmit={(question) =>
                dispatch({ type: 'mystery.edit_question', payload: { mysteryId, question } })
              }
            />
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
          for (const editor of [clueEditor, theoryEditor, answerEditor, questionEditor]) editor.close();
          dispatch({ type: 'mystery.delete', payload: { mysteryId } });
          navigate(`${paths.mysteries(bookId)}${query}`, { replace: true, state: { gone: mysteryId } });
        }}
      />
    </>
  );
};

/** What the reader was writing here when the mystery went away. */
const Unsaved = ({ bookId, mysteryId }: { bookId: Id; mysteryId: Id }) => {
  const clue = useDraft<ClueDraft>(`mystery.clue.${mysteryId}`);
  const theory = useDraft<TextDraft>(`mystery.theory.${mysteryId}`);
  const answer = useDraft<TextDraft>(`mystery.answer.${mysteryId}`);
  const question = useDraft<TextDraft>(`mystery.question.${mysteryId}`);
  const clueText = clue.value && [clue.value.text, clue.value.quote].filter(Boolean).join('\n\n');
  return (
    <KeptTexts
      bookId={bookId}
      texts={[
        { key: 'clue', text: clueText ?? undefined, clear: clue.clear },
        { key: 'theory', text: theory.value?.text, clear: theory.clear },
        { key: 'answer', text: answer.value?.text, clear: answer.clear },
        { key: 'question', text: question.value?.text, clear: question.clear },
      ]}
    />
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
        <>
          <EmptyState
            title="This mystery is not available."
            detail="It was deleted, or it belongs to a chapter that is not ticked."
            action={<TextLink to={list}>See all mysteries</TextLink>}
          />
          <Unsaved bookId={bookId} mysteryId={mysteryId} />
        </>
      ) : (
        view && <Detail key={mysteryId} bookId={bookId} view={view} />
      )}
    </MysteryPage>
  );
};
