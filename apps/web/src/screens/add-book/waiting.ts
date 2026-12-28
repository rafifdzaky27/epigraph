import type { AiMode, BookDraft, Id } from '@epigraph/shared';
import { useDraft } from '../../ui';
import type { Corrections, SeriesInput } from './draft';

export interface Choices {
  step: 'check' | 'correct' | 'series' | 'position' | 'mode';
  corrections: Corrections;
  series: SeriesInput | null;
  ticked: Id[];
  /** Missing in choices that an earlier version saved. */
  aiMode?: AiMode;
}

/** They wait on the device, because the reader looks up the chapter in another app and the page may end. */
export const useChoices = (draftId: Id) => useDraft<Choices>(`book.${draftId}`);

/** The upload that was not finished on this device. The server has the book, but lists it nowhere. */
export const useWaitingBook = () => useDraft<Pick<BookDraft, 'id' | 'title'>>('waiting-book');
