import type { AiMode, BookDraft } from '@epigraph/shared';
import { ChoiceRow, shareText } from '../../ui';
import styles from './AddBook.module.css';

const MODES: Record<AiMode, { name: string; gives: string }> = {
  low: {
    name: 'Low',
    gives:
      'Recaps without the scene by scene version, and fewer pictures. Cards get fan art when there is some, and nothing is drawn for them.',
  },
  medium: {
    name: 'Medium',
    gives: 'Full recaps with pictures. Cards that come up often are drawn when there is no fan art.',
  },
  high: {
    name: 'High',
    gives:
      'Full recaps, the longest search for fan art, and a picture for almost every card, drawn when there is none.',
  },
};

/** The last step. What is chosen here holds for the whole book. */
export const ModeStep = ({
  draft: { estimates, services },
  value,
  onChange,
}: {
  draft: BookDraft;
  value: AiMode;
  onChange(value: AiMode): void;
}) => (
  <div className={styles.step}>
    <fieldset>
      <legend className="t-reading">How much AI should this book use?</legend>
      {estimates.map(({ mode, text, pictures }) => (
        <ChoiceRow
          key={mode}
          group="ai-mode"
          name={MODES[mode].name}
          detail={`${MODES[mode].gives} Takes ${
            services.text === services.pictures
              ? shareText(services.text, text + pictures)
              : `${shareText(services.text, text)} and ${shareText(services.pictures, pictures)}`
          }.`}
          checked={value === mode}
          onSelect={() => onChange(mode)}
        />
      ))}
    </fieldset>
    <p className="t-small">
      These are estimates for the whole book. Your choice stays the same until its last chapter. Spoiler
      checks are equally strict in all three.
    </p>
  </div>
);
