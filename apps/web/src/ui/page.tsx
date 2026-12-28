import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { cx, useIsWide, useLayout } from './helpers';
import { ConnectionBanner } from './messages';
import { AppMenu, type Leading, TopBar } from './navigation';
import styles from './page.module.css';
import { useRouteFrame } from './route-frame';
import { useScrollMemory } from './scroll-memory';
import { isTextField } from './typing';
import { useResumed, useWayBack } from './way-back';

export interface PageProps {
  /** Title of the window. Never put a hidden chapter title into it. */
  title: string;
  /**
   * Way back to the parent screen, for a direct link. A reader who came from another screen goes back there, also
   * without this. Left out by itself where it leads to the list that already stands beside the detail.
   */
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

/** After this many pixels nothing of the content is left at full strength behind the status bar. */
const FADE_OVER = 44;

/** The frame of every screen: top bar, scrolling content, and the parts that stay in place. */
export const Page = ({
  title,
  back: parent,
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
  const way = useWayBack(parent);
  const { key, pathname } = useLocation();
  const resumed = useResumed();
  const main = useRef<HTMLElement>(null);
  const aside = useRef<HTMLElement>(null);
  const topFade = useRef<HTMLDivElement>(null);
  const docked = useRef<HTMLElement>(null);
  const split = wide && list !== undefined;

  useScrollMemory(main, `${key}:${pathname}`, resumed && { from: `${resumed.from}:${pathname}` });
  useScrollMemory(aside, `list:${frame.bookId}:${frame.tab}:${split}`, {});

  useEffect(() => {
    document.title = `${title} · Epigraph`;
  }, [title]);

  // Fields scroll into the part that the dock leaves free.
  const hasDock = dock !== undefined;
  useLayoutEffect(() => {
    const element = docked.current;
    if (!hasDock || !element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const fade = Number.parseFloat(getComputedStyle(element).paddingTop);
      main.current?.style.setProperty('--dock', `${element.offsetHeight - fade}px`);
    });
    observer.observe(element, { box: 'border-box' });
    return () => observer.disconnect();
  }, [hasDock]);

  // A new screen is announced by moving the focus to it. The first one after loading is not, and neither is
  // one that the reader already types in.
  useEffect(() => {
    if (hasNavigated && !isTextField(document.activeElement)) main.current?.focus({ preventScroll: true });
    hasNavigated = true;
  }, []);

  const back = split && way?.toList ? undefined : way?.leading;
  const leading = close || back;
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
        className={cx(styles.main, frame.tab === null && styles.withoutNav, hasDock && styles.withDock)}
        onScroll={(event) => {
          const { scrollTop } = event.currentTarget;
          event.currentTarget.toggleAttribute('data-scrolled', scrollTop > 8);
          if (topFade.current) topFade.current.style.opacity = String(Math.min(1, scrollTop / FADE_OVER));
        }}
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
      {phone && <div ref={topFade} className={styles.topFade} aria-hidden />}
      {hasDock && (
        <section ref={docked} className={styles.dock} data-dock aria-label="Actions">
          <div className={styles.dockField}>{dock}</div>
        </section>
      )}
    </div>
  );
};
