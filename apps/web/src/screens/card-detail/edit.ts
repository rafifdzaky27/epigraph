import type { Card, Id, OpInput } from '@epigraph/shared';

export interface Draft {
  name: string;
  /** One name per line. */
  aliases: string;
  summary: string;
}

export type Problems = Partial<Record<keyof Draft, string>>;

export const draftOf = (card: Card): Draft => ({
  name: card.name,
  aliases: card.aliases.join('\n'),
  summary: card.summary,
});

const lines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export const problemsOf = (draft: Draft, before: Draft): Problems => {
  const problems: Problems = {};
  if (!draft.name.trim()) problems.name = 'Enter a name.';
  const aliases = lines(draft.aliases);
  if (aliases.length > 30) problems.aliases = 'Keep at most 30 names.';
  else if (aliases.some((alias) => alias.length > 200)) problems.aliases = 'A name is too long.';
  if (!draft.summary.trim() && before.summary) problems.summary = 'Write something here.';
  return problems;
};

/** Only what the reader changed, so that the other fields keep following the book. */
export const changesOf = (cardId: Id, draft: Draft, before: Draft): OpInput[] => {
  const ops: OpInput[] = [];
  const name = draft.name.trim();
  if (name !== before.name) ops.push({ type: 'card.edit_name', payload: { cardId, name } });
  const aliases = lines(draft.aliases);
  if (aliases.join('\n') !== before.aliases) {
    ops.push({ type: 'card.edit_aliases', payload: { cardId, aliases } });
  }
  const summary = draft.summary.trim();
  if (summary && summary !== before.summary) {
    ops.push({ type: 'card.edit_summary', payload: { cardId, summary } });
  }
  return ops;
};
