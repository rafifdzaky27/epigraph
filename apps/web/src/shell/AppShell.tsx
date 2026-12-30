import { useEffect } from 'react';
import { Outlet } from 'react-router';
import { useBook } from '../data';
import { applyTheme } from '../theme';
import {
  AppMenu,
  Atmosphere,
  BottomNav,
  Button,
  cx,
  forgetBook,
  Logo,
  rememberBook,
  SideNav,
  useLayout,
  useRouteFrame,
} from '../ui';
import styles from './shell.module.css';
import { useAppUpdate } from './update';
import { watchViewport } from './viewport';

/** What stays while screens change: background, colours, navigation and the notice about a new version. */
export const AppShell = () => {
  const { tab, menu, isBare = false, bookId } = useRouteFrame();
  const book = useBook(bookId ?? '');
  const phone = useLayout() === 'phone';
  const update = useAppUpdate();
  const foundId = book?.id;
  const palette = book?.palette ?? null;
  const backdrop = book?.backdrop ?? null;

  useEffect(watchViewport, []);

  useEffect(() => {
    if (foundId) rememberBook(foundId);
  }, [foundId]);

  // Removed on another device. The app would start with it again and again.
  const isGone = book === null && bookId !== null && bookId !== '';
  useEffect(() => {
    if (isGone) forgetBook(bookId);
  }, [isGone, bookId]);

  // Undefined means that the book is not loaded yet. Keep the colours until it is.
  const settled = book !== undefined;
  useEffect(() => {
    if (settled) applyTheme({ palette, backdrop });
  }, [settled, palette, backdrop]);

  const nav = tab !== null && book && { active: tab === 'none' ? null : tab, bookId: book.id };
  return (
    <>
      <Atmosphere backdrop={backdrop} />
      {!phone && !isBare && (
        <>
          <header className={styles.name}>
            <Logo />
          </header>
          {nav && <SideNav {...nav} />}
        </>
      )}
      <Outlet />
      {!phone && menu && (
        <div className={styles.menu}>
          <AppMenu bookId={bookId} />
        </div>
      )}
      {phone && nav && <BottomNav {...nav} />}
      {update && !isBare && (
        <div className={cx(styles.update, phone && nav && styles.aboveNav)} role="status">
          <span>A new version is ready.</span>
          <Button variant="small" onClick={update.applyUpdate}>
            Reload
          </Button>
        </div>
      )}
    </>
  );
};
