import {
  AiStory,
  type AiStory as AiStoryType,
  type Id,
  normalizeText,
  type StoryBody,
} from '@epigraph/shared';
import { transact } from '../db/index';
import { aiJobError, JobError, type JobHandler } from '../jobs/index';
import { type AuditItem, auditContent } from './audit';
import { areTicked } from './evidence';
import { capitalWords, createKnownWords } from './names';
import { STORY_SYSTEM } from './prompts/story';
import { depsOf, earlierBooks, type StoryMaterial, storeStory, storyMaterial, touchBook } from './story-plan';
import { attribute, clip, plain, readUpTo } from './text';

const TIMEOUT_MS = 10 * 60_000;
/** Of the recaps in the prompt. In a very long book the early ones give only their summary. */
const MAX_CHARS = 200_000;
/** So many characters are described in the prompt, more than the page names. */
const DESCRIBED = 25;
const MAX_PEOPLE = 8;
/** With less than this share of its parts left after the check, the page has holes. */
const KEPT = 0.6;
/** How often what the check refused is written again. */
const REPAIRS = 2;

const describe = ({ recaps }: StoryMaterial, people: StoryMaterial['people']): string => {
  let room = MAX_CHARS;
  const texts = recaps
    .toReversed()
    .map(({ label, recap }) => {
      const summary = plain(recap.body?.summary ?? '');
      const points = (recap.body?.blocks ?? []).flatMap((block) =>
        block.type === 'text'
          ? [`- ${plain([block.title, block.body.text].filter(Boolean).join(': '))}`]
          : [],
      );
      const whole = [summary, ...points].join('\n');
      const text = whole.length <= room ? whole : summary;
      room -= text.length;
      return `<recap chapter="${attribute(label)}">\n${text}\n</recap>`;
    })
    .toReversed();
  const who = people.map(({ name, aliases, summary }) => {
    const others = aliases.length > 0 ? ` aliases="${attribute(aliases.join('; '))}"` : '';
    return `<person name="${attribute(name)}"${others}>${plain(summary)}</person>`;
  });
  return `<known>\n${[...who, ...texts].join('\n')}\n</known>`;
};

const itemsOf = ({ parts, people }: AiStoryType): AuditItem[] => [
  ...parts.map(({ title, text }, i) => ({ key: `parts.${i}`, text: `${title}. ${text}`, quotes: [] })),
  ...people.map(({ name, text }, i) => ({ key: `people.${i}`, text: `${name}: ${text}`, quotes: [] })),
];

/**
 * Writes "The story so far" of one book from its recaps. The recaps passed the spoiler check already, and this page
 * passes it again, because a summary can turn things around. What the check refuses is written again by itself, and left
 * out when it is still wrong.
 */
export const runStory: JobHandler = async ({ ownerId, bookId, signal }, services) => {
  const { db, engine, events } = services;
  const isNeeded = () => earlierBooks(db, ownerId).some(({ id, needsAi }) => id === bookId && needsAi);
  // The ticks may be back, or the later book gone.
  const material = bookId && isNeeded() ? storyMaterial(db, ownerId, bookId) : null;
  if (!bookId || !material || material.recaps.length === 0) return;
  const described = material.people.slice(0, DESCRIBED);
  const known = describe(material, described);
  const deps = depsOf(material.recaps, described);
  const requireTicks = () => {
    if (areTicked(db, ownerId, deps)) return;
    throw new JobError('ai_cancelled', { reason: 'cancelled', retry: true });
  };
  const readerIsAt = readUpTo(material.upTo, material.skipped);
  const { has } = createKnownWords([known]);
  const cards = new Map<string, Id>();
  for (const card of described.toReversed()) {
    for (const name of [...card.aliases, card.name]) cards.set(normalizeText(name), card.id);
  }

  const isPerson = ({ name, text }: AiStoryType['people'][number]) =>
    cards.has(normalizeText(name)) && text.trim() !== '';
  const write = async (task: string): Promise<AiStoryType> => {
    const written = await engine.run({
      task: 'story',
      subject: '',
      system: STORY_SYSTEM,
      prompt: `${known}\n\n${task} The reader has read this book up to and including ${readerIsAt}.`,
      schema: AiStory,
      tier: 'main',
      timeoutMs: TIMEOUT_MS,
      signal,
    });
    if (!written.ok) throw aiJobError(written);
    requireTicks();
    const { parts, people } = written.data;
    return {
      parts: parts.filter(({ title, text }) => title.trim() !== '' && text.trim() !== ''),
      people: people.filter(isPerson),
    };
  };
  /** The keys of what the notes do not support or what points ahead. */
  const check = async (items: AuditItem[]): Promise<Set<string>> => {
    if (items.length === 0) return new Set();
    const audit = await auditContent(services, {
      ownerId,
      bookId,
      chapterIds: [],
      readerIsAt,
      items,
      known,
      signal,
    });
    if (!audit.ok) throw aiJobError(audit);
    requireTicks();
    // A name that is not in the notes can only come from what the model remembers.
    const strange = items.filter(({ text }) =>
      capitalWords(text).some(({ word, opens }) => !opens && !has(word)),
    );
    return new Set([...audit.data.items, ...strange].map(({ key }) => key));
  };

  const first = await write('Write the page.');
  const seen = new Set<Id | undefined>();
  const story: AiStoryType = {
    parts: first.parts,
    people: first.people
      .filter(({ name }) => {
        const id = cards.get(normalizeText(name));
        return !seen.has(id) && seen.add(id);
      })
      .slice(0, MAX_PEOPLE),
  };
  if (story.parts.length === 0) throw new JobError('ai_bad_output', { reason: 'bad_output' });
  let flagged = await check(itemsOf(story));
  // What passed stays as it is. A whole new page would bring new mistakes with it.
  for (let round = 0; round < REPAIRS && flagged.size > 0; round += 1) {
    const items = itemsOf(story);
    const mark = ({ key, text }: AuditItem) =>
      flagged.has(key) ? `<refused>${plain(text)}</refused>` : `<passed>${plain(text)}</passed>`;
    const repaired = await write(
      `This is the page after a check:\n<page>\n${items.map(mark).join('\n')}\n</page>\n\nThe notes do not support something in each <refused> text, or it points ahead. Write only these texts again, in the same order, each about the same thing: titled texts as parts, the others as people. Leave out what is not in the notes, and do not mention that it is missing. Return nothing that has passed.`,
    );
    const refusedParts = [...story.parts.keys()].filter((i) => flagged.has(`parts.${i}`));
    const isWhole = repaired.parts.length === refusedParts.length;
    for (const [n, i] of refusedParts.entries()) {
      const part = isWhole ? repaired.parts[n] : undefined;
      if (part) story.parts[i] = part;
    }
    for (const [i, { name }] of story.people.entries()) {
      const again = repaired.people.find(
        (person) => cards.get(normalizeText(person.name)) === cards.get(normalizeText(name)),
      );
      if (again && flagged.has(`people.${i}`)) story.people[i] = again;
    }
    flagged = await check(itemsOf(story).filter(({ key }) => flagged.has(key)));
  }
  const parts = story.parts.filter((_, i) => !flagged.has(`parts.${i}`));
  if (parts.length < story.parts.length * KEPT) throw new JobError('ai_bad_output', { reason: 'bad_output' });
  const body: StoryBody = {
    upTo: material.upTo,
    parts: parts.map(({ title, text }) => ({ title: clip(title, 80), text: text.trim() })),
    people: story.people.flatMap(({ name, text }, i) => {
      const cardId = cards.get(normalizeText(name));
      return cardId && !flagged.has(`people.${i}`) ? [{ cardId, text: text.trim() }] : [];
    }),
  };

  const rev = transact(db, () => {
    // An older page that tells no more than this one. Others come back when the reader ticks chapters again.
    const replaces = db
      .prepare<[Id, string], Id>(
        `SELECT s.id FROM book_stories s WHERE s.book_id = ? AND s.written_by = 'ai' AND NOT EXISTS (
           SELECT 1 FROM deps d WHERE d.entity = 'book_story' AND d.entity_id = s.id
             AND d.chapter_id NOT IN (SELECT value FROM json_each(?)))`,
      )
      .pluck()
      .all(bookId, JSON.stringify(deps));
    storeStory(db, { ownerId, bookId, writtenBy: 'ai', body: JSON.stringify(body), deps, replaces });
    return touchBook(db, ownerId, bookId);
  });
  events.publish(ownerId, { type: 'sync', rev });
};
