import { type Chapter, type Id, type Question, scopeSentence } from '@epigraph/shared';
import { useState } from 'react';
import { type AskView, useAsk, useSession, useStatus } from '../../data';
import { paths } from '../../routes';
import { Button, ConnectionBanner, QuestionField, quoted, StatusMessage } from '../../ui';
import { useSending } from '../ask/sending';
import { dropUnsent, placeOf } from '../ask/storage';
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
  const [text, setText] = useState('');
  // Earlier questions are in Ask. Here the page is what matters.
  const [before] = useState(() => new Set(view.questions.map(({ id }) => id)));
  const asked = view.questions.filter(({ id }) => !before.has(id));
  const isBusy = unsent.some(({ sending }) => sending) || asked.some(({ state }) => state === 'running');
  const isFirst = asked.length === 0 && unsent.length === 0;
  const canAsk = view.scope !== null && session?.features.ask !== false;
  const ask = (question: string) =>
    send(subject?.type === 'quote' ? about(subject.text) + question : question);
  const shown = (question: Question): Question => ({
    ...question,
    text: withoutQuote(question.text, subject),
  });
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
              placeholder={isFirst ? 'Ask a question' : 'Ask something else'}
              value={text}
              onChange={setText}
              busy={isBusy}
              onSubmit={ask}
            />
          </>
        )
      }
    >
      <div className={styles.stack}>
        {subject?.type === 'quote' && (
          <blockquote className={styles.quote}>{quoted(subject.text)}</blockquote>
        )}
        <ConnectionBanner />
        {!canAsk && (
          <StatusMessage primary={{ label: 'Open chapters', to: paths.chapters(bookId) }}>
            {view.scope === null
              ? 'Mark a chapter as read first. Answers come only from the chapters you have read.'
              : 'Asking is not available on this server.'}
          </StatusMessage>
        )}
        {canAsk && isFirst && subject && (
          <div className={styles.quick}>
            {QUICK[subject.type](subject.type === 'name' ? subject.name : '').map((question) => (
              <Button key={question} variant="outline" compact onClick={() => ask(question)}>
                {question}
              </Button>
            ))}
          </div>
        )}
        {asked.map((question) => (
          <Exchange
            key={question.id}
            question={shown(question)}
            bookId={bookId}
            chapters={chapters}
            ai={status?.ai}
            onCancel={view.cancel}
            onRetry={view.retry}
          />
        ))}
        {unsent.map((entry) => (
          <UnsentExchange
            key={entry.key}
            text={withoutQuote(entry.text, subject)}
            sending={entry.sending}
            chapters={chapters}
            onSend={() => send(entry.text, entry.deps, entry.key)}
            onEdit={() => {
              setText(withoutQuote(entry.text, subject));
              dropUnsent(place, entry.key);
            }}
          />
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
