import { ApiError, api } from '@epigraph/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useNotifications } from './notifications';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../data', () => ({ request }));

const endpoint = 'https://web.push.apple.com/device';
const keys = { p256dh: 'key', auth: 'secret' };
let current: object | null;
const unsubscribe = vi.fn(async () => {
  current = null;
});
const subscribe = vi.fn(async () => {
  current = { endpoint, unsubscribe, toJSON: () => ({ endpoint, keys }) };
  return current;
});
const ask = vi.fn(async () => 'granted');

beforeEach(() => {
  current = null;
  vi.clearAllMocks();
  request.mockImplementation(async (route) =>
    route === api.pushKey ? { publicKey: 'server' } : { ok: true },
  );
  const registration = { pushManager: { subscribe, getSubscription: async () => current } };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => registration },
  });
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: ask });
});
afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.unstubAllGlobals();
});

const open = async () => {
  const { result } = renderHook(useNotifications);
  await waitFor(() => expect(result.current.state).not.toBeNull());
  return result;
};

it('turns notifications on and off for this device', async () => {
  const result = await open();
  expect(result.current.state).toBe('off');
  await act(() => result.current.turn(true));
  expect(result.current.state).toBe('on');
  expect(request).toHaveBeenCalledWith(api.subscribePush, { body: { endpoint, keys } });
  await act(() => result.current.turn(false));
  expect(result.current.state).toBe('off');
  expect(request).toHaveBeenCalledWith(api.unsubscribePush, { body: { endpoint } });
});

it('stays off and says why when the first message does not get through', async () => {
  const result = await open();
  request.mockImplementation(async (route) => {
    if (route === api.pushKey) return { publicKey: 'server' };
    throw new ApiError('push_refused');
  });
  await act(() => result.current.turn(true));
  expect(result.current.state).toBe('off');
  expect(result.current.problem).toMatch(/took no message/);
  expect(unsubscribe).toHaveBeenCalled();
});

it('asks for nothing more when the reader says no', async () => {
  ask.mockResolvedValueOnce('denied');
  const result = await open();
  await act(() => result.current.turn(true));
  expect(subscribe).not.toHaveBeenCalled();
});

it('names the Home Screen where iOS has notifications only there', async () => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)');
  expect((await open()).current.state).toBe('install');
});
