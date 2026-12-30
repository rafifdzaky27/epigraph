import { ApiError, type BookDraft, chapterLabel, furthestRead, type Id } from '@epigraph/shared';
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { BooksIcon } from '@phosphor-icons/react/dist/csr/Books';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { FilePlusIcon } from '@phosphor-icons/react/dist/csr/FilePlus';
import { FileXIcon } from '@phosphor-icons/react/dist/csr/FileX';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { LockSimpleIcon } from '@phosphor-icons/react/dist/csr/LockSimple';
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { WifiSlashIcon } from '@phosphor-icons/react/dist/csr/WifiSlash';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useBookImport, useConnection, useLibrary, useRevealTitle, useSession } from '../../data';
import { holdUpdates } from '../../pwa/busy';
import { paths } from '../../routes';
import {
  Button,
  Page,
  ReadingLine,
  ScreenTitle,
  SkeletonLines,
  StatusMessage,
  type StatusMessageProps,
  useLayout,
} from '../../ui';
import styles from './AddBook.module.css';
import { BookRow } from './BookRow';
import { ChapterCorrection, ChapterSummary } from './ChapterCheck';
import { changes, corrected, isEpub, seriesChoice } from './draft';
import { ModeStep } from './ModeStep';
import { Position } from './Position';
import { firstChoice, SeriesStep } from './SeriesStep';
import { useSeries } from './use-series';
import { WaitingBook } from './WaitingBook';
import { type Choices, useChoices, useWaitingBook } from './waiting';

const asApiError = (error: unknown): ApiError =>
  error instanceof ApiError ? error : new ApiError('internal');

/** Choosing and sending the file: step 1. */
const Upload = ({ onDraft }: { onDraft(draft: BookDraft): void }) => {
  const books = useBookImport();
  const library = useLibrary();
  const session = useSession();
  const connection = useConnection();
  const navigate = useNavigate();
  const wide = useLayout() !== 'phone';
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [looksRight, setLooksRight] = useState(true);

  useEffect(() => () => abort.current?.abort(), []);

  const send = async (chosen: File) => {
    const controller = new AbortController();
    abort.current = controller;
    setFile(chosen);
    setError(null);
    setShare(0);
    try {
      const draft = await books.upload(chosen, setShare, controller.signal);
      if (!controller.signal.aborted) onDraft(draft);
    } catch (problem) {
      if (controller.signal.aborted) return;
      const failure = asApiError(problem);
      if (failure.code === 'epub_invalid') setLooksRight(await isEpub(chosen).catch(() => true));
      setError(failure);
    }
    setShare(null);
  };

  const choose = () => input.current?.click();
  const picker = (
    <input
      ref={input}
      type="file"
      accept=".epub,application/epub+zip"
      hidden
      data-testid="epub"
      onChange={(event) => {
        const chosen = event.target.files?.[0];
        // The same file can be chosen again after an error.
        event.target.value = '';
        if (chosen) void send(chosen);
      }}
    />
  );

  if (session && !session.features.upload) {
    return <StatusMessage icon={LockSimpleIcon}>Books cannot be added here.</StatusMessage>;
  }

  if (share !== null) {
    const percent = Math.round(share * 100);
    return (
      <>
        <p className="t-reading" role="status">
          {percent < 100 ? 'Uploading your book.' : 'Reading your book.'}
        </p>
        <ReadingLine read={percent} total={100} label={`${percent}% uploaded`} />
        <p className="t-body">Keep this page open until it is done.</p>
        <Button
          variant="outline"
          fullWidth
          onClick={() => {
            abort.current?.abort();
            setShare(null);
          }}
        >
          Cancel
        </Button>
      </>
    );
  }

  if (error) {
    const another = { label: 'Choose another file', onClick: choose };
    const existing = library?.books.find((book) => book.id === error.details.bookId);
    let message: Omit<StatusMessageProps, 'children'> & { text: string };
    if (error.code === 'epub_drm') {
      message = {
        icon: LockSimpleIcon,
        text: 'This file is locked by DRM, so Epigraph cannot open it.',
        primary: another,
      };
    } else if (error.code === 'epub_invalid') {
      message = {
        icon: FileXIcon,
        text: looksRight ? 'This file is damaged and cannot be read.' : 'This is not an EPUB file.',
        primary: another,
      };
    } else if (error.code === 'book_exists') {
      const bookId = error.details.bookId;
      message = {
        icon: BooksIcon,
        text: 'This book is already in your library.',
        primary: {
          label: 'Open it',
          onClick: () => navigate(bookId ? paths.bookHome(bookId) : paths.library()),
        },
        secondary: another,
      };
    } else if (['offline', 'server_down', 'internal'].includes(error.code) && file) {
      message = {
        icon: error.code === 'offline' ? WifiSlashIcon : WarningCircleIcon,
        text:
          error.code === 'offline'
            ? 'No connection to the server, so the book was not sent.'
            : error.code === 'server_down'
              ? 'The server is not answering, so the book was not sent.'
              : 'The book could not be added.',
        primary: { label: 'Try again', onClick: () => void send(file) },
        secondary: another,
      };
    } else if (error.code === 'login_required') {
      message = {
        icon: UserCircleIcon,
        text: 'Your session has ended. Sign in, then add the book again.',
        primary: { label: 'Sign in', onClick: connection.signIn },
      };
    } else {
      message = { icon: WarningCircleIcon, text: error.message, primary: another };
    }
    const { text, ...rest } = message;
    return (
      <>
        {picker}
        {existing && <BookRow book={existing} />}
        <StatusMessage {...rest}>{text}</StatusMessage>
      </>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping is a shortcut. The button does the same.
    <div
      className={styles.step}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const dropped = event.dataTransfer.files[0];
        if (dropped) void send(dropped);
      }}
    >
      {picker}
      <WaitingBook />
      <p className="t-reading">Choose an EPUB file. Epigraph finds its chapters and pictures.</p>
      <div className={styles.buttons}>
        <Button variant="main" icon={FilePlusIcon} disabled={connection.state !== 'online'} onClick={choose}>
          Choose file
        </Button>
      </div>
      {wide && <p className="t-small">You can also drop the file here.</p>}
    </div>
  );
};

const NOTHING_CHOSEN: Choices = { step: 'check', corrections: {}, series: null, ticked: [] };

/** Where Back leads. Before the check of the chapters comes the choice of another file. */
const STEP_BEFORE: Record<Choices['step'], Choices['step'] | null> = {
  check: null,
  correct: 'check',
  series: 'check',
  position: 'series',
  mode: 'position',
};

const STEP_NUMBER: Record<Choices['step'], number> = {
  check: 2,
  correct: 2,
  series: 3,
  position: 4,
  mode: 5,
};

/** Steps 2 to 5, for one uploaded book that is not in the library yet. */
const Draft = ({ initial, onLeave }: { initial: BookDraft; onLeave(): void }) => {
  // Kept from the first render, so that effects do not run again for a new object with the same calls.
  const [books] = useState(useBookImport());
  const reveal = useRevealTitle();
  const navigate = useNavigate();
  /** Without ticks: only the titles the reader asked for. */
  const [base, setBase] = useState(initial);
  const [titled, setTitled] = useState(initial);
  const choices = useChoices(initial.id);
  const {
    step,
    corrections,
    series: choice,
    ticked: tickedIds,
    aiMode = 'medium',
  } = choices.value ?? NOTHING_CHOSEN;
  const ticked = useMemo(() => new Set(tickedIds), [tickedIds]);
  const choose = (next: Partial<Choices>) => choices.save({ ...(choices.value ?? NOTHING_CHOSEN), ...next });
  const { series, suggested, isLooking } = useSeries(books, initial.id, initial.suggestedSeries);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const request = useRef(0);
  const waiting = useWaitingBook();

  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each upload, not after it was saved.
  useEffect(() => waiting.save({ id: initial.id, title: initial.title }), [initial.id]);

  const chapters = corrected(base.chapters, corrections);
  const story = chapters.filter((chapter) => chapter.included);
  const read = story.filter((chapter) => ticked.has(chapter.id));

  const loadTitles = useCallback(
    async (ids: ReadonlySet<Id>) => {
      const turn = ++request.current;
      const ords = initial.chapters.filter((chapter) => ids.has(chapter.id)).map((chapter) => chapter.ord);
      try {
        const answer = await books.loadDraft(initial.id, ords);
        // A later tick may have been answered first.
        if (turn === request.current) setTitled(answer);
      } catch {
        // The rows keep saying the chapter number. The titles come with the book.
      }
    },
    [books, initial],
  );

  // The titles of what was ticked before the page was loaded again.
  const before = useRef(ticked);
  useEffect(() => {
    if (before.current.size > 0) void loadTitles(before.current);
  }, [loadTitles]);

  const tick = (next: Set<Id>) => {
    choose({ ticked: [...next] });
    void loadTitles(next);
  };

  const showTitle = async (id: Id) => {
    setProblem(null);
    try {
      await reveal(id);
      setBase(await books.loadDraft(initial.id));
      await loadTitles(ticked);
    } catch {
      setProblem('The title could not be loaded. Check your connection.');
    }
  };

  const confirm = async () => {
    const chosen = choice && seriesChoice(choice);
    if (!chosen || saving) return;
    setSaving(true);
    setProblem(null);
    const release = holdUpdates();
    try {
      await books.confirm(initial.id, {
        title: initial.title,
        author: initial.author,
        series: chosen,
        corrections: changes(initial.chapters, corrections),
        readChapterIds: read.map((chapter) => chapter.id),
        aiMode,
      });
      choices.clear();
      waiting.clear();
      navigate(paths.bookHome(initial.id), { replace: true });
    } catch (error) {
      const { code, message } = asApiError(error);
      const isUnreached = code === 'offline' || code === 'server_down';
      setProblem(isUnreached ? `${message} Your choices are still here.` : message);
      setSaving(false);
    } finally {
      release();
    }
  };

  const furthest = furthestRead(read.map((chapter) => ({ ...chapter, read: true })));
  const next = (
    <div className={styles.buttons}>
      <Button variant="main" icon={ArrowRightIcon} onClick={() => choose({ step: 'mode' })}>
        {furthest ? `Continue, read up to ${chapterLabel(furthest)}` : 'I have not started yet'}
      </Button>
    </div>
  );
  const save = saving ? (
    <StatusMessage icon={HourglassMediumIcon}>Adding your book.</StatusMessage>
  ) : (
    <div className={styles.buttons}>
      <Button variant="main" icon={CheckIcon} onClick={() => void confirm()}>
        Add this book
      </Button>
    </div>
  );
  const back = () => {
    const before = STEP_BEFORE[step];
    setProblem(null);
    if (before) choose({ step: before });
    else onLeave();
  };
  const notice = problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>;

  return (
    <AddBookPage
      // Each step starts at its top.
      key={step}
      step={STEP_NUMBER[step]}
      onBack={saving ? undefined : back}
      // The list goes on far below the last ticked chapter, so the answer stays in reach.
      dock={step === 'position' ? next : undefined}
    >
      {(step === 'check' || step === 'correct') && <BookRow book={initial} />}
      {step === 'check' && (
        <ChapterSummary
          chapters={chapters}
          onContinue={() => choose({ step: 'series' })}
          onCorrect={() => choose({ step: 'correct' })}
        />
      )}
      {step === 'correct' && (
        <ChapterCorrection
          chapters={chapters}
          onChange={(change) => choose({ corrections: change(corrections) })}
          onDone={() => choose({ step: 'check' })}
        />
      )}
      {step === 'series' &&
        (series ? (
          <SeriesStep
            bookId={initial.id}
            suggested={suggested}
            isLooking={isLooking}
            series={series}
            value={choice ?? firstChoice(suggested, series)}
            onChange={(next) => choose({ series: next })}
            onContinue={() =>
              choose({
                series: choice ?? firstChoice(suggested, series),
                step: 'position',
              })
            }
          />
        ) : (
          <SkeletonLines />
        ))}
      {step === 'position' && (
        <Position
          chapters={story}
          titled={corrected(titled.chapters, corrections)}
          ticked={ticked}
          onChange={tick}
          onShowTitle={(id) => void showTitle(id)}
        />
      )}
      {step === 'mode' && (
        <>
          <ModeStep
            draft={initial}
            story={story}
            read={read}
            value={aiMode}
            onChange={(mode) => choose({ aiMode: mode })}
          />
          {save}
        </>
      )}
      {notice}
    </AddBookPage>
  );
};

const AddBookPage = ({
  step,
  onBack,
  dock,
  children,
}: {
  step: number;
  onBack?: (() => void) | undefined;
  dock?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <Page
    title="Add book"
    close={{ label: 'Close', to: paths.library() }}
    {...(dock !== undefined && { dock })}
  >
    <div className={styles.head}>
      <ScreenTitle detail={`Step ${step} of 5`}>Add book</ScreenTitle>
      {onBack && (
        <Button variant="outline" icon={ArrowLeftIcon} onClick={onBack}>
          Back
        </Button>
      )}
    </div>
    <div className={styles.content}>{children}</div>
  </Page>
);

export const AddBook = () => {
  const [books] = useState(useBookImport());
  const [params, setParams] = useSearchParams();
  const draftId = params.get('draft');
  const [draft, setDraft] = useState<BookDraft | null>(null);
  const [failed, setFailed] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const choices = useChoices(draftId ?? '');
  const waiting = useWaitingBook();
  const loaded = draft && draft.id === draftId;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` loads the draft once more.
  useEffect(() => {
    if (!draftId || loaded) return;
    let current = true;
    setFailed(null);
    books.loadDraft(draftId).then(
      (answer) => current && setDraft(answer),
      (error) => current && setFailed(asApiError(error)),
    );
    return () => {
      current = false;
    };
  }, [books, draftId, loaded, attempt]);

  // The draft stays in the address, so that a reload returns to it.
  const open = (answer: BookDraft) => {
    setDraft(answer);
    setParams({ draft: answer.id }, { replace: true });
  };

  const gone = failed !== null && (failed.code === 'not_found' || failed.code === 'conflict');
  useEffect(() => {
    if (gone && choices.value) choices.clear();
    if (gone && waiting.value?.id === draftId) waiting.clear();
  }, [gone, choices, waiting, draftId]);
  if (draft && loaded) {
    return <Draft key={draft.id} initial={draft} onLeave={() => setParams({}, { replace: true })} />;
  }

  return (
    <AddBookPage step={draftId ? 2 : 1}>
      {!draftId ? (
        <Upload onDraft={open} />
      ) : !failed ? (
        <SkeletonLines />
      ) : gone ? (
        <StatusMessage primary={{ label: 'Choose a file', onClick: () => setParams({}, { replace: true }) }}>
          This upload is no longer waiting. The book may already be in your library.
        </StatusMessage>
      ) : (
        <StatusMessage
          icon={failed.code === 'offline' ? WifiSlashIcon : WarningCircleIcon}
          primary={{ label: 'Try again', onClick: () => setAttempt(attempt + 1) }}
        >
          Your upload could not be loaded.
        </StatusMessage>
      )}
    </AddBookPage>
  );
};
