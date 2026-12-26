import { type Card, type Id, normalizeText, now } from '@epigraph/shared';
import type { Db } from '../db/index';
import { MAIN_FACTS } from './subject';

/** A card with this many facts, or with as many as a main character, is worth another search. */
const MORE_KNOWN = [4, MAIN_FACTS];
const MAX_ROUNDS = 3;

type Known = Pick<Card, 'id' | 'name' | 'aliases' | 'facts'>;

const namesOf = ({ name, aliases }: Known): string =>
  JSON.stringify([...new Set([name, ...aliases].map(normalizeText))].sort());

/** True for a card that was never searched, or about which the reader knows clearly more since then. */
export const wantsSearch = (db: Db, card: Known): boolean => {
  const last = db
    .prepare<[Id], { rounds: number; facts: number; names: string | null }>(
      'SELECT rounds, facts, names FROM picture_rounds WHERE card_id = ?',
    )
    .get(card.id);
  if (!last) return true;
  if (last.rounds >= MAX_ROUNDS) return false;
  const isKnownBetter =
    last.facts === 0 || MORE_KNOWN.some((count) => last.facts < count && card.facts.length >= count);
  return isKnownBetter || (last.names !== null && last.names !== namesOf(card));
};

export const rememberSearch = (db: Db, card: Known): void => {
  db.prepare(
    `INSERT INTO picture_rounds (card_id, rounds, facts, names, searched_at) VALUES (?, 1, ?, ?, ?)
     ON CONFLICT DO UPDATE SET rounds = rounds + 1, facts = excluded.facts, names = excluded.names,
       searched_at = excluded.searched_at`,
  ).run(card.id, card.facts.length, namesOf(card), now());
};

/** After a picture was taken away from a card, it may be searched like a new one. */
export const forgetSearch = (db: Db, cardId: Id): void => {
  db.prepare('DELETE FROM picture_rounds WHERE card_id = ?').run(cardId);
};

/** Addresses that the AI need not look at again for this card. */
export const refusedAddresses = (db: Db, card: Known): string[] =>
  db
    .prepare<[Id, number], string>(
      'SELECT address FROM picture_verdicts WHERE card_id = ? AND (is_final = 1 OR facts >= ?)',
    )
    .pluck()
    .all(card.id, card.facts.length);

export const rememberRefused = (db: Db, card: Known, address: string, isFinal: boolean): void => {
  db.prepare(
    `INSERT INTO picture_verdicts (card_id, address, is_final, facts, judged_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET is_final = excluded.is_final, facts = excluded.facts, judged_at = excluded.judged_at`,
  ).run(card.id, address, Number(isFinal), card.facts.length, now());
};
