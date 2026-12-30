import { type FormEvent, useState } from 'react';
import { Button, quoted, TextField } from '../../ui';
import { Panel } from './Panel';
import styles from './panel.module.css';

interface MysteryPanelProps {
  quote: string;
  isBeside: boolean;
  onSave(question: string): void;
  onClose(): void;
}

export const MysteryPanel = ({ quote, isBeside, onSave, onClose }: MysteryPanelProps) => {
  const [question, setQuestion] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (question.trim()) onSave(question.trim());
  };
  return (
    <Panel title="New mystery" isBeside={isBeside} onClose={onClose}>
      <form className={styles.stack} onSubmit={submit}>
        <blockquote className={styles.quote}>{quoted(quote)}</blockquote>
        <TextField
          label="What do you want to find out?"
          value={question}
          onChange={setQuestion}
          maxLength={1000}
          multiline
          focusFirst
        />
        <Button variant="main" type="submit" disabled={!question.trim()}>
          Save mystery
        </Button>
      </form>
    </Panel>
  );
};
