import { type Chapter, chapterLabel, furthestRead, type Id, newId, scopeSentence } from '@epigraph/shared';
import { ListChecksIcon } from '@phosphor-icons/react/dist/csr/ListChecks';
import { LockSimpleIcon } from '@phosphor-icons/react/dist/csr/LockSimple';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';
import { type AskView, useAsk, useBook, useChapters, useSession, useStatus } from '../../data';
import { paths } from '../../routes';
import {
  ConnectionBanner,
  ListRow,
  Page,
  QuestionField,
  RowList,
  ScreenTitle,
  StatusMessage,
} from '../../ui';
import { Exchange, UnsentExchange } from '../message';
import styles from './ask.module.css';
import { dropUnsent, loadDraft, putUnsent, saveDraft, type Unsent, useUnsent } from './storage';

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
  const unsent = useUnsent(bookId);
  const [params, setParams] = useSearchParams();
  const session = useSession();
  const status = useStatus();
  // A question in the address fills the field once. From then on it is the draft.
  const [field, setField] = useState(() => {
    const asked = params.get('q');
    if (asked) saveDraft(bookId, asked);
    return { text: asked ?? loadDraft(bookId), version: 0 };
  });
  useEffect(() => {
    if (params.has('q')) setParams({}, { replace: true });
  }, [params, setParams]);

  const arrived = (entry: Unsent) =>
    view.questions.some((question) => question.text === entry.text && !entry.knownIds.includes(question.id));
  const waiting = unsent.filter((entry) => !arrived(entry));
  useEffect(() => {
    for (const entry of unsent) if (arrived(entry)) dropUnsent(bookId, entry.key);
  });

  const send = (text: string, key: string = newId()) => {
    const entry = { key, text, knownIds: view.questions.map((question) => question.id), sending: true };
    putUnsent(bookId, entry);
    view.ask(text).then(
      () => dropUnsent(bookId, key),
      () => putUnsent(bookId, { ...entry, sending: false }),
    );
  };

  const edit = (entry: Unsent) => {
    const draft = loadDraft(bookId);
    const text = draft ? `${draft} ${entry.text}` : entry.text;
    saveDraft(bookId, text);
    setField((now) => ({ text, version: now.version + 1 }));
    dropUnsent(bookId, entry.key);
  };

  const count = view.questions.length + waiting.length;
  const newest = waiting.at(-1)?.key ?? view.questions.at(-1)?.id;
  const newestRef = useShowNewest(newest, count);
  const last = furthestRead(chapters);
  const busy =
    waiting.some((entry) => entry.sending) || view.questions.some((question) => question.state === 'running');
  const canAsk = view.scope !== null && session?.features.ask !== false;

  const dock = canAsk && last && (
    // The field reports its text here, so that it survives a change of screen and a reload.
    <div onChange={(event) => saveDraft(bookId, (event.target as HTMLInputElement).value)}>
      <QuestionField
        key={field.version}
        placeholder={`Ask about anything up to ${chapterLabel(last)}`}
        initialValue={field.text}
        busy={busy}
        onSubmit={(text) => {
          saveDraft(bookId, '');
          send(text);
        }}
      />
    </div>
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
              question={question}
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
              onSend={() => send(entry.text, entry.key)}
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
        {canAsk && count === 0 && view.suggestions.length > 0 && (
          <section aria-label="Suggested questions">
            <RowList gap={14}>
              {view.suggestions.slice(0, 3).map((suggestion) => (
                <ListRow key={suggestion} title={suggestion} onClick={() => send(suggestion)} />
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
            This book is not on this device.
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
