import type { ChapterKind } from '@epigraph/shared';
import type { Block, Content, ContentImage, ContentRule } from './content';
import type { ParsedChapter } from './index';
import { classifyLabel, type Label } from './labels';
import type { SpineItem, TocEntry } from './package';

/**
 * Cuts the spine into sections and decides which of them are chapters. A section starts at a table of
 * contents target, at a chapter heading the table does not list, or at a page before or after the story.
 * It may run over several files, and one file may hold several.
 */

export interface Doc extends SpineItem {
  content: Content;
}

export interface PlacedPicture {
  path: string;
  alt: string | null;
  /** `ord` of the chapter that unlocks it, or null when no chapter follows. */
  chapterOrd: number | null;
  /** It stands on a page before the first chapter. */
  beforeStory: boolean;
}

/** What stands on the pages of one chapter, for reading. The counterpart of `ParsedChapter.text`. */
export interface ChapterBody {
  ord: number;
  /** Pictures from pages before the chapter that belong to no other one, such as a map. */
  before: ContentImage[];
  /** Pictures above the title. */
  above: ContentImage[];
  /** Lines under the title that are neither the title nor the number. */
  subtitles: string[];
  blocks: Block[];
  images: ContentImage[];
  rules: ContentRule[];
}

type PartStart = { number: number | null; title: string | null };

/** The place where a section begins. */
interface Mark {
  doc: number;
  /** Index of the first block of the section. */
  pos: number;
  anchor: string | null;
  label: string | null;
  part: PartStart | null;
  /** A page that only introduces what follows: a part or the interludes. */
  divider: boolean;
  interlude: boolean;
}

interface Section {
  mark: Mark;
  spineIndex: number;
  blocks: Block[];
  images: ContentImage[];
  rules: ContentRule[];
  types: Set<string>;
}

const MAX_HEADING_LENGTH = 120;
/** Bounds the work on a file made of nothing but headings. */
const MAX_HEADING_MARKS = 2000;
/** No chapter opens with more lines of headings than this. */
const MAX_HEADING_LINES = 6;
const LEGAL_TYPES = ['cover', 'titlepage', 'halftitlepage', 'copyright-page', 'toc', 'colophon', 'imprint'];
const MATTER_TYPES = [
  'frontmatter backmatter dedication epigraph acknowledgments foreword preface introduction afterword',
  'appendix glossary index bibliography preview rearnotes footnotes',
]
  .join(' ')
  .split(' ');

const isShort = (block: Block) => block.text.length <= MAX_HEADING_LENGTH;
const countWords = (text: string) => text.match(/\S+/g)?.length ?? 0;
const hasAny = (types: Set<string>, wanted: string[]) => wanted.some((type) => types.has(type));
const storyKey = (label: Extract<Label, { type: 'story' }>) => `${label.kind}:${label.number}`;

/** What a heading or a table entry can be recognised by, the best first. */
const keysOf = (text: string, label: Label | null): string[] => [
  `text:${text.toLowerCase()}`,
  ...(label?.type === 'story' && label.number !== null ? [storyKey(label)] : []),
  ...(label && 'title' in label && label.title ? [`text:${label.title.toLowerCase()}`] : []),
];

/** Finds the block that a table entry means when its link does not name the exact place. */
const createLocator = (docs: Doc[]) => {
  const places = new Map<number, Map<string, number[]>>();
  const placesIn = (doc: number) => {
    const known = places.get(doc);
    if (known) return known;
    const found = new Map<string, number[]>();
    docs[doc]?.content.blocks.forEach((block, pos) => {
      if (!isShort(block)) return;
      const label = classifyLabel(block.text);
      const isHeading = block.heading > 0 || (label?.type === 'story' && label.explicit);
      // Many books set the names of chapters as plain paragraphs, so those count when the whole text is equal.
      for (const key of keysOf(block.text, isHeading ? label : null)) {
        const list = found.get(key) ?? [];
        if (list.length < MAX_HEADING_MARKS) list.push(pos);
        found.set(key, list);
      }
    });
    places.set(doc, found);
    return found;
  };
  return (doc: number, text: string, from: number): number | undefined => {
    for (const key of keysOf(text, classifyLabel(text))) {
      const pos = placesIn(doc)
        .get(key)
        ?.find((candidate) => candidate >= from);
      if (pos !== undefined) return pos;
    }
    return undefined;
  };
};

const tocMarks = (toc: TocEntry[], docs: Doc[]): Mark[] => {
  const marks: Mark[] = [];
  const locate = createLocator(docs);
  /** The furthest place in each file that an entry was put at. */
  const reached = new Map<number, number>();
  const docOf = new Map(docs.map((doc, i) => [doc.path, i]));
  const isStory = (entry: TocEntry) => classifyLabel(entry.label)?.type === 'story';

  // Parts that are not called "Part": two or more unnamed entries that each hold several chapters.
  const groups = toc.filter((e) => !classifyLabel(e.label) && e.children.filter(isStory).length >= 2);
  const namedParts = new Set(groups.length >= 2 ? groups : []);
  let carried: PartStart | null = null;

  const visit = (entries: TocEntry[], interlude: boolean) => {
    for (const entry of entries) {
      const label = classifyLabel(entry.label);
      const interludes = /^interludes?$/i.test(entry.label) && entry.children.length > 0;
      let part: PartStart | null = null;
      if (label?.type === 'part') part = { number: label.number, title: label.title };
      else if (namedParts.has(entry)) part = { number: null, title: entry.label.slice(0, 500) };

      const doc = entry.path === null ? undefined : docOf.get(entry.path);
      if (doc === undefined) {
        carried = part ?? carried;
      } else {
        const found = entry.fragment ? docs[doc]?.content.anchors.get(entry.fragment) : undefined;
        const from = reached.get(doc);
        // Without an exact link the first entry of a file starts at its top, and later ones at their headings.
        const vague = found === undefined && (from !== undefined || entry.fragment !== null);
        const pos = found ?? (vague ? locate(doc, entry.label, from ?? 0) : undefined) ?? 0;
        reached.set(doc, Math.max(pos, from ?? 0));
        marks.push({
          doc,
          pos,
          anchor: found === undefined ? null : entry.fragment,
          label: entry.label || null,
          part: part ?? carried,
          divider: part !== null || interludes,
          interlude: interlude || interludes,
        });
        carried = null;
      }

      if (interludes) visit(entry.children, true);
      else if (label?.type === 'matter') {
        visit(
          entry.children.filter((child) => classifyLabel(child.label)),
          interlude,
        );
      } else if (label?.type !== 'story') visit(entry.children, interlude);
    }
  };
  visit(toc, false);

  // Entries that point to the same place are one section. A chapter wins over the part around it.
  marks.sort((a, b) => a.doc - b.doc || a.pos - b.pos);
  const merged: Mark[] = [];
  for (const mark of marks) {
    const previous = merged.at(-1);
    if (!previous || previous.doc !== mark.doc || previous.pos !== mark.pos) {
      merged.push(mark);
      continue;
    }
    const winner = mark.divider && !previous.divider ? previous : mark;
    const story = [previous, mark].find((m) => m.label && classifyLabel(m.label)?.type === 'story');
    Object.assign(previous, {
      ...(story ?? winner),
      part: previous.part ?? mark.part,
      interlude: previous.interlude || mark.interlude,
    });
  }
  // An anchor on the first paragraph leaves the heading above it, which would end up in the chapter before.
  merged.forEach((mark, i) => {
    const previous = merged[i - 1];
    const follows = previous?.doc === mark.doc;
    // Between a part and its first chapter the headings name the part.
    if (mark.anchor === null || (follows && previous.divider)) return;
    const first = follows ? previous.pos + 1 : 0;
    const blocks = docs[mark.doc]?.content.blocks ?? [];
    while (mark.pos > first && (blocks[mark.pos - 1]?.heading ?? 0) > 0) mark.pos -= 1;
  });
  return merged;
};

const plainMark = (doc: number, pos: number, anchor: string | null, label: string | null): Mark => ({
  doc,
  pos,
  anchor,
  label,
  part: null,
  divider: false,
  interlude: false,
});

/** Chapter headings that the table of contents does not cover. */
const headingMarks = (docs: Doc[], listed: Mark[], usable: boolean): Mark[] => {
  const covered = new Set<string>();
  let listsParts = false;
  // A table of nothing but parts leaves the numbers of the chapters to the headings.
  let listsChapters = false;
  for (const mark of listed) {
    const label = mark.label ? classifyLabel(mark.label) : null;
    if (label?.type === 'story') covered.add(storyKey(label));
    listsParts ||= mark.part !== null;
    listsChapters ||= label === null ? !mark.divider : label.type === 'story' && label.kind === 'chapter';
  }
  const trustsTable = usable && listsChapters;

  const added: Mark[] = [];
  docs.forEach((doc, index) => {
    const { blocks, types } = doc.content;
    if (types.has('toc')) return;
    const starts = listed.filter((mark) => mark.doc === index).map((mark) => mark.pos);
    const anchorAt = new Map<number, string>();
    for (const [id, at] of doc.content.anchors) if (!anchorAt.has(at)) anchorAt.set(at, id);
    const longBefore = [0];
    for (const block of blocks) longBefore.push((longBefore.at(-1) ?? 0) + (isShort(block) ? 0 : 1));
    blocks.forEach((block, pos) => {
      const isHeading = block.heading >= 1 && block.heading <= 3;
      if ((!isHeading && pos !== 0) || !isShort(block) || added.length >= MAX_HEADING_MARKS) return;
      const label = classifyLabel(block.text);
      if (label?.type === 'story') {
        if (!label.explicit && (trustsTable || !isHeading)) return;
        // Without a number the same words can stand above another section, such as a second interlude.
        if (usable && covered.has(storyKey(label)) && (label.number !== null || !isHeading)) return;
      } else if (label?.type !== 'part' || (usable && listsParts)) return;

      // A heading right next to a known start belongs to that section.
      // Only short blocks between the two.
      const near = starts.some((start) => longBefore[start] === longBefore[pos]);
      if (near) return;
      starts.push(pos);
      added.push(plainMark(index, pos, anchorAt.get(pos) ?? null, null));
    });
  });
  return added;
};

/** A list of chapters. Its lines hold the titles of the whole book, so it must not become part of a chapter. */
const isContentsPage = ({ blocks, linked }: Content): boolean => {
  if (blocks.length < 3 || !blocks.every(isShort)) return false;
  const named = blocks.filter((block) => {
    const type = classifyLabel(block.text)?.type;
    return type === 'story' || type === 'part';
  }).length;
  return Math.max(linked, named) * 3 >= blocks.length * 2;
};

/** A file that the table of contents skips but that is clearly not a continuation of the chapter before. */
const isSeparatePage = ({ content }: Doc): boolean => {
  const first = content.blocks[0];
  if (!first) return false;
  if (hasAny(content.types, LEGAL_TYPES) || hasAny(content.types, MATTER_TYPES)) return true;
  return isShort(first) && classifyLabel(first.text)?.type === 'matter';
};

const findMarks = (toc: TocEntry[], docs: Doc[]): Mark[] => {
  const listed = tocMarks(toc, docs);
  // A table that only lists the cover and the title page says nothing about the chapters.
  const usable = listed.filter((mark) => classifyLabel(mark.label ?? '')?.type !== 'matter').length >= 2;
  const headed = headingMarks(docs, listed, usable);
  const marks = [...listed, ...headed];
  // Without a table and without headings, every file is a section.
  const everyFile = !usable && headed.length < 2;
  const firstMarked = Math.min(...marks.map((mark) => mark.doc), docs.length);

  const atTop = new Set(marks.flatMap((mark) => (mark.pos === 0 ? [mark.doc] : [])));
  /** An epigraph between the title of a chapter and its text. */
  const isInsideChapter = (doc: Doc, index: number) => {
    if (!doc.content.types.has('epigraph')) return false;
    const next = docs.findIndex((other, i) => i > index && other.content.blocks.length > 0);
    return next > 0 && !atTop.has(next);
  };
  docs.forEach((doc, index) => {
    if (doc.content.blocks.length === 0 || atTop.has(index)) return;
    if (everyFile || index <= firstMarked || (isSeparatePage(doc) && !isInsideChapter(doc, index))) {
      marks.push(plainMark(index, 0, null, null));
    }
  });
  return marks.sort((a, b) => a.doc - b.doc || a.pos - b.pos);
};

const cut = (docs: Doc[], marks: Mark[]): Section[] => {
  const sections: Section[] = [];
  /** Pictures on pages without text belong to what comes next. */
  let floating: ContentImage[] = [];

  docs.forEach((doc, index) => {
    const own = marks.filter((mark) => mark.doc === index);
    const { blocks, images, rules, types } = doc.content;
    if (own.length === 0 && blocks.length === 0) {
      floating.push(...images);
      return;
    }

    const add = (section: Section, from: number, to: number, last: boolean) => {
      const offset = section.blocks.length - from;
      for (const image of images) {
        if (image.after >= from && (image.after < to || last)) {
          section.images.push({ ...image, after: image.after + offset });
        }
      }
      for (const { after } of rules) {
        if (after >= from && after < to) section.rules.push({ after: after + offset });
      }
      // In place: a chapter can run over thousands of files.
      for (let i = from; i < to; i++) section.blocks.push(blocks[i] as Block);
      for (const type of types) section.types.add(type);
    };

    const firstStart = own[0]?.pos ?? blocks.length;
    const open = sections.at(-1);
    if (open && (own.length === 0 || firstStart > 0)) add(open, 0, firstStart, own.length === 0);

    own.forEach((mark, i) => {
      const section: Section = {
        mark,
        spineIndex: doc.index,
        blocks: [],
        images: floating.map((image) => ({ ...image, after: 0 })),
        rules: [],
        types: new Set(),
      };
      floating = [];
      const next = own[i + 1];
      add(section, mark.pos, next?.pos ?? blocks.length, !next);
      sections.push(section);
    });
  });
  return sections;
};

/** Removes the heading lines at the start of a section and returns their texts. */
const takeHeadings = (section: Section): { taken: string[]; above: ContentImage[] } => {
  const label = section.mark.label ? classifyLabel(section.mark.label) : null;
  const known = new Set(
    [
      section.mark.label,
      label && 'title' in label ? label.title : null,
      label?.type === 'story' && label.number !== null ? String(label.number) : null,
    ].flatMap((text) => (text ? [text.toLowerCase()] : [])),
  );
  const taken: string[] = [];
  for (const block of section.blocks) {
    const found = isShort(block) ? classifyLabel(block.text) : null;
    const headingLine =
      block.heading > 0 ||
      (isShort(block) &&
        (known.has(block.text.toLowerCase()) ||
          found?.type === 'part' ||
          (found?.type === 'story' && found.explicit)));
    if (!headingLine || taken.length >= MAX_HEADING_LINES) break;
    taken.push(block.text);
  }
  section.blocks = section.blocks.slice(taken.length);
  section.rules = section.rules
    .filter((rule) => rule.after > taken.length)
    .map((rule) => ({ after: rule.after - taken.length }));
  const above: ContentImage[] = [];
  section.images = section.images.map((image) => {
    const moved = { ...image, after: Math.max(0, image.after - taken.length) };
    if (taken.length > 0 && image.after === 0) above.push(moved);
    return moved;
  });
  return { taken, above };
};

interface Described {
  section: Section;
  above: ContentImage[];
  subtitles: string[];
  story: { kind: ChapterKind; number: number | null } | null;
  matter: 'legal' | 'other' | null;
  divider: boolean;
  part: PartStart | null;
  title: string | null;
  text: string;
  words: number;
}

const ONE_FOR_I = /^1\s*[-–—]\s*(\d{1,2})\s*[:.]\s*(\S.*)$/;

/**
 * Some books write the I of "I-3: Green Wax" as a one. Where chapters have numbers of their own and nothing is
 * called "2-1", that is an interlude and not the third chapter of a first part.
 */
const withInterludes = (sections: Described[]): Described[] => {
  const hasNumbers = sections.some(({ story }) => story?.kind === 'chapter' && story.number !== null);
  const hasParts = sections.some(({ title }) => /^[2-9]\s*[-–—]\s*\d{1,2}\s*[:.]/.test(title ?? ''));
  if (!hasNumbers || hasParts) return sections;
  return sections.map((section) => {
    const match = section.story || section.matter ? null : ONE_FOR_I.exec(section.title ?? '');
    if (!match) return section;
    return {
      ...section,
      story: { kind: 'interlude', number: Number(match[1]) },
      title: match[2] ?? null,
    };
  });
};

/** "ACKNOWLEDGMENTS" as an ordinary first line, in books without real headings. */
const opensAsMatter = ({ blocks }: Section): boolean => {
  const first = blocks.find((block) => block.text.trim() !== '');
  return first !== undefined && blocks.length > 1 && classifyLabel(first.text)?.type === 'matter';
};

const describe = (section: Section): Described => {
  const { mark } = section;
  const { taken: headings, above } = takeHeadings(section);
  const label = mark.label ? classifyLabel(mark.label) : null;
  const found = headings.map((text) => ({ text, label: classifyLabel(text) }));
  const text = section.blocks.map((block) => block.text).join('\n\n');
  const words = countWords(text);

  const matterLabel = label ?? found.find((entry) => entry.label?.type === 'matter')?.label;
  let matter: Described['matter'] = null;
  if (matterLabel?.type === 'matter') matter = matterLabel.legal ? 'legal' : 'other';
  else if (!label && hasAny(section.types, LEGAL_TYPES)) matter = 'legal';
  else if (!label && hasAny(section.types, MATTER_TYPES)) matter = 'other';
  else if (!label && headings.length === 0 && opensAsMatter(section)) matter = 'other';

  const headed = found.find((entry) => entry.label?.type === 'story')?.label;
  const source = label?.type === 'story' ? label : matter ? undefined : headed;
  const story = source?.type === 'story' ? source : null;
  if (!story && !label && words < 800 && /©|all rights reserved|\bisbn\b/i.test(text)) matter = 'legal';

  const headedPart = found.find((entry) => entry.label?.type === 'part')?.label;
  let part = mark.part ?? (headedPart?.type === 'part' ? headedPart : null);
  // The name of a chapter stands below its number, and the name of a part below "Part One".
  const plainAfter = (type: Label['type'] | null) => {
    const from = found.findIndex((entry) => entry.label?.type === type) + 1;
    return found.slice(from).find((entry) => !entry.label && entry.text !== mark.label)?.text;
  };
  const plain = (headed ? plainAfter('story') : null) ?? (part && story ? null : plainAfter(null)) ?? null;
  if (part && !part.title) {
    const named = headedPart?.type === 'part' ? headedPart.title : null;
    part = { number: part.number, title: (named || plainAfter('part')?.slice(0, 500)) ?? null };
  }

  let title: string | null;
  if (story) {
    const sameKind = found.find((e) => e.label?.type === 'story' && e.label.title)?.label;
    const headedTitle = sameKind?.type === 'story' ? sameKind.title : null;
    // "The Ledger" in the table with "Chapter 1" above the text: the table holds the title.
    title = story === label || !mark.label ? (story.title ?? headedTitle ?? plain) : mark.label;
  } else {
    title = mark.label ?? headings[0] ?? null;
  }

  const shown = title?.replace(/\n/g, ' ').slice(0, 500) || null;
  // Usual second lines: who tells the chapter, or when it plays. What the row of the chapter says is left out.
  const subtitles = found.flatMap((entry) => {
    const line = entry.text.replace(/\n/g, ' ');
    const isSaid = entry.label || line === mark.label || line === part?.title;
    return isSaid || line.toLowerCase() === shown?.toLowerCase() ? [] : [line];
  });

  return {
    section,
    above,
    subtitles,
    story: story && {
      kind: mark.interlude && story.kind === 'chapter' ? 'interlude' : story.kind,
      number: story.number,
    },
    matter,
    divider: !story && (mark.divider || label?.type === 'part' || headedPart?.type === 'part'),
    part,
    title: shown,
    text,
    words,
  };
};

/** Fewer words than this between two chapters are the caption of a map or a drawing. */
const A_CAPTION = 40;

/** Which sections become rows, and which of those count as read material. */
const select = (sections: Described[], hasChapters: boolean): (boolean | null)[] => {
  const unnamed = (s: Described) => !s.story && !s.matter && !s.divider && s.words > 0;
  // Without any "Chapter" the sections with their own names are the chapters.
  const anchors = sections.flatMap((s, i) =>
    (s.story && s.words > 0) || (!hasChapters && unnamed(s) && s.words >= 150) ? [i] : [],
  );
  const first = anchors[0] ?? Number.POSITIVE_INFINITY;
  const last = anchors.at(-1) ?? -1;
  const nothing = anchors.length === 0;

  let begun = false;
  return sections.map((s, i) => {
    if (s.words === 0) return null;
    let included = false;
    if (s.story) included = true;
    else if (s.divider) {
      if (s.words < 200) return null;
    } else if (s.matter) {
      if (s.matter === 'legal' && s.words < 1500) return null;
    } else {
      const substantial = hasChapters ? i < first && s.words >= 300 : s.words >= 150;
      const between = i > first && i < last && !(hasChapters && s.words < A_CAPTION);
      included = nothing || substantial || between;
    }
    begun ||= included;
    // Short pages before the story only push the chapters down the list.
    return !included && !begun && s.words < 50 ? null : included;
  });
};

export const splitChapters = (
  toc: TocEntry[],
  docs: Doc[],
): { chapters: ParsedChapter[]; pictures: PlacedPicture[]; bodies: ChapterBody[] } => {
  const linear = docs.some((doc) => doc.linear);
  const listed = new Set<string>();
  const stack = [...toc];
  for (let entry = stack.pop(); entry; entry = stack.pop()) {
    if (entry.path) listed.add(entry.path);
    stack.push(...entry.children);
  }
  // Auxiliary files such as pop-up notes are read only when the table of contents names them.
  const used = docs.filter((doc) => !linear || doc.linear || listed.has(doc.path));
  for (const { content } of used) {
    if (used.length > 1 && isContentsPage(content)) content.types.add('toc');
  }

  const sections = withInterludes(cut(used, findMarks(toc, used)).map(describe));
  // In a book with numbered chapters an unnamed section is something else.
  const hasChapters = sections.some((s) => s.story?.kind === 'chapter');
  const rows = select(sections, hasChapters);
  const chapters: ParsedChapter[] = [];
  const pictures: PlacedPicture[] = [];
  const bodies: ChapterBody[] = [];
  const place = (images: ContentImage[], chapterOrd: number | null, beforeStory = false) => {
    for (const { path, alt } of images) pictures.push({ path, alt, chapterOrd, beforeStory });
  };

  let part: { number: number; title: string | null } | null = null;
  let waiting: ContentImage[] = [];
  /** Pictures after the last line of a chapter. They go to the next chapter, when there is one. */
  let trailing: ContentImage[] = [];
  let previous: number | null = null;

  sections.forEach((s, i) => {
    if (s.part) {
      part = { number: s.part.number || (part?.number ?? 0) + 1, title: s.part.title };
    }
    const included = rows[i] ?? null;
    const { images, blocks } = s.section;
    if (included !== null) {
      const ord = chapters.length;
      chapters.push({
        ord,
        kind: s.story?.kind ?? (included && !hasChapters ? 'chapter' : 'other'),
        number: s.story?.number ?? null,
        title: s.title,
        part: included ? (part?.number ?? null) : null,
        partTitle: included ? (part?.title ?? null) : null,
        included,
        text: s.text,
        words: s.words,
        spineIndex: s.section.spineIndex,
        anchor: s.section.mark.anchor,
      });
      bodies.push({
        ord,
        before: included ? waiting : [],
        above: s.above,
        subtitles: s.subtitles,
        blocks,
        images: images.filter((image) => !s.above.includes(image)),
        rules: s.section.rules,
      });
      if (included) {
        const atEnd = (image: ContentImage) => image.after >= blocks.length;
        place([...trailing, ...waiting], ord, previous === null);
        place(
          images.filter((image) => !atEnd(image)),
          ord,
        );
        trailing = images.filter(atEnd);
        waiting = [];
        previous = ord;
        return;
      }
    }
    waiting.push(...images);
  });
  place(trailing, previous);
  place(waiting, null);

  return { chapters, pictures, bodies };
};
