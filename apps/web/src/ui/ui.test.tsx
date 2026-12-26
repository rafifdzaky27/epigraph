import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactElement, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { clueLabels } from './clue-labels';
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
  expect(screen.queryByRole('link', { name: /Recap$/ })).toBeNull();
  rerender(<ChapterRow chapter={{ ...chapter, read: true, recapState: 'ready' }} {...props} />);
  expect(screen.getByRole('link', { name: /Recap$/ })).toHaveAttribute('href', '/recap');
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
  expect(banner).toHaveTextContent(
    'No connection to Epigraph, and this browser cannot save anything right now.',
  );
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

it('puts the number of a clue above its mark, and joins numbers that have no room', () => {
  const at = (...xs: number[]) => xs.map((x) => ({ x, text: String(x) }));
  expect(clueLabels(at(50, 200), 350)).toEqual(at(50, 200));
  expect(clueLabels(at(28, 40, 45, 200), 350)).toEqual([
    { x: 36.5, text: '28\u201345' },
    { x: 200, text: '200' },
  ]);
  const crowded = clueLabels(at(...Array.from({ length: 40 }, (_, i) => i * 5)), 200);
  crowded.forEach(({ x, text }, i) => {
    const before = crowded[i - 1];
    if (before) expect(x - before.x).toBeGreaterThan(((text.length + before.text.length) * 9) / 2);
  });
  const [edge] = clueLabels(at(349), 350);
  expect(edge?.x).toBeLessThan(350);
});

it('ticks with a tap on the text where a chapter has no other use for it', async () => {
  const onToggle = vi.fn();
  show(<ChapterRow chapter={chapter} onToggle={onToggle} />);
  await userEvent.click(screen.getByText('Chapter 7'));
  expect(onToggle).toHaveBeenCalledOnce();
});
