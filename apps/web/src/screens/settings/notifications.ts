import { ApiError, api } from '@epigraph/shared';
import { useCallback, useEffect, useState } from 'react';
import { request } from '../../data';
import { problemText } from './problem';

/** `install`: iOS has notifications only for an app on the Home Screen. */
export type NotificationState = 'on' | 'off' | 'denied' | 'install' | 'unsupported';

const isAppleTouch = () => /iPhone|iPad/.test(navigator.userAgent) || navigator.maxTouchPoints > 1;

const registrationOf = async () => (await navigator.serviceWorker?.getRegistration()) ?? null;

const readState = async (): Promise<NotificationState> => {
  const registration = await registrationOf();
  if (!registration?.pushManager || typeof Notification === 'undefined') {
    const isInstalled = window.matchMedia?.('(display-mode: standalone)').matches;
    return isAppleTouch() && !isInstalled ? 'install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  return (await registration.pushManager.getSubscription()) ? 'on' : 'off';
};

const turnOff = async (registration: ServiceWorkerRegistration) => {
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  await subscription.unsubscribe();
  // Without this the server finds out with its next message.
  await request(api.unsubscribePush, { body: { endpoint: subscription.endpoint } }).catch(() => undefined);
};

const turnOn = async (registration: ServiceWorkerRegistration) => {
  const { publicKey } = await request(api.pushKey);
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  const { endpoint, keys } = subscription.toJSON();
  try {
    const { p256dh = '', auth = '' } = keys ?? {};
    await request(api.subscribePush, { body: { endpoint: endpoint ?? '', keys: { p256dh, auth } } });
  } catch (error) {
    await subscription.unsubscribe();
    throw error;
  }
};

/** Whether this device gets notifications, and the switch for it. */
export const useNotifications = () => {
  const [state, setState] = useState<NotificationState | null>(null);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const read = useCallback(async () => setState(await readState().catch(() => 'unsupported' as const)), []);
  useEffect(() => void read(), [read]);

  const turn = async (on: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      // First of all, because iOS shows its question only as the direct answer to a tap.
      const isAllowed = !on || (await Notification.requestPermission()) === 'granted';
      const registration = await registrationOf();
      if (registration && isAllowed) await (on ? turnOn : turnOff)(registration);
    } catch (error) {
      setProblem(error instanceof ApiError ? problemText(error) : 'The device did not turn them on.');
    }
    await read();
    setBusy(false);
  };
  return { state, isBusy, problem, turn };
};
