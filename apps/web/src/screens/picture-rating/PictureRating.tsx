import type { CardKind, Id, Image, PictureComplaint, PictureFault, PictureTarget } from '@epigraph/shared';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise';
import { ThumbsDownIcon } from '@phosphor-icons/react/dist/csr/ThumbsDown';
import { ThumbsUpIcon } from '@phosphor-icons/react/dist/csr/ThumbsUp';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useId, useState } from 'react';
import { useConnection, useOps, usePicturePicker, useSession } from '../../data';
import { paths } from '../../routes';
import { Button, QuietLine, Sheet, StatusMessage, TextField, TextLink } from '../../ui';
import { problemText } from '../image-picker/problem';
import styles from './picture-rating.module.css';

type RatedTarget = Exclude<PictureTarget, { type: 'book' }>;

/** A place or a thing has no face, and only a recap shows one certain moment. */
const faultsFor = (target: RatedTarget, kind: CardKind | undefined): [PictureFault, string][] => {
  const isThing = kind === 'place' || kind === 'object' || kind === 'term';
  return [
    ['person', isThing ? 'Shape or colours' : 'Face or body'],
    ['clothes', 'Clothes or things'],
    ['place', 'Place'],
    ...(target.type === 'recap_block' ? [['moment', 'Wrong moment'] as [PictureFault, string]] : []),
    ['style', 'Style'],
  ];
};

interface Props {
  image: Image;
  target: RatedTarget;
  bookId: Id;
  /** Of the card that shows the picture. */
  kind?: CardKind | undefined;
}

export interface DislikeSheetProps extends Props {
  onClose(): void;
}

/** Asks what is wrong with a picture. The answer goes to the AI when the reader wants a new one. */
export const DislikeSheet = ({ image, target, bookId, kind, onClose }: DislikeSheetProps) => {
  const { dispatch } = useOps();
  const picker = usePicturePicker(target);
  const offline = useConnection().state !== 'online';
  const canGenerate = useSession()?.features.generatePictures !== false;
  const heading = useId();
  const given = image.rating?.liked === false ? image.rating : null;
  const [faults, setFaults] = useState<PictureFault[]>(given?.faults ?? []);
  const [note, setNote] = useState(given?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const complaint: PictureComplaint = { faults, note: note.trim() || null };
  const save = () =>
    dispatch({ type: 'picture.rate', payload: { imageId: image.id, target, liked: false, ...complaint } });
  const regenerate = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await picker.generate({ instead: { imageId: image.id, ...complaint } });
      onClose();
    } catch (error) {
      setProblem(problemText(error));
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title="What is wrong?">
      <div className={styles.form}>
        <fieldset className={styles.faults} aria-labelledby={heading}>
          <legend id={heading} className="t-small">
            Choose what does not fit
          </legend>
          {faultsFor(target, kind).map(([fault, label]) => (
            <label key={fault}>
              <input
                type="checkbox"
                checked={faults.includes(fault)}
                onChange={({ target: { checked } }) =>
                  setFaults(checked ? [...faults, fault] : faults.filter((item) => item !== fault))
                }
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <TextField
          label="How should it be?"
          placeholder="For example: older, with a grey beard"
          multiline
          maxLength={500}
          value={note}
          onChange={setNote}
        />
        {problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>}
        <div className={styles.actions}>
          {canGenerate && (
            <>
              <Button
                variant="main"
                icon={ArrowsClockwiseIcon}
                disabled={busy || offline}
                onClick={() => void regenerate()}
              >
                Regenerate
              </Button>
              <p className="t-small">
                {offline
                  ? 'A new picture needs a connection.'
                  : 'This one stays until you choose the new one.'}
              </p>
            </>
          )}
          <Button
            variant="outline"
            fullWidth
            onClick={() => {
              save();
              onClose();
            }}
          >
            Only save my answer
          </Button>
          <TextLink to={pickerPath(bookId, target)}>Choose another picture</TextLink>
        </div>
      </div>
    </Sheet>
  );
};

const pickerPath = (bookId: Id, target: RatedTarget): string =>
  paths.imagePicker(
    bookId,
    target.type === 'card' ? { cardId: target.cardId } : { recapId: target.recapId, blockId: target.blockId },
  );

/** Like and dislike. A liked picture is never replaced by the app itself. */
export const PictureRating = ({ image, target, bookId, kind }: Props) => {
  const { dispatch } = useOps();
  const [asking, setAsking] = useState(false);
  const liked = image.rating?.liked;
  const rate = (next: true | null) =>
    dispatch({
      type: 'picture.rate',
      payload: { imageId: image.id, target, liked: next, faults: [], note: null },
    });
  return (
    <div className={styles.rating}>
      <button
        type="button"
        aria-pressed={liked === true}
        aria-label="Like this picture"
        onClick={() => rate(liked === true ? null : true)}
      >
        <ThumbsUpIcon size={22} weight={liked === true ? 'fill' : 'regular'} aria-hidden />
      </button>
      <button
        type="button"
        aria-pressed={liked === false}
        aria-label="Dislike this picture"
        onClick={() => (liked === false && !image.rating?.redraw ? rate(null) : setAsking(true))}
      >
        <ThumbsDownIcon size={22} weight={liked === false ? 'fill' : 'regular'} aria-hidden />
      </button>
      {asking && (
        <DislikeSheet
          image={image}
          target={target}
          bookId={bookId}
          kind={kind}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  );
};

/** Says how far the picture is that was asked for in place of a disliked one. Nothing when none was. */
export const RedrawLine = ({ image, target, bookId }: Omit<Props, 'kind'>) => {
  const redraw = image.rating?.redraw;
  if (!redraw) return null;
  if (redraw === 'drawing') {
    return <QuietLine icon={ArrowsClockwiseIcon}>A new picture is on the way.</QuietLine>;
  }
  const to = pickerPath(bookId, target);
  return redraw === 'ready' ? (
    <QuietLine icon={ArrowsClockwiseIcon} action={{ label: 'Look at it', to }}>
      A new picture is ready.
    </QuietLine>
  ) : (
    <QuietLine icon={WarningCircleIcon} action={{ label: 'Try again', to }}>
      The new picture did not work.
    </QuietLine>
  );
};
