import { AiAudit, chapterKey, createQuoteFinder, type Id } from '@epigraph/shared';
import type { AiResult } from '../ai/index';
import { readChapterTexts, type VisibleChapter } from '../db/visible';
import type { Services } from '../services';
import { chapterTag } from './context';
import { AUDIT_SYSTEM } from './prompts/audit';
import { attribute, plain } from './text';

export interface AuditItem {
  /** For example "points.0", "cards.2.summary" or "answer.1". */
  key: string;
  text: string;
  quotes: string[];
  /** For a clue: the question of the reader that it was chosen for. */
  clueFor?: string;
}

export interface AuditRequest {
  ownerId: Id;
  bookId: Id;
  /** The chapters the content was made from. The most important one comes first. */
  chapterIds: Id[];
  /** The last read chapter as `readUpTo` writes it, for example "Chapter 46". */
  readerIsAt: string;
  items: AuditItem[];
  /** Checked knowledge from other read chapters that the content builds on. */
  known?: string;
  signal?: AbortSignal;
}

/** Room for about three long chapters. Beyond it only the paragraphs around the quotes are sent. */
const MAX_CHAPTER_CHARS = 120_000;
const AUDIT_TIMEOUT_MS = 5 * 60_000;

/** Paragraphs before and after a quote. In a dialogue one paragraph alone seldom says who speaks of what. */
const AROUND = 2;

/** The paragraphs that contain one of the quotes, and those around them. */
const excerpt = (text: string, quotes: string[]): string => {
  const find = createQuoteFinder(text);
  const places = quotes.map((quote) => find(quote)).filter((match) => match !== null);
  let offset = 0;
  const paragraphs = text.split('\n\n').map((paragraph) => {
    const start = offset;
    offset += paragraph.length + 2;
    return {
      paragraph,
      quoted: places.some((place) => place.start < start + paragraph.length && place.end > start),
    };
  });
  const kept = paragraphs.map((_, i) =>
    paragraphs.slice(Math.max(0, i - AROUND), i + AROUND + 1).some(({ quoted }) => quoted),
  );
  return paragraphs
    .flatMap(({ paragraph }, i) =>
      kept[i] ? [i > 0 && !kept[i - 1] ? `[…]\n\n${paragraph}` : paragraph] : [],
    )
    .join('\n\n');
};

const keyOf = (bookId: Id, chapter: VisibleChapter): string =>
  chapterKey(chapter.ord, chapter.bookId === bookId ? undefined : (chapter.seriesNumber ?? 0));

/**
 * The items an answer of the audit is about. A model can add or leave out a part of a key, and then all items
 * that it can mean count. Empty when it means none.
 */
const itemsNamed = (key: string, items: AuditItem[]): string[] => {
  const name = key.trim();
  const keys = items.map((item) => item.key);
  if (keys.includes(name)) return [name];
  const below = keys.filter((known) => known.startsWith(`${name}.`));
  if (name !== '' && below.length > 0) return below;
  const above = keys.filter((known) => name.startsWith(`${known}.`)).sort((a, b) => b.length - a.length);
  return above.slice(0, 1);
};

/** The second AI call. Lists only items that are not ok. An empty list means that all may be shown. */
export const auditContent = async (services: Services, request: AuditRequest): Promise<AiResult<AiAudit>> => {
  const { db } = services;
  const byId = new Map(
    readChapterTexts(db, request.ownerId, request.chapterIds, request.bookId).map((chapter) => [
      chapter.id,
      chapter,
    ]),
  );
  const chapters = [...new Set(request.chapterIds)]
    .map((id) => byId.get(id))
    .filter((chapter): chapter is VisibleChapter => chapter !== undefined);
  const quotes = request.items.flatMap((item) => item.quotes);
  let room = MAX_CHAPTER_CHARS;
  const parts = chapters.flatMap((chapter, index) => {
    const whole = index === 0 || chapter.text.length <= room;
    const text = whole ? chapter.text : excerpt(chapter.text, quotes);
    if (whole) room -= text.length;
    return text === '' ? [] : [chapterTag(keyOf(request.bookId, chapter), chapter, text)];
  });
  const title = db
    .prepare<[Id, Id], string>('SELECT title FROM books WHERE id = ? AND owner_id = ?')
    .pluck()
    .get(request.bookId, request.ownerId);
  const items = request.items.map((item) => {
    const proof = item.quotes.length > 0 ? ` quotes="${attribute(item.quotes.join(' / '))}"` : '';
    const clue = item.clueFor === undefined ? '' : ` for="${attribute(item.clueFor)}"`;
    return `<item key="${item.key}"${clue}${proof}>${plain(item.text)}</item>`;
  });
  const prompt = [
    ...parts,
    request.known ?? '',
    `<items>\n${items.join('\n')}\n</items>`,
    `The novel is "${title ?? 'unknown'}". The reader has read up to and including ${request.readerIsAt} and nothing later. Check every item.`,
  ];
  const first = chapters[0];
  const result = await services.engine.run({
    task: 'audit',
    subject: first ? keyOf(request.bookId, first) : '',
    system: AUDIT_SYSTEM,
    prompt: prompt.filter(Boolean).join('\n\n'),
    schema: AiAudit,
    tier: 'light',
    timeoutMs: AUDIT_TIMEOUT_MS,
    ...(request.signal && { signal: request.signal }),
  });
  if (!result.ok) return result;
  const found = result.data.items
    .filter((item) => item.verdict !== 'ok')
    .map(({ key, verdict }) => ({ verdict, keys: itemsNamed(key, request.items) }));
  // Something may not be shown, and nobody knows what.
  if (found.some(({ keys }) => keys.length === 0)) {
    return { ok: false, reason: 'bad_output', resetsAt: null, message: 'audit: unknown item key' };
  }
  return {
    ...result,
    data: { items: found.flatMap(({ keys, verdict }) => keys.map((key) => ({ key, verdict }))) },
  };
};
