import type { Id } from '@epigraph/shared';
import { type Fold, foldOf, type Point } from './fold';
import type { Layout } from './layout';
import styles from './reader.module.css';

/** One turn of a chapter: a page, or two side by side. */
export interface Spread {
  chapterId: Id;
  turn: number;
}

const CAST = 34;
const LIFT = 70;

const polygon = (points: readonly Point[], left = 0): string =>
  points.length < 3
    ? 'polygon(0 0)'
    : `polygon(${points.map(({ x, y }) => `${(x - left).toFixed(1)}px ${y.toFixed(1)}px`).join(',')})`;

const piece = (parent: HTMLElement, name: string | undefined): HTMLElement => {
  const element = document.createElement('div');
  if (name) element.className = name;
  parent.append(element);
  return element;
};

/**
 * The sheet of paper that turns. The strip can show only one place at a time, so the pages on the sheet are copies of
 * its chapters. They are made while the reader reads, and a turn then only moves them.
 */
export const createCurl = (paper: HTMLElement, strip: HTMLElement) => {
  const lift = piece(paper, styles.lift);
  const front = piece(paper, styles.sheet);
  const cast = piece(paper, styles.cast);
  const back = piece(paper, styles.sheet);
  const leaf = piece(back, styles.leaf);
  const pages = { front: piece(front, styles.strip), back: piece(leaf, styles.strip) };
  const shade = piece(back, styles.shade);
  const copies = { front: new Map<Id, HTMLElement>(), back: new Map<Id, HTMLElement>() };
  let size = { width: 1, height: 1, spine: 0 };

  const copyOf = (side: 'front' | 'back', chapterId: Id): HTMLElement | null => {
    const known = copies[side].get(chapterId);
    if (known) return known;
    const section = strip.querySelector(`[data-flow="${chapterId}"]`)?.parentElement;
    if (!section) return null;
    const copy = section.cloneNode(true) as HTMLElement;
    copy.inert = true;
    copy.removeAttribute('aria-label');
    copy.style.left = '0';
    copy.style.visibility = '';
    for (const flow of copy.querySelectorAll('[data-flow]')) flow.removeAttribute('data-flow');
    for (const image of copy.querySelectorAll('img')) image.decoding = 'sync';
    pages[side].append(copy);
    copies[side].set(chapterId, copy);
    return copy;
  };

  const show = (side: 'front' | 'back', { chapterId, turn }: Spread, layout: Layout): boolean => {
    const copy = copyOf(side, chapterId);
    for (const [id, element] of copies[side]) element.style.display = id === chapterId ? '' : 'none';
    pages[side].style.left = `${layout.margin}px`;
    pages[side].style.transform = `translate3d(${-turn * layout.step}px, 0, 0)`;
    return copy !== null;
  };

  return {
    /** Makes the copies that the next turn needs, and drops the others. */
    prepare(wanted: { front: readonly Id[]; back: readonly Id[] }) {
      for (const side of ['front', 'back'] as const) {
        for (const [id, element] of copies[side]) {
          if (wanted[side].includes(id)) continue;
          element.remove();
          copies[side].delete(id);
        }
        for (const id of wanted[side]) copyOf(side, id);
      }
    },
    /** The chapters look different now. */
    forget() {
      for (const side of [copies.front, copies.back]) {
        for (const element of side.values()) element.remove();
        side.clear();
      }
    },
    /** Shows a sheet with these pages. `behind` is on its back, and one page shows through where there is none. */
    begin(ahead: Spread, behind: Spread | null, layout: Layout): typeof size | null {
      const { width, height } = paper.getBoundingClientRect();
      size = { width, height, spine: behind ? width / 2 : 0 };
      if (!show('front', ahead, layout) || !show('back', behind ?? ahead, layout)) return null;
      const left = 2 * size.spine - width;
      back.style.left = `${left}px`;
      back.style.width = `${width - size.spine}px`;
      back.style.transformOrigin = `${-left}px 0`;
      back.toggleAttribute('data-through', behind === null);
      cast.style.left = `${left - CAST}px`;
      cast.style.transformOrigin = `${CAST - left}px 0`;
      paper.toggleAttribute('data-turning', true);
      return size;
    },
    draw(edge: number, lean: number): Fold {
      const { width, height, spine } = size;
      const fold = foldOf(size, edge, lean);
      const matrix = `matrix(${fold.matrix.map((value) => value.toFixed(5)).join(',')})`;
      const folded = width - fold.x;
      front.style.clipPath = polygon(fold.flat);
      back.style.clipPath = polygon(fold.back, 2 * spine - width);
      back.style.transform = matrix;
      cast.style.transform = matrix;
      // The shadows grow with the part that is lifted, and go when the sheet lies on the other side.
      const strength = Math.min(1, folded / 60) * Math.min(1, (fold.x - spine) / 60 + 0.15);
      cast.style.opacity = strength.toFixed(3);
      lift.style.opacity = strength.toFixed(3);
      lift.style.width = `${Math.min(LIFT, 12 + folded)}px`;
      lift.style.transform = `translate(${fold.x}px, ${-height / 2}px) rotate(${fold.angle}rad)`;
      const bend = Math.min(120, Math.max(24, folded));
      shade.style.width = `${bend}px`;
      shade.style.transform = `translate(${width - fold.x - bend}px, ${-height / 2}px) rotate(${-fold.angle}rad)`;
      return fold;
    },
    end() {
      paper.removeAttribute('data-turning');
    },
  };
};
export type Curl = ReturnType<typeof createCurl>;
