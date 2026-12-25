import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { cx, useIsWide, useLayout } from './helpers';
import { ConnectionBanner } from './messages';
import { AppMenu, type Leading, TopBar } from './navigation';
import styles from './page.module.css';
import { useRouteFrame } from './route-frame';
import { useScrollMemory } from './scroll-memory';

export interface PageProps {
  /** Title of the window. Never put a hidden chapter title into it. */
  title: string;
  /** Way back to the parent screen. Left out by itself where the list already stands beside the detail. */
  back?: Leading;
  /** For editors and guides. Replaces `back`. */
  close?: Leading;
  /** The list column. Shown from 1024 px only, with its own scrolling. */
  list?: ReactNode;
  listLabel?: string;
  /** Fixed at the bottom, for example the question field. */
  dock?: ReactNode;
  /** A picture behind the content that does not scroll, for wide screens. */
  behind?: ReactNode;
  /** `reading` is centred and at most 600 or 640 wide. `left` starts at the divider. `full` takes the width. */
  column?: 'reading' | 'left' | 'full';
  /** `all` adds the state of Claude: limit, login, not available. `none` when the screen shows it itself. */
  banner?: 'connection' | 'all' | 'none';
  children: ReactNode;
}

let hasNavigated = false;

/** The frame of every screen: top bar, scrolling content, and the parts that stay in place. */
export const Page = ({
  title,
  back,
  close,
  list,
  listLabel = 'List',
  dock,
  behind,
  column = 'reading',
  banner = 'connection',
  children,
}: PageProps) => {
  const phone = useLayout() === 'phone';
  const wide = useIsWide();
  const frame = useRouteFrame();
  const { key, pathname } = useLocation();
  const returning = useNavigationType() === 'POP';
  const main = useRef<HTMLElement>(null);
  const aside = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const split = wide && list !== undefined;

  useScrollMemory(main, `${key}:${pathname}`, returning);
  useScrollMemory(aside, `list:${frame.bookId}:${frame.tab}:${split}`, true);

  useEffect(() => {
    document.title = `${title} · Epigraph`;
  }, [title]);

  // A new screen is announced by moving the focus to it. The first one after loading is not.
  useEffect(() => {
    if (hasNavigated) main.current?.focus({ preventScroll: true });
    hasNavigated = true;
  }, []);

  const leading = close || (back && !split);
  return (
    <div className={cx(styles.page, split && styles.split)}>
      {behind}
      {split && (
        <aside ref={aside} className={styles.list} aria-label={listLabel}>
          {list}
        </aside>
      )}
      <main
        ref={main}
        tabIndex={-1}
        className={cx(
          styles.main,
          frame.tab === null && styles.withoutNav,
          dock !== undefined && styles.withDock,
        )}
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 4)}
      >
        <div className={cx(styles.column, styles[column])}>
          {(phone || leading) && (
            <TopBar
              back={back}
              close={close}
              menu={phone && !close && frame.menu && <AppMenu bookId={frame.bookId} />}
            />
          )}
          {banner !== 'none' && (
            <div className={styles.banner}>
              <ConnectionBanner withAi={banner === 'all'} />
            </div>
          )}
          {children}
        </div>
      </main>
      {phone && <div className={cx(styles.topFade, scrolled && styles.scrolled)} aria-hidden />}
      {dock !== undefined && (
        <section className={styles.dock} data-dock aria-label="Actions">
          <div className={styles.dockField}>{dock}</div>
        </section>
      )}
    </div>
  );
};
