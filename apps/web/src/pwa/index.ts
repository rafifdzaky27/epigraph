import { isBusy, watchBusy } from './busy';

/** A new version that waits. The interface offers it, and `applyUpdate` starts the page again with it. */
export interface AppUpdate {
  /** False while the reader is writing something, because starting again would lose the text. */
  available: boolean;
  applyUpdate(): void;
}

const CHECK_EVERY_MS = 60 * 60 * 1000;
/** So early nobody has started to read or write. */
const STARTING_MS = 5000;

/**
 * Registers the service worker and reports a waiting update. The update applies itself when the app has just
 * opened or goes to the background, and never while the page is busy.
 */
export const registerServiceWorker = async (onChange: (update: AppUpdate) => void): Promise<void> => {
  if (import.meta.env.DEV) return;
  reloadForMissingFiles();
  const { registerSW } = await import('virtual:pwa-register');
  let isWaiting = false;
  /** Another window has switched to the new version, or this one after `activate`. */
  let isReplaced = false;
  let isOffered = false;

  const apply = () => {
    if ((!isWaiting && !isReplaced) || isBusy()) return;
    if (isReplaced) location.reload();
    else void activate();
  };
  const report = () => {
    const available = (isWaiting || isReplaced) && !isBusy();
    if (available === isOffered) return;
    isOffered = available;
    onChange({ available, applyUpdate: apply });
  };
  const applyIfUnseen = () => {
    if (document.hidden || performance.now() < STARTING_MS) apply();
    report();
  };

  let isActivating = false;
  const activate = async () => {
    isActivating = true;
    await updateServiceWorker();
  };
  const onNeedReload = () => {
    if (isReplaced) return;
    isReplaced = true;
    if (isActivating) apply();
    applyIfUnseen();
  };
  // The plugin does not report a change to a page that was opened before there was any service worker. The
  // first worker of such a page is not an update.
  const workers = navigator.serviceWorker;
  let hasWorker = Boolean(workers?.controller);
  workers?.addEventListener('controllerchange', () => {
    if (hasWorker) onNeedReload();
    hasWorker = true;
  });
  const updateServiceWorker = registerSW({
    onNeedRefresh() {
      isWaiting = true;
      applyIfUnseen();
    },
    // Without this the plugin starts every open window again, also one with unsaved text.
    onNeedReload,
    onRegisteredSW(_url, registration) {
      const check = () => {
        if (!document.hidden && navigator.onLine) registration?.update().catch(() => undefined);
      };
      document.addEventListener('visibilitychange', check);
      setInterval(check, CHECK_EVERY_MS);
    },
  });
  document.addEventListener('visibilitychange', applyIfUnseen);
  watchBusy(report);
};

/** An old page may ask for a part of the app that an update has removed. The new page has it. */
const reloadForMissingFiles = () => {
  window.addEventListener('vite:preloadError', (event) => {
    const last = Number(sessionStorage.getItem('epigraph.reloadedAt') ?? 0);
    if (Date.now() - last < 10_000) return;
    event.preventDefault();
    sessionStorage.setItem('epigraph.reloadedAt', String(Date.now()));
    location.reload();
  });
};
