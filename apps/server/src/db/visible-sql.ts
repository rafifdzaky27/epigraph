/** Tables with derived rows, as named in `deps.entity`. */
export type DepEntity =
  | 'recap'
  | 'card_name'
  | 'card_fact'
  | 'card_summary'
  | 'relationship'
  | 'mystery'
  | 'clue'
  | 'mystery_answer'
  | 'question'
  | 'image'
  | 'book_story';

/** SQL condition that is true when the row is visible. `idColumn` is code, never input. */
export const visibleSql = (entity: DepEntity, idColumn: string): string => `(
  EXISTS (SELECT 1 FROM deps d WHERE d.entity = '${entity}' AND d.entity_id = ${idColumn})
  AND NOT EXISTS (
    SELECT 1 FROM deps d
    WHERE d.entity = '${entity}' AND d.entity_id = ${idColumn}
      AND NOT EXISTS (SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = d.chapter_id)
  )
)`;

// The conditions below take the alias of a table that is already limited to the owner.

export const visibleImageSql = (image: string): string =>
  `(${image}.deleted_at IS NULL AND (${image}.always_visible = 1 OR ${visibleSql('image', `${image}.id`)}))`;

/**
 * True when a name that the reader saved holds a name from the book that is hidden now. The form offers the
 * names of the book, so they can come back as text of the reader. A hidden name that is only a part of a
 * visible one gives nothing away. `text` is a column.
 */
export const holdsHiddenNameSql = (text: string, card: string): string => {
  const visibleName = (name: string) => visibleSql('card_name', `${name}.id`);
  return `EXISTS (
    SELECT 1 FROM card_names h
    WHERE h.card_id = ${card}.id AND NOT ${visibleName('h')} AND holds_name(${text}, h.name)
      AND NOT EXISTS (
        SELECT 1 FROM card_names v WHERE v.card_id = ${card}.id AND ${visibleName('v')} AND holds_name(v.name, h.name)
      )
  )`;
};

/** A card needs a visible fact, and a name that may be shown. */
export const visibleCardSql = (card: string): string => `(
  ${card}.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM card_facts f WHERE f.card_id = ${card}.id AND ${visibleSql('card_fact', 'f.id')})
  AND (
    EXISTS (SELECT 1 FROM card_names n WHERE n.card_id = ${card}.id AND ${visibleSql('card_name', 'n.id')})
    OR (${card}.user_name IS NOT NULL AND NOT ${holdsHiddenNameSql(`${card}.user_name`, card)})
  )
)`;

/** Words of the reader always show. A quote that goes with them is text of the book. */
export const visibleClueSql = (clue: string): string => `(
  CASE WHEN ${clue}.origin = 'ai' THEN ${visibleSql('clue', `${clue}.id`)}
  ELSE ${clue}.quote IS NULL OR EXISTS (
    SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = ${clue}.chapter_id
  ) END
)`;

/** A summary of the reader needs no chapter when the card had none before. */
export const visibleSummarySql = (summary: string): string => `(
  ${visibleSql('card_summary', `${summary}.id`)}
  OR (${summary}.origin = 'user' AND NOT EXISTS (
    SELECT 1 FROM deps d WHERE d.entity = 'card_summary' AND d.entity_id = ${summary}.id
  ))
)`;

export const visibleMysterySql = (mystery: string): string =>
  `(${mystery}.deleted_at IS NULL AND (${mystery}.origin = 'user' OR ${visibleSql('mystery', `${mystery}.id`)}))`;

export const activeBookSql = (book: string): string =>
  `(${book}.owner_id = :ownerId AND ${book}.state = 'active' AND ${book}.deleted_at IS NULL)`;

/** Place of a chapter in the whole series. Needs the aliases `b` for its book and `ch` for the chapter. */
export const POSITION = '(coalesce(b.series_place, 0) * 1000000 + ch.ord)';
