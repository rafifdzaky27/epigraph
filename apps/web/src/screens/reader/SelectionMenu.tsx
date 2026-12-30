import type { Icon } from '@phosphor-icons/react';
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle';
import { NotePencilIcon } from '@phosphor-icons/react/dist/csr/NotePencil';
import { QuestionIcon } from '@phosphor-icons/react/dist/csr/Question';
import { type RefObject, useEffect, useState } from 'react';
import styles from './reader.module.css';
import { hasSelection } from './view';

export interface Picked {
  text: string;
  chapterId: string;
}

interface Shown extends Picked {
  top: number;
  bottom: number;
}

/** The longest sentence that a clue can hold. */
const MAX_QUOTE = 400;
const HEIGHT = 74;
const GAP = 12;

const read = (root: HTMLElement): Shown | null => {
  if (!hasSelection()) return null;
  const range = document.getSelection()?.getRangeAt(0);
  const start = range?.startContainer.parentElement?.closest<HTMLElement>('[data-flow]');
  if (!range || !start || !root.contains(start)) return null;
  const words = range.toString().replace(/\s+/g, ' ').trim();
  const box = range.getBoundingClientRect?.();
  if (!words || !box) return null;
  const text = words.length > MAX_QUOTE ? `${words.slice(0, MAX_QUOTE - 1).replace(/\s+\S*$/u, '')}…` : words;
  return { text, chapterId: start.dataset.flow ?? '', top: box.top, bottom: box.bottom };
};

interface SelectionMenuProps {
  root: RefObject<HTMLElement | null>;
  canAsk: boolean;
  onAsk(picked: Picked): void;
  onNote(picked: Picked): void;
  onMystery(picked: Picked): void;
}

/** What can be done with the words that are selected. It waits until the finger is done. */
export const SelectionMenu = ({ root, canAsk, onAsk, onNote, onMystery }: SelectionMenuProps) => {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      if (!hasSelection()) return setShown(null);
      timer = setTimeout(() => setShown(root.current && read(root.current)), 260);
    };
    document.addEventListener('selectionchange', look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', look);
    };
  }, [root]);
  if (!shown) return null;

  // The menu of the system stands above the words on a touch screen.
  const isTouch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const below = shown.bottom + GAP + (isTouch ? 14 : 0);
  const above = shown.top - GAP - HEIGHT;
  const fitsBelow = below + HEIGHT < window.innerHeight - 20;
  const top = (isTouch || above < 60) && fitsBelow ? below : Math.max(60, above);
  const actions: { label: string; icon: Icon; act(picked: Picked): void }[] = [
    ...(canAsk ? [{ label: 'Ask', icon: ChatCircleIcon, act: onAsk }] : []),
    { label: 'Save as note', icon: NotePencilIcon, act: onNote },
    { label: 'Save as mystery', icon: QuestionIcon, act: onMystery },
  ];
  return (
    <div role="toolbar" aria-label="Selected words" className={styles.selection} style={{ top }}>
      {actions.map(({ label, icon: Glyph, act }) => (
        <button
          key={label}
          type="button"
          // A tap would take the selection away before the click arrives.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            document.getSelection()?.removeAllRanges();
            setShown(null);
            act({ text: shown.text, chapterId: shown.chapterId });
          }}
        >
          <Glyph size={22} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
};
