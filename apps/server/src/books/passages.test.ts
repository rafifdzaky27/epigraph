import { describe, expect, it } from 'vitest';
import { toPassages } from './passages';

const squeeze = (text: string) => text.replace(/\s+/g, '');

describe('toPassages', () => {
  it('groups short paragraphs and never cuts an ordinary one', () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `${i} the tide came in. `.repeat(12).trim());
    const passages = toPassages(paragraphs.join('\n\n'));
    expect(passages.length).toBeLessThan(12);
    expect(passages.join('\n\n')).toBe(paragraphs.join('\n\n'));
    const long = 'The tide came in. '.repeat(90).trim();
    expect(toPassages(long)).toEqual([long]);
  });

  it('cuts a chapter that is one single paragraph', () => {
    for (const text of [
      'He lit the lamp.\n'.repeat(5000).trim(),
      'He lit the lamp. '.repeat(5000).trim(),
      'lamp'.repeat(20_000),
    ]) {
      const passages = toPassages(text);
      expect(Math.max(...passages.map((passage) => passage.length))).toBeLessThanOrEqual(2700);
      expect(squeeze(passages.join(''))).toBe(squeeze(text));
    }
    expect(toPassages('He lit the lamp. '.repeat(5000).trim())[0]).toMatch(/lamp\.$/);
  });
});
