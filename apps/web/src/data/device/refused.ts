import type { Op } from '@epigraph/shared';
import type { RefusedText } from '../types';

/** What the reader wrote in an operation, or null when it holds no text. */
export const textOf = (op: Op): Pick<RefusedText, 'kind' | 'text'> | null => {
  const written = (kind: RefusedText['kind'], text: string | null) => (text === null ? null : { kind, text });
  switch (op.type) {
    case 'note.add':
    case 'note.edit':
      return written('note', op.payload.text);
    case 'mystery.add':
    case 'mystery.edit_question':
      return written('mystery', op.payload.question);
    case 'mystery.write_theory':
      return written('theory', op.payload.theory);
    case 'mystery.set_status':
      return written('answer', op.payload.answer);
    case 'clue.add': {
      const { text, quote } = op.payload;
      return written('clue', quote ? `${text}\n\n“${quote}”` : text);
    }
    case 'card.edit_name':
      return written('name', op.payload.name);
    case 'card.edit_aliases':
      return written('aliases', op.payload.aliases?.join(', ') ?? null);
    case 'card.edit_summary':
      return written('summary', op.payload.summary);
    default:
      return null;
  }
};
