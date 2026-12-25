import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { cloneElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { QuestionField, SearchField, TextField } from './fields';
import { openKeyboard } from './typing';

const nothing = () => undefined;
afterEach(() => vi.useRealTimers());

it.each([
  ['a text field', <TextField key="1" label="Field" value="" onChange={nothing} />],
  ['a text field with lines', <TextField key="2" label="Field" value="" onChange={nothing} multiline />],
  [
    'the question field',
    <QuestionField key="3" placeholder="Field" value="" onChange={nothing} onSubmit={nothing} />,
  ],
  ['the search field', <SearchField key="4" placeholder="Field" value="" onChange={nothing} />],
])('takes the focus off %s before it goes away, and not before', async (_, element) => {
  const { rerender } = render(<div>{element}</div>);
  const field = screen.getByLabelText('Field');
  await userEvent.click(field);
  const left = vi.fn(() => field.isConnected);
  field.addEventListener('blur', left);
  rerender(<div>{cloneElement(element, { value: 'Typed' })}</div>);
  expect(left).not.toHaveBeenCalled();
  rerender(<div />);
  expect(left).toHaveReturnedWith(true);
});

it('does not wait for ever for a field that never comes', () => {
  vi.useFakeTimers();
  openKeyboard('', nothing);
  openKeyboard('', nothing);
  expect(document.querySelectorAll('input')).toHaveLength(1);
  vi.advanceTimersByTime(6000);
  expect(document.querySelectorAll('input')).toHaveLength(0);
});

it('gives up when the reader closes the keyboard', () => {
  openKeyboard('', nothing);
  (document.activeElement as HTMLElement).blur();
  expect(document.querySelectorAll('input')).toHaveLength(0);
});
