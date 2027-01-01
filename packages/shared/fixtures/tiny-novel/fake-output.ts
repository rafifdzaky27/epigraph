import { type AiAudit, type AiOutput, type AiTask, normalizeText, parseChapterKey } from '../../src/index';
import { answerOutputs, recapOutputs } from './ai-outputs';

/** Chapters named in a prompt. Prompts write every chapter as `<chapter key="ch-7" label="…">`. */
export const chapterOrdsInPrompt = (prompt: string): Set<number> => {
  const ords = new Set<number>();
  for (const [, key] of prompt.matchAll(/<chapter\b[^>]*\bkey="([^"]+)"/g)) {
    const parsed = parseChapterKey(key as string);
    if (parsed && parsed.book === null) ords.add(parsed.ord);
  }
  return ords;
};

/**
 * What the fake engine answers. `subject` is the chapter key for a recap and the question for an answer.
 * Unknown questions get a "not revealed" answer without clues. Returns null for a chapter that the fixture
 * novel does not have.
 */
export const fakeOutput = <T extends AiTask>(
  task: T,
  { subject, prompt }: { subject: string; prompt: string },
): AiOutput<T> | null => {
  const outputs: { [K in AiTask]: () => AiOutput<K> | null } = {
    recap: () => {
      const ord = parseChapterKey(subject)?.ord;
      return ord === undefined ? null : (recapOutputs[ord] ?? null);
    },
    audit: (): AiAudit => ({ items: [] }),
    search: () => ({ names: [], words: [] }),
    answer: () => {
      const ords = chapterOrdsInPrompt(prompt);
      const match = answerOutputs
        .filter((entry) => normalizeText(entry.question) === normalizeText(subject))
        .filter((entry) => entry.minOrd === 0 || ords.has(entry.minOrd))
        .sort((a, b) => b.minOrd - a.minOrd)[0];
      if (!match) return { status: 'not_revealed', blocks: [], clues: [], mystery: null };
      const known = ({ chapter }: { chapter: string }) => ords.has(parseChapterKey(chapter)?.ord ?? -1);
      return { ...match.output, clues: match.output.clues.filter(known) };
    },
    picture_check: () => ({
      pictures: [...prompt.matchAll(/<picture\b[^>]*\bkey="([^"]+)"/g)].map(([, key]) => ({
        key: key as string,
        shows: 'subject_alone' as const,
        mistake: null,
        fit: 5,
        doubt: null,
        verdict: 'safe' as const,
        description: 'A picture that fits the chapters read so far',
        chapters: [...chapterOrdsInPrompt(prompt)].map((ord) => `ch-${ord}`),
        names: [],
        closeToReference: false,
        contrary: null,
        foreign: null,
      })),
    }),
    review: () => ({ cards: [], relationships: [], terms: [], answers: [], duplicates: [] }),
    terms: () => ({ cards: [] }),
    story: () => ({
      parts: [...prompt.matchAll(/<recap chapter="([^"]+)">\n([^\n<]+)/g)].map(([, title, text]) => ({
        title: title as string,
        text: text as string,
      })),
      people: [...prompt.matchAll(/<person name="([^"]+)"[^>]*>([^<]+)/g)]
        .slice(0, 3)
        .map(([, name, text]) => ({ name: name as string, text: text as string })),
    }),
    drawing_brief: () => ({ chapters: [], text: '' }),
    world_facts: () => ({ facts: [] }),
    visual_facts: () => ({ facts: [], unknown: ['Everything'] }),
    book_spine: () => ({ spines: [] }),
  };
  return outputs[task]() as AiOutput<T> | null;
};
