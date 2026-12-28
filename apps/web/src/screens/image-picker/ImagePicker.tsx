import {
  ERRORS,
  type Id,
  type Image,
  type PictureCandidate,
  type PictureTarget,
  readChapters,
} from '@epigraph/shared';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { LinkIcon } from '@phosphor-icons/react/dist/csr/Link';
import { PaintBrushIcon } from '@phosphor-icons/react/dist/csr/PaintBrush';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import {
  useBook,
  useBookImages,
  useCard,
  useCards,
  useChapters,
  useConnection,
  useImage,
  useOps,
  usePicturePicker,
  useSession,
  useStatus,
} from '../../data';
import { paths } from '../../routes';
import {
  Button,
  ConfirmSheet,
  cx,
  EmptyState,
  Folded,
  formatMoment,
  ListItem,
  Page,
  QuietLine,
  ScreenTitle,
  StatusMessage,
  TopBar,
  useIsWide,
} from '../../ui';
import { DislikeSheet } from '../picture-rating/PictureRating';
import { FanArt } from './FanArt';
import { Options, Redrawn, References } from './Generated';
import styles from './image-picker.module.css';
import { PasteLinkDialog } from './PasteLinkDialog';
import { problemText } from './problem';
import { painterProblem, picturesLeft } from './quota';
import { StoredPictures } from './StoredPictures';

export const ImagePicker = () => {
  const bookId = useParams().bookId ?? '';
  const [query] = useSearchParams();
  const cardId = query.get('cardId');
  const recapId = query.get('recapId');
  const blockId = query.get('blockId');
  const target: PictureTarget = cardId
    ? { type: 'card', cardId }
    : recapId && blockId
      ? { type: 'recap_block', recapId, blockId }
      : { type: 'book', bookId };
  const chapters = useChapters(bookId);
  const { pending } = useOps();
  const ticks =
    chapters &&
    readChapters(chapters)
      .map((chapter) => chapter.id)
      .join(' ');
  /** The ticks that the server knew when the pictures were asked for. */
  const [known = ticks, setKnown] = useState(ticks);
  useEffect(() => {
    if (pending === 0) setKnown(ticks);
  }, [pending, ticks]);
  if (ticks === undefined) return null;
  // Found pictures depend on the ticks, so other ticks start again. So does a new target.
  return (
    <Picker
      key={JSON.stringify([target, known])}
      bookId={bookId}
      target={target}
      isOutdated={known !== ticks}
    />
  );
};

interface PickerProps {
  bookId: Id;
  target: PictureTarget;
  /** The reader changed the ticks and the server has not heard of it. What was found may give things away. */
  isOutdated: boolean;
}

const Picker = ({ bookId, target, isOutdated }: PickerProps) => {
  const navigate = useNavigate();
  const wide = useIsWide();
  const book = useBook(bookId);
  const cardView = useCard(target.type === 'card' ? target.cardId : '');
  const cards = useCards(bookId);
  const images = useBookImages(bookId) ?? [];
  const status = useStatus();
  const session = useSession();
  const offline = useConnection().state !== 'online';
  const { dispatch } = useOps();
  const picker = usePicturePicker(target);
  const search = isOutdated ? undefined : picker.search;
  const generation = isOutdated ? undefined : picker.generation;

  const [view, setView] = useState<'pictures' | 'generate' | null>(null);
  const [chosenId, setChosenId] = useState<Id | null>(null);
  const [asking, setAsking] = useState<PictureCandidate | null>(null);
  const [pasting, setPasting] = useState(false);
  const [isComplaining, setComplaining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [searchProblem, setSearchProblem] = useState<string | null>(null);

  const card = target.type === 'card' ? cardView?.card : undefined;
  const isMissing = target.type === 'card' ? cardView === null : book === null;
  const name =
    target.type === 'card'
      ? (card?.name ?? '')
      : target.type === 'book'
        ? (book?.title ?? '')
        : 'Picture in a recap';
  const backTo = target.type === 'card' ? paths.cardDetail(bookId, target.cardId) : paths.bookHome(bookId);
  const leave = () => {
    // A recap block does not say which chapter it is in, so the way back is the way in.
    if (target.type === 'recap_block' && window.history.length > 1) void navigate(-1);
    else void navigate(backTo, { replace: true });
  };

  const startSearch = async (fresh: boolean) => {
    setSearchProblem(null);
    try {
      await picker.startSearch({ fresh });
    } catch (error) {
      setSearchProblem(problemText(error));
    }
  };
  const searched = useRef(false);
  useEffect(() => {
    if (search !== null || offline || isMissing || searched.current) return;
    searched.current = true;
    void startSearch(false);
  });

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await action();
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setBusy(false);
    }
  };

  const running = generation?.state === 'queued' || generation?.state === 'running';
  const options = generation?.state === 'done' ? generation.candidates : [];
  /** The disliked picture that a new one was asked for. The reader may have kept it since then. */
  const disliked = useImage(generation?.insteadOf ?? null);
  const isRedraw = Boolean(generation?.insteadOf);
  const isKept = isRedraw && !disliked?.rating?.redraw;
  const unchosen = options.length > 0 && options.every((option) => option.imageId === null) && !isKept;
  const waiting = (running || unchosen) && !isKept;
  const shown = view ?? (waiting ? 'generate' : 'pictures');
  const quota = status?.pictures;
  const left = quota && picturesLeft(quota);
  const usedUp = left?.left === 0;
  const canGenerate = session?.features.generatePictures !== false;
  // One new picture in place of an old one needs no choice between several.
  const first = isRedraw ? options.find((option) => !option.blurOnly) : undefined;
  const chosen = options.find((option) => option.id === chosenId) ?? first;

  const generate = (anotherAngle: boolean) => {
    setView('generate');
    setChosenId(null);
    if (!usedUp) void run(() => picker.generate({ anotherAngle }));
  };
  const openGenerate = () => {
    // Four pictures that still wait for a choice are shown before new ones are made.
    if (waiting) setView('generate');
    else generate(false);
  };
  const use = (candidate: PictureCandidate) =>
    run(async () => {
      await picker.choose(candidate.id, 'hero');
      leave();
    });
  /** Takes the dislike back, so that nothing waits for an answer any more. */
  const keepDisliked = () => {
    if (!disliked) return;
    dispatch({
      type: 'picture.rate',
      payload: { imageId: disliked.id, target, liked: null, faults: [], note: null },
    });
    leave();
  };
  const chooseStored = (image: Image) => {
    if (target.type === 'card') {
      dispatch({ type: 'card.set_hero', payload: { cardId: target.cardId, imageId: image.id } });
    } else if (target.type === 'book') {
      const imageId = image.id === book?.cover?.imageId ? null : image.id;
      dispatch({ type: 'book.set_hero', payload: { bookId, imageId } });
    } else {
      const { recapId, blockId } = target;
      dispatch({ type: 'recap.set_picture', payload: { recapId, blockId, imageId: image.id } });
    }
    leave();
  };

  const coverId = book?.cover?.imageId ?? null;
  const usable = images.filter((image) => !image.blurOnly);
  const fromBook = usable.filter(
    (image) => image.origin === 'book' && (target.type === 'book' || image.id !== coverId),
  );
  const linked = new Set(card?.images.map((image) => image.imageId));
  const saved = usable.filter(
    (image) =>
      image.origin !== 'book' && (target.type === 'card' ? linked.has(image.id) : target.type === 'book'),
  );
  const inUseId =
    target.type === 'card'
      ? (card?.heroImageId ?? null)
      : target.type === 'book'
        ? (book?.hero?.imageId ?? coverId)
        : null;

  const pasteButton = (
    <Button variant="outline" icon={LinkIcon} fullWidth disabled={offline} onClick={() => setPasting(true)}>
      Paste image link
    </Button>
  );
  const limitMessage = left && (
    <StatusMessage icon={ClockIcon}>
      {quota?.painter
        ? painterProblem(quota.painter)
        : left.refused
          ? `The free image service takes no more pictures right now. Epigraph asks again at ${left.refused}.`
          : `No generated pictures left. You get ${left.limit} more by ${left.resets}.`}{' '}
      Fan art and image links still work.
    </StatusMessage>
  );
  const quotaLine = canGenerate && left && !quota?.painter && !usedUp && (
    <p className="t-small">
      {left.left} of {left.limit} generated pictures left.
      {left.resets && ` All are back at ${left.resets}.`}
    </p>
  );
  const backToPictures = (
    <Button variant="outline" fullWidth onClick={() => setView('pictures')}>
      Back to pictures
    </Button>
  );

  const pictures = () => {
    const candidates = search?.state === 'done' ? search.candidates : [];
    const allHidden = candidates.length > 0 && candidates.every((candidate) => candidate.blurOnly);
    const nothing = search?.state === 'done' && candidates.length === 0;
    const own = allHidden || nothing;
    const generateButton = canGenerate ? (
      <Button
        variant={own ? 'main' : 'outline'}
        icon={PaintBrushIcon}
        fullWidth
        disabled={offline || busy || (usedUp && !waiting)}
        onClick={openGenerate}
      >
        Generate image
      </Button>
    ) : (
      <p className="t-small">This account cannot generate images.</p>
    );
    const makeOwn = (
      <div className={styles.actions}>
        {allHidden && (
          <>
            <h2 className="t-name">Make your own instead</h2>
            {canGenerate && (
              <p className="t-body">Epigraph can make a picture from what you have read so far.</p>
            )}
          </>
        )}
        {own ? generateButton : pasteButton}
        {own ? pasteButton : generateButton}
        {quotaLine}
        {canGenerate && usedUp && limitMessage}
      </div>
    );
    const fanArt = (
      <FanArt
        search={search}
        problem={searchProblem}
        offline={offline}
        name={name}
        onChoose={(candidate) => !busy && void use(candidate)}
        onReview={setAsking}
        onSearchAgain={() => void startSearch(true)}
      />
    );
    const storedProps = { coverId, inUseId, onChoose: chooseStored };
    // Whoever comes here wants another picture, so the ways to a new one stand before the stored ones.
    return (
      <>
        {fanArt}
        {makeOwn}
        <StoredPictures title="Saved pictures" images={saved} {...storedProps} />
        {target.type === 'book' ? (
          <StoredPictures title="From the book" images={fromBook} {...storedProps} />
        ) : (
          fromBook.length > 0 && (
            <Folded id={`${bookId}:book-pictures`} label={`${fromBook.length} from the book`}>
              <StoredPictures images={fromBook} {...storedProps} />
            </Folded>
          )
        )}
      </>
    );
  };

  const optionActions = (
    <div className={cx(styles.actions, styles.decide)}>
      <Button
        variant="main"
        icon={CheckIcon}
        disabled={!chosen || busy || offline}
        onClick={() => chosen && void use(chosen)}
      >
        Use this picture
      </Button>
      {isRedraw && disliked ? (
        <>
          <Button
            variant="outline"
            icon={ArrowsClockwiseIcon}
            fullWidth
            disabled={busy || offline || !canGenerate}
            onClick={() => setComplaining(true)}
          >
            Regenerate
          </Button>
          <Button variant="outline" fullWidth onClick={keepDisliked}>
            Keep the picture I have
          </Button>
        </>
      ) : (
        <Button
          variant="outline"
          icon={ArrowsClockwiseIcon}
          fullWidth
          disabled={busy || offline || usedUp || !canGenerate}
          onClick={() => generate(true)}
        >
          Try another angle
        </Button>
      )}
      {quotaLine}
    </div>
  );

  const generated = () => {
    if (generation && options.length > 0) {
      return (
        <>
          {isRedraw ? <Redrawn shown={chosen} instead={disliked} /> : <References request={generation} />}
          {usedUp && !isRedraw && limitMessage}
          {!(isRedraw && chosen && options.length === 1) && (
            <Options
              candidates={options}
              chosenId={chosen?.id ?? null}
              onChoose={(candidate) => setChosenId(candidate.id)}
              onReview={setAsking}
            />
          )}
          {optionActions}
          {backToPictures}
        </>
      );
    }
    if (generation && running) {
      return (
        <>
          {!isRedraw && <References request={generation} />}
          {generation.resumesAt ? (
            <StatusMessage icon={ClockIcon}>
              Waiting until {formatMoment(generation.resumesAt)}. Then{' '}
              {isRedraw ? 'the picture is' : 'the pictures are'} made. You can leave this page.
            </StatusMessage>
          ) : (
            <StatusMessage icon={HourglassMediumIcon}>
              {isRedraw ? 'Drawing a new picture.' : 'Making four pictures.'} You can leave this page.
            </StatusMessage>
          )}
          <div className={styles.options} aria-hidden>
            <span />
            {!isRedraw && (
              <>
                <span />
                <span />
                <span />
              </>
            )}
          </div>
          {backToPictures}
        </>
      );
    }
    return (
      <>
        {usedUp ? (
          limitMessage
        ) : busy ? (
          <StatusMessage icon={HourglassMediumIcon}>Asking for four pictures.</StatusMessage>
        ) : (
          generation?.state === 'failed' && (
            <StatusMessage
              icon={WarningCircleIcon}
              primary={
                offline
                  ? undefined
                  : {
                      label: 'Try again',
                      onClick: () => (isRedraw ? setComplaining(true) : generate(false)),
                    }
              }
            >
              {ERRORS[generation.error ?? 'internal'].message}
            </StatusMessage>
          )
        )}
        <div className={styles.actions}>
          {usedUp && pasteButton}
          {backToPictures}
        </div>
      </>
    );
  };

  const title =
    shown === 'pictures'
      ? 'Change picture'
      : isRedraw
        ? 'New picture'
        : options.length > 0
          ? 'Choose a picture'
          : 'Generate image';
  const ready = target.type === 'card' ? cardView !== undefined : book !== undefined;

  return (
    <Page
      title={title}
      back={{ label: target.type === 'recap_block' ? 'Recap' : name, onClick: leave }}
      column={target.type === 'card' ? 'left' : 'reading'}
      list={
        target.type === 'card'
          ? cards?.map((item) => (
              <ListItem
                key={item.id}
                title={item.name}
                current={item.id === target.cardId}
                to={paths.cardDetail(bookId, item.id)}
              />
            ))
          : undefined
      }
      listLabel="Cards"
    >
      {isMissing ? (
        <EmptyState
          title="This is not here"
          detail="It may belong to a chapter that is not ticked."
          action={
            <Button variant="outline" onClick={() => void navigate(paths.bookHome(bookId))}>
              Book home
            </Button>
          }
        />
      ) : (
        ready && (
          <div className={styles.picker}>
            {/* The list beside it leads to other cards only, so the way back stands here. */}
            {wide && target.type === 'card' && <TopBar back={{ label: name, onClick: leave }} />}
            <ScreenTitle detail={name}>{title}</ScreenTitle>
            {problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>}
            {offline && <QuietLine>Pictures from the web need a connection.</QuietLine>}
            {shown === 'pictures' ? pictures() : generated()}
          </div>
        )
      )}
      <ConfirmSheet
        open={asking !== null}
        title="Show this picture?"
        text="It may contain spoilers."
        revealLabel="Show"
        onSafe={() => setAsking(null)}
        onReveal={() => {
          const id = asking?.id;
          setAsking(null);
          if (id) void run(() => picker.reveal(id));
        }}
      />
      {isComplaining && disliked && target.type !== 'book' && (
        <DislikeSheet
          image={disliked}
          target={target}
          bookId={bookId}
          kind={card?.kind}
          onClose={() => setComplaining(false)}
        />
      )}
      {pasting && (
        <PasteLinkDialog
          onClose={() => setPasting(false)}
          onSave={async (url, artist) => {
            await picker.pasteLink(url, artist);
            setPasting(false);
            leave();
          }}
        />
      )}
    </Page>
  );
};
