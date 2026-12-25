const MAX_FAILURES = 20;
const WINDOW_MS = 15 * 60_000;
const MAX_CLIENTS = 1000;

/** Counts wrong keys per client in memory. A client over the limit is refused until its window ends. */
export const createFailureLimit = () => {
  const failures = new Map<string, { count: number; until: number }>();
  const current = (client: string) => {
    const entry = failures.get(client);
    return entry && entry.until > Date.now() ? entry : undefined;
  };
  return {
    blocked: (client: string): boolean => (current(client)?.count ?? 0) >= MAX_FAILURES,
    fail: (client: string): void => {
      const entry = current(client);
      if (entry) {
        entry.count++;
        return;
      }
      failures.delete(client);
      if (failures.size >= MAX_CLIENTS) failures.delete(failures.keys().next().value as string);
      failures.set(client, { count: 1, until: Date.now() + WINDOW_MS });
    },
  };
};
