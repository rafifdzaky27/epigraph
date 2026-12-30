import { type AnyNode, type Document, isTag, isText } from 'domhandler';
import type { Look, LookOf } from './look';
import { attribute, collapseSpace, descendants, localName, resolvePath } from './markup';

export type TextStyle = 'italic' | 'bold' | 'caps' | 'super' | 'sub';

/** What a reader sees of a block besides its words. Only there when the styles were asked for. */
export interface BlockLook {
  /** Sorted by `start`. Different styles may overlap. */
  styles: { start: number; end: number; style: TextStyle }[];
  align: 'start' | 'center' | 'end';
  indent: boolean;
  /** How far in it stands, in letters about. */
  inset: number;
  /** Empty space above, in lines. */
  above: number;
  hidden: boolean;
}

export interface Block {
  text: string;
  /** 1 to 6 for a heading element, 0 for everything else. */
  heading: number;
  look?: BlockLook;
}

export interface ContentImage {
  path: string;
  alt: string | null;
  /** Number of blocks before the picture. */
  after: number;
}

/** A line across the page, or a row of stars that is drawn as one. */
export interface ContentRule {
  after: number;
}

export interface Content {
  blocks: Block[];
  images: ContentImage[];
  /** Element id to the number of blocks before the element. */
  anchors: Map<string, number>;
  /** `epub:type` values of the body and of sections that hold the whole text of the file. */
  types: Set<string>;
  /** Number of blocks that are mostly a link to another file, like the lines of a contents page. */
  linked: number;
  /** Empty unless the styles were asked for. */
  rules: ContentRule[];
}

const BLOCK = new Set(
  [
    'address article aside blockquote body caption center dd div dl dt fieldset figcaption figure footer',
    'h1 h2 h3 h4 h5 h6 header hr li main ol p pre section table tbody tfoot thead tr ul',
  ]
    .join(' ')
    .split(' '),
);
const SKIPPED = new Set(['head', 'nav', 'noscript', 'rp', 'rt', 'script', 'style', 'template', 'title']);

const MAX_STYLES = 2000;
/** The space of an empty paragraph that stands between two scenes. */
const EMPTY_LINE = 1.4;

interface Run {
  start: number;
  end: number;
  look: Look;
}

const stylesOf = (look: Look): TextStyle[] => [
  ...(look.italic ? (['italic'] as const) : []),
  ...(look.bold ? (['bold'] as const) : []),
  ...(look.caps ? (['caps'] as const) : []),
  ...(look.raise ? [look.raise] : []),
];

/**
 * Finds the places of a raw text in the same text after `collapseSpace`, or in several lines of it. Both hold the
 * same letters in the same order, so counting them is enough.
 */
const placeRuns = (raw: string, text: string, runs: readonly Run[]): BlockLook['styles'] => {
  const isLetter = (char: string) => !/[\s\u00a0\u00ad\u200b\ufeff]/.test(char);
  const placed: BlockLook['styles'] = [];
  let at = 0;
  let to = 0;
  /** Moves to the first letter of the text that belongs to `goal` or to something after it. */
  const move = (goal: number) => {
    for (; at < goal; at += 1) {
      if (!isLetter(raw[at] as string)) continue;
      while (to < text.length && !isLetter(text[to] as string)) to += 1;
      to += 1;
    }
  };
  for (const { start, end, look } of runs) {
    move(start);
    let from = to;
    while (from < text.length && !isLetter(text[from] as string)) from += 1;
    move(end);
    if (to <= from) continue;
    for (const style of stylesOf(look)) {
      const before = placed.findLast((other) => other.style === style);
      // Only a space between the two.
      if (before && text.slice(before.end, from).trim() === '') before.end = to;
      else if (placed.length < MAX_STYLES) placed.push({ start: from, end: to, style });
    }
  }
  return placed.sort((a, b) => a.start - b.start);
};

/**
 * Turns one XHTML document into paragraphs, and notes where pictures and element ids are. With `lookOf` it also
 * tells how each paragraph looks. The paragraphs themselves are the same with and without it.
 */
export const extractContent = (document: Document, path: string, lookOf?: LookOf): Content => {
  const content: Content = {
    blocks: [],
    images: [],
    anchors: new Map(),
    types: new Set(),
    linked: 0,
    rules: [],
  };
  const typed: { types: string[]; end: number }[] = [];
  let buffer = '';
  let heading = 0;
  /** Kept apart, because searching a long buffer again for every picture would block the server. */
  let hasText = false;
  let isLink = false;
  let linkLength = 0;

  /** What the parents hand down. */
  let look: Look = {};
  /** How far in the open blocks stand. */
  let inset = 0;
  let above = 0;
  let runs: Run[] = [];

  const lookOfPart = (raw: string, offset: number, text: string): BlockLook => {
    const own = runs
      .map((run) => ({ ...run, start: run.start - offset, end: run.end - offset }))
      .filter((run) => run.end > 0 && run.start < raw.length)
      .map((run) => ({ ...run, start: Math.max(0, run.start), end: Math.min(raw.length, run.end) }));
    const shown = {
      styles: own.length > 0 ? placeRuns(raw, text, own) : [],
      align: look.align ?? ('start' as const),
      indent: look.indent ?? true,
      inset,
      above,
      hidden: look.hidden ?? false,
    };
    above = 0;
    return shown;
  };

  const flush = () => {
    const before = content.blocks.length;
    let offset = 0;
    for (const part of buffer.split(/(\n[ \t]*\n)/)) {
      const text = part.split('\n').map(collapseSpace).filter(Boolean).join('\n');
      if (text) {
        content.blocks.push({ text, heading, ...(lookOf && { look: lookOfPart(part, offset, text) }) });
      }
      offset += part.length;
    }
    runs = [];
    const added = content.blocks.slice(before).reduce((sum, { text }) => sum + text.length, 0);
    if (added > 0 && linkLength * 2 > added) content.linked += 1;
    linkLength = 0;
    hasText = false;
    buffer = '';
  };
  const picture = (href: string | undefined, alt: string | undefined) => {
    const target = href ? resolvePath(path, href) : null;
    if (!target) return;
    const after = content.blocks.length + (hasText ? 1 : 0);
    content.images.push({ path: target, alt: collapseSpace(alt ?? '').slice(0, 500) || null, after });
  };

  // `close` entries end a block after its children were visited.
  const stack: (
    | { node: AnyNode }
    | { endLink: true }
    | { close: number; types: string[] }
    | { look: Look; inset: number; below: number; emptyFrom: number | null }
  )[] = [...document.children].reverse().map((node) => ({ node }));
  for (let next = stack.pop(); next; next = stack.pop()) {
    if ('close' in next) {
      flush();
      heading = next.close;
      if (next.types.length > 0) typed.push({ types: next.types, end: content.blocks.length });
      continue;
    }
    if ('endLink' in next) {
      isLink = false;
      continue;
    }
    if ('look' in next) {
      look = next.look;
      inset = next.inset;
      above = Math.max(above, next.below);
      const isEmpty = next.emptyFrom === content.blocks.length + content.images.length;
      if (isEmpty) above = Math.max(above, EMPTY_LINE);
      continue;
    }
    const { node } = next;
    if (isText(node)) {
      if (isLink) linkLength += collapseSpace(node.data).length;
      if (lookOf && stylesOf(look).length > 0) {
        const length = node.data.replace(/\s+/g, ' ').length;
        runs.push({ start: buffer.length, end: buffer.length + length, look });
      }
      buffer += node.data.replace(/\s+/g, ' ');
      hasText ||= /\S/.test(node.data);
      continue;
    }
    if (!isTag(node)) continue;

    const name = localName(node.name);
    const id = attribute(node, 'id') ?? (name === 'a' ? node.attribs.name : undefined);
    if (id && !content.anchors.has(id)) content.anchors.set(id, content.blocks.length);
    const types = node.attribs['epub:type']?.split(/\s+/) ?? [];

    if (SKIPPED.has(name) || node.attribs.hidden !== undefined) continue;
    if (types.includes('pagebreak') || types.includes('noteref')) continue;
    if (name === 'svg') {
      for (const image of descendants(node, 'image')) picture(attribute(image, 'href'), undefined);
      continue;
    }
    if (name === 'img') picture(node.attribs.src, node.attribs.alt);
    if (name === 'br') buffer += '\n';
    if (name === 'td' || name === 'th') buffer += ' ';

    const isBlock = BLOCK.has(name);
    if (isBlock) flush();
    if (lookOf) {
      const { above: top = 0, below = 0, inset: left = 0, ...own } = lookOf(node);
      if (name === 'hr') content.rules.push({ after: content.blocks.length });
      stack.push({
        look,
        inset,
        below: isBlock ? below : 0,
        emptyFrom: name === 'p' ? content.blocks.length + content.images.length : null,
      });
      if (isBlock) {
        above = Math.max(above, top);
        inset += Math.max(0, left);
      }
      look = { ...look, ...own, hidden: own.hidden || look.hidden || false };
    }
    if (isBlock) {
      const opens = (name === 'body' || name === 'section') && content.blocks.length === 0;
      stack.push({ close: heading, types: opens ? types : [] });
      if (/^h[1-6]$/.test(name)) heading = Number(name[1]);
    }
    const { href } = node.attribs;
    if (name === 'a' && href && !isLink && (resolvePath(path, href) ?? path) !== path) {
      isLink = true;
      stack.push({ endLink: true });
    }
    for (let i = node.children.length - 1; i >= 0; i--) stack.push({ node: node.children[i] as AnyNode });
  }
  flush();
  // An epigraph or the notes of a chapter are sections too, and say nothing about the rest of the file.
  for (const { types, end } of typed) {
    if (end === content.blocks.length) for (const type of types) content.types.add(type);
  }
  return content;
};
