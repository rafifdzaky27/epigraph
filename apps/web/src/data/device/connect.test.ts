import { newId, SYNC_POLL_MS } from '@epigraph/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { removePageListeners } from '../../../test/page-listeners';
import { connect } from './connect';
import type { Device, Link } from './device';
import { createValue } from './value';

class FakeStream {
  static readonly OPEN = 1;
  static all: FakeStream[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeStream.all.push(this);
  }
  open() {
    this.readyState = FakeStream.OPEN;
    this.onopen?.();
  }
  say(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
  close() {
    this.readyState = 2;
  }
}

removePageListeners();
let hidden = false;

const setUp = () => {
  const link = createValue<Link>({ state: 'online', syncing: false, storage: 'device' });
  const device = {
    link,
    start: vi.fn(() => link.set({ ...link.get() })),
    sync: vi.fn(async () => undefined),
    isBehind: vi.fn(() => false),
    wake: vi.fn(async () => undefined),
    hear: vi.fn(async () => undefined),
    refreshStatus: vi.fn(async () => undefined),
    lostConnection: vi.fn(() => link.set({ ...link.get(), state: 'offline' })),
  };
  return { device, link, events: connect(device as unknown as Device) };
};
const stream = () => FakeStream.all.at(-1) as FakeStream;
const setHidden = (next: boolean) => {
  hidden = next;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeStream);
  FakeStream.all = [];
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('passes on what the server says and ignores messages of a newer server', () => {
  const { device, events } = setUp();
  const listener = vi.fn();
  const stop = events.subscribe(listener);
  const id = newId();
  stream().open();
  stream().say({ type: 'sync', rev: 7 });
  stream().say({ type: 'status' });
  stream().say({ type: 'picture_request', id });
  stream().say({ type: 'something new' });
  expect(device.hear.mock.calls).toEqual([[7]]);
  expect(device.refreshStatus).toHaveBeenCalledTimes(1);
  expect(listener.mock.calls).toEqual([[id]]);
  stop();
  stream().say({ type: 'picture_request', id });
  expect(listener).toHaveBeenCalledTimes(1);
});

it('connects again with growing pauses and starts small after a success', () => {
  const { device } = setUp();
  stream().onerror?.();
  expect(device.sync).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  expect(FakeStream.all).toHaveLength(2);
  stream().onerror?.();
  vi.advanceTimersByTime(1000);
  expect(FakeStream.all).toHaveLength(2);
  vi.advanceTimersByTime(1000);
  expect(FakeStream.all).toHaveLength(3);
  stream().open();
  stream().onerror?.();
  vi.advanceTimersByTime(1000);
  expect(FakeStream.all).toHaveLength(4);
});

it('syncs every 30 seconds and on focus only while the stream is closed', () => {
  const { device } = setUp();
  vi.advanceTimersByTime(SYNC_POLL_MS);
  expect(device.sync).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event('focus'));
  expect(device.sync).toHaveBeenCalledTimes(2);
  stream().open();
  vi.advanceTimersByTime(SYNC_POLL_MS * 2);
  window.dispatchEvent(new Event('focus'));
  expect(device.sync).toHaveBeenCalledTimes(2);
});

it('repeats a sync that failed although the stream is open', () => {
  const { device } = setUp();
  stream().open();
  device.isBehind.mockReturnValue(true);
  vi.advanceTimersByTime(SYNC_POLL_MS);
  expect(device.sync).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event('focus'));
  expect(device.sync).toHaveBeenCalledTimes(2);
  device.isBehind.mockReturnValue(false);
  vi.advanceTimersByTime(SYNC_POLL_MS);
  expect(device.sync).toHaveBeenCalledTimes(2);
});

it('opens a stream again that has been silent for too long', () => {
  setUp();
  stream().open();
  vi.advanceTimersByTime(SYNC_POLL_MS * 4);
  stream().say({ type: 'status' });
  vi.advanceTimersByTime(SYNC_POLL_MS * 4);
  expect(FakeStream.all).toHaveLength(1);
  vi.advanceTimersByTime(SYNC_POLL_MS);
  expect(FakeStream.all).toHaveLength(2);
  expect(FakeStream.all[0]?.readyState).toBe(2);
  // Somebody who comes back to the window does not wait that long.
  stream().open();
  vi.advanceTimersByTime(SYNC_POLL_MS + 1000);
  window.dispatchEvent(new Event('focus'));
  expect(FakeStream.all).toHaveLength(3);
});

it('does nothing while hidden and checks the login when it is looked at again', async () => {
  const { device } = setUp();
  stream().open();
  setHidden(true);
  expect(stream().readyState).toBe(2);
  await vi.advanceTimersByTimeAsync(SYNC_POLL_MS * 3);
  expect(device.sync).not.toHaveBeenCalled();
  expect(FakeStream.all).toHaveLength(1);
  setHidden(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(device.wake).toHaveBeenCalledTimes(1);
  expect(FakeStream.all).toHaveLength(2);
});

it('opens no stream without a login and one after it', () => {
  const { link } = setUp();
  stream().onerror?.();
  link.set({ ...link.get(), state: 'login' });
  vi.advanceTimersByTime(SYNC_POLL_MS * 2);
  expect(FakeStream.all).toHaveLength(1);
  link.set({ ...link.get(), state: 'online' });
  expect(FakeStream.all).toHaveLength(2);
});

it('follows the connection of the browser', () => {
  const { device, link } = setUp();
  stream().open();
  window.dispatchEvent(new Event('offline'));
  expect(stream().readyState).toBe(2);
  expect(link.get().state).toBe('offline');
  window.dispatchEvent(new Event('online'));
  expect(device.sync).toHaveBeenCalledTimes(1);
});
