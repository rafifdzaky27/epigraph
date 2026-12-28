import {
  type AiAnswer,
  type AiQuote,
  type AnswerBody,
  type Block,
  createQuoteFinder,
  type Id,
  type Mystery,
  markText,
  newId,
  normalizeText,
  resolveDiagram,
  type Source,
  uniqueSources,
  wholeSentences,
} from '@epigraph/shared';
import type { AuditItem } from '../audit';
import { diagramTexts, fitDiagram } from '../items';
import { capitalWords, createKnownWords, createNameSources, namesOfCards } from '../names';
import { clip } from '../text';
import type { Knowledge } from './knowledge';
import type { AnswerPrompt } from './prompt';

const MAX_BLOCKS = 14;
const MAX_VISUALS = 3;
const MAX_CLUES = 5;
const MAX_CAPTION = 200;
/** Shorter ones occur everywhere and prove nothing. */
const MIN_QUOTE_WORDS = 3;
/** The limit of `Source.quote`. */
const MAX_QUOTE = 400;

/** An answer after the checks in code. Nothing in it is without a source in a read chapter. */
export interface Draft {
  blocks: { block: Block; deps: Id[]; audit: AuditItem | null }[];
  clues: { chapterId: Id; quote: string }[];
  mysteryId: Id | null;
  /** True when the wording itself shows knowledge from elsewhere or teases the reader. */
  suspicious: boolean;
}

/** Wording that only makes sense for somebody who knows what comes next. */
const TEASING =
  /\b(?:keep reading|stay tuned|spoilers?|foreshadow\w*|(?:you|we)(?:['’]ll| will) (?:see|find out|learn|discover)|(?:future|upcoming) (?:books?|chapters?|volumes?)|later (?:books?|volumes?)|rest of the (?:book|series)|will (?:be|become) (?:revealed|explained|clear|important))\b/i;

/**
 * Words with a capital letter that name nobody, in the languages the reader asks in. A novel does not have
 * to print them.
 */
const NOT_NAMES = `i chapter prologue prelude interlude epilogue section part book series
  anda bab prolog epilog interlud bagian buku seri tuan nyonya nona kapten raja ratu`;
/** Shorter ones are mostly initials and titles such as "Mr". */
const MIN_NAME = 3;

/** Without what the text quotes from the chapters. A character may say "you will see". */
const withoutQuotes = (text: string, isInBook: (phrase: string) => boolean): string =>
  text.replace(/[“"]([^“”"]+)[”"]/g, (whole, phrase: string) => (isInBook(phrase) ? ' ' : whole));

const createSources = ({ chapters }: Knowledge, sent: AnswerPrompt['chapters']) => {
  const finders = new Map<Id, ReturnType<typeof createQuoteFinder>>();
  const findIn = (chapter: AnswerPrompt['chapters'][number], quote: string) => {
    const find = finders.get(chapter.id) ?? createQuoteFinder(chapter.text);
    finders.set(chapter.id, find);
    return find(quote);
  };
  return {
    /** Looks a quote up in the named chapter and then in the other ones that were sent. */
    source: (quote: AiQuote): Source | null => {
      if (normalizeText(quote.quote).split(' ').length < MIN_QUOTE_WORDS) return null;
      const named = chapters.filter((chapter) => chapter.key === quote.chapter.trim());
      for (const chapter of new Set([...named, ...sent])) {
        const match = findIn(chapter, quote.quote);
        if (match && match.text.length <= MAX_QUOTE) return { chapterId: chapter.id, quote: match.text };
      }
      return null;
    },
    isInBook: (phrase: string): boolean => sent.some((chapter) => findIn(chapter, phrase) !== null),
  };
};

/** Turns the output of the AI into something that can be shown. Everything without proof is left out. */
export const checkAnswer = (
  output: AiAnswer,
  knowledge: Knowledge,
  prompt: AnswerPrompt,
  question: string,
): Draft => {
  const { source, isInBook } = createSources(knowledge, prompt.chapters);
  const sourcesOf = (quotes: AiQuote[]) =>
    uniqueSources(quotes.map(source).filter((found) => found !== null));
  const mysteryId = output.mystery === null ? null : prompt.mystery(output.mystery);

  if (output.status === 'not_revealed') {
    const clues = sourcesOf(output.clues).slice(0, MAX_CLUES);
    return {
      blocks: [],
      clues: clues.flatMap(({ chapterId, quote }) => {
        const text = prompt.chapters.find((chapter) => chapter.id === chapterId)?.text ?? '';
        return quote === null ? [] : [{ chapterId, quote: wholeSentences(text, quote, MAX_QUOTE) }];
      }),
      mysteryId,
      suspicious: false,
    };
  }

  const names = namesOfCards(knowledge.cards);
  const known = createKnownWords([
    NOT_NAMES,
    question,
    ...names.map(({ name }) => name),
    ...knowledge.chapters.flatMap(({ label, text }) => [label, text]),
  ]);
  /** The AI can only have such a name from somewhere else. */
  const hasForeignName = (text: string): boolean =>
    capitalWords(text).some(({ word, opens }) => !opens && word.length >= MIN_NAME && !known.has(word));
  const sourcesOfNames = createNameSources(knowledge.chapters, names);
  const marked = new Set<string>();
  const pictures = new Set<Id>();
  const blocks: Draft['blocks'] = [];
  let visuals = 0;
  let suspicious = false;

  const add = (block: Block, text: string, sources: Source[]) => {
    suspicious ||= TEASING.test(withoutQuotes(text, isInBook)) || hasForeignName(text);
    const quoted = sources.map(({ chapterId }) => chapterId);
    // An answer can quote an early chapter and use a name from a later one. It must disappear with that too.
    const deps = [...new Set([...quoted, ...sourcesOfNames(text, quoted)])];
    const quotes = sources.flatMap(({ quote }) => quote ?? []);
    blocks.push({ block, deps, audit: { key: `answer.${blocks.length}`, text, quotes } });
  };

  for (const item of output.blocks.slice(0, MAX_BLOCKS)) {
    if (item.type === 'text') {
      const text = item.text.trim();
      const sources = sourcesOf(item.quotes);
      if (text === '' || sources.length === 0) continue;
      const mentions = item.mentions.flatMap(({ phrase, kind, ref }) => {
        const targetId = kind === 'card' ? prompt.card(ref) : prompt.mystery(ref);
        return targetId ? [{ phrase, target: kind, targetId }] : [];
      });
      add({ type: 'text', id: newId(), body: markText(text, mentions, marked), sources }, text, sources);
      continue;
    }
    if (visuals === MAX_VISUALS) continue;
    if (item.type === 'diagram') {
      const resolved = resolveDiagram(fitDiagram(item.diagram), { card: prompt.card, source });
      const caption = clip(item.caption, MAX_CAPTION);
      if (!resolved) continue;
      visuals += 1;
      add(
        { type: 'diagram', id: newId(), caption, ...resolved },
        [caption, ...diagramTexts(resolved.diagram)].join('. '),
        resolved.sources,
      );
      continue;
    }
    const cardId = item.card === null ? null : prompt.card(item.card);
    const picture =
      (item.card === null ? null : prompt.picture(item.card)) ??
      (cardId === null ? undefined : knowledge.pictures.find((known) => known.cardId === cardId));
    if (!picture || pictures.has(picture.id)) continue;
    visuals += 1;
    pictures.add(picture.id);
    const caption = clip(picture.description, MAX_CAPTION);
    blocks.push({
      block: { type: 'picture', id: newId(), imageId: picture.id, caption, cardId: picture.cardId },
      deps: picture.deps,
      audit: null,
    });
  }
  return { blocks, clues: [], mysteryId, suspicious };
};

/** The quotes of a known mystery, for a question that the AI linked to it without a usable quote. */
export const cluesOfMystery = (mystery: Mystery | undefined, knowledge: Knowledge): Draft['clues'] => {
  const chapters = new Set(knowledge.chapters.map((chapter) => chapter.id));
  return (mystery?.clues ?? [])
    .flatMap(({ chapterId, quote, origin }) =>
      quote !== null && origin === 'ai' && chapters.has(chapterId) ? [{ chapterId, quote }] : [],
    )
    .slice(-MAX_CLUES);
};

export const hasText = (blocks: Draft['blocks']): boolean =>
  blocks.some(({ block }) => block.type === 'text');

export const answeredBody = (blocks: Draft['blocks']): { body: AnswerBody; deps: Id[] } => ({
  body: { kind: 'answered', blocks: blocks.map(({ block }) => block) },
  deps: [...new Set(blocks.flatMap(({ deps }) => deps))],
});

/** Depends on the chapter it names too, because the sentence is only true while that one is ticked. */
export const notRevealedBody = (
  asOfChapterId: Id,
  clues: Draft['clues'],
): { body: AnswerBody; deps: Id[] } => ({
  body: { kind: 'not_revealed', asOfChapterId, clues },
  deps: [...new Set([asOfChapterId, ...clues.map(({ chapterId }) => chapterId)])],
});
