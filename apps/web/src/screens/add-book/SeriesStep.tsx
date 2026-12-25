import type { Id } from '@epigraph/shared';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { Button, ChoiceRow, TextField } from '../../ui';
import styles from './AddBook.module.css';
import { type SeriesInput, seriesChoice } from './draft';

export interface KnownSeries {
  id: Id;
  name: string;
  nextNumber: number;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

interface Suggested {
  name: string;
  number: number | null;
}

/** The first choice on the screen is the one that is chosen to begin with. */
export const firstChoice = (suggested: Suggested | null, series: readonly KnownSeries[]): SeriesInput => {
  if (!suggested) return { choice: 'none', seriesId: null, name: '', number: '1' };
  const known = series.find((entry) => sameName(entry.name, suggested.name));
  return {
    choice: known ? 'existing' : 'new',
    seriesId: known?.id ?? null,
    name: suggested.name,
    number: String(suggested.number ?? known?.nextNumber ?? 1),
  };
};

export const SeriesStep = ({
  suggested,
  series,
  value,
  onChange,
  onContinue,
}: {
  suggested: Suggested | null;
  series: readonly KnownSeries[];
  value: SeriesInput;
  onChange(value: SeriesInput): void;
  onContinue(): void;
}) => {
  const known = suggested && series.find((entry) => sameName(entry.name, suggested.name));
  const found = suggested && !known ? suggested : null;
  const ordered = known ? [known, ...series.filter((entry) => entry !== known)] : series;
  const isFound = value.choice === 'new' && found !== null && value.name === found.name;
  const isOther = value.choice === 'new' && !isFound;
  const valid = seriesChoice(value) !== null;

  const numberField = (
    <div className={styles.number}>
      <TextField
        label="Book number"
        type="number"
        value={value.number}
        onChange={(number) => onChange({ ...value, number })}
        problem={
          Number.isInteger(Number(value.number)) && Number(value.number) >= 1 ? null : 'Enter 1 or more.'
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
              detail={found.number ? `Book ${found.number}, found in the file` : 'Found in the file'}
              checked={isFound}
              onSelect={() => onChange(firstChoice(found, series))}
            />
            {isFound && !found.number && numberField}
          </>
        )}
        {ordered.map((entry) => {
          const checked = value.choice === 'existing' && value.seriesId === entry.id;
          const number = (entry === known && suggested?.number) || entry.nextNumber;
          return (
            <div key={entry.id}>
              <ChoiceRow
                group="series"
                name={entry.name}
                detail={
                  entry === known && suggested?.number
                    ? `Book ${number}, found in the file`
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
        {isOther && (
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
          checked={value.choice === 'none'}
          onSelect={() => onChange({ choice: 'none', seriesId: null, name: '', number: '1' })}
        />
      </fieldset>
      <div className={styles.buttons}>
        <Button type="submit" variant="main" icon={ArrowRightIcon} disabled={!valid}>
          Continue
        </Button>
      </div>
    </form>
  );
};
