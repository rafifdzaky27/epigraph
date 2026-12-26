import type { SeriesChoice, SeriesInLibrary } from '@epigraph/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { type SeriesInput, seriesChoice } from './draft';
import { firstChoice, SeriesStep, type Suggestion } from './SeriesStep';

const quay: SeriesInLibrary = {
  id: 'quay',
  name: 'The Harrow Quay Saga',
  nextNumber: 3,
  books: [
    { id: 'b1', title: 'Gull Rock', number: 1 },
    { id: 'b2', title: 'Low Water', number: 2 },
  ],
};

interface StepProps {
  series: SeriesInLibrary[];
  suggested: Suggestion | null;
  bookId: string;
  done(choice: SeriesChoice | null): void;
}

const Step = ({ series, suggested, bookId, done }: StepProps) => {
  const [chosen, setChosen] = useState<SeriesInput | null>(null);
  const value = chosen ?? firstChoice(suggested, series);
  return (
    <SeriesStep
      bookId={bookId}
      suggested={suggested}
      isLooking={false}
      series={series}
      value={value}
      onChange={setChosen}
      onContinue={() => done(value && seriesChoice(value))}
    />
  );
};

const open = (series: SeriesInLibrary[], suggested: Suggestion | null, bookId = 'new') => {
  const done = vi.fn();
  render(<Step series={series} suggested={suggested} bookId={bookId} done={done} />);
  const type = async (text: string) => {
    const field = screen.getByRole('textbox', { name: 'Book number' });
    await userEvent.clear(field);
    await userEvent.type(field, text);
  };
  return { done, type, next: () => screen.getByRole('button', { name: 'Continue' }) };
};

it('chooses nothing for a silent file when the library has a series', async () => {
  const { next, done } = open([quay], null);
  expect(next()).toBeDisabled();
  expect(screen.getAllByRole('radio').some((radio) => (radio as HTMLInputElement).checked)).toBe(false);
  await userEvent.click(screen.getByRole('radio', { name: /Harrow Quay/ }));
  await userEvent.click(next());
  expect(done).toHaveBeenCalledWith({ kind: 'existing', seriesId: 'quay', number: 3 });
});

it('needs no answer for the first book of a library', async () => {
  const { next, done } = open([], null);
  await userEvent.click(next());
  expect(done).toHaveBeenCalledWith({ kind: 'none' });
});

it('takes a novella from the internet into the series of the library, whose name is written in another way', async () => {
  const { next, done } = open([quay], { name: 'Harrow Quay', number: 2.5, from: 'internet' });
  expect(screen.getByText('Book 2.5, found on the internet')).toBeInTheDocument();
  expect(screen.getAllByText(/Harrow Quay/)).toHaveLength(1);
  await userEvent.click(next());
  expect(done).toHaveBeenCalledWith({ kind: 'existing', seriesId: 'quay', number: 2.5 });
});

it('keeps a prequel at 0', async () => {
  const { next, done } = open([quay], { name: 'Harrow Quay', number: 0, from: 'file' });
  await userEvent.click(next());
  expect(done).toHaveBeenCalledWith({ kind: 'existing', seriesId: 'quay', number: 0 });
});

it('names the book that has a number already, and takes a comma', async () => {
  const { next, done, type } = open([quay], { name: 'Harrow Quay', number: 2, from: 'file' });
  expect(screen.getByRole('alert')).toHaveTextContent('Low Water is already number 2.');
  expect(next()).toBeDisabled();
  await type('2,5');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await userEvent.click(next());
  expect(done).toHaveBeenCalledWith({ kind: 'existing', seriesId: 'quay', number: 2.5 });
  await type('two');
  expect(next()).toBeDisabled();
});

it('lets a book keep its own number', async () => {
  open([quay], null, 'b2');
  await userEvent.click(screen.getByRole('radio', { name: /Harrow Quay/ }));
  expect(screen.getByRole('textbox', { name: 'Book number' })).toHaveValue('2');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('asks for the number when only the name was found', async () => {
  const { next, done, type } = open([], { name: 'Harrow Quay', number: null, from: 'internet' });
  await type('4');
  await userEvent.click(next());
  expect(done).toHaveBeenCalledWith({ kind: 'new', name: 'Harrow Quay', number: 4 });
});
