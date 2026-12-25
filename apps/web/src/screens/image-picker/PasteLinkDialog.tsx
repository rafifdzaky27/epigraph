import { type FormEvent, useState } from 'react';
import { Button, Sheet, TextField } from '../../ui';
import styles from './image-picker.module.css';
import { problemText } from './problem';

interface Props {
  /** Stores the picture and uses it. Throws when the link gives no picture. */
  onSave(url: string, artist: string | null): Promise<void>;
  onClose(): void;
}

const isWebAddress = (text: string): boolean => {
  const protocol = URL.canParse(text) ? new URL(text).protocol : '';
  return protocol === 'http:' || protocol === 'https:';
};

export const PasteLinkDialog = ({ onSave, onClose }: Props) => {
  const [url, setUrl] = useState('');
  const [artist, setArtist] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const address = url.trim();
    if (!isWebAddress(address)) {
      setProblem('Enter a full address that starts with http or https.');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await onSave(address, artist.trim() || null);
    } catch (error) {
      setProblem(problemText(error));
      setBusy(false);
    }
  };

  return (
    <Sheet open title="Paste image link" onClose={onClose}>
      <form className={styles.form} onSubmit={save} noValidate>
        <TextField
          label="Image link"
          type="url"
          value={url}
          onChange={setUrl}
          maxLength={2000}
          problem={problem}
          focusFirst
        />
        <TextField label="Artist (optional)" value={artist} onChange={setArtist} maxLength={200} />
        <Button type="submit" variant="main" disabled={busy}>
          {busy ? 'Saving' : 'Save'}
        </Button>
      </form>
    </Sheet>
  );
};
