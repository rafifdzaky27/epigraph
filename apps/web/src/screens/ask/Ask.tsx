import {
  type Chapter,
  chapterLabel,
  furthestRead,
  type Id,
  newId,
  readChapters,
  scopeSentence,
} from '@epigraph/shared';
import { ListChecksIcon } from '@phosphor-icons/react/dist/csr/ListChecks';
import { LockSimpleIcon } from '@phosphor-icons/react/dist/csr/LockSimple';
import { useEffect, useRef } from 'react';
import { useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';
import { type AskView, useAsk, useBook, useChapters, useRecap, useSession, useStatus } from '../../data';
import { paths } from '../../routes';
import {
  ConnectionBanner,
  cx,
  ListRow,
  Page,
  QuestionField,
  RowList,
  ScreenTitle,
  StatusMessage,
} from '../../ui';
import { Exchange, UnsentExchange } from '../message';
import styles from './ask.module.css';
import {
  dropUnsent,
  placeOf,
  putUnsent,
  rememberSuggested,
  suggestedDeps,
  type Unsent,
  useQuestionDraft,
  useUnsent,
} from './storage';

/** The newest exchange is brought into view when the screen opens and when a question is added. */
const useShowNewest = (newest: string | undefined, count: number) => {
  const ref = useRef<HTMLDivElement>(null);
  const returning = useNavigationType() === 'POP';
  const seen = useRef<string>(undefined);
  useEffect(() => {
    if (!newest) return;
    const first = seen.current === undefined;
    seen.current = newest;
    // Going back keeps the place the reader left, and one short exchange needs no scrolling.
    if (count < 2 || (first && returning)) return;
    ref.current?.scrollIntoView?.({ block: 'start' });
  }, [newest, count, returning]);
  return ref;
};

const Conversation = ({ bookId, view, chapters }: { bookId: Id; view: AskView; chapters: Chapter[] }) => {
  const [params, setParams] = useSearchParams();
  const session = useSession();
  const status = useStatus();
  const place = placeOf(session?.user.id ?? '', bookId);
  const unsent = useUnsent(place);
  const draft = useQuestionDraft(bookId, chapters);
  const fill = (text: string, deps: Id[] = []) =>
    draft.save([draft.value, text].filter(Boolean).join(' '), [...draft.deps, ...deps]);

  // The suggestions come from the recap of the latest read chapter.
  const read = readChapters(chapters);
  const source = useRecap(read.at(-1)?.id ?? '')?.recap?.deps;
  const isTicked = (deps: Id[] = []) => deps.every((id) => read.some((chapter) => chapter.id === id));
  const behind = suggestedDeps(place);

  // A question in the address goes into the field once, behind what waits there.
  const asked = params.get('q');
  useEffect(() => {
    if (asked === null) return;
    if (asked && !draft.value?.includes(asked)) fill(asked);
    setParams({}, { replace: true });
  });

  const arrived = (entry: Unsent) =>
    view.questions.find((question) => question.text === entry.text && !entry.knownIds.includes(question.id));
  const waiting = unsent.filter((entry) => !arrived(entry) && isTicked(entry.deps));
  useEffect(() => {
    for (const entry of unsent) {
      const question = arrived(entry);
      if (!question) continue;
      if (entry.deps) rememberSuggested(place, question.id, entry.deps);
      dropUnsent(place, entry.key);
    }
  });

  const send = (text: string, deps?: Id[], key: string = newId()) => {
    const knownIds = view.questions.map((question) => question.id);
    const entry = { key, text, knownIds, sending: true, ...(deps && { deps }) };
    putUnsent(place, entry);
    view.ask(text).then(
      (question) => {
        if (deps) rememberSuggested(place, question.id, deps);
        dropUnsent(place, key);
      },
      () => putUnsent(place, { ...entry, sending: false }),
    );
  };

  const edit = (entry: Unsent) => {
    fill(entry.text, entry.deps);
    dropUnsent(place, entry.key);
  };

  const count = view.questions.length + waiting.length;
  const newest = waiting.at(-1)?.key ?? view.questions.at(-1)?.id;
  const newestRef = useShowNewest(newest, count);
  const last = furthestRead(chapters);
  const busy =
    waiting.some((entry) => entry.sending) || view.questions.some((question) => question.state === 'running');
  const canAsk = view.scope !== null && session?.features.ask !== false;
  // A suggestion that was asked stands above with its answer.
  const known = new Set([...view.questions, ...waiting].map(({ text }) => text));
  const suggestions = busy ? [] : view.suggestions.filter((text) => !known.has(text)).slice(0, 3);

  const dock = canAsk && last && (
    <QuestionField
      placeholder={`Ask about anything up to ${chapterLabel(last)}`}
      value={draft.value ?? ''}
      onChange={(text) => (text ? draft.save(text, draft.deps) : draft.clear())}
      busy={busy}
      onSubmit={(text) => {
        send(text, draft.deps.length > 0 ? [...draft.deps] : undefined);
        draft.clear();
      }}
    />
  );

  return (
    <Page title="Ask" banner="none" {...(dock ? { dock } : {})}>
      <ScreenTitle detail={view.scope && scopeSentence(view.scope)}>Ask</ScreenTitle>
      <div className={styles.banner}>
        <ConnectionBanner />
      </div>
      <div className={styles.conversation}>
        {view.questions.map((question) => (
          <div key={question.id} ref={question.id === newest ? newestRef : null} className={styles.item}>
            <Exchange
              question={
                isTicked(behind[question.id])
                  ? question
                  : { ...question, text: 'A suggested question', state: 'hidden', answer: null }
              }
              bookId={bookId}
              chapters={chapters}
              ai={status?.ai}
              onCancel={view.cancel}
              onRetry={view.retry}
            />
          </div>
        ))}
        {waiting.map((entry) => (
          <div key={entry.key} ref={entry.key === newest ? newestRef : null} className={styles.item}>
            <UnsentExchange
              text={entry.text}
              sending={entry.sending}
              chapters={chapters}
              onSend={() => send(entry.text, entry.deps, entry.key)}
              onEdit={canAsk ? () => edit(entry) : undefined}
            />
          </div>
        ))}
        {view.scope === null && (
          <StatusMessage
            icon={LockSimpleIcon}
            primary={{ label: 'Open chapters', to: paths.chapters(bookId) }}
          >
            Tick the chapters you have read, then you can ask about them.
          </StatusMessage>
        )}
        {session?.features.ask === false && (
          <StatusMessage icon={ListChecksIcon}>Asking is not available on this server.</StatusMessage>
        )}
        {canAsk && suggestions.length > 0 && (
          <section aria-label="Suggested questions" className={cx(count > 0 && styles.more)}>
            <h2 className="t-heading">{count > 0 ? 'You could also ask' : 'You could ask'}</h2>
            <RowList gap={14}>
              {suggestions.map((suggestion) => (
                <ListRow key={suggestion} title={suggestion} onClick={() => send(suggestion, source ?? [])} />
              ))}
            </RowList>
          </section>
        )}
        {canAsk && count === 0 && view.suggestions.length === 0 && (
          <p className="t-body">No questions yet. Answers come only from the chapters you have ticked.</p>
        )}
      </div>
    </Page>
  );
};

export const Ask = () => {
  const bookId = useParams().bookId ?? '';
  const book = useBook(bookId);
  const view = useAsk(bookId);
  const chapters = useChapters(bookId);
  const navigate = useNavigate();

  if (book === null) {
    return (
      <Page title="Ask">
        <ScreenTitle>Ask</ScreenTitle>
        <div className={styles.conversation}>
          <StatusMessage primary={{ label: 'Open library', onClick: () => navigate(paths.library()) }}>
            This book is not in your library.
          </StatusMessage>
        </div>
      </Page>
    );
  }
  if (!view || !chapters) {
    return (
      <Page title="Ask">
        <ScreenTitle>Ask</ScreenTitle>
      </Page>
    );
  }
  return <Conversation key={bookId} bookId={bookId} view={view} chapters={chapters} />;
};
