/**
 * Registers the service worker and reports a waiting update. The interface offers "Reload" and calls
 * `applyUpdate`, so a new version never replaces a screen that is in use.
 */
export interface AppUpdate {
  available: boolean;
  applyUpdate(): void;
}

export const registerServiceWorker = async (onChange: (update: AppUpdate) => void): Promise<void> => {
  if (import.meta.env.DEV) return;
  const { registerSW } = await import('virtual:pwa-register');
  const update = registerSW({
    onNeedReload: () => onChange({ available: true, applyUpdate: () => void update(true) }),
  });
};
