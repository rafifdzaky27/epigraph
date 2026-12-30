import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PictureViewer } from './picture-viewer';

const onClose = vi.fn();
const picture = {
  id: 'a',
  src: '/a.webp',
  width: 300,
  height: 200,
  alt: 'A lamp',
  caption: 'Lamp',
  source: 'Me',
};

const finger = (type: 'Down' | 'Move' | 'Up' | 'Cancel', x: number, y: number, more = {}) =>
  fireEvent[`pointer${type}`](screen.getByRole('button', { name: 'Show the largest size' }), {
    pointerId: 1,
    isPrimary: true,
    pointerType: 'touch',
    clientX: x,
    clientY: y,
    ...more,
  });
/** Slowly, so that only the way counts. */
const swipe = (x: number, y: number, more = {}) => {
  finger('Down', 100, 100, more);
  vi.advanceTimersByTime(2000);
  finger('Move', 100 + x / 2, 100 + y / 2, more);
  finger('Move', 100 + x, 100 + y, more);
};
const away = () => screen.getByRole('dialog').style.getPropertyValue('--away');

beforeEach(() => {
  vi.useFakeTimers();
  onClose.mockClear();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  render(<PictureViewer pictures={[picture]} onClose={onClose} />);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([200, -200])('closes after a swipe of %i pixels', (y) => {
  swipe(10, y);
  expect(Number(away())).toBeGreaterThan(0.5);
  finger('Up', 110, 100 + y);
  expect(onClose).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(200));
  expect(onClose).toHaveBeenCalledOnce();
});

it('stays after a short way, a way that the browser took over, and one to the side', () => {
  swipe(0, 60);
  finger('Up', 100, 160);
  expect(away()).toBe('0');
  swipe(0, 200);
  finger('Cancel', 100, 300);
  expect(away()).toBe('0');
  swipe(200, 150);
  finger('Up', 300, 250);
  expect(away()).toBe('0');
  act(() => vi.advanceTimersByTime(500));
  expect(onClose).not.toHaveBeenCalled();
});

it('takes a swipe for no tap, and a tap for no swipe', () => {
  const button = screen.getByRole('button', { name: 'Show the largest size' });
  swipe(0, 60);
  finger('Up', 100, 160);
  fireEvent.click(button);
  expect(button).toBeInTheDocument();
  finger('Down', 100, 100);
  finger('Up', 102, 101);
  fireEvent.click(button);
  expect(screen.getByRole('button', { name: 'Show the whole picture' })).toBeInTheDocument();
});

it('leaves the mouse to the buttons', () => {
  swipe(0, 200, { pointerType: 'mouse' });
  finger('Up', 100, 300, { pointerType: 'mouse' });
  act(() => vi.advanceTimersByTime(500));
  expect(onClose).not.toHaveBeenCalled();
});
