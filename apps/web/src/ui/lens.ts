import { type PointerEvent, useLayoutEffect, useMemo, useRef } from 'react';

/** Movement of the glass lens in the navigation. All positions count in tabs, so 1.5 is between the 2nd and 3rd. */
export interface LensState {
  at: number;
  /** Tabs per second. */
  speed: number;
  /** 0 lies in the bar, 1 is lifted out of it by a finger. */
  lift: number;
}

/** Settles in about 0.4 s. Critical damping: it arrives without swinging back. */
const PULL = 17;
const LONGEST_STEP = 1 / 120;

export const spring = (state: LensState, target: number, seconds: number): void => {
  for (let left = Math.min(seconds, 0.1); left > 0; left -= LONGEST_STEP) {
    const step = Math.min(left, LONGEST_STEP);
    state.speed += (PULL * PULL * (target - state.at) - 2 * PULL * state.speed) * step;
    state.at += state.speed * step;
  }
};

/** Moves `value` towards `goal`, faster with a higher `rate`, the same on every screen frequency. */
const approach = (value: number, goal: number, rate: number, seconds: number) =>
  goal + (value - goal) * Math.exp(-rate * seconds);

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How far a finger moves before it drags the lens instead of tapping a tab. */
const DRAG_FROM = 8;

interface Drag {
  pointer: number;
  /** Where the finger went down, and where it is, in tabs. */
  from: number;
  now: number;
  /** Size of a tab in pixels. */
  size: number;
  start: number;
  /** Between the finger and the middle of the lens. */
  offset: number;
  /** The finger went down on the lens, so it stays exactly where it was taken. */
  held: boolean;
  moving: boolean;
}

export interface LensOptions {
  count: number;
  /** Null when no tab is open. Then there is no lens. */
  active: number | null;
  axis: 'x' | 'y';
  /** After a drag. A tap opens its link by itself. */
  onOpen(index: number): void;
}

const lessMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * Draws the lens and the tabs under it on every frame, past React. Tabs get `--lit`: 1 under the lens, 0 from
 * half a tab away. The place of the lens belongs to this hook, not to the address, so it is already at the new tab
 * while the screen behind that tab is loading.
 */
export const useLens = ({ count, active, axis, onOpen }: LensOptions) => {
  const bar = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLSpanElement>(null);
  const open = useRef(onOpen);
  open.current = onOpen;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `active` is only where it starts.
  const engine = useMemo(() => {
    const state: LensState = { at: active ?? 0, speed: 0, lift: 0 };
    let target = active;
    let drag: Drag | null = null;
    let swallowClick = false;
    let frame = 0;
    let last = 0;

    const draw = () => {
      const shown = target !== null || drag?.moving;
      const calm = lessMotion();
      const stretch = calm ? 0 : Math.min(0.16, Math.abs(state.speed) * 0.016);
      const along = (1 + 0.08 * state.lift) * (1 + stretch);
      const across = (1 + 0.14 * state.lift) * (1 - stretch * 0.5);
      if (lens.current) {
        const { style } = lens.current;
        style.transform =
          axis === 'x'
            ? `translateX(${state.at * 100}%) scale(${along}, ${across})`
            : `translateY(calc(${state.at} * (100% + var(--tab-gap)))) scale(${across}, ${along})`;
        style.opacity = shown ? '1' : '0';
        style.setProperty('--lift', String(state.lift));
      }
      bar.current?.querySelectorAll<HTMLElement>('[data-tab]').forEach((tab, index) => {
        const near = shown ? Math.max(0, 1 - Math.abs(state.at - index)) : 0;
        // Between two tabs none is lit. Two half ones look like a fault.
        const lit = clamp((near - 0.5) / 0.35, 0, 1);
        tab.style.setProperty('--lit', lit.toFixed(3));
        tab.style.setProperty('--grow', (1 + 0.1 * near * state.lift).toFixed(3));
      });
    };

    const tick = (time: number) => {
      const seconds = clamp((time - last) / 1000, 0.001, 0.1);
      last = time;
      const calm = lessMotion();
      if (drag?.moving) {
        if (!drag.held) drag.offset = calm ? 0 : approach(drag.offset, 0, 20, seconds);
        const before = state.at;
        state.at = clamp(drag.now + drag.offset, 0, count - 1);
        state.speed = approach(state.speed, (state.at - before) / seconds, 22, seconds);
      } else if (target !== null) {
        if (calm) Object.assign(state, { at: target, speed: 0 });
        else spring(state, target, seconds);
      }
      const travels = target !== null && Math.abs(target - state.at) > 0.12;
      state.lift = calm ? 0 : approach(state.lift, drag?.moving || travels ? 1 : 0, 14, seconds);

      const rests =
        !drag?.moving &&
        state.lift < 0.01 &&
        (target === null || (Math.abs(target - state.at) < 0.002 && Math.abs(state.speed) < 0.02));
      if (rests) Object.assign(state, { at: target ?? state.at, speed: 0, lift: 0 });
      draw();
      frame = rests ? 0 : requestAnimationFrame(tick);
    };

    const run = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const goTo = (index: number | null) => {
      // It appears where it is needed, and slides only from a tab to another.
      if (target === null && index !== null && !drag?.moving) state.at = index;
      target = index;
      if (index === null) state.speed = 0;
      run();
    };

    const place = (event: PointerEvent) => (axis === 'x' ? event.clientX : event.clientY);

    const release = (event: PointerEvent, opens: boolean) => {
      if (drag?.pointer !== event.pointerId) return;
      const moved = drag.moving;
      drag = null;
      if (!moved) return;
      swallowClick = true;
      setTimeout(() => {
        swallowClick = false;
      }, 60);
      if (opens) {
        const nearest = Math.round(state.at);
        target = nearest;
        open.current(nearest);
      }
      run();
    };

    return {
      draw,
      goTo,
      stop: () => {
        cancelAnimationFrame(frame);
        frame = 0;
      },
      handlers: {
        onPointerDown: (event: PointerEvent) => {
          if (drag || event.button !== 0) return;
          const tabs = bar.current?.querySelectorAll('[data-tab]');
          const first = tabs?.[0]?.getBoundingClientRect();
          const second = tabs?.[1]?.getBoundingClientRect();
          if (!first || !second) return;
          const size = axis === 'x' ? second.left - first.left : second.top - first.top;
          const middle = axis === 'x' ? first.left + first.width / 2 : first.top + first.height / 2;
          const from = (place(event) - middle) / size;
          const offset = target === null ? 0 : state.at - from;
          drag = {
            pointer: event.pointerId,
            from,
            now: from,
            size,
            start: place(event),
            offset,
            held: Math.abs(offset) <= 0.5,
            moving: false,
          };
        },
        onPointerMove: (event: PointerEvent) => {
          if (drag?.pointer !== event.pointerId) return;
          const way = place(event) - drag.start;
          drag.now = drag.from + way / drag.size;
          if (drag.moving || Math.abs(way) < DRAG_FROM) return;
          if (target === null) state.at = clamp(drag.now, 0, count - 1);
          drag.moving = true;
          bar.current?.setPointerCapture?.(event.pointerId);
          run();
        },
        onPointerUp: (event: PointerEvent) => release(event, true),
        /** The system took the finger, for example to scroll. The lens goes back. */
        onPointerCancel: (event: PointerEvent) => release(event, false),
        onClickCapture: (event: React.MouseEvent) => {
          if (!swallowClick) return;
          event.preventDefault();
          event.stopPropagation();
        },
      },
    };
  }, [axis, count]);

  useLayoutEffect(() => {
    engine.draw();
    return engine.stop;
  }, [engine]);
  useLayoutEffect(() => engine.goTo(active), [engine, active]);

  return { bar, lens, handlers: engine.handlers, goTo: engine.goTo };
};
