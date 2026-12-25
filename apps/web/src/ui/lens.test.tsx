import { fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { paths } from '../routes';
import { type LensState, spring } from './lens';
import { BottomNav } from './navigation';
import type { Tab } from './route-frame';

const { book } = fixtureIds;
const WIDTH = 70;

/** jsdom has no layout: five tabs beside each other, 70 px wide. */
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout'],
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const at = [...document.querySelectorAll('[data-tab]')].indexOf(this);
    return new DOMRect(Math.max(0, at) * WIDTH, 700, WIDTH, 60);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const Shell = () => {
  const last = useLocation().pathname.split('/')[3];
  return (
    <>
      <BottomNav bookId={book} active={(last ?? 'home') as Tab} />
      <Outlet />
    </>
  );
};

const open = () => {
  const router = createMemoryRouter([{ path: '*', element: <Shell /> }], {
    initialEntries: [paths.bookHome(book)],
  });
  render(<RouterProvider router={router} />);
  return router;
};

const lensAt = () => {
  const lens = document.querySelector<HTMLElement>('[class*="lens"]');
  return Number(/translateX\(([-\d.e]+)%/.exec(lens?.style.transform ?? '')?.[1]) / 100;
};
const link = (name: string) => screen.getByRole('link', { name });
const frames = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const middle = (tab: number) => (tab + 0.5) * WIDTH;

const drag = (from: number, to: number) => {
  fireEvent.pointerDown(link('Home'), { pointerId: 1, button: 0, clientX: from });
  for (let step = 1; step <= 10; step += 1) {
    fireEvent.pointerMove(link('Home'), { pointerId: 1, clientX: from + ((to - from) * step) / 10 });
    frames(16);
  }
};

it('settles on the tab without passing it by, on slow and fast screens', () => {
  for (const frame of [1 / 120, 1 / 60, 1 / 20]) {
    const state: LensState = { at: 0, speed: 0, lift: 0 };
    let furthest = 0;
    for (let time = 0; time < 0.6; time += frame) {
      spring(state, 3, frame);
      furthest = Math.max(furthest, state.at);
    }
    expect(state.at).toBeCloseTo(3, 1);
    expect(furthest).toBeLessThan(3.01);
  }
});

it('stays under the finger, then opens the nearest tab', () => {
  const router = open();
  drag(middle(0) + 10, middle(2) + 25);
  expect(lensAt()).toBeCloseTo(2 + 15 / WIDTH, 2);
  expect(router.state.location.pathname).toBe(paths.bookHome(book));
  fireEvent.pointerUp(link('Home'), { pointerId: 1, clientX: middle(2) + 25 });
  frames(1000);
  expect(router.state.location.pathname).toBe(paths.ask(book));
  expect(lensAt()).toBe(2);
  expect(link('Ask')).toHaveAttribute('aria-current', 'page');
});

it('goes back when the system takes the finger away', () => {
  const router = open();
  drag(middle(0), middle(3));
  fireEvent.pointerCancel(link('Home'), { pointerId: 1 });
  frames(1000);
  expect(lensAt()).toBe(0);
  expect(router.state.location.pathname).toBe(paths.bookHome(book));
});

it('leaves a small movement to the link, and slides there', () => {
  const router = open();
  fireEvent.pointerDown(link('Cards'), { pointerId: 1, button: 0, clientX: middle(3) });
  fireEvent.pointerMove(link('Cards'), { pointerId: 1, clientX: middle(3) + 5 });
  fireEvent.pointerUp(link('Cards'), { pointerId: 1, clientX: middle(3) + 5 });
  expect(lensAt()).toBe(0);
  fireEvent.click(link('Cards'));
  frames(100);
  expect(lensAt()).toBeGreaterThan(0);
  expect(lensAt()).toBeLessThan(3);
  frames(1000);
  expect(lensAt()).toBe(3);
  expect(router.state.location.pathname).toBe(paths.cards(book));
});

it('does not open the tab under the finger as well when a drag ends on it', () => {
  const router = open();
  drag(middle(0), middle(2));
  fireEvent.pointerUp(link('Home'), { pointerId: 1, clientX: middle(2) });
  fireEvent.click(link('Home'));
  frames(1000);
  expect(router.state.location.pathname).toBe(paths.ask(book));
});

it('jumps without a slide for a reader who wants less motion', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  open();
  fireEvent.click(link('Mysteries'));
  frames(40);
  expect(lensAt()).toBe(4);
  vi.unstubAllGlobals();
});
