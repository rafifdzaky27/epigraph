import { type Id, isSameSeries, type SeriesInLibrary, type SuggestedSeries } from '@epigraph/shared';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { Button, ChoiceRow, TextField } from '../../ui';
import styles from './AddBook.module.css';
import { placeOf, type SeriesInput, seriesChoice } from './draft';

export interface Suggestion extends SuggestedSeries {
  /** Who says so. */
  from: 'file' | 'internet';
}

const NONE: SeriesInput = { choice: 'none', seriesId: null, name: '', number: '1' };

const choiceOf = (suggested: SuggestedSeries, series: readonly SeriesInLibrary[]): SeriesInput => {
  const known = series.find((entry) => isSameSeries(entry.name, suggested.name));
  return {
    choice: known ? 'existing' : 'new',
    seriesId: known?.id ?? null,
    name: known ? '' : suggested.name,
    number: String(suggested.number ?? known?.nextNumber ?? 1),
  };
};

/**
 * What is chosen to begin with. Null when nobody knows the series and the library has one: a second book that stays
 * alone by mistake starts without anything the first one told.
 */
export const firstChoice = (
  suggested: SuggestedSeries | null,
  series: readonly SeriesInLibrary[],
): SeriesInput | null => {
  if (suggested) return choiceOf(suggested, series);
  return series.length > 0 ? null : NONE;
};

export const SeriesStep = ({
  bookId,
  suggested,
  isLooking,
  series,
  value,
  onChange,
  onContinue,
  action = 'Continue',
}: {
  bookId: Id;
  suggested: Suggestion | null;
  /** The internet has not answered yet. */
  isLooking: boolean;
  series: readonly SeriesInLibrary[];
  value: SeriesInput | null;
  onChange(value: SeriesInput): void;
  onContinue(): void;
  action?: string;
}) => {
  const known = suggested && series.find((entry) => isSameSeries(entry.name, suggested.name));
  const found = suggested && !known ? suggested : null;
  const ordered = known ? [known, ...series.filter((entry) => entry !== known)] : series;
  const isFound = value?.choice === 'new' && found !== null && value.name === found.name;
  const isOther = value?.choice === 'new' && !isFound;
  const place = value && placeOf(value.number);
  const holder =
    value?.choice === 'existing' && place !== null
      ? series
          .find(({ id }) => id === value.seriesId)
          ?.books.find((book) => book.number === place && book.id !== bookId)
      : undefined;
  const valid = value !== null && seriesChoice(value) !== null && !holder;
  const source = suggested?.from === 'internet' ? 'found on the internet' : 'found in the file';

  const numberField = value && (
    <div className={styles.number}>
      <TextField
        label="Book number"
        keys="decimal"
        value={value.number}
        onChange={(number) => onChange({ ...value, number })}
        problem={
          holder
            ? `${holder.title} is already number ${holder.number}.`
            : place === null
              ? 'Enter a number, such as 2 or 2.5.'
              : null
        }
      />
    </div>
  );

  return (
    <form
      className={styles.step}
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onContinue();
      }}
    >
      <fieldset>
        <legend className="t-reading">Is this book part of a series?</legend>
        {found && (
          <>
            <ChoiceRow
              group="series"
              name={found.name}
              detail={
                found.number === null
                  ? `${source.charAt(0).toUpperCase()}${source.slice(1)}`
                  : `Book ${found.number}, ${source}`
              }
              checked={isFound}
              onSelect={() => onChange(choiceOf(found, series))}
            />
            {isFound && numberField}
          </>
        )}
        {ordered.map((entry) => {
          const checked = value?.choice === 'existing' && value.seriesId === entry.id;
          const given = entry === known ? (suggested?.number ?? null) : null;
          const current = entry.books.find(({ id }) => id === bookId)?.number;
          const number = current ?? given ?? entry.nextNumber;
          return (
            <div key={entry.id}>
              <ChoiceRow
                group="series"
                name={entry.name}
                detail={
                  current !== undefined
                    ? `Book ${number} now`
                    : given !== null
                      ? `Book ${number}, ${source}`
                      : `Book ${number}`
                }
                checked={checked}
                onSelect={() =>
                  onChange({ choice: 'existing', seriesId: entry.id, name: '', number: String(number) })
                }
              />
              {checked && numberField}
            </div>
          );
        })}
        <ChoiceRow
          group="series"
          name="Create a new series"
          detail="Type a name"
          checked={isOther}
          onSelect={() => onChange({ choice: 'new', seriesId: null, name: '', number: '1' })}
        />
        {isOther && value && (
          <>
            <div className={styles.number}>
              <TextField
                label="Series name"
                value={value.name}
                maxLength={200}
                onChange={(name) => onChange({ ...value, name })}
              />
            </div>
            {numberField}
          </>
        )}
        <ChoiceRow
          group="series"
          name="No series"
          detail="This book stands alone"
          checked={value?.choice === 'none'}
          onSelect={() => onChange(NONE)}
        />
      </fieldset>
      {isLooking && !suggested && (
        <p className="t-small" role="status">
          Looking up the series on the internet.
        </p>
      )}
      <div className={styles.buttons}>
        <Button type="submit" variant="main" icon={ArrowRightIcon} disabled={!valid}>
          {action}
        </Button>
      </div>
    </form>
  );
};
