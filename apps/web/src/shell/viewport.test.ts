import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isKeyboardOpen, missingStrip, watchViewport } from './viewport';

const root = document.documentElement;
const view = Object.assign(new EventTarget(), { height: 852, offsetTop: 0, scale: 1 });
let stop = () => {};

const see = (height: number, offsetTop = 0) => {
  Object.assign(view, { height, offsetTop });
  view.dispatchEvent(new Event('resize'));
};
const field = () => {
  const input = document.body.appendChild(document.createElement('input'));
  input.focus();
  return input;
};
const covered = () => root.style.getPropertyValue('--keyboard');

beforeEach(() => {
  Object.assign(view, { height: 852, offsetTop: 0, scale: 1 });
  vi.stubGlobal('innerHeight', 852);
  vi.stubGlobal('visualViewport', view);
  vi.stubGlobal('scrollTo', vi.fn());
  stop = watchViewport();
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('counts a low window as a keyboard only from a field, and until the height is back', () => {
  const seen = { full: 852, visible: 475, editing: true, open: false };
  expect(isKeyboardOpen(seen)).toBe(true);
  expect(isKeyboardOpen({ ...seen, editing: false })).toBe(false);
  expect(isKeyboardOpen({ ...seen, editing: false, open: true })).toBe(true);
  expect(isKeyboardOpen({ ...seen, visible: 852, open: true })).toBe(false);
  expect(isKeyboardOpen({ ...seen, visible: 852 - 69 })).toBe(false);
});

it('gives the styles the covered height, and takes it back when the keyboard closes', () => {
  const input = field();
  expect(root).not.toHaveAttribute('data-keyboard');
  see(475);
  expect(root).toHaveAttribute('data-keyboard');
  expect(covered()).toBe('377px');
  see(475, 200);
  expect(covered()).toBe('177px');
  expect(root.style.getPropertyValue('--view-top')).toBe('200px');
  input.blur();
  see(475, 200);
  expect(root).toHaveAttribute('data-keyboard');
  see(852, 24);
  expect(root).not.toHaveAttribute('data-keyboard');
  expect(covered()).toBe('0px');
  expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
});

it('leaves the navigation alone for the bar above a hardware keyboard', () => {
  field();
  see(852 - 69);
  expect(root).not.toHaveAttribute('data-keyboard');
});

it('sees a keyboard that makes the window itself lower, without covering anything twice', () => {
  field();
  vi.stubGlobal('innerHeight', 475);
  see(475);
  expect(root).toHaveAttribute('data-keyboard');
  expect(covered()).toBe('0px');
});

it('knows on which side an installed app misses a strip of the screen', () => {
  expect(missingStrip({ screen: 852, window: 852, safeTop: 59 })).toBeNull();
  expect(missingStrip({ screen: 852, window: 793, safeTop: 59 })).toBe('bottom');
  expect(missingStrip({ screen: 852, window: 793, safeTop: 0 })).toBe('top');
  expect(missingStrip({ screen: 1194, window: 597, safeTop: 0 })).toBeNull();
});

it('measures again on the way back to the app, where the keyboard closed without a word', () => {
  vi.useFakeTimers();
  const input = field();
  see(475);
  expect(root).toHaveAttribute('data-keyboard');
  input.blur();
  Object.assign(view, { height: 852, offsetTop: 0 });
  window.dispatchEvent(new Event('pageshow'));
  vi.advanceTimersByTime(2000);
  expect(root).not.toHaveAttribute('data-keyboard');
  expect(root.style.getPropertyValue('--nudge')).toBe('0px');
  vi.useRealTimers();
});
