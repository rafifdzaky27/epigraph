import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removePageListeners } from '../../test/page-listeners';
import { holdUpdates, isBusy } from './busy';
import type { AppUpdate } from './index';

interface Callbacks {
  onNeedRefresh(): void;
  onNeedReload(): void;
}
const worker = vi.hoisted(() => ({
  callbacks: null as Callbacks | null,
  activate: vi.fn(async () => undefined),
}));
vi.mock('virtual:pwa-register', () => ({
  registerSW(callbacks: Callbacks) {
    worker.callbacks = callbacks;
    return worker.activate;
  },
}));

removePageListeners();
let update: AppUpdate | null;
let hidden: boolean;
const setHidden = (next: boolean) => {
  hidden = next;
  document.dispatchEvent(new Event('visibilitychange'));
};
/** Lets the listeners run that wait until the focus has moved. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const type = (field: HTMLTextAreaElement | HTMLInputElement, text: string) => {
  field.focus();
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
};

beforeEach(async () => {
  update = null;
  hidden = false;
  worker.activate.mockClear();
  vi.resetModules();
  vi.stubEnv('DEV', false);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  // The page has been open for a while.
  vi.spyOn(performance, 'now').mockReturnValue(60_000);
  document.body.innerHTML = '<textarea></textarea><input type="search"><input type="checkbox">';
});
afterEach(() => {
  setHidden(false);
  document.body.innerHTML = '';
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const register = async () => {
  const { registerServiceWorker } = await import('./index');
  await registerServiceWorker((next) => {
    update = next;
  });
  // The page under test has its own copy of the module.
  const busy = await import('./busy');
  return { callbacks: worker.callbacks as Callbacks, busy };
};
const field = () => document.querySelector('textarea') as HTMLTextAreaElement;

describe('a new version', () => {
  it('is offered while the page is in use, and applied when the reader agrees', async () => {
    const { callbacks } = await register();
    callbacks.onNeedRefresh();
    expect(update?.available).toBe(true);
    expect(worker.activate).not.toHaveBeenCalled();
    update?.applyUpdate();
    expect(worker.activate).toHaveBeenCalledTimes(1);
  });

  it('applies itself when the app goes to the background', async () => {
    const { callbacks } = await register();
    callbacks.onNeedRefresh();
    setHidden(true);
    expect(worker.activate).toHaveBeenCalledTimes(1);
  });

  it('waits while there is typed text, also in the background and after the focus has left', async () => {
    const { callbacks } = await register();
    type(field(), 'A long theory');
    callbacks.onNeedRefresh();
    expect(update).toBeNull();
    setHidden(true);
    field().blur();
    await settle();
    setHidden(false);
    setHidden(true);
    expect(worker.activate).not.toHaveBeenCalled();
    setHidden(false);
    // Saved: the editor closes.
    field().remove();
    document.body.click();
    await settle();
    expect(update?.available).toBe(true);
  });

  it('waits for an upload or a write to the device', async () => {
    const { callbacks, busy } = await register();
    const release = busy.holdUpdates();
    callbacks.onNeedRefresh();
    setHidden(true);
    expect(worker.activate).not.toHaveBeenCalled();
    setHidden(false);
    release();
    expect(update?.available).toBe(true);
  });

  it('is used at once when the page was opened before there was any service worker', async () => {
    const workers = new EventTarget();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { serviceWorker: workers }));
    await register();
    // The first worker of all.
    workers.dispatchEvent(new Event('controllerchange'));
    expect(update).toBeNull();
    workers.dispatchEvent(new Event('controllerchange'));
    expect(update?.available).toBe(true);
    vi.unstubAllGlobals();
  });

  it('that another window started does not take the text of this one', async () => {
    const { callbacks } = await register();
    type(field(), 'A long theory');
    callbacks.onNeedReload();
    setHidden(true);
    expect(update).toBeNull();
    expect(field().value).toBe('A long theory');
  });
});

describe('isBusy', () => {
  it('is true for a focused text field and an open dialog, not for a checkbox', () => {
    expect(isBusy()).toBe(false);
    document.querySelector<HTMLInputElement>('[type=checkbox]')?.focus();
    expect(isBusy()).toBe(false);
    field().focus();
    expect(isBusy()).toBe(true);
    field().blur();
    document.body.append(Object.assign(document.createElement('dialog'), { open: true }));
    expect(isBusy()).toBe(true);
  });

  it('counts every hold once', () => {
    const [one, two] = [holdUpdates(), holdUpdates()];
    one();
    one();
    expect(isBusy()).toBe(true);
    two();
    expect(isBusy()).toBe(false);
  });
});
