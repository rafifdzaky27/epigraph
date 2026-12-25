import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { ChecksIcon } from '@phosphor-icons/react/dist/csr/Checks';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { Button, Sheet } from '../../ui';
import styles from './Chapters.module.css';

interface Props {
  title: string;
  /** How many chapters the title stands for. */
  count: number;
  /** Read chapters after it. */
  after: number;
  /** Unread chapters before it. */
  before: number;
  onGoBack(): void;
  onUntick(): void;
  onTickBefore(): void;
  onClose(): void;
}

/** For a chapter or a part that is ticked: go back to it, or take only its own tick away. */
export const ReadChapterSheet = ({
  title,
  count,
  after,
  before,
  onGoBack,
  onUntick,
  onTickBefore,
  onClose,
}: Props) => (
  <Sheet open title={title} onClose={onClose}>
    <div className={styles.choices}>
      <p className="t-body">
        Unticking hides everything from that chapter. It all comes back when you tick it again, and your notes
        are kept.
      </p>
      {after > 0 && (
        <Button variant="small" fullWidth icon={ArrowCounterClockwiseIcon} onClick={onGoBack}>
          {after === 1
            ? 'I am here, untick the chapter after'
            : `I am here, untick the ${after} chapters after`}
        </Button>
      )}
      <Button variant="outline" fullWidth icon={XIcon} onClick={onUntick}>
        {`Untick ${after > 0 ? 'only ' : ''}${count === 1 ? 'this chapter' : `these ${count} chapters`}`}
      </Button>
      {before > 0 && (
        <Button variant="outline" fullWidth icon={ChecksIcon} onClick={onTickBefore}>
          Tick everything up to here
        </Button>
      )}
    </div>
  </Sheet>
);
