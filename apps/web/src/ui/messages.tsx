import { type AiStatus, type BackupStatus, loginEndsSoon } from '@epigraph/shared';
import type { Icon } from '@phosphor-icons/react';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { HardDrivesIcon } from '@phosphor-icons/react/dist/csr/HardDrives';
import { InfoIcon } from '@phosphor-icons/react/dist/csr/Info';
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { WifiSlashIcon } from '@phosphor-icons/react/dist/csr/WifiSlash';
import type { ReactNode } from 'react';
import { type Connection, useConnection, useStatus } from '../data';
import { paths } from '../routes';
import { Button, Tap, type Target } from './buttons';
import { cx, formatDay, formatMoment } from './helpers';
import styles from './messages.module.css';

export type MessageAction = { label: string; icon?: Icon } & Target;

export interface StatusMessageProps {
  icon?: Icon;
  children: ReactNode;
  /** Filled. In a spoiler question it is always the safe answer. */
  primary?: MessageAction | undefined;
  secondary?: MessageAction | undefined;
  /** Leave the line above out when something else already ends with one. */
  joined?: boolean;
}

/** One look for every status. The icon and the words carry the meaning, there is no error colour. */
export const StatusMessage = ({
  icon: Glyph = InfoIcon,
  children,
  primary,
  secondary,
  joined,
}: StatusMessageProps) => (
  <div role="status" className={cx(styles.status, joined && styles.joined)}>
    <Glyph size={24} aria-hidden />
    <div className={styles.statusBody}>
      <div>{children}</div>
      {(primary || secondary) && (
        <div className={styles.actions}>
          {primary && (
            <Button variant="small" {...primary}>
              {primary.label}
            </Button>
          )}
          {secondary && (
            <Button variant="outline" {...secondary}>
              {secondary.label}
            </Button>
          )}
        </div>
      )}
    </div>
  </div>
);

export interface QuietLineProps {
  icon?: Icon;
  children: ReactNode;
  action?: ({ label: string } & Target) | undefined;
}

export const QuietLine = ({ icon: Glyph, children, action }: QuietLineProps) => (
  <div className={cx('t-small', styles.quiet)}>
    {Glyph && <Glyph size={19} aria-hidden />}
    <span className={styles.quietText}>{children}</span>
    {action && (
      <Tap target={action} className={styles.quietAction}>
        {action.label}
      </Tap>
    )}
  </div>
);

/** Stands where text is still being made. */
export const SkeletonLines = () => (
  <div className={styles.skeleton} aria-hidden>
    <span />
    <span />
    <span />
    <span />
  </div>
);

export interface EmptyStateProps {
  title: string;
  detail?: ReactNode;
  /** A button or a link. */
  action?: ReactNode;
}

export const EmptyState = ({ title, detail, action }: EmptyStateProps) => (
  <div className={styles.empty}>
    <p className={cx('t-reading', styles.emptyTitle)}>{title}</p>
    {detail && <p className="t-body">{detail}</p>}
    {action}
  </div>
);

/** Why nothing new arrives. Only the first one can be the network of the reader. */
const REASONS = {
  offline: 'No connection to Epigraph',
  down: 'The Epigraph server is not answering',
  fault: 'Epigraph has a fault, your connection is fine',
} as const;

export interface StatusBannerProps {
  connection: Pick<Connection, 'state' | 'storage' | 'retry' | 'signIn'>;
  /** Leave it out where the state of Claude does not matter. */
  ai?: Pick<AiStatus, 'name' | 'state' | 'resetsAt'> | undefined;
  settingsTo?: string;
}

/**
 * Says why new content does not arrive. Only the most important reason is shown: without a session or a
 * connection nothing else can be known.
 */
export const StatusBanner = ({ connection, ai, settingsTo = paths.settings() }: StatusBannerProps) => {
  // First, because without storage the promises of the other messages are wrong.
  if (connection.storage === 'memory') {
    const signIn = connection.state === 'login';
    return (
      <StatusMessage
        icon={WarningCircleIcon}
        primary={
          signIn
            ? { label: 'Sign in', onClick: connection.signIn }
            : { label: 'Load again', onClick: () => window.location.reload() }
        }
      >
        {connection.state === 'online'
          ? 'This browser cannot save anything right now. Changes may be lost when you close the page.'
          : `${connection.state === 'login' ? 'Your session has ended' : REASONS[connection.state]}, and this browser cannot save anything right now. What you write now is lost when you close the page.`}
      </StatusMessage>
    );
  }
  if (connection.state === 'login') {
    return (
      <StatusMessage icon={UserCircleIcon} primary={{ label: 'Sign in', onClick: connection.signIn }}>
        Your session has ended. Everything already saved stays readable.
      </StatusMessage>
    );
  }
  if (connection.state !== 'online') {
    return (
      // One line, because it stands above every screen and the app goes on without a connection.
      <div role="status">
        <QuietLine
          icon={connection.state === 'offline' ? WifiSlashIcon : WarningCircleIcon}
          action={{ label: 'Try again', onClick: connection.retry }}
        >
          {REASONS[connection.state]}. Saved pages still work.
        </QuietLine>
      </div>
    );
  }
  const name = ai?.name ?? 'Claude';
  switch (ai?.state) {
    case 'usage_limit':
      return (
        <StatusMessage icon={ClockIcon}>
          {ai.resetsAt
            ? `${name} limit reached. New work continues at ${formatMoment(ai.resetsAt)}.`
            : `${name} limit reached. New work continues after the reset.`}
        </StatusMessage>
      );
    case 'login_required':
      return (
        <StatusMessage icon={UserCircleIcon} primary={{ label: 'Open settings', to: settingsTo }}>
          {name} needs you to log in again.
        </StatusMessage>
      );
    case 'access_denied':
      return (
        <StatusMessage icon={WarningCircleIcon} primary={{ label: 'Open settings', to: settingsTo }}>
          This {name} account cannot be used here.
        </StatusMessage>
      );
    case 'unavailable':
      return (
        <StatusMessage icon={WarningCircleIcon}>
          {name} is not available right now. New work continues on its own.
        </StatusMessage>
      );
    default:
      return null;
  }
};

/** The banner with the current state. `Page` shows it, so a screen rarely needs it directly. */
export const ConnectionBanner = ({ withAi = false }: { withAi?: boolean }) => {
  const connection = useConnection();
  const status = useStatus();
  return <StatusBanner connection={connection} ai={withAi ? status?.ai : undefined} />;
};

/** What is wrong with the backups, or null. */
export const backupProblem = ({ state, lastAt }: BackupStatus): string | null => {
  if (state === 'ok') return null;
  if (state === 'untested') {
    return 'The weekly test of the backup did not work, so it may not be possible to restore it.';
  }
  return lastAt
    ? `The nightly backup has not worked since ${formatDay(lastAt)}. Anything newer is lost if the server breaks.`
    : 'No backup has worked yet. Everything is lost if the server breaks.';
};

export const loginProblem = (name: string, endsAt: string): string =>
  `The ${name} login ends by ${formatDay(endsAt)}, maybe a few days earlier. Log in again before then, or new recaps and Ask stop.`;

/** What the owner of the server should repair soon. For the screens that a reader starts from, not for all. */
export const ServerWarnings = () => {
  const { state } = useConnection();
  const status = useStatus();
  // Without a connection the copy on this device may be old, and nothing can be repaired from here.
  if (!status || state !== 'online') return null;
  const endsAt = loginEndsSoon(status.ai);
  const problem = status.backup && backupProblem(status.backup);
  const toSettings = { label: 'Open settings', to: paths.settings() };
  return (
    <>
      {endsAt && (
        <StatusMessage icon={UserCircleIcon} secondary={toSettings}>
          {loginProblem(status.ai.name ?? 'Claude', endsAt)}
        </StatusMessage>
      )}
      {problem && (
        <StatusMessage icon={HardDrivesIcon} secondary={toSettings} joined={endsAt !== null}>
          {problem}
        </StatusMessage>
      )}
    </>
  );
};
