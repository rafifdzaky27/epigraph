import { expect, it } from 'vitest';
import { quoted, shareText } from './helpers';

it('puts words of the book in quotation marks, except dialogue that has its own', () => {
  expect(quoted('The lamp burned all the same.')).toBe('“The lamp burned all the same.”');
  expect(quoted('“Nobody you should ask about.”')).toBe('“Nobody you should ask about.”');
  expect(quoted('“Nobody,” she said.')).toBe('“Nobody,” she said.');
});

it('tells a share of a week in the shortest useful way', () => {
  expect(shareText('Claude', 0.131)).toBe('about 13% of a week of Claude');
  expect(shareText('Claude', 0.002)).toBe('less than 1% of a week of Claude');
  expect(shareText('Codex', 1.44)).toBe('about 1.4 weeks of Codex');
});
