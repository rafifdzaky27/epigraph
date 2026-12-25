import { EVENTS_HEARTBEAT_MS, ServerEvent } from '@epigraph/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentRev } from '../db/index';
import { createTestServices } from '../testing/index';

afterEach(() => vi.useRealTimers());

const connect = async () => {
  vi.useFakeTimers();
  const test = createTestServices();
  const closing = new AbortController();
  const response = await test.app.request('/api/events', { signal: closing.signal });
  const reader = response.body?.getReader();
  if (!reader) throw new Error('No stream');
  const next = async () => new TextDecoder().decode((await reader.read()).value);
  return { ...test, response, reader, next };
};

const eventOf = (message: string) => ServerEvent.parse(JSON.parse(message.replace(/^data: /, '')));

describe('GET /api/events', () => {
  it('says the current rev first, then every event of this owner only', async () => {
    const { response, next, services, db, ownerId } = await connect();
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(eventOf(await next())).toEqual({ type: 'sync', rev: currentRev(db, ownerId) });
    services.events.publish('somebody-else', { type: 'sync', rev: 99 });
    services.events.publish(ownerId, { type: 'status' });
    expect(eventOf(await next())).toEqual({ type: 'status' });
  });

  it('sends a comment every 20 seconds and stops when the device leaves', async () => {
    const { next, reader, services, ownerId } = await connect();
    await next();
    for (let beat = 0; beat < 2; beat += 1) {
      const message = next();
      await vi.advanceTimersByTimeAsync(EVENTS_HEARTBEAT_MS);
      expect(await message).toMatch(/^:/);
    }
    expect(vi.getTimerCount()).toBe(1);
    await reader.cancel();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(() => services.events.publish(ownerId, { type: 'status' })).not.toThrow();
  });
});
