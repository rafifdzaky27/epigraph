import { expect, it } from 'vitest';
import { quoted, shareText } from './helpers';

it('puts words of the book in quotation marks, except dialogue that has its own', () => {
  expect(quoted('The lamp burned all the same.')).toBe('“The lamp burned all the same.”');
  expect(quoted('“Nobody you should ask about.”')).toBe('“Nobody you should ask about.”');
  expect(quoted('“Nobody,” she said.')).toBe('“Nobody,” she said.');
});

it('tells what was used of a session and of a week', () => {
  expect(shareText('Claude', 0.19, 0.105)).toBe('about 1.8 sessions of Claude (19% of a week)');
  expect(shareText('Claude', 0.021, 0.105)).toBe('about 20% of a session of Claude (2% of a week)');
  expect(shareText('Claude', 0.0004, 0.105)).toBe(
    'less than 1% of a session of Claude (less than 1% of a week)',
  );
  expect(shareText('Codex', 1.44, 0.15)).toBe('about 9.6 sessions of Codex (1.4 weeks)');
});
