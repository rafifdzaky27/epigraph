import type { BookUsage, Id } from '@epigraph/shared';
import { modeOf } from '../ai-modes';
import { sessionOfWeek, shareOfWeek } from '../jobs/engine-state';
import { painterOf } from '../pictures/painter';
import { drawingEngineOf, type Services } from '../services';

/** What the AI did for one book so far. Questions about it count too. */
export const usageOf = (services: Services, bookId: Id): BookUsage => {
  const { db, engine } = services;
  const painter = painterOf(services);
  const rows = db
    .prepare<[Id], { engine: string; calls: number; drawings: number }>(
      `SELECT engine, sum(task <> 'drawing') AS calls, sum(task = 'drawing' AND failure IS NULL) AS drawings
       FROM ai_calls WHERE book_id = ? GROUP BY engine`,
    )
    .all(bookId);
  const names = new Map([engine, drawingEngineOf(services)].map(({ name, title }) => [name, title]));
  const byName = new Map<string, BookUsage['services'][number]>();
  for (const row of rows) {
    const name = names.get(row.engine) ?? (row.engine === painter?.name ? painter.title : row.engine);
    const { calls = 0, drawings = 0, share = 0 } = byName.get(name) ?? {};
    byName.set(name, {
      name,
      calls: calls + row.calls,
      drawings: drawings + row.drawings,
      share: share + shareOfWeek(db, row.engine, bookId),
      session: sessionOfWeek(row.engine),
    });
  }
  const recaps = db.prepare<[Id], number>('SELECT count(*) FROM recaps WHERE book_id = ?').pluck();
  return { mode: modeOf(db, bookId), recaps: recaps.get(bookId) ?? 0, services: [...byName.values()] };
};
