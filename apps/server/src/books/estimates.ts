import { AI_MODES, type AiMode } from '@epigraph/shared';
import { sessionOfWeek } from '../jobs/engine-state';
import { drawingEngineOf, type Services } from '../services';

/**
 * Estimated share of a week that 100,000 words take, for the service that writes and for the one that draws. From
 * the calls of 25 to 28 December 2026, for the weeks from 4 January 2027 on. The first whole book will correct it.
 */
const SHARE_OF_WEEK: Record<AiMode, { text: number; pictures: number }> = {
  low: { text: 0.034, pictures: 0.042 },
  medium: { text: 0.05, pictures: 0.082 },
  high: { text: 0.061, pictures: 0.153 },
};
/** The part of `text` that writes recaps. The rest searches and judges fan art. */
const FOR_RECAPS = 0.55;

export const estimates = (services: Services, words: number) => ({
  modes: AI_MODES.map((mode) => ({
    mode,
    text: (SHARE_OF_WEEK[mode].text * words) / 100_000,
    pictures: (SHARE_OF_WEEK[mode].pictures * words) / 100_000,
  })),
  recapsOfText: FOR_RECAPS,
  session: {
    text: sessionOfWeek(services.engine.name),
    pictures: sessionOfWeek(drawingEngineOf(services).name),
  },
});
