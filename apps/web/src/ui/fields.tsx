import { ArrowsDownUpIcon } from '@phosphor-icons/react/dist/csr/ArrowsDownUp';
import { ArrowUpIcon } from '@phosphor-icons/react/dist/csr/ArrowUp';
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import {
  type FormEvent,
  type HTMLInputTypeAttribute,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import styles from './fields.module.css';
import { cx } from './helpers';
import { blurOnLeave, useWaitingKeyboard } from './typing';

export interface QuestionFieldProps {
  placeholder: string;
  value: string;
  /** Called with an empty text once the question is sent. */
  onChange(value: string): void;
  /** The text stays in the field when the promise fails. */
  onSubmit(text: string): unknown;
  /** Sending has to wait. Typing stays possible. */
  busy?: boolean;
}

export const QuestionField = ({
  placeholder,
  value,
  onChange,
  onSubmit,
  busy = false,
}: QuestionFieldProps) => {
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useWaitingKeyboard(input);
  useLayoutEffect(() => blurOnLeave(input.current), []);
  const latest = useRef(value);
  latest.current = value;
  const blocked = busy || sending;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const question = value.trim();
    if (!question || blocked) return;
    setSending(true);
    try {
      await onSubmit(question);
      // What was typed in the meantime stays.
      if (latest.current === value) onChange('');
    } catch {
      // The screen shows why. The reader can send the same text again.
    } finally {
      setSending(false);
    }
  };
  return (
    <form className={styles.question} onSubmit={submit}>
      <input
        ref={input}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={1000}
        enterKeyHint="send"
        autoComplete="off"
      />
      <button type="submit" aria-label="Send" aria-disabled={blocked || !value.trim()}>
        <ArrowUpIcon size={21} weight="bold" aria-hidden />
      </button>
    </form>
  );
};

export interface SearchFieldProps {
  value: string;
  onChange(value: string): void;
  placeholder: string;
}

export const SearchField = ({ value, onChange, placeholder }: SearchFieldProps) => (
  <label className={styles.search}>
    <MagnifyingGlassIcon size={20} aria-hidden />
    <input
      ref={blurOnLeave}
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      enterKeyHint="search"
      autoComplete="off"
    />
  </label>
);

export interface TextFieldProps {
  label: string;
  /** Keeps the label for screen readers only. */
  hideLabel?: boolean;
  value: string;
  onChange(value: string): void;
  multiline?: boolean;
  type?: HTMLInputTypeAttribute;
  /** Which keys a phone shows. */
  keys?: 'decimal';
  placeholder?: string;
  maxLength?: number;
  /** Takes the focus when a sheet opens. */
  focusFirst?: boolean;
  /** What is wrong with the value. */
  problem?: string | null;
}

export const TextField = ({
  label,
  hideLabel,
  value,
  onChange,
  multiline,
  type = 'text',
  keys,
  placeholder,
  maxLength,
  focusFirst,
  problem,
}: TextFieldProps) => {
  const id = useId();
  const shared = {
    ref: blurOnLeave,
    id,
    value,
    placeholder,
    maxLength,
    'data-focus-first': focusFirst || undefined,
    'aria-invalid': problem ? true : undefined,
    'aria-describedby': problem ? `${id}-problem` : undefined,
  };
  return (
    <div className={styles.text}>
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : styles.textLabel}>
        {label}
      </label>
      {multiline ? (
        <textarea {...shared} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input {...shared} type={type} inputMode={keys} onChange={(event) => onChange(event.target.value)} />
      )}
      {problem && (
        <p id={`${id}-problem`} className="t-small" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
};

export interface SwitchProps {
  checked: boolean;
  onChange(checked: boolean): void;
  /** Read out. The visible name stands beside the switch. */
  label: string;
  disabled?: boolean;
}

export const Switch = ({ checked, onChange, label, disabled }: SwitchProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    className={styles.switch}
    onClick={() => onChange(!checked)}
  />
);

export interface ChoiceRowProps {
  /** The same for all rows that belong together. */
  group: string;
  name: string;
  detail?: string;
  /** Lines under it. */
  more?: string[];
  checked: boolean;
  onSelect(): void;
}

export const ChoiceRow = ({ group, name, detail, more = [], checked, onSelect }: ChoiceRowProps) => (
  <label className={styles.choice}>
    <input type="radio" name={group} checked={checked} onChange={onSelect} />
    <span>
      <span className={styles.choiceName}>{name}</span>
      {detail && <span className="t-small">{detail}</span>}
      {more.map((line) => (
        <span key={line} className={`t-small ${styles.choiceMore}`}>
          {line}
        </span>
      ))}
    </span>
  </label>
);

export interface TabsProps<T extends string> {
  /** Read out before the options, for example "Filter". */
  label: string;
  options: readonly { value: NoInfer<T>; label: string }[];
  value: T;
  onChange(value: NoInfer<T>): void;
  /** `row` is 18 px, `body` is 17 px. */
  size?: 'row' | 'body';
  /** Shows the sort icon in front. */
  sort?: boolean;
}

/** Text tabs with a line under the chosen one. Arrow keys move between them. */
export const Tabs = <T extends string>({
  label,
  options,
  value,
  onChange,
  size = 'body',
  sort,
}: TabsProps<T>) => {
  const group = useId();
  const row = useRef<HTMLFieldSetElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  /** Labels fade out at the side where there are more of them. */
  const measure = useCallback(() => {
    const element = row.current;
    if (!element) return;
    const left = element.scrollLeft > 1;
    const right = element.scrollLeft < element.scrollWidth - element.clientWidth - 1;
    setMore((now) => (now.left === left && now.right === right ? now : { left, right }));
  }, []);
  useLayoutEffect(() => {
    measure();
    if (!row.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row.current);
    return () => observer.disconnect();
  }, [measure]);
  // The choice can be made elsewhere, or remembered from the last visit.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new choice is the reason to look again.
  useLayoutEffect(() => {
    const element = row.current;
    const chosen = element?.querySelector(':checked')?.parentElement;
    if (!element || !chosen || element.scrollWidth <= element.clientWidth) return;
    element.scrollLeft = chosen.offsetLeft - (element.clientWidth - chosen.offsetWidth) / 2;
  }, [value]);

  return (
    <fieldset
      ref={row}
      className={cx(styles.tabs, styles[size], more.left && styles.moreLeft, more.right && styles.moreRight)}
      onScroll={measure}
    >
      <legend className="visually-hidden">{label}</legend>
      {sort && <ArrowsDownUpIcon size={20} aria-hidden />}
      {options.map((option) => (
        <label key={option.value} data-label={option.label}>
          <input
            type="radio"
            name={group}
            className="visually-hidden"
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
};
