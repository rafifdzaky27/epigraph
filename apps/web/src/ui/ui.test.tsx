import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactElement, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import {
  ChapterRow,
  ConfirmSheet,
  chapterLines,
  formatMoment,
  QuestionField,
  type RowChapter,
  SpoilerCover,
  StatusBanner,
  Tabs,
} from './index';
import { spreadLabels } from './spread-labels';

const show = (element: ReactElement) => render(element, { wrapper: MemoryRouter });
const nothing = () => undefined;

const chapter: RowChapter = {
  kind: 'chapter',
  number: 7,
  ord: 8,
  title: null,
  titleHidden: true,
  read: false,
  recapState: 'none',
};

it('never names a chapter that was skipped, and says when a title is hidden', () => {
  expect(chapterLines(chapter)).toEqual({ title: 'Chapter 7', line: 'Title hidden' });
  expect(chapterLines({ ...chapter, title: 'The secret', titleHidden: false }, true)).toEqual({
    title: 'Chapter 7',
    line: 'Skipped',
  });
  expect(chapterLines({ ...chapter, title: 'Known', read: true, recapState: 'queued' })).toEqual({
    title: 'Known',
    line: 'Chapter 7, waiting',
  });
});

it('offers what fits the state of a chapter', () => {
  const props = { onToggle: nothing, onShowTitle: nothing, onRetry: nothing, recapTo: '/recap' };
  const { rerender } = show(<ChapterRow chapter={chapter} {...props} />);
  expect(screen.getByRole('checkbox', { name: 'Chapter 7, read' })).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Show' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Recap' })).toBeNull();
  rerender(<ChapterRow chapter={{ ...chapter, read: true, recapState: 'ready' }} {...props} />);
  expect(screen.getByRole('link', { name: 'Recap' })).toHaveAttribute('href', '/recap');
  expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
  rerender(<ChapterRow chapter={{ ...chapter, read: true, recapState: 'failed' }} {...props} />);
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});

it('keeps a spoiler hidden unless the reader says otherwise', async () => {
  const onReveal = vi.fn();
  show(<SpoilerCover src="blur.png" variant="gallery" onReveal={onReveal} />);
  await userEvent.click(screen.getByRole('button', { name: /May contain spoilers/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Keep hidden' }));
  expect(onReveal).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /May contain spoilers/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(onReveal).toHaveBeenCalledOnce();
});

it('takes Escape and a tap beside the question as the safe answer', async () => {
  const onSafe = vi.fn();
  const onReveal = vi.fn();
  show(<ConfirmSheet open title="Show it?" text="Maybe not." revealLabel="Show" {...{ onSafe, onReveal }} />);
  const dialog = screen.getByRole('dialog', { name: 'Show it?' });
  dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  await userEvent.click(dialog);
  expect(onSafe).toHaveBeenCalledTimes(2);
  expect(onReveal).not.toHaveBeenCalled();
});

const OwnQuestion = ({ onSubmit }: { onSubmit(text: string): unknown }) => {
  const [value, setValue] = useState('');
  return <QuestionField placeholder="Ask" value={value} onChange={setValue} onSubmit={onSubmit} />;
};

it('keeps the question when sending fails and clears it when it worked', async () => {
  const onSubmit = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  show(<OwnQuestion onSubmit={onSubmit} />);
  const field = screen.getByRole('textbox', { name: 'Ask' });
  await userEvent.type(field, ' Who lit the lamp? {Enter}');
  expect(onSubmit).toHaveBeenCalledWith('Who lit the lamp?');
  expect(field).toHaveValue(' Who lit the lamp? ');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(field).toHaveValue('');
});

it('shows the one reason that matters most, and the reset time of the limit', () => {
  const connection = { state: 'login', storage: 'device', retry: nothing, signIn: nothing } as const;
  const resetsAt = new Date(2026, 0, 5, 18, 40).toISOString();
  const ai = { state: 'usage_limit', resetsAt } as const;
  const { rerender } = show(<StatusBanner connection={connection} ai={ai} />);
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  expect(screen.queryByText(/limit/)).toBeNull();
  rerender(<StatusBanner connection={{ ...connection, state: 'online' }} ai={ai} />);
  expect(screen.getByRole('status')).toHaveTextContent(
    'Claude limit reached. New work continues at Mon 18:40.',
  );
  expect(formatMoment(resetsAt, new Date(2026, 0, 5, 9))).toBe('18:40');
});

it('says first that nothing can be saved, whatever else is wrong', () => {
  const connection = { state: 'offline', storage: 'memory', retry: nothing, signIn: nothing } as const;
  const { rerender } = show(<StatusBanner connection={connection} />);
  const banner = screen.getByRole('status');
  expect(banner).toHaveTextContent('No internet, and this browser cannot save anything right now.');
  expect(banner).not.toHaveTextContent('stays readable');
  rerender(<StatusBanner connection={{ ...connection, state: 'login' }} />);
  expect(screen.getByRole('status')).toHaveTextContent(
    'Your session has ended, and this browser cannot save',
  );
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
});

it('moves between tabs with the arrow keys', async () => {
  const onChange = vi.fn();
  const options = [
    { value: 'open', label: 'Open' },
    { value: 'solved', label: 'Solved' },
  ] as const;
  show(<Tabs<'open' | 'solved'> label="Filter" options={options} value="open" onChange={onChange} />);
  await userEvent.tab();
  await userEvent.keyboard('{ArrowRight}');
  expect(onChange).toHaveBeenCalledWith('solved');
});

it('spreads labels inside the line and leaves some out when there are too many', () => {
  expect(spreadLabels([0, 5, 340, 350], 350, 26)).toEqual([13, 39, 311, 337]);
  const crowded = spreadLabels(
    Array.from({ length: 40 }, (_, i) => i * 5),
    200,
    26,
  );
  const shown = crowded.filter((x) => x !== null);
  expect(shown.length).toBeLessThanOrEqual(7);
  shown.forEach((x, i) => {
    expect(x).toBeGreaterThanOrEqual(13);
    expect(x).toBeLessThanOrEqual(187);
    if (i > 0) expect(x - (shown[i - 1] as number)).toBeGreaterThanOrEqual(26);
  });
});
