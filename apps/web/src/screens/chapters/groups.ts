import { type Chapter, chapterLabel, inReadingOrder } from '@epigraph/shared';

export type Grouped = Pick<Chapter, 'id' | 'ord' | 'kind' | 'number' | 'part' | 'read'>;

export interface Group<T> {
  key: string;
  /** `single` is one chapter outside of any part and has no head. */
  type: 'single' | 'part' | 'interludes';
  part: number | null;
  chapters: T[];
}

/**
 * Parts and runs of interludes, in the order in which each one first appears. A part that an interlude
 * interrupts stays one group.
 */
export const groupChapters = <T extends Grouped>(chapters: readonly T[]): Group<T>[] => {
  const groups = new Map<string, Group<T>>();
  let lastPart = 0;
  let lastNumber = 0;
  /** A file with several novels counts its parts from one again. */
  let novel = 1;
  for (const chapter of inReadingOrder(chapters)) {
    const type =
      chapter.kind === 'interlude'
        ? 'interludes'
        : chapter.part !== null && chapter.kind === 'chapter'
          ? 'part'
          : 'single';
    if (type === 'part') {
      const part = chapter.part ?? lastPart;
      const number = chapter.number ?? lastNumber + 1;
      if (part < lastPart || (part === lastPart && number <= lastNumber)) novel += 1;
      lastPart = part;
      lastNumber = number;
    }
    const place = novel === 1 ? `${lastPart}` : `${novel}-${lastPart}`;
    const key =
      type === 'part' ? `part-${place}` : type === 'interludes' ? `interludes-${place}` : chapter.id;
    const group = groups.get(key);
    if (group) group.chapters.push(chapter);
    else groups.set(key, { key, type, part: type === 'part' ? chapter.part : null, chapters: [chapter] });
  }
  return [...groups.values()];
};

const WORDS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

export const partName = (part: number): string => `Part ${WORDS[part - 1] ?? part}`;

export const groupName = <T extends Grouped>({ type, part, chapters }: Group<T>): string => {
  if (type === 'part') return partName(part ?? 1);
  if (type === 'interludes') return 'Interludes';
  return chapterLabel(chapters[0] as T);
};

/**
 * The second line of a group head. How long the last part is stays unsaid, because that tells how much of
 * the book is left.
 */
export const groupRange = <T extends Grouped>(
  group: Group<T>,
  { current, last }: { current: boolean; last: boolean },
): string | undefined => {
  const first = group.chapters[0]?.number;
  const end = group.chapters.at(-1)?.number;
  if (first === undefined || first === null || end === undefined || end === null) return undefined;
  // The row of the only chapter says the same.
  if (group.type !== 'part' && group.type !== 'interludes' && group.chapters.length === 1) return undefined;
  const allRead = group.chapters.every((chapter) => chapter.read);
  if (!allRead && (current || last)) return current ? `From Chapter ${first}` : undefined;
  const range =
    group.type === 'interludes'
      ? first === end
        ? `I-${first}`
        : `I-${first} to I-${end}`
      : first === end
        ? `Chapter ${first}`
        : `Chapters ${first} to ${end}`;
  return allRead ? `${range}, ${group.type === 'part' ? 'all read' : 'read'}` : range;
};

/** The group that holds the reading position: the one with the last read chapter. */
export const currentGroup = <T extends Grouped>(groups: readonly Group<T>[]): Group<T> | null => {
  let found: { group: Group<T>; ord: number } | null = null;
  for (const group of groups) {
    for (const chapter of group.chapters) {
      if (chapter.read && (!found || chapter.ord > found.ord)) found = { group, ord: chapter.ord };
    }
  }
  return found?.group ?? null;
};
