import type { BookPiece } from '@epigraph/shared';

/**
 * Between places in the text and places on the screen. A paragraph has the offset of its first character in
 * `data-at`, and holds nothing but its own characters.
 */

const paragraphsOf = (flow: HTMLElement) => [...flow.querySelectorAll<HTMLElement>('[data-at]')];
const startOf = (paragraph: HTMLElement) => Number(paragraph.dataset.at);

/** The box of one character. A space at the end of a line has none, so the next one stands in for it. */
const boxAt = (paragraph: HTMLElement, local: number): DOMRect | null => {
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  let left = local;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (left >= node.length) {
      left -= node.length;
      continue;
    }
    const range = document.createRange();
    for (; left < node.length; left += 1) {
      range.setStart(node, left);
      range.setEnd(node, left + 1);
      const box = range.getClientRects?.()[0];
      if (box && box.height > 0) return box;
    }
    left = 0;
  }
  return null;
};

/** The box of the character at an offset of the chapter. Null after the last one. */
export const boxOfOffset = (flow: HTMLElement, offset: number): DOMRect | null => {
  const paragraph = paragraphsOf(flow).findLast((item) => startOf(item) <= offset);
  return paragraph ? boxAt(paragraph, offset - startOf(paragraph)) : null;
};

/** The first of a sorted row for which `is` holds, or its length. */
const firstWhere = (length: number, is: (at: number) => boolean): number => {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (is(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
};

/** The offset of the first character that is not before a place, such as the top of a page. */
export const firstOffset = (flow: HTMLElement, isBefore: (box: DOMRect) => boolean): number | null => {
  const paragraphs = paragraphsOf(flow);
  const at = firstWhere(paragraphs.length, (index) => {
    const boxes = paragraphs[index]?.getClientRects();
    const last = boxes?.[boxes.length - 1];
    return last !== undefined && !isBefore(last);
  });
  const paragraph = paragraphs[at];
  if (!paragraph) return null;
  const local = firstWhere(paragraph.textContent?.length ?? 0, (index) => {
    const box = boxAt(paragraph, index);
    return box === null || !isBefore(box);
  });
  return startOf(paragraph) + local;
};

/** The place in the text under a point of the screen. */
export const offsetAtPoint = (x: number, y: number): { paragraph: HTMLElement; local: number } | null => {
  const at = document.caretPositionFromPoint?.(x, y);
  // Safari before 26.2 only knows the older name.
  const old = at ? null : document.caretRangeFromPoint?.(x, y);
  const node = at?.offsetNode ?? old?.startContainer;
  const inside = at?.offset ?? old?.startOffset ?? 0;
  const paragraph = node?.parentElement?.closest<HTMLElement>('[data-at]');
  if (!node || !paragraph) return null;
  return { paragraph, local: localOffset(paragraph, node, inside) };
};

/** Counts the characters of a paragraph before a point in one of its nodes. */
export const localOffset = (paragraph: HTMLElement, node: Node, inside: number): number => {
  const range = document.createRange();
  range.setStart(paragraph, 0);
  range.setEnd(node, inside);
  return range.toString().length;
};

const SENTENCE_END = /[.!?…]["”’')]*(?=\s|$)/u;
const LONGEST_LINE = 200;

/** The first whole sentence of a page, or what fits of it, to recognise a bookmark by. */
export const lineAt = (pieces: readonly BookPiece[], from: number): string => {
  // A page that starts with the text, after pages with only the title, is saved as its second letter.
  const offset = from === 1 ? 0 : from;
  let at = 0;
  for (const piece of pieces) {
    if (piece.type !== 'text') continue;
    const end = at + piece.text.length;
    if (offset < end) {
      let rest = piece.text.slice(Math.max(0, offset - at));
      const isInside = offset > at && !/[.!?…]["”’')]*\s*$/u.test(piece.text.slice(0, offset - at));
      const cut = isInside ? SENTENCE_END.exec(rest) : null;
      if (cut && cut.index + cut[0].length + 1 < rest.length) rest = rest.slice(cut.index + cut[0].length);
      rest = rest.trim();
      const sentence = SENTENCE_END.exec(rest);
      const line = sentence ? rest.slice(0, sentence.index + sentence[0].length) : rest;
      if (line.length <= LONGEST_LINE) return line;
      return `${line.slice(0, LONGEST_LINE).replace(/\s+\S*$/u, '')}…`;
    }
    at = end;
  }
  return '';
};
