import { type NamedCard, normalizeText, sureNames } from '@epigraph/shared';
import type { VisibleChapter } from '../db/visible';

/** Words that state a tie between two people. */
const TIE =
  /\b(father|mother|parents?|sons?|daughters?|child(ren)?|brothers?|sisters?|siblings?|husband|wife|widow|uncle|aunt|nephews?|niece|cousins?|grandfather|grandmother|heir|married|betroth\w*|friends?|companions?|captain|commander|master|teacher|apprentice|student|ward|servant|squad|crew|king|queen|lord|lady|partner|ally|enemy)\b/i;
const MAX_SENTENCE = 320;
/** For two names that often stand together a few sentences say it all. */
const PER_PAIR = 3;
const MAX_SENTENCES = 420;

export interface Passage {
  chapterId: string;
  text: string;
}

const sentencesOf = (text: string): string[] =>
  text.split(/\n+/).flatMap((line) => line.match(/[^.!?]+[.!?]+["”’')\]]*\s*|[^.!?]+$/gu) ?? []);

/** Sentences that name two known people and a tie, or one person right after a word such as "son". */
export const tiePassages = (chapters: readonly VisibleChapter[], cards: readonly NamedCard[]): Passage[] => {
  const names = cards
    .filter((card) => card.kind === 'character' || card.kind === 'group' || card.kind === 'creature')
    .flatMap((card) => sureNames(card).map((name) => ({ id: card.id, name: ` ${normalizeText(name)} ` })));
  const seen = new Map<string, number>();
  const found: Passage[] = [];
  for (const chapter of chapters) {
    for (const sentence of sentencesOf(chapter.text)) {
      if (sentence.length > MAX_SENTENCE || !TIE.test(sentence)) continue;
      const words = ` ${normalizeText(sentence)} `;
      const ids = [...new Set(names.filter(({ name }) => words.includes(name)).map(({ id }) => id))].sort();
      if (ids.length === 0) continue;
      const key = ids.slice(0, 3).join(' ');
      const times = seen.get(key) ?? 0;
      if (times >= PER_PAIR) continue;
      seen.set(key, times + 1);
      found.push({ chapterId: chapter.id, text: sentence.trim() });
    }
  }
  // Two names prove more than one.
  return found.slice(0, MAX_SENTENCES);
};

const MIN_TIMES = 8;
const MIN_CHAPTERS = 3;
const MAX_WORDS = 1500;

/** Words that come back all the time and that no card is about. Most are plain English: the AI chooses. */
export const frequentWords = (chapters: readonly VisibleChapter[], cards: readonly NamedCard[]): string[] => {
  const known = new Set(
    cards.flatMap(({ name, aliases }) =>
      [name, ...aliases].flatMap((text) => normalizeText(text).split(' ')),
    ),
  );
  const count = new Map<string, { times: number; chapters: number; last: string }>();
  for (const { id, text } of chapters) {
    for (const word of normalizeText(text).split(' ')) {
      if (word.length < 5 || known.has(word)) continue;
      const entry = count.get(word) ?? { times: 0, chapters: 0, last: '' };
      entry.times += 1;
      if (entry.last !== id) entry.chapters += 1;
      entry.last = id;
      count.set(word, entry);
    }
  }
  return [...count]
    .filter(([, { times, chapters }]) => times >= MIN_TIMES && chapters >= MIN_CHAPTERS)
    .sort(([, a], [, b]) => b.times - a.times)
    .slice(0, MAX_WORDS)
    .map(([word]) => word);
};

const PER_TERM = 6;
const MAX_PARAGRAPH = 900;

/** The first paragraphs that use a word, one or two from each chapter, so that an explanation is among them. */
export const termPassages = (chapters: readonly VisibleChapter[], term: string): Passage[] => {
  const wanted = normalizeText(term);
  if (wanted === '') return [];
  // Also "highstorms" for "highstorm".
  const holds = (text: string) => ` ${normalizeText(text)}`.includes(` ${wanted}`);
  return chapters
    .flatMap(({ id, text }) =>
      text
        .split('\n\n')
        .filter((paragraph) => paragraph.length <= MAX_PARAGRAPH && holds(paragraph))
        .slice(0, 2)
        .map((paragraph) => ({ chapterId: id, text: paragraph })),
    )
    .slice(0, PER_TERM);
};
