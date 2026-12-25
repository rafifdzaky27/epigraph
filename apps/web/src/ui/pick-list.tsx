import type { Id } from '@epigraph/shared';
import { useId, useState } from 'react';
import { SearchField } from './fields';
import styles from './pick-list.module.css';

export interface PickOption {
  id: Id;
  name: string;
  /** What kind of thing it is, when the list holds several kinds. */
  detail?: string;
}

export interface PickListProps {
  label: string;
  placeholder: string;
  /** All options that fit the search, the best first. An empty search gives the most likely ones first. */
  find(search: string): readonly PickOption[];
  chosen: readonly PickOption[];
  onChange(chosen: PickOption[]): void;
  /** 1 lets the reader choose exactly one. */
  max: number;
}

/** The search finds the others. */
const SHOWN = 6;

/** Choosing from a long list: what is chosen, then a few likely options, and a search for the rest. */
export const PickList = ({ label, placeholder, find, chosen, onChange, max }: PickListProps) => {
  const group = useId();
  const [search, setSearch] = useState('');
  // Chosen options move to the top with the next search, so that no row moves away under the finger.
  const [top, setTop] = useState(chosen);
  const isChosen = ({ id }: PickOption) => chosen.some((option) => option.id === id);
  const others = find(search).filter((option) => !top.some(({ id }) => id === option.id));
  const waiting = others.length - SHOWN;
  const single = max === 1;
  const toggle = (option: PickOption) => {
    if (single) onChange([option]);
    else onChange(isChosen(option) ? chosen.filter(({ id }) => id !== option.id) : [...chosen, option]);
  };
  return (
    <fieldset
      className={styles.pick}
      // In a form this key would send it.
      onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
    >
      <legend className="t-body">{label}</legend>
      <SearchField
        placeholder={placeholder}
        value={search}
        onChange={(next) => {
          setSearch(next);
          setTop(chosen);
        }}
      />
      <div>
        {[...top, ...others.slice(0, SHOWN)].map((option) => (
          <label key={option.id}>
            <input
              type={single ? 'radio' : 'checkbox'}
              name={group}
              checked={isChosen(option)}
              disabled={!single && !isChosen(option) && chosen.length >= max}
              onChange={() => toggle(option)}
            />
            <span>
              {option.name}
              {option.detail && <span className="t-small">{option.detail}</span>}
            </span>
          </label>
        ))}
      </div>
      <p className="t-small" role="status">
        {others.length === 0 && search.trim()
          ? `Nothing else for "${search.trim()}".`
          : waiting > 0 && `Search to find ${waiting} more.`}
      </p>
    </fieldset>
  );
};
