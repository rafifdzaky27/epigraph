import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useState } from 'react';
import { useCreateKosyncKey } from '../../data';
import { Button, IconButton, Sheet, StatusMessage } from '../../ui';
import { problemText } from './problem';
import styles from './settings.module.css';

type Key = Awaited<ReturnType<ReturnType<typeof useCreateKosyncKey>>>;

const FIELDS = [
  ['serverUrl', 'Server address'],
  ['username', 'Username'],
  ['password', 'Password'],
] as const;

/** Makes a key and shows it. The password lives only as long as this dialog is open. */
export const KosyncKeyDialog = ({ replaces, onClose }: { replaces: boolean; onClose(): void }) => {
  const createKey = useCreateKosyncKey();
  const [key, setKey] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setKey(await createKey());
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open title="Connect Readest" onClose={onClose}>
      <div className={styles.dialog}>
        {key ? (
          <>
            <p className="t-body">
              In Readest, open the KOReader sync settings and enter these. The password is shown only now.
            </p>
            <dl>
              {FIELDS.map(([field, label]) => (
                <div key={field} className={styles.keyRow}>
                  <div>
                    <dt className="t-small">{label}</dt>
                    <dd>{key[field]}</dd>
                  </div>
                  {navigator.clipboard && (
                    <IconButton
                      icon={CopyIcon}
                      label={`Copy ${label.toLowerCase()}`}
                      onClick={() => void navigator.clipboard.writeText(key[field])}
                    />
                  )}
                </div>
              ))}
            </dl>
            <p className="t-small">
              If Cloudflare Access protects this server, Readest also needs the two lines of your service
              token under Custom Headers: CF-Access-Client-Id and CF-Access-Client-Secret. Without them it
              says that the registration failed.
            </p>
            <Button variant="main" onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <>
            <p className="t-body">
              {replaces
                ? 'A new key replaces the old one. Readest stops syncing until you enter the new one.'
                : 'Make a key, then enter it in Readest. Epigraph can then suggest where you are.'}
            </p>
            {problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>}
            <Button variant="main" disabled={busy} onClick={() => void create()}>
              {busy ? 'Making a key' : 'Make a key'}
            </Button>
          </>
        )}
      </div>
    </Sheet>
  );
};
