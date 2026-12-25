import type { Icon } from '@phosphor-icons/react';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { type CSSProperties, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button, IconButton } from './buttons';
import { cx } from './helpers';
import styles from './sheet.module.css';

export interface ModalProps {
  /** Escape, a tap beside it, and the back gesture of the system. */
  onClose(): void;
  labelledBy?: string;
  label?: string;
  className?: string | undefined;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * A native modal dialog: the browser keeps the focus inside and gives it back afterwards. Render it only
 * while it is open. The element with `data-focus-first` gets the focus.
 */
export const Modal = ({ onClose, labelledBy, label, className, style, children }: ModalProps) => {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-focus-first]')?.focus();
    return () => dialog.close();
  }, []);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape already closes a modal dialog.
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      aria-label={label}
      className={cx(styles.modal, className)}
      style={style}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      // The browser may close it without asking. The event also comes late, after React opened it again.
      onClose={(event) => {
        if (event.target === event.currentTarget && !event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
};

export interface SheetProps {
  open: boolean;
  onClose(): void;
  title: string;
  /** `tall` fills the window up to 104 px below its top. */
  size?: 'content' | 'tall';
  children: ReactNode;
}

/** From the bottom on phones, centred on larger windows. */
export const Sheet = ({ open, onClose, title, size = 'content', children }: SheetProps) => {
  const id = useId();
  if (!open) return null;
  return (
    <Modal onClose={onClose} labelledBy={id} className={cx(styles.sheet, size === 'tall' && styles.tall)}>
      <div className={styles.panel}>
        <header className={styles.head}>
          <h2 id={id} className="t-heading">
            {title}
          </h2>
          <IconButton icon={XIcon} size={22} label="Close" onClick={onClose} />
        </header>
        <div className={styles.body}>{children}</div>
      </div>
    </Modal>
  );
};

export interface ConfirmSheetProps {
  open: boolean;
  title: string;
  text: string;
  /** Filled, focused first, and the answer to Escape and to a tap beside the sheet. */
  safeLabel?: string;
  revealLabel: string;
  onSafe(): void;
  onReveal(): void;
}

/** For spoilers and for everything that takes content away. */
export const ConfirmSheet = ({
  open,
  title,
  text,
  safeLabel = 'Keep hidden',
  revealLabel,
  onSafe,
  onReveal,
}: ConfirmSheetProps) => {
  const id = useId();
  if (!open) return null;
  return (
    <Modal onClose={onSafe} labelledBy={id} className={styles.sheet}>
      <div className={cx(styles.panel, styles.confirm)}>
        <h2 id={id} className="t-heading">
          {title}
        </h2>
        <p className="t-body">{text}</p>
        <SafeAnswers safeLabel={safeLabel} revealLabel={revealLabel} onSafe={onSafe} onReveal={onReveal} />
      </div>
    </Modal>
  );
};

type SafeAnswersProps = Required<
  Pick<ConfirmSheetProps, 'safeLabel' | 'revealLabel' | 'onSafe' | 'onReveal'>
>;

/** The two answers to a spoiler question. The first button in the markup is the safe one. */
export const SafeAnswers = ({ safeLabel, revealLabel, onSafe, onReveal }: SafeAnswersProps) => (
  <div className={styles.answers}>
    <Button variant="small" onClick={onSafe}>
      {safeLabel}
    </Button>
    <Button variant="outline" onClick={onReveal}>
      {revealLabel}
    </Button>
  </div>
);

export interface DiscardButtonProps {
  /** True while there is text that would be lost. Then it asks first. */
  typed: boolean;
  fullWidth?: boolean;
  children?: string;
  onDiscard(): void;
}

/** The way out of an editor without saving. */
export const DiscardButton = ({
  typed,
  fullWidth = false,
  children = 'Cancel',
  onDiscard,
}: DiscardButtonProps) => {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button variant="outline" fullWidth={fullWidth} onClick={() => (typed ? setAsking(true) : onDiscard())}>
        {children}
      </Button>
      <ConfirmSheet
        open={asking}
        title="Discard what you wrote?"
        text="It has not been saved."
        safeLabel="Keep"
        revealLabel="Discard"
        onSafe={() => setAsking(false)}
        onReveal={() => {
          setAsking(false);
          onDiscard();
        }}
      />
    </>
  );
};

export interface ActionSheetProps {
  open: boolean;
  onClose(): void;
  title: string;
  actions: readonly { icon: Icon; label: string; onSelect(): void }[];
}

/** Actions for one row. Choosing one closes the sheet. */
export const ActionSheet = ({ open, onClose, title, actions }: ActionSheetProps) => {
  const id = useId();
  if (!open) return null;
  return (
    <Modal onClose={onClose} labelledBy={id} className={styles.sheet}>
      <div className={cx(styles.panel, styles.actionPanel)}>
        <h2 id={id} className="t-name">
          {title}
        </h2>
        <ul>
          {actions.map(({ icon: Glyph, label, onSelect }) => (
            <li key={label}>
              <button
                type="button"
                className={styles.action}
                onClick={() => {
                  onClose();
                  onSelect();
                }}
              >
                <Glyph size={21} weight="bold" aria-hidden />
                <span>{label}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
};
