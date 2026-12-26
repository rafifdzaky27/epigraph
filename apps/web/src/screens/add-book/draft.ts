import {
  type ChapterKind,
  type ConfirmBook,
  type DraftChapter,
  type Id,
  type SeriesChoice,
  SeriesPlace,
} from '@epigraph/shared';

export interface Correction {
  kind: ChapterKind;
  number: number | null;
  included: boolean;
}

export type Corrections = Record<Id, Correction>;

export const corrected = (chapters: readonly DraftChapter[], corrections: Corrections): DraftChapter[] =>
  chapters.map((chapter) => ({ ...chapter, ...corrections[chapter.id] }));

/** Only what differs from the file, as the server expects it. */
export const changes = (
  chapters: readonly DraftChapter[],
  corrections: Corrections,
): ConfirmBook['corrections'] =>
  chapters.flatMap((chapter) => {
    const edit = corrections[chapter.id];
    if (!edit) return [];
    const changed = {
      ...(edit.kind !== chapter.kind && { kind: edit.kind }),
      ...(edit.number !== chapter.number && { number: edit.number }),
      ...(edit.included !== chapter.included && { included: edit.included }),
    };
    return Object.keys(changed).length > 0 ? [{ chapterId: chapter.id, ...changed }] : [];
  });

/**
 * A tick behind the furthest one fills that one gap. A tick beyond it means "I have read up to here".
 * Unticking removes one chapter only.
 */
export const toggleTick = (chapters: readonly DraftChapter[], ticked: ReadonlySet<Id>, id: Id): Set<Id> => {
  const next = new Set(ticked);
  if (next.delete(id)) return next;
  const target = chapters.find((chapter) => chapter.id === id);
  if (!target) return next;
  const furthest = Math.max(-1, ...chapters.filter((c) => ticked.has(c.id)).map((c) => c.ord));
  if (target.ord < furthest) return next.add(id);
  for (const chapter of chapters) {
    if (chapter.ord > furthest && chapter.ord <= target.ord) next.add(chapter.id);
  }
  return next;
};

export interface SeriesInput {
  choice: 'existing' | 'new' | 'none';
  seriesId: Id | null;
  name: string;
  /** As typed. */
  number: string;
}

/** The number as typed, also "2,5" and a prequel at 0. Null when it is none. */
export const placeOf = (typed: string): number | null => {
  const text = typed.trim().replace(',', '.');
  return text === '' ? null : (SeriesPlace.safeParse(Number(text)).data ?? null);
};

/** Null while something is still missing. */
export const seriesChoice = ({ choice, seriesId, name, number }: SeriesInput): SeriesChoice | null => {
  if (choice === 'none') return { kind: 'none' };
  const value = placeOf(number);
  if (value === null) return null;
  if (choice === 'existing') return seriesId ? { kind: 'existing', seriesId, number: value } : null;
  return name.trim() ? { kind: 'new', name: name.trim(), number: value } : null;
};

/** An EPUB names its type at the very start. For a file that the server could not read. */
export const isEpub = async (file: Blob): Promise<boolean> =>
  (await file.slice(0, 100).text()).includes('application/epub+zip');
