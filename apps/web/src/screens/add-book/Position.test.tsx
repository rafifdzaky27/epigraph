import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Position } from './Position';

const chapters = Array.from({ length: 40 }, (_, ord) => ({
  id: `c${ord}`,
  ord,
  kind: 'chapter' as const,
  number: ord + 1,
  title: null,
  titleHidden: false,
  part: null,
  partTitle: null,
  partTitleHidden: false,
  words: 1000,
  included: true,
}));

const show = (count: number) =>
  render(
    <Position
      chapters={chapters}
      titled={chapters}
      ticked={new Set(chapters.slice(0, count).map(({ id }) => id))}
      onChange={() => undefined}
      onShowTitle={() => undefined}
    />,
  );

it('says how long many chapters take, before the reader saves', () => {
  const { unmount } = show(3);
  expect(screen.queryByText(/The recaps take/)).toBeNull();
  unmount();
  show(32);
  expect(screen.getByText(/The recaps take about 32 minutes\. Pictures follow in parts/)).toBeInTheDocument();
});
