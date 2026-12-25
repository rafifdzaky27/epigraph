import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useState } from 'react';
import { useRefusedTexts } from '../../data';
import type { RefusedText } from '../../data/types';
import { paths } from '../../routes';
import { Button, DiscardButton, Section, StatusMessage } from '../../ui';
import styles from './notes.module.css';

const NAMES: Record<RefusedText['kind'], string> = {
  note: 'Note',
  mystery: 'Mystery',
  theory: 'Theory',
  answer: 'Answer to a mystery',
  clue: 'Clue',
  name: 'Name of a card',
  aliases: 'Other names of a card',
  summary: 'Summary of a card',
};

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

const Refused = ({ entry, onDiscard }: { entry: RefusedText; onDiscard(): void }) => {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(entry.text).then(
      () => setCopied(true),
      // The text stays on the screen and can be selected by hand.
      () => setCopied(false),
    );
  return (
    <li className={styles.kept}>
      <p className="t-small">
        {NAMES[entry.kind]}, {DAY.format(new Date(entry.writtenAt))}
      </p>
      <p className="t-reading">{entry.text}</p>
      <div className={styles.keptActions}>
        {navigator.clipboard && (
          <Button variant="small" icon={CopyIcon} onClick={() => void copy()}>
            Copy
          </Button>
        )}
        <DiscardButton typed onDiscard={onDiscard}>
          Discard
        </DiscardButton>
      </div>
      <p className="t-small" role="status">
        {copied && 'Copied.'}
      </p>
    </li>
  );
};

/** What the server did not take. It is nowhere else, so it stays here until the reader discards it. */
export const RefusedTexts = () => {
  const { texts, forget } = useRefusedTexts();
  if (texts.length === 0) return null;
  return (
    <Section title="Not saved" gap={12} space={22}>
      <p className={styles.help}>
        This could not be saved, most likely because what it belongs to was deleted on another device. Copy it
        if you want to keep it. It is on this device only.
      </p>
      <ul className={styles.refused}>
        {texts.map((entry) => (
          <Refused key={entry.id} entry={entry} onDiscard={() => void forget(entry.id)} />
        ))}
      </ul>
    </Section>
  );
};

/** One line for screens that are opened often. It leads to the texts. */
export const RefusedNotice = () => {
  const { texts } = useRefusedTexts();
  if (texts.length === 0) return null;
  return (
    <StatusMessage icon={WarningCircleIcon} primary={{ label: 'Open settings', to: paths.settings() }}>
      {texts.length === 1
        ? 'Something you wrote could not be saved. You can still copy it.'
        : `${texts.length} texts you wrote could not be saved. You can still copy them.`}
    </StatusMessage>
  );
};
