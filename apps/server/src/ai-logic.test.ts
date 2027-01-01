import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AI_LOGIC } from './ai-modes';
import { loadConfig } from './config';

/** Where the text, the answer formats, the effort and the checks of every request stand. */
const FILES = [
  ...readdirSync(join(import.meta.dirname, 'pipeline/prompts')).map((name) => `pipeline/prompts/${name}`),
  'pipeline/context.ts',
  'pipeline/question.ts',
  'pipeline/question/answer.ts',
  'pipeline/question/prompt.ts',
  'pipeline/question/terms.ts',
  'pipeline/recap.ts',
  'pipeline/review.ts',
  'pipeline/story.ts',
  'pictures/brief.ts',
  'pictures/check.ts',
  'pictures/codex.ts',
  'pictures/generate.ts',
  'pictures/looks.ts',
  'pictures/portraits.ts',
  'pictures/ratings.ts',
  'pictures/subject.ts',
  'pictures/world.ts',
  'ai-modes.ts',
  '../../../packages/shared/src/ai.ts',
].sort();

/** What the present number stands for. */
const FROZEN = { logic: 2, hash: '5c5903320fe1025a' };

it('has a new number when prompts, answer formats, models or modes change', () => {
  const hash = createHash('sha256');
  for (const name of FILES) hash.update(name).update(readFileSync(join(import.meta.dirname, name)));
  // Codex too, because a reader can let it write.
  const { ai, pictures } = loadConfig({ AI_ENGINE: 'codex', PICTURE_ENGINE: 'codex', CODEX_HOME: '/none' });
  hash.update(JSON.stringify([ai.models, ai.codex?.models, pictures.codex]));
  expect(
    { logic: AI_LOGIC, hash: hash.digest('hex').slice(0, 16) },
    'What the AI is asked has changed. Raise AI_LOGIC and copy the new hash here. Keep the number only for a change that no answer can depend on, such as a renamed variable.',
  ).toEqual(FROZEN);
});
