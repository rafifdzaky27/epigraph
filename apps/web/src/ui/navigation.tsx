import type { Id } from '@epigraph/shared';
import type { Icon } from '@phosphor-icons/react';
import { BooksIcon } from '@phosphor-icons/react/dist/csr/Books';
import { CardsIcon } from '@phosphor-icons/react/dist/csr/Cards';
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle';
import { GearSixIcon } from '@phosphor-icons/react/dist/csr/GearSix';
import { HouseIcon } from '@phosphor-icons/react/dist/csr/House';
import { ListIcon } from '@phosphor-icons/react/dist/csr/List';
import { ListChecksIcon } from '@phosphor-icons/react/dist/csr/ListChecks';
import { NotePencilIcon } from '@phosphor-icons/react/dist/csr/NotePencil';
import { QuestionIcon } from '@phosphor-icons/react/dist/csr/Question';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { type CSSProperties, type MouseEvent, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useBook, useLibrary, useNotes, useStatus } from '../data';
import { paths } from '../routes';
import { Tap, type Target } from './buttons';
import { cx } from './helpers';
import { useLens } from './lens';
import { Logo } from './logo';
import styles from './navigation.module.css';
import type { Tab } from './route-frame';
import { Modal } from './sheet';
import { lastPlace } from './way-back';

const TABS: { tab: Tab; label: string; icon: Icon; to: (bookId: Id) => string }[] = [
  { tab: 'home', label: 'Home', icon: HouseIcon, to: paths.bookHome },
  { tab: 'chapters', label: 'Chapters', icon: ListChecksIcon, to: paths.chapters },
  { tab: 'ask', label: 'Ask', icon: ChatCircleIcon, to: paths.ask },
  { tab: 'cards', label: 'Cards', icon: CardsIcon, to: paths.cards },
  { tab: 'mysteries', label: 'Mysteries', icon: QuestionIcon, to: paths.mysteries },
];

export interface NavProps {
  /** Null when the screen is none of the five. */
  active: Tab | null;
  bookId: Id;
}

const opensHere = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** A bar of glass with a lens on the open tab. The lens can be dragged to another one. */
const NavBar = ({
  active,
  bookId,
  size,
  axis,
  className,
}: NavProps & { size: number; axis: 'x' | 'y'; className: string | undefined }) => {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  /** Goes on where the tab was left. The open tab leads to its first screen. */
  const open = (chosen: number) => {
    const entry = TABS[chosen];
    if (!entry) return;
    const start = { address: entry.to(bookId), state: { byTab: true } };
    const { address, state } = (entry.tab !== active && lastPlace(bookId, entry.tab)) || start;
    if (address !== `${pathname}${search}`) navigate(address, { state });
  };
  const index = TABS.findIndex(({ tab }) => tab === active);
  const { bar, lens, handlers, goTo } = useLens({
    count: TABS.length,
    active: index < 0 ? null : index,
    axis,
    onOpen: open,
  });
  return (
    <div
      ref={bar}
      className={cx(styles.bar, className)}
      style={{ '--tabs': TABS.length } as CSSProperties}
      {...handlers}
    >
      {/* Beside the lens, not around it: a glass element inside another one sees only its parent. */}
      <span className={cx(styles.material, styles.body)} aria-hidden />
      <span ref={lens} className={styles.lens} aria-hidden>
        <span className={styles.gleam} />
      </span>
      {TABS.map(({ tab, label, icon: Glyph, to }, at) => (
        <Link
          key={tab}
          to={to(bookId)}
          className={styles.tab}
          aria-current={tab === active ? 'page' : undefined}
          draggable={false}
          data-tab
          onClick={(event) => {
            if (!opensHere(event)) return;
            event.preventDefault();
            goTo(at);
            open(at);
          }}
        >
          <span className={styles.face}>
            <Glyph size={size} weight="bold" aria-hidden />
            <span>{label}</span>
          </span>
          <span className={cx(styles.face, styles.lit)} aria-hidden>
            <Glyph size={size} weight="fill" />
            <span>{label}</span>
          </span>
        </Link>
      ))}
    </div>
  );
};

/** Phone. Fixed to the bottom of the window, and away while the keyboard is open. */
export const BottomNav = (props: NavProps) => (
  <nav className={styles.bottom} aria-label="Book" data-bottom-nav>
    <NavBar {...props} size={23} axis="x" className={styles.bottomBar} />
  </nav>
);

/** Tablet and laptop. Fixed to the left side. */
export const SideNav = (props: NavProps) => (
  <nav className={styles.side} aria-label="Book">
    <NavBar {...props} size={24} axis="y" className={styles.sideBar} />
  </nav>
);

export interface MenuItem {
  icon: Icon;
  label: string;
  detail: string;
  to: string;
}

/** The Menu button. The open panel takes its place. */
export const MenuButton = ({ items }: { items: readonly MenuItem[] }) => {
  const button = useRef<HTMLButtonElement>(null);
  const [corner, setCorner] = useState<{ top: number; right: number } | null>(null);
  const open = () => {
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    setCorner({ top: Math.max(8, box.top), right: document.documentElement.clientWidth - box.right });
  };
  const close = () => setCorner(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={cx(styles.material, styles.menuButton)}
        aria-haspopup="dialog"
        aria-expanded={corner !== null}
        onClick={open}
      >
        Menu
        <ListIcon size={20} weight="bold" aria-hidden />
      </button>
      {corner && (
        <Modal onClose={close} label="Menu" className={cx(styles.material, styles.panel)} style={corner}>
          <button type="button" className={styles.panelHead} onClick={close}>
            Close
            <XIcon size={20} weight="bold" aria-hidden />
          </button>
          <ul>
            {items.map(({ icon: Glyph, label, detail, to }) => (
              <li key={label}>
                <Link to={to} className={styles.panelRow} onClick={close}>
                  <Glyph size={24} aria-hidden />
                  <span>
                    <span className={styles.panelName}>{label}</span>
                    <span className={styles.panelDetail}>{detail}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </>
  );
};

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The Menu button with Library, Notes and Settings. */
export const AppMenu = ({ bookId }: { bookId: Id | null }) => {
  const library = useLibrary();
  const book = useBook(bookId ?? '');
  const notes = useNotes(bookId ?? '');
  const status = useStatus();
  const items: MenuItem[] = [
    {
      icon: BooksIcon,
      label: 'Library',
      detail: count(library?.books.length ?? 0, 'book'),
      to: paths.library(),
    },
  ];
  if (book) {
    items.push({
      icon: NotePencilIcon,
      label: 'Notes',
      detail: count(notes?.length ?? 0, 'note'),
      to: paths.notes(book.id),
    });
  }
  items.push({
    icon: GearSixIcon,
    label: 'Settings',
    detail: status?.kosync.lastSeenAt
      ? 'Readest connected'
      : status?.kosync.configured
        ? 'Readest key made'
        : 'Readest not connected',
    to: paths.settings(),
  });
  return <MenuButton items={items} />;
};

export type Leading = { label: string } & Target;

export interface TopBarProps {
  /** Leads back to the parent. Without it the name of the app stands there. */
  back?: Leading | undefined;
  /** Leaves an editor or a guide. Has a cross instead of an arrow. */
  close?: Leading | undefined;
  menu?: React.ReactNode;
}

export const TopBar = ({ back, close, menu }: TopBarProps) => {
  const leading = close ?? back;
  const Glyph = close ? XIcon : CaretLeftIcon;
  return (
    <div className={cx(styles.topBar, leading && styles.pinned)}>
      {leading ? (
        <Tap target={leading} className={styles.leading}>
          <Glyph size={20} weight="bold" aria-hidden />
          <span>{leading.label}</span>
        </Tap>
      ) : (
        <span className={styles.leading}>
          <Logo />
        </span>
      )}
      {menu && <div className={styles.menuPlace}>{menu}</div>}
    </div>
  );
};
