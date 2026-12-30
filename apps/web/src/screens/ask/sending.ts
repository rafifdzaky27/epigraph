import { type Id, newId } from '@epigraph/shared';
import { useEffect } from 'react';
import type { AskView } from '../../data';
import { dropUnsent, putUnsent, rememberSuggested, type Unsent, useUnsent } from './storage';

/** Sends questions and keeps those that did not arrive. */
export const useSending = (place: string, view: Pick<AskView, 'questions' | 'ask'>) => {
  const stored = useUnsent(place);
  const arrived = (entry: Unsent) =>
    view.questions.find((question) => question.text === entry.text && !entry.knownIds.includes(question.id));
  useEffect(() => {
    for (const entry of stored) {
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
  return { unsent: stored.filter((entry) => !arrived(entry)), send };
};
