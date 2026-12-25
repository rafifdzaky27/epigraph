import type { Id, NoteTarget } from '@epigraph/shared';
import { type Draft, useDraft } from '../../ui';

export interface NoteLink {
  type: NoteTarget;
  id: Id;
}

export interface NoteDraft {
  text: string;
  link: NoteLink;
  /** The saved text when the reader began. The server compares it, so that no other change is lost. */
  was: string;
}

/** A note has one draft, wherever it is written. Without `noteId` it is the new note about `about`. */
export const useNoteDraft = (noteId: Id | null, about: NoteLink): Draft<NoteDraft> =>
  useDraft<NoteDraft>(noteId ? `note.${noteId}` : `note.new.${about.type}.${about.id}`);
