import {
  type AiStatus,
  type BackupStatus,
  DRAWINGS_WAIT_FROM,
  ERRORS,
  endsSoon,
  holdsManyPictures,
  holdsRecaps,
  type Job,
  type JobKind,
  loginEndsSoon,
  MANY_PICTURES,
  type OwnUsage,
  PICTURES_SHOWN,
  type PicturesShown,
  type ServerStatus,
} from '@epigraph/shared';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { HardDrivesIcon } from '@phosphor-icons/react/dist/csr/HardDrives';
import { PlugsIcon } from '@phosphor-icons/react/dist/csr/Plugs';
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useEffect, useState } from 'react';
import { useConnection, useJobs, useOps, useSession, useSettings, useStatus } from '../../data';
import { setTextSize, type TextSize, textSize } from '../../theme/text-size';
import {
  Button,
  backupProblem,
  ChoiceRow,
  ConfirmSheet,
  formatDay,
  formatMoment,
  loginProblem,
  Page,
  ScreenTitle,
  Section,
  Setting,
  Sheet,
  StatusMessage,
  Switch,
} from '../../ui';
import { picturesLeft } from '../image-picker/quota';
import { RefusedTexts } from '../notes/RefusedTexts';
import { formatBytes, useDeviceStorage } from './device-storage';
import { KosyncKeyDialog } from './KosyncKeyDialog';
import { useNotifications } from './notifications';
import { problemText } from './problem';
import styles from './settings.module.css';

const JOB_NAMES: Record<JobKind, string> = {
  question: 'Question',
  picture_search: 'Picture search',
  picture_generate: 'Image generation',
  recap: 'Recap',
  recap_pictures: 'Recap pictures',
  book_images: 'Book pictures',
  book_spine: 'Book spine',
};

const WINDOW_NAMES = { session: 'Usage', week: 'Weekly usage', other: 'Other usage' } as const;

/** Until the first sync with a server that names its AI. */
const nameOf = (ai: AiStatus | undefined): string => ai?.name ?? 'Claude';

const LoginDialog = ({ name, onClose }: { name: string; onClose(): void }) => {
  const connection = useConnection();
  return (
    <Sheet open title={`Log in to ${name} again`} onClose={onClose}>
      <div className={styles.dialog}>
        <ol className={styles.steps}>
          <li>Open the server that runs Epigraph.</li>
          <li>Sign in there to the {name} account that Epigraph uses.</li>
          <li>Come back and check again.</li>
        </ol>
        <p className="t-small">Never enter a password or a token in Epigraph.</p>
        <Button
          variant="main"
          onClick={() => {
            connection.retry();
            onClose();
          }}
        >
          Check again
        </Button>
      </div>
    </Sheet>
  );
};

/** Why work waits for the sake of the owner, in front of the time when it goes on. */
const PARTS = 'Pictures come in parts, so that some is left for you. ';
const useHasManyPictures = (): boolean => {
  const jobs = useStatus()?.jobs ?? [];
  const isWaiting = (job: Job) => job.kind === 'recap_pictures' && ['queued', 'paused'].includes(job.state);
  return jobs.filter(isWaiting).length > MANY_PICTURES;
};

const Usage = ({ ai }: { ai: AiStatus }) => {
  const hasMany = useHasManyPictures();
  const reasonOf = (window: AiStatus['windows'][number]) => {
    if (holdsRecaps(window)) return 'Recaps wait, so that Ask still works. ';
    return hasMany && holdsManyPictures(window) ? PARTS : '';
  };
  const limit =
    ai.state === 'usage_limit'
      ? `Limit reached.${ai.resetsAt ? ` Resets at ${formatMoment(ai.resetsAt)}` : ''}`
      : null;
  if (ai.windows.length === 0) {
    return (
      <Setting
        name="Usage"
        detail={limit ?? `Shown after ${nameOf(ai)} has done some work`}
        trailing={limit ? undefined : 'Not known'}
      />
    );
  }
  return (
    <>
      {ai.windows.map((window, index) => (
        <Setting
          key={window.name}
          name={WINDOW_NAMES[window.name]}
          detail={
            (index === 0 && limit) ||
            (window.resetsAt
              ? `${reasonOf(window)}Resets at ${formatMoment(window.resetsAt)}`
              : window.used === 0
                ? 'Nothing used yet'
                : 'Reset time not known')
          }
          trailing={`${Math.round(window.used * 100)}%`}
        />
      ))}
      {ai.checkedAt && (
        <p className={`t-small ${styles.note}`}>
          Everything that uses this {nameOf(ai)} account counts. Read from {nameOf(ai)} at{' '}
          {formatMoment(ai.checkedAt)}, when the app last used it. {nameOf(ai)} tells its usage only then.
        </p>
      )}
    </>
  );
};

const ownText = (own: OwnUsage): string => {
  if (own.used < own.limit) {
    return `Estimate for this week. Pictures of minor cards and older recaps wait from ${Math.round(own.limit * 100)}%.`;
  }
  return endsSoon(own.resetsAt)
    ? 'Estimate for this week. The week ends soon, so waiting work runs now.'
    : `Pictures of minor cards and older recaps wait until ${formatMoment(own.resetsAt)}. New recaps and Ask go on.`;
};

const OwnPart = ({ own }: { own: OwnUsage }) => (
  <Setting name="Used by Epigraph" detail={ownText(own)} trailing={`About ${Math.round(own.used * 100)}%`} />
);

const TextAi = ({ ai, own }: { ai: AiStatus; own: OwnUsage | undefined }) => {
  const [loggingIn, setLoggingIn] = useState(false);
  const name = nameOf(ai);
  const endsAt = loginEndsSoon(ai);
  const logIn = { label: 'Log in again', onClick: () => setLoggingIn(true) };
  const dialog = loggingIn && <LoginDialog name={name} onClose={() => setLoggingIn(false)} />;
  if (ai.state === 'login_required') {
    return (
      <>
        <StatusMessage icon={UserCircleIcon} primary={logIn}>
          {name} needs a new login. Saved recaps and answers stay readable.
        </StatusMessage>
        {dialog}
      </>
    );
  }
  return (
    <>
      {endsAt && (
        <StatusMessage icon={UserCircleIcon} primary={logIn}>
          {loginProblem(name, endsAt)}
        </StatusMessage>
      )}
      {dialog}
      {ai.state === 'access_denied' && (
        <StatusMessage icon={WarningCircleIcon}>This {name} account cannot be used here.</StatusMessage>
      )}
      {ai.state === 'unavailable' && (
        <StatusMessage icon={WarningCircleIcon}>
          {name} is not available right now. New work continues on its own.
        </StatusMessage>
      )}
      <Usage ai={ai} />
      {own && ai.windows.length > 0 && <OwnPart own={own} />}
      {ai.state === 'ok' && (
        <Setting
          name={`${name} login`}
          detail={ai.loginExpiresAt ? `Ends by ${formatDay(ai.loginExpiresAt)} at the latest` : undefined}
          trailing="Active"
        />
      )}
    </>
  );
};

/** The subscription that draws. It has limits of its own, which other work with it uses too. */
const PainterLimits = ({
  painter,
  checkedBy,
}: {
  painter: NonNullable<ServerStatus['pictures']['painter']>;
  checkedBy: string | undefined;
}) => {
  const { name, state, windows, checkedAt, resetsAt, drawsUntil = DRAWINGS_WAIT_FROM } = painter;
  const hasMany = useHasManyPictures();
  const reasonOf = (window: (typeof windows)[number]) => {
    if (holdsRecaps(window, drawsUntil)) return 'Drawings wait, so that some is left for you. ';
    return hasMany && holdsManyPictures(window, drawsUntil) ? PARTS : '';
  };
  if (state === 'login_required') {
    return (
      <StatusMessage icon={UserCircleIcon}>
        {name} needs a login on the server before it can draw. Until then, only pictures by artists appear.
      </StatusMessage>
    );
  }
  if (state === 'unavailable') {
    return (
      <StatusMessage icon={WarningCircleIcon}>
        {name} is not available right now. Drawings continue on their own.
      </StatusMessage>
    );
  }
  return (
    <>
      {windows.length === 0 && (
        <Setting
          name="Usage"
          detail={
            resetsAt ? `Limit reached. Resets at ${formatMoment(resetsAt)}` : 'Shown after the next check'
          }
          trailing={resetsAt ? undefined : 'Not known'}
        />
      )}
      {windows.map((window) => (
        <Setting
          key={window.name}
          name={WINDOW_NAMES[window.name]}
          detail={
            window.resetsAt ? `${reasonOf(window)}Resets at ${formatMoment(window.resetsAt)}` : undefined
          }
          trailing={`${Math.round(window.used * 100)}%`}
        />
      ))}
      <p className={`t-small ${styles.note}`}>
        Draws what no artist has painted{checkedBy === name && ', and checks its own drawings'}. Everything
        that uses this {name} account counts.
        {checkedAt && ` Read from ${name} at ${formatMoment(checkedAt)}.`}
      </p>
    </>
  );
};

const Queue = ({ ai }: { ai: AiStatus | undefined }) => {
  const queue = useJobs();
  const [problem, setProblem] = useState<string | null>(null);
  const jobs = queue?.jobs ?? [];
  const waiting = jobs.filter((job) => job.state !== 'failed' && job.state !== 'done').length;
  const failed = jobs.filter((job) => job.state === 'failed');
  // Ten chapters that failed for one reason are one line and one button.
  const groups = new Map<string, Job[]>();
  for (const job of failed) {
    const reason = `${job.kind} ${job.error}`;
    groups.set(reason, [...(groups.get(reason) ?? []), job]);
  }
  const retry = async (group: readonly Job[]) => {
    setProblem(null);
    try {
      for (const job of group) await queue?.retry(job.id);
    } catch (error) {
      setProblem(problemText(error));
    }
  };
  return (
    <>
      <Setting
        name="Waiting jobs"
        detail={
          ai?.state === 'login_required'
            ? 'They start again after you log in'
            : 'Recaps and questions in the queue'
        }
        trailing={waiting}
      />
      {problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>}
      {[...groups].map(([reason, group]) => (
        <Setting
          key={reason}
          name={`${JOB_NAMES[(group[0] as Job).kind]} failed${group.length > 1 ? ` (${group.length} times)` : ''}`}
          detail={ERRORS[group[0]?.error ?? 'internal'].message}
          trailing={
            <Button variant="outline" onClick={() => void retry(group)}>
              Try again
            </Button>
          }
        />
      ))}
    </>
  );
};

const Readest = ({ kosync }: { kosync: ServerStatus['kosync'] }) => {
  const offline = useConnection().state !== 'online';
  const [dialog, setDialog] = useState<'new' | 'replace' | null>(null);
  const unmatched = kosync.unmatchedDocuments;
  return (
    <>
      {kosync.configured ? (
        <>
          <Setting
            name="Connection"
            detail={
              kosync.lastSeenAt
                ? `Last heard from ${kosync.lastDevice ?? 'Readest'} at ${formatMoment(kosync.lastSeenAt)}`
                : 'Waiting for the first position from Readest'
            }
            trailing={kosync.lastSeenAt ? 'Connected' : 'Key made'}
          />
          {unmatched > 0 && (
            <p className="t-small">
              {unmatched === 1
                ? '1 book that Readest sent is not in your library.'
                : `${unmatched} books that Readest sent are not in your library.`}
            </p>
          )}
          <div className={styles.action}>
            <Button
              variant="outline"
              icon={PlugsIcon}
              disabled={offline}
              onClick={() => setDialog('replace')}
            >
              Make a new key
            </Button>
          </div>
        </>
      ) : (
        <StatusMessage
          icon={PlugsIcon}
          primary={offline ? undefined : { label: 'Connect', onClick: () => setDialog('new') }}
        >
          Readest is not connected. Readest is a free reading app. Once connected, it ticks chapters here
          while you read there. Until then you tick them yourself.
        </StatusMessage>
      )}
      {/* Stays mounted when the status changes, or the new password would be gone before it was copied. */}
      {dialog && <KosyncKeyDialog replaces={dialog === 'replace'} onClose={() => setDialog(null)} />}
    </>
  );
};

const Backup = ({ backup }: { backup: BackupStatus }) => {
  const problem = backupProblem(backup);
  if (problem) {
    return (
      <>
        <StatusMessage icon={HardDrivesIcon}>{problem}</StatusMessage>
        <p className={`t-small ${styles.note}`}>
          The logs of the server say why. The guide of Epigraph names the commands under “When something is
          wrong”.
        </p>
      </>
    );
  }
  return (
    <Setting
      name="Nightly backup"
      detail={backup.lastAt ? `Last one at ${formatMoment(backup.lastAt)}` : 'The first one runs tonight'}
      trailing={backup.lastAt ? 'Works' : undefined}
    />
  );
};

const PICTURE_CHOICES: Record<PicturesShown, { name: string; detail: string }> = {
  all: { name: 'All pictures', detail: 'Fan art, the book, and drawings by AI where no fan art was found' },
  no_ai: { name: 'Without AI drawings', detail: 'Only fan art and pictures of the book' },
  none: { name: 'No pictures', detail: 'Only text, for those who see it in their own mind. Covers stay' },
};

const PictureChoice = () => {
  const settings = useSettings();
  const { dispatch } = useOps();
  if (!settings) return null;
  return (
    <fieldset className={styles.choices}>
      <legend className="t-name">Pictures to show</legend>
      {PICTURES_SHOWN.map((pictures) => (
        <ChoiceRow
          key={pictures}
          group="pictures"
          {...PICTURE_CHOICES[pictures]}
          checked={(settings.pictures ?? 'all') === pictures}
          onSelect={() => dispatch({ type: 'settings.update', payload: { pictures } })}
        />
      ))}
      <p className="t-small">Hidden pictures are not deleted.</p>
    </fieldset>
  );
};

const Images = ({ pictures }: { pictures: ServerStatus['pictures'] | undefined }) => {
  const quota = pictures && !pictures.painter && picturesLeft(pictures);
  const used = quota && `${quota.used} of ${quota.limit} used in 24 hours.`;
  return (
    <>
      <PictureChoice />
      {quota && (
        <Setting
          name="Generated pictures"
          detail={
            quota.refused
              ? `${used} The free image service takes no more right now. Next try at ${quota.refused}`
              : `${used}${quota.resets ? ` All are back at ${quota.resets}` : ''}`
          }
          trailing={`${quota.left} left`}
        />
      )}
      <Setting
        name="Picture safety"
        detail="A picture that may give something away stays blurred until you choose to show it"
      />
    </>
  );
};

const Spoilers = () => {
  const settings = useSettings();
  const { dispatch } = useOps();
  const [asking, setAsking] = useState(false);
  const set = (showUnreadTitles: boolean) =>
    dispatch({ type: 'settings.update', payload: { showUnreadTitles } });
  return (
    <>
      <Setting
        name="Show unread chapter titles"
        detail="Titles can give things away"
        trailing={
          settings && (
            <Switch
              label="Show unread chapter titles"
              checked={settings.showUnreadTitles}
              onChange={(on) => (on ? setAsking(true) : set(false))}
            />
          )
        }
      />
      <ConfirmSheet
        open={asking}
        title="Show unread titles?"
        text="You have not read these chapters yet, so their titles may contain spoilers."
        revealLabel="Show"
        onSafe={() => setAsking(false)}
        onReveal={() => {
          setAsking(false);
          set(true);
        }}
      />
    </>
  );
};

const TEXT_SIZES: Record<TextSize, { name: string; detail: string }> = {
  normal: { name: 'Normal', detail: 'As designed' },
  large: { name: 'Large', detail: 'A little larger' },
  largest: { name: 'Largest', detail: 'For reading without glasses' },
};

const TextSizeChoice = () => {
  const [size, setSize] = useState(textSize);
  return (
    <fieldset className={styles.choices}>
      <legend className="t-name">Text size</legend>
      {(Object.keys(TEXT_SIZES) as TextSize[]).map((value) => (
        <ChoiceRow
          key={value}
          group="text-size"
          {...TEXT_SIZES[value]}
          checked={size === value}
          onSelect={() => {
            setTextSize(value);
            setSize(value);
          }}
        />
      ))}
    </fieldset>
  );
};

const Notifications = ({ names }: { names: string }) => {
  const { state, isBusy, problem, turn } = useNotifications();
  const details = {
    off: `One message when ${names} is nearly used up, with the time it resets`,
    on: `You hear it once when ${names} is nearly used up`,
    install: 'Add Epigraph to the Home Screen and open it from there to get notifications',
    denied: 'This device blocks them. Allow notifications for Epigraph in its own settings',
    unsupported: 'This browser has none',
  };
  return (
    <>
      <Setting
        name="Notifications"
        detail={state ? details[state] : undefined}
        trailing={
          (state === 'on' || state === 'off') && (
            <Switch
              label="Notifications"
              checked={state === 'on'}
              disabled={isBusy}
              onChange={(on) => void turn(on)}
            />
          )
        }
      />
      {problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>}
    </>
  );
};

const ThisDevice = ({ names }: { names: string }) => {
  const session = useSession();
  const connection = useConnection();
  const { pending } = useOps();
  const storage = useDeviceStorage();
  const signedOut = connection.state === 'login';
  return (
    <>
      <TextSizeChoice />
      <Notifications names={names} />
      <Setting
        name="Account"
        detail={
          session && (session.authMode === 'dev' ? 'Local development, no login needed' : session.user.email)
        }
        trailing={signedOut ? 'Signed out' : 'Signed in'}
      />
      <Setting
        name="Saved data"
        detail={
          connection.storage === 'memory'
            ? 'This browser cannot save anything right now'
            : storage.kept === false
              ? 'The browser may clear it when space runs low'
              : 'Saved books stay readable without internet'
        }
        trailing={connection.storage === 'device' && storage.used !== null && formatBytes(storage.used)}
      />
      <Setting
        name="Sync"
        detail={
          connection.lastSyncAt ? `Last synced at ${formatMoment(connection.lastSyncAt)}` : 'Not synced yet'
        }
        trailing={pending > 0 ? `${pending} to send` : undefined}
      />
      <Setting
        name="Version"
        detail={
          session?.aiLogic
            ? `New books get AI logic ${session.aiLogic}. Build ${session.version.slice(0, 7)}`
            : undefined
        }
        trailing={session?.release.startsWith('0.') ? `${session.release} beta` : session?.release}
      />
    </>
  );
};

export const Settings = () => {
  const status = useStatus();
  const { retry } = useConnection();
  // The limits also change while nobody uses Epigraph.
  useEffect(() => retry(), [retry]);
  const names = new Set([nameOf(status?.ai)]);
  if (status?.pictures.painter) names.add(status.pictures.painter.name);
  return (
    <Page title="Settings">
      <ScreenTitle>Settings</ScreenTitle>
      <RefusedTexts />
      <Section title={nameOf(status?.ai)} gap={2} space={22}>
        {status ? (
          <TextAi ai={status.ai} own={status.own} />
        ) : (
          <StatusMessage icon={ClockIcon}>The AI and Readest appear here after the first sync.</StatusMessage>
        )}
        <Queue ai={status?.ai} />
      </Section>
      {status?.pictures.painter && (
        <Section title={status.pictures.painter.name} gap={2} space={32}>
          <PainterLimits painter={status.pictures.painter} checkedBy={status.pictures.checkedBy} />
        </Section>
      )}
      {status && (
        <Section title="Readest" gap={2} space={32}>
          <Readest kosync={status.kosync} />
        </Section>
      )}
      {status?.backup && (
        <Section title="Backup" gap={2} space={32}>
          <Backup backup={status.backup} />
        </Section>
      )}
      <Section title="Images" gap={2} space={32}>
        <Images pictures={status?.pictures} />
      </Section>
      <Section title="Spoilers" gap={2} space={32}>
        <Spoilers />
      </Section>
      <Section title="This device" gap={2} space={32}>
        <ThisDevice names={[...names].join(' or ')} />
      </Section>
    </Page>
  );
};
