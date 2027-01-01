import { type Chapter, type Id, type Question, scopeSentence } from '@epigraph/shared';
import { useEffect, useRef, useState } from 'react';
import { type AskView, useAsk, useSession, useStatus } from '../../data';
import { paths } from '../../routes';
import { Button, ConnectionBanner, QuestionField, quoted, StatusMessage } from '../../ui';
import { useSending } from '../ask/sending';
import { dropUnsent, placeOf, suggestedDeps, useQuestionDraft } from '../ask/storage';
import { Exchange, UnsentExchange } from '../message';
import { Panel } from './Panel';
import styles from './panel.module.css';

/** What a question is about. */
export type Subject = { type: 'quote'; text: string } | { type: 'name'; name: string } | null;

const about = (quote: string) => `${quoted(quote)}\n`;
/** The sentence stands above, so it is not repeated in every question. */
const withoutQuote = (text: string, subject: Subject) =>
  subject?.type === 'quote' && text.startsWith(about(subject.text))
    ? text.slice(about(subject.text).length)
    : text;

const QUICK: Record<'quote' | 'name', (name: string) => string[]> = {
  quote: () => ['What does this mean?', 'What do I already know about this?'],
  name: (name) => [`Who is ${name}?`, `What happened to ${name} so far?`],
};

interface AskPanelProps {
  bookId: Id;
  chapters: Chapter[];
  subject: Subject;
  isBeside: boolean;
  onClose(): void;
}

const Asking = ({
  bookId,
  chapters,
  subject,
  isBeside,
  onClose,
  view,
}: AskPanelProps & { view: AskView }) => {
  const session = useSession();
  const status = useStatus();
  const place = placeOf(session?.user.id ?? '', bookId);
  const { unsent, send } = useSending(place, view);
  const draft = useQuestionDraft(bookId, chapters);
  // What was asked before stands above, and the words that this is about come after it.
  const [before] = useState(() => new Set(view.questions.map(({ id }) => id)));
  const earlier = view.questions.filter(({ id }) => before.has(id));
  const asked = view.questions.filter(({ id }) => !before.has(id));
  const newest = unsent.at(-1)?.key ?? asked.at(-1)?.id ?? (subject ? 'subject' : earlier.at(-1)?.id);
  const newestRef = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for every new exchange.
  useEffect(() => {
    const element = newestRef.current;
    const box = element?.closest<HTMLElement>('[data-panel-body]');
    // Not `scrollIntoView`, which can move the pages behind the panel too.
    if (element && box)
      box.scrollTop += element.getBoundingClientRect().top - box.getBoundingClientRect().top;
  }, [newest]);
  const isBusy =
    unsent.some(({ sending }) => sending) || view.questions.some(({ state }) => state === 'running');
  const isFirst = asked.length === 0 && unsent.length === 0;
  const canAsk = view.scope !== null && session?.features.ask !== false;
  const ask = (question: string) =>
    send(subject?.type === 'quote' ? about(subject.text) + question : question);
  const behind = suggestedDeps(place);
  const isTicked = (deps: Id[] = []) => deps.every((id) => chapters.some((row) => row.id === id && row.read));
  const shown = (question: Question): Question =>
    isTicked(behind[question.id])
      ? { ...question, text: withoutQuote(question.text, subject) }
      : { ...question, text: 'A suggested question', state: 'hidden', answer: null };
  const exchange = (question: Question) => (
    <div key={question.id} ref={question.id === newest ? newestRef : null}>
      <Exchange
        question={shown(question)}
        bookId={bookId}
        chapters={chapters}
        ai={status?.ai}
        onCancel={view.cancel}
        onRetry={view.retry}
      />
    </div>
  );
  return (
    <Panel
      title="Ask"
      isBeside={isBeside}
      isTall
      onClose={onClose}
      foot={
        canAsk && (
          <>
            {view.scope && <p className={`t-small ${styles.scope}`}>{scopeSentence(view.scope)}</p>}
            <QuestionField
              placeholder={isFirst && earlier.length === 0 ? 'Ask a question' : 'Ask something else'}
              value={draft.value ?? ''}
              onChange={(text) => (text ? draft.save(text, draft.deps) : draft.clear())}
              busy={isBusy}
              onSubmit={(text) => {
                ask(text);
                draft.clear();
              }}
            />
          </>
        )
      }
    >
      <div className={styles.stack}>
        <ConnectionBanner />
        {earlier.map(exchange)}
        {!canAsk && (
          <StatusMessage primary={{ label: 'Open chapters', to: paths.chapters(bookId) }}>
            {view.scope === null
              ? 'Mark a chapter as read first. Answers come only from the chapters you have read.'
              : 'Asking is not available on this server.'}
          </StatusMessage>
        )}
        {subject && (
          <div ref={newest === 'subject' ? newestRef : null} className={styles.stack}>
            {subject.type === 'quote' && (
              <blockquote className={styles.quote}>{quoted(subject.text)}</blockquote>
            )}
            {canAsk && isFirst && (
              <div className={styles.quick}>
                {QUICK[subject.type](subject.type === 'name' ? subject.name : '').map((question) => (
                  <Button key={question} variant="outline" compact onClick={() => ask(question)}>
                    {question}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
        {asked.map(exchange)}
        {unsent.map((entry) => (
          <div key={entry.key} ref={entry.key === newest ? newestRef : null}>
            <UnsentExchange
              text={withoutQuote(entry.text, subject)}
              sending={entry.sending}
              chapters={chapters}
              onSend={() => send(entry.text, entry.deps, entry.key)}
              onEdit={() => {
                draft.save(withoutQuote(entry.text, subject), entry.deps ?? []);
                dropUnsent(place, entry.key);
              }}
            />
          </div>
        ))}
      </div>
    </Panel>
  );
};

/** Ask without leaving the page. The questions are kept in Ask like all others. */
export const AskPanel = (props: AskPanelProps) => {
  const view = useAsk(props.bookId);
  return view ? <Asking {...props} view={view} /> : null;
};
