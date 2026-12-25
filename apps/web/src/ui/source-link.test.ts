import { expect, it } from 'vitest';
import { safeSource } from './source-link';

it('links to artists, and never to pages that tell the story', () => {
  expect(safeSource('https://www.artstation.com/artwork/x')).toBe('https://www.artstation.com/artwork/x');
  for (const host of ['coppermind.net', 'stormlightarchive.fandom.com', 'en.wikipedia.org', 'tvtropes.org']) {
    expect(safeSource(`https://${host}/page`)).toBeNull();
  }
  expect(safeSource('no address')).toBeNull();
});
