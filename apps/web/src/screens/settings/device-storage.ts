import { useEffect, useState } from 'react';

export interface DeviceStorage {
  /** Null when the browser does not say. */
  used: number | null;
  /** Whether the browser promised not to clear the data on its own. Null when it does not say. */
  kept: boolean | null;
}

export const useDeviceStorage = (): DeviceStorage => {
  const [storage, setStorage] = useState<DeviceStorage>({ used: null, kept: null });
  useEffect(() => {
    let current = true;
    const read = async () => {
      const [estimate, kept] = await Promise.all([
        navigator.storage?.estimate?.().catch(() => null),
        navigator.storage?.persisted?.().catch(() => null),
      ]);
      if (current) setStorage({ used: estimate?.usage ?? null, kept: kept ?? null });
    };
    void read();
    return () => {
      current = false;
    };
  }, []);
  return storage;
};

export const formatBytes = (bytes: number): string => {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} kB`;
  if (bytes < 1_000_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
};
