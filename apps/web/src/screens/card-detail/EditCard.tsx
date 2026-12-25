import type { Card } from '@epigraph/shared';
import { useState } from 'react';
import { useConnection, useOps } from '../../data';
import { TextField, TextLink } from '../../ui';
import styles from './CardDetail.module.css';
import type { Changes, Draft, Problems } from './edit';

interface EditCardProps {
  card: Card;
  draft: Draft;
  problems: Problems;
  onChange(change: Changes): void;
}

export const EditCard = ({ card, draft, problems, onChange }: EditCardProps) => {
  const { dispatch } = useOps();
  const offline = useConnection().state !== 'online';
  const [restored, setRestored] = useState(false);
  const cardId = card.id;
  return (
    <div className={styles.form}>
      <h1 className="t-screen">Edit card</h1>
      {offline && (
        <p className="t-small" role="status">
          You are offline. Changes are saved on this device and sent later.
        </p>
      )}
      <TextField
        label="Name"
        focusFirst
        maxLength={200}
        value={draft.name}
        onChange={(name) => onChange({ name })}
        problem={problems.name ?? null}
      />
      {card.edited.name && (
        <TextLink
          onClick={() => {
            dispatch({ type: 'card.edit_name', payload: { cardId, name: null } });
            onChange({ name: card.name });
            setRestored(true);
          }}
        >
          Use the name from the book
        </TextLink>
      )}
      <TextField
        label="Other names, one per line"
        multiline
        value={draft.aliases}
        onChange={(aliases) => onChange({ aliases })}
        problem={problems.aliases ?? null}
      />
      {card.edited.aliases && (
        <TextLink
          onClick={() => {
            dispatch({ type: 'card.edit_aliases', payload: { cardId, aliases: null } });
            onChange({ aliases: card.aliases.join('\n') });
            setRestored(true);
          }}
        >
          Use the other names from the book
        </TextLink>
      )}
      <TextField
        label="Summary"
        multiline
        maxLength={4000}
        value={draft.summary}
        onChange={(summary) => onChange({ summary })}
        problem={problems.summary ?? null}
      />
      {card.edited.summary && (
        <TextLink
          onClick={() => {
            dispatch({ type: 'card.edit_summary', payload: { cardId, summary: null } });
            onChange({ summary: card.summary });
            setRestored(true);
          }}
        >
          Use the summary from the book
        </TextLink>
      )}
      {restored && (
        <p className="t-small" role="status">
          The text from the book returns after the next sync.
        </p>
      )}
    </div>
  );
};
