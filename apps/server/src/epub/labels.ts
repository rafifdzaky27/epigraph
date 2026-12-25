import type { ChapterKind } from '@epigraph/shared';

/** What the text of a table of contents entry or a heading says about a section. */
export type Label =
  | {
      type: 'story';
      kind: Exclude<ChapterKind, 'other'>;
      number: number | null;
      title: string | null;
      /** True when the text names the kind, like "Chapter 3", and not just a number. */
      explicit: boolean;
    }
  | { type: 'part'; number: number | null; title: string | null }
  /** Pages around the story. `legal` ones are never something a reader wants to mark as read. */
  | { type: 'matter'; legal: boolean };

const UNITS = [
  'one two three four five six seven eight nine ten eleven twelve thirteen',
  'fourteen fifteen sixteen seventeen eighteen nineteen',
]
  .join(' ')
  .split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const BELOW_HUNDRED = `(?:(?:${TENS.join('|')})(?:[- ](?:${UNITS.slice(0, 9).join('|')}))?|${[...UNITS].reverse().join('|')})`;
const WORD = `(?:(?:${UNITS.slice(0, 9).join('|')}) hundred(?: (?:and )?${BELOW_HUNDRED})?|${BELOW_HUNDRED})`;
const ROMAN = '[IVXLC]+';
const NUMBER = `(?:\\d{1,3}|${ROMAN}|${WORD})`;
/** Between a number and a title. */
const SEPARATOR = '(?:\\s*[:.,)—–|-]\\s*|\\s+)';

const romanValue = (text: string): number | null => {
  if (!/^C{0,3}(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(text) || !text) return null;
  const values: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  return [...text].reduce((sum, letter, i) => {
    const value = values[letter] as number;
    return value < (values[text[i + 1] ?? ''] ?? 0) ? sum - value : sum + value;
  }, 0);
};

const numberValue = (text: string): number | null => {
  if (/^\d+$/.test(text)) return Number(text);
  const roman = romanValue(text.toUpperCase());
  if (roman !== null) return roman;
  const hundreds = /^(\w+) hundred(?: (?:and )?(.+))?$/i.exec(text);
  if (hundreds) {
    const [, count = '', rest] = hundreds;
    return (UNITS.indexOf(count.toLowerCase()) + 1) * 100 + (rest ? (numberValue(rest) ?? 0) : 0);
  }
  const [first = '', second] = text.toLowerCase().split(/[- ]/);
  const tens = TENS.indexOf(first);
  if (tens >= 0) return (tens + 2) * 10 + (second ? UNITS.indexOf(second) + 1 : 0);
  const unit = UNITS.indexOf(first);
  return unit >= 0 ? unit + 1 : null;
};

const title = (text: string | undefined): string | null =>
  text
    ?.replace(/^[\s:.,)—–|-]+/, '')
    .trim()
    .slice(0, 500) || null;

const LEGAL =
  /^(cover( page)?|(half[- ]?)?title( ?page)?|copyright( page| notice)?|(table of )?contents|colophon|imprint)$/i;

const MATTER = new RegExp(
  `^(${[
    'dedication|epigraph|acknowledge?ments?|foreword|preface|introduction|afterword|credits',
    'about (the )?(authors?|publisher|book|type)|also (by|from|available).*|praise( for.*)?',
    '(other )?(books|works|titles) (by|from).*|newsletter.*|thank you.*|advertisement.*',
    '(an? )?(excerpt|sneak peek|preview|teaser)\\b.*|(start|begin) reading|read(ing)? more.*',
    '(reading|discussion) (group )?(guide|questions).*|ars arcanum|glossary.*|appendix.*|index',
    "(end|foot)?notes|bibliography|(a |an )?(author[’']?s?|translator[’']?s?|editor[’']?s?) note.*",
    'maps?( of .*)?|(list of )?(maps|illustrations)|dramatis personae|(cast|list) of characters',
    'pronunciation.*|legal.*|license.*|(front|back) ?matter',
  ].join('|')})$`,
  'i',
);

const PART = new RegExp(`^(?:part|book|volume)\\s+(${NUMBER})(?:$|${SEPARATOR}(.*)$)`, 'i');
const CHAPTER = new RegExp(`^chapter\\s+(${NUMBER})(?:$|${SEPARATOR}(.*)$)`, 'i');
const NAMED = new RegExp(
  `^(prologue|prelude|epilogue|interlude)(?:\\s+(${NUMBER}))?(?:$|\\s*[:.,—–|-]\\s*(.*)$)`,
  'i',
);
/** "Prelude to the Flood": the whole text is the title. */
const OPENING = /^(prologue|prelude)\s+(to|of)\s/i;
const SHORT_INTERLUDE = /^I\s*[-–—]\s*(\d{1,3})(?:$|\s*[:.,]?\s*(.*)$)/;
const DIGITS = /^(\d{1,3})(?:$|(?:\s*[:.)]\s*|\s+[—–-]\s+|\s+(?=[\p{Lu}“‘"']))(.*)$)/u;
const BARE_ROMAN = new RegExp(`^(${ROMAN})(?:$|(?:\\s*[.:]\\s*|\\s+[—–-]\\s+)(.*)$)`);
const BARE_WORD = new RegExp(`^(${WORD})(?:$|(?:\\s*[.:]\\s*|\\s+[—–-]\\s+)(.*)$)`, 'i');

/** `label` may hold line breaks: "Chapter One", "The Ledger" on two lines of one heading. */
export const classifyLabel = (label: string): Label | null => {
  const [first = '', ...rest] = label.split('\n');
  if (rest.length === 0) return classifyLine(label);
  const opening = classifyLine(first);
  if (opening && opening.type !== 'matter' && !opening.title) {
    return { ...opening, title: title(rest.join(' ')) };
  }
  return classifyLine([first, ...rest].join(' '));
};

const classifyLine = (label: string): Label | null => {
  if (LEGAL.test(label)) return { type: 'matter', legal: true };
  if (MATTER.test(label)) return { type: 'matter', legal: false };

  const part = PART.exec(label);
  if (part) return { type: 'part', number: numberValue(part[1] as string), title: title(part[2]) };

  const story = (
    kind: Exclude<ChapterKind, 'other'>,
    number: string | undefined,
    rest: string | undefined,
    explicit: boolean,
  ): Label => ({
    type: 'story',
    kind,
    number: number ? numberValue(number) : null,
    title: title(rest),
    explicit,
  });

  const chapter = CHAPTER.exec(label);
  if (chapter) return story('chapter', chapter[1], chapter[2], true);
  const named = NAMED.exec(label);
  if (named) {
    const kind = (named[1] as string).toLowerCase() as 'prologue' | 'prelude' | 'epilogue' | 'interlude';
    return story(kind, named[2], named[3], true);
  }
  const opening = OPENING.exec(label);
  if (opening) return story((opening[1] as string).toLowerCase() as 'prologue', undefined, label, true);
  const interlude = SHORT_INTERLUDE.exec(label);
  if (interlude) return story('interlude', interlude[1], interlude[2], true);

  const bare = DIGITS.exec(label) ?? BARE_ROMAN.exec(label) ?? BARE_WORD.exec(label);
  if (bare && numberValue(bare[1] as string) !== null) return story('chapter', bare[1], bare[2], false);
  return null;
};
