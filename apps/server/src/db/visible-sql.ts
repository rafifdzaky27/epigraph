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
  | 'image';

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

/** A card needs a visible fact, and a name that may be shown. */
export const visibleCardSql = (card: string): string => `(
  ${card}.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM card_facts f WHERE f.card_id = ${card}.id AND ${visibleSql('card_fact', 'f.id')})
  AND (
    ${card}.user_name IS NOT NULL
    OR EXISTS (SELECT 1 FROM card_names n WHERE n.card_id = ${card}.id AND ${visibleSql('card_name', 'n.id')})
  )
)`;

export const visibleMysterySql = (mystery: string): string =>
  `(${mystery}.deleted_at IS NULL AND (${mystery}.origin = 'user' OR ${visibleSql('mystery', `${mystery}.id`)}))`;

export const activeBookSql = (book: string): string =>
  `(${book}.owner_id = :ownerId AND ${book}.state = 'active' AND ${book}.deleted_at IS NULL)`;

/** Place of a chapter in the whole series. Needs the aliases `b` for its book and `ch` for the chapter. */
export const POSITION = '(coalesce(b.series_number, 0) * 1000000 + ch.ord)';
