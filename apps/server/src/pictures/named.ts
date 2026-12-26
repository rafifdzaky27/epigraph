import { type Card, type Id, normalizeText, sureNames } from '@epigraph/shared';
import { holdsName } from '../db/holds-name';
import type { Db } from '../db/index';
import { promptContext, readChapterTexts } from '../db/visible';
import { bookNames, readChaptersOf } from './subject';

/** Shorter words are too often a part of something else. */
const LONG_ENOUGH = 5;
const WORD = /(?<![\p{L}\p{N}])\p{Ll}[\p{L}]*/gu;

const wordsOf = (name: string): string[] => name.match(/\p{L}+/gu) ?? [];

const addressText = (address: string): string => {
  const { pathname } = new URL(address);
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};

/**
 * Tells for a search result whether its title or address names the card. Few people draw a minor character, and a
 * picture that names nobody is nearly always somebody else. A name that is also an ordinary word, such as "Rock",
 * counts only beside the title, the series or the author.
 */
export const createNamedTest = (
  db: Db,
  ownerId: Id,
  bookId: Id,
  card: Pick<Card, 'name' | 'aliases'>,
): ((hit: { title: string | null; page: string }) => boolean) => {
  const read = readChaptersOf(db, ownerId, bookId).map(({ id }) => id);
  // A word that the book prints without a capital is no name, also not "highprince" or "captain".
  const ordinary = new Set(
    readChapterTexts(db, ownerId, read).flatMap(({ text }) => [...new Set(text.match(WORD))]),
  );
  const isOrdinary = (word: string) => ordinary.has(word.toLowerCase());
  const { title, series, author } = bookNames(db, ownerId, bookId);
  const names = [card.name, ...card.aliases].filter((name) => wordsOf(name).length > 0);
  // A family name stands for everybody who has it.
  const shared = new Set(
    promptContext(db, ownerId, bookId)
      .cards.filter((other) => other.name !== card.name)
      .flatMap((other) => wordsOf(other.name))
      .map((word) => word.toLowerCase()),
  );
  const isOwn = (word: string) =>
    word.length >= LONG_ENOUGH && !isOrdinary(word) && !shared.has(word.toLowerCase());
  const clear = [
    ...names.filter((name) => !wordsOf(name).every(isOrdinary)),
    ...names.flatMap(wordsOf).filter(isOwn),
  ];
  const unclear = names.filter((name) => wordsOf(name).every(isOrdinary));
  const work = [title, series, author].filter((words): words is string => Boolean(words));
  return (hit) => {
    const text = `${hit.title ?? ''} ${addressText(hit.page)}`.replaceAll('_', ' ');
    const holds = (name: string) => holdsName(text, name);
    return clear.some(holds) || (unclear.some(holds) && work.some(holds));
  };
};

interface Result {
  title: string | null;
  page: string;
}

/** "spearman" and "spearmen", "fight" and "fighting". */
const STEM = 5;
const EVERYWHERE = new Set(['fan', 'art', 'the', 'and', 'with', 'from', 'for']);

/**
 * Puts search results in order before anybody looks at them. Some engines answer with recipes and spare parts,
 * so what names neither the work nor anybody in it is left out, unless that would leave nothing. Those that share
 * more words with the search come first.
 */
export const createRanking = (
  db: Db,
  ownerId: Id,
  bookId: Id,
  queries: readonly string[],
): (<T extends Result>(hits: readonly T[]) => T[]) => {
  const { title, series, author } = bookNames(db, ownerId, bookId);
  const work = [title, series, author].filter((words): words is string => Boolean(words));
  const names = [...new Set([...work, ...promptContext(db, ownerId, bookId).cards.flatMap(sureNames)])];
  const common = new Set(work.flatMap((words) => normalizeText(words).split(' ')));
  const stems = new Set(
    queries
      .flatMap((query) => normalizeText(query).split(' '))
      .filter((word) => word.length > 2 && !EVERYWHERE.has(word) && !common.has(word))
      .map((word) => word.slice(0, STEM)),
  );
  return (hits) => {
    const rated = hits.map((hit) => {
      const text = `${hit.title ?? ''} ${addressText(hit.page)}`.replace(/[_/-]+/g, ' ');
      const words = normalizeText(text).split(' ');
      return {
        hit,
        isNamed: names.some((name) => holdsName(text, name)),
        shared: [...stems].filter((stem) => words.some((word) => word.startsWith(stem))).length,
      };
    });
    const named = rated.filter(({ isNamed }) => isNamed);
    return (named.length > 0 ? named : rated).sort((a, b) => b.shared - a.shared).map(({ hit }) => hit);
  };
};
