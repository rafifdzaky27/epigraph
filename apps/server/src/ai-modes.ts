import { AI_MODES, type AiMode, type Id } from '@epigraph/shared';
import type { Db } from './db/index';

/**
 * The number of everything that decides what the AI writes, finds and draws: prompts, answer formats, models,
 * effort, checks and the table below. `ai-logic.test.ts` fails when one of them changes and this does not. A book
 * keeps the number it was added with, and what it has already is never made again because of a new one.
 */
export const AI_LOGIC = 1;

/**
 * What a mode saves on. No mode may touch what keeps the reader safe: the ticks, the quote check, the name check,
 * the audit, and both looks at fan art. A cheaper mode says and shows less. It is never wrong more often.
 */
export interface ModeRules {
  /** The longer version of a recap, scene by scene. */
  hasScenes: boolean;
  /** Which flagged statements get a second try. The others are left out. */
  rewrites: 'cards' | 'shown' | 'all';
  /** Recaps between two looks at the whole book. There is always one when the book is finished. */
  reviewEvery: number;
  /** Pictures wished for in a recap that are searched, and sets of words after the first one. */
  wishes: number;
  otherQueries: number;
  /** With this many pictures a recap has enough, so nothing more is drawn for it. */
  picturesPerRecap: number;
  /** Facts that a card needs before its fan art is searched, and before it is drawn when there is none. */
  searchFrom: number;
  drawFrom: number;
  /** A second drawing for a card whose picture is hidden from somebody who starts the book again. */
  drawsForStart: boolean;
  drawingTries: number;
}

/** SQL that is true for a book that was added with the present logic. Only those get what a new version does better. */
export const hasNewestLogic = (book: string): string =>
  `${book} IN (SELECT id FROM books WHERE ai_logic >= ${AI_LOGIC})`;

const ALL = Number.POSITIVE_INFINITY;

export const MODE_RULES: Record<AiMode, ModeRules> = {
  low: {
    hasScenes: false,
    rewrites: 'cards',
    reviewEvery: 25,
    wishes: 2,
    otherQueries: 0,
    picturesPerRecap: 1,
    searchFrom: 4,
    drawFrom: ALL,
    drawsForStart: false,
    drawingTries: 2,
  },
  medium: {
    hasScenes: true,
    rewrites: 'shown',
    reviewEvery: 12,
    wishes: ALL,
    otherQueries: 1,
    picturesPerRecap: 2,
    searchFrom: 2,
    drawFrom: 4,
    drawsForStart: false,
    drawingTries: 2,
  },
  high: {
    hasScenes: true,
    rewrites: 'all',
    reviewEvery: 8,
    wishes: ALL,
    otherQueries: ALL,
    picturesPerRecap: 2,
    searchFrom: 0,
    drawFrom: 0,
    drawsForStart: true,
    drawingTries: 3,
  },
};

export const modeOf = (db: Db, bookId: Id | null): AiMode =>
  db.prepare<[Id | null], AiMode>('SELECT ai_mode FROM books WHERE id = ?').pluck().get(bookId) ?? 'high';

export const rulesOf = (db: Db, bookId: Id | null): ModeRules => MODE_RULES[modeOf(db, bookId)];

/**
 * Estimated share of a week that 100,000 words take, for the service that writes and for the one that draws. From
 * the calls of 25 to 28 December 2026, for the weeks from 4 January 2027 on. The first whole book will correct it.
 */
const SHARE_OF_WEEK: Record<AiMode, { text: number; pictures: number }> = {
  low: { text: 0.034, pictures: 0.042 },
  medium: { text: 0.05, pictures: 0.082 },
  high: { text: 0.061, pictures: 0.153 },
};

export const estimates = (words: number) =>
  AI_MODES.map((mode) => ({
    mode,
    text: (SHARE_OF_WEEK[mode].text * words) / 100_000,
    pictures: (SHARE_OF_WEEK[mode].pictures * words) / 100_000,
  }));
