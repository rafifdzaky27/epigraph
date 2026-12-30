import { Id, LocalPlace, newId } from '@epigraph/shared';

/** What only this device knows. All of it may be lost without harm: the server has the last reported place. */

const DEVICE_KEY = 'epigraph.device';
const placeKey = (bookId: Id) => `epigraph.place.${bookId}`;

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows and a full disk.
  }
};

/** An iPad says that it is a Mac. No Mac has a touch screen. */
const nameOf = ({ userAgent, maxTouchPoints }: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): string => {
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'iPad';
  if (/iPhone/.test(userAgent)) return 'iPhone';
  if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? 'phone' : 'tablet';
  return 'computer';
};

let deviceId: Id | undefined;
/** Tells the devices of one reader apart. */
export const thisDevice = (): { id: Id; name: string } => {
  deviceId ??= Id.safeParse(read(DEVICE_KEY)).data;
  if (!deviceId) {
    deviceId = newId();
    write(DEVICE_KEY, deviceId);
  }
  return { id: deviceId, name: nameOf(navigator) };
};

/** The exact page this device showed last. The server only gets one now and then. */
export const localPlace = (bookId: Id): LocalPlace | null => {
  try {
    return LocalPlace.parse(JSON.parse(read(placeKey(bookId)) ?? ''));
  } catch {
    return null;
  }
};
export const saveLocalPlace = (bookId: Id, place: LocalPlace): void =>
  write(placeKey(bookId), JSON.stringify(place));
