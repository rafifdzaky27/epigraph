import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown';
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { MinusIcon } from '@phosphor-icons/react/dist/csr/Minus';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { type CSSProperties, useId, useState } from 'react';
import { Panel } from './Panel';
import styles from './panel.module.css';
import {
  FONTS,
  type Font,
  MARGINS,
  type ReaderSettings,
  SIZES,
  SPACINGS,
  THEMES,
  type Theme,
} from './settings';

/** The colours of the book, which the page itself does not show in another theme. */
const bookColours = (): CSSProperties => {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    ['--color-page', '--color-title'].map((name) => [name, style.getPropertyValue(name)]),
  );
};

const THEME_NAMES: Record<Theme, string> = { epigraph: 'Epigraph', sepia: 'Sepia', light: 'Light' };

interface StepperProps {
  name: string;
  /** Place in the list of values. */
  value: number;
  values: readonly (string | number)[];
  unit?: string;
  onChange(value: number): void;
}

const Stepper = ({ name, value, values, unit = '', onChange }: StepperProps) => {
  const id = useId();
  return (
    <div className={styles.setting}>
      <span id={id}>{name}</span>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot take its name from another element. */}
      <div role="group" aria-labelledby={id} className={styles.stepper}>
        <button type="button" aria-label="Less" disabled={value === 0} onClick={() => onChange(value - 1)}>
          <MinusIcon size={18} weight="bold" aria-hidden />
        </button>
        <output>{`${values[value]}${unit}`}</output>
        <button
          type="button"
          aria-label="More"
          disabled={value === values.length - 1}
          onClick={() => onChange(value + 1)}
        >
          <PlusIcon size={18} weight="bold" aria-hidden />
        </button>
      </div>
    </div>
  );
};

interface SettingsPanelProps {
  settings: ReaderSettings;
  isBeside: boolean;
  onChange(change: Partial<ReaderSettings>): void;
  onClose(): void;
}

export const SettingsPanel = ({ settings, isBeside, onChange, onClose }: SettingsPanelProps) => {
  const group = useId();
  const [colours] = useState(bookColours);
  const [isChoosing, setChoosing] = useState(false);
  const Caret = isChoosing ? CaretDownIcon : CaretRightIcon;
  return (
    <Panel title="Text" isTitleHidden isBeside={isBeside} onClose={onClose}>
      <fieldset className={styles.themes}>
        <legend className="visually-hidden">Colours</legend>
        {THEMES.map((theme) => (
          <label
            key={theme}
            className={styles.theme}
            data-reader-theme={theme}
            style={theme === 'epigraph' ? colours : undefined}
          >
            <input
              type="radio"
              name={`${group}-theme`}
              className="visually-hidden"
              checked={settings.theme === theme}
              onChange={() => onChange({ theme })}
            />
            Aa
            <span>{THEME_NAMES[theme]}</span>
          </label>
        ))}
      </fieldset>
      <Stepper
        name="Text size"
        value={settings.size}
        values={SIZES}
        unit="%"
        onChange={(size) => onChange({ size })}
      />
      <Stepper
        name="Line spacing"
        value={settings.spacing}
        values={SPACINGS}
        onChange={(spacing) => onChange({ spacing })}
      />
      <Stepper
        name="Margins"
        value={settings.margins}
        values={MARGINS}
        onChange={(margins) => onChange({ margins })}
      />
      <div className={styles.setting}>
        <span>Font</span>
        <button
          type="button"
          className={styles.fontRow}
          aria-expanded={isChoosing}
          onClick={() => setChoosing(!isChoosing)}
          style={{ fontFamily: FONTS[settings.font].family }}
        >
          {FONTS[settings.font].name}
          <Caret size={16} weight="bold" aria-hidden />
        </button>
      </div>
      {isChoosing && (
        <fieldset className={styles.fonts}>
          <legend className="visually-hidden">Font</legend>
          {(Object.keys(FONTS) as Font[]).map((font) => (
            <label key={font} style={{ fontFamily: FONTS[font].family }}>
              <input
                type="radio"
                name={`${group}-font`}
                className="visually-hidden"
                checked={settings.font === font}
                onChange={() => onChange({ font })}
              />
              {FONTS[font].name}
              {settings.font === font && <CheckIcon size={20} weight="bold" aria-hidden />}
            </label>
          ))}
        </fieldset>
      )}
      <div className={styles.setting}>
        <span>Move by</span>
        <fieldset className={styles.choice}>
          <legend className="visually-hidden">Move by</legend>
          {(['pages', 'scroll'] as const).map((move) => (
            <label key={move}>
              <input
                type="radio"
                name={`${group}-move`}
                className="visually-hidden"
                checked={settings.move === move}
                onChange={() => onChange({ move })}
              />
              {move === 'pages' ? 'Pages' : 'Scrolling'}
            </label>
          ))}
        </fieldset>
      </div>
    </Panel>
  );
};
