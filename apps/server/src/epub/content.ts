import { type AnyNode, type Document, isTag, isText } from 'domhandler';
import { attribute, collapseSpace, descendants, localName, resolvePath } from './markup';

export interface Block {
  text: string;
  /** 1 to 6 for a heading element, 0 for everything else. */
  heading: number;
}

export interface ContentImage {
  path: string;
  alt: string | null;
  /** Number of blocks before the picture. */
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

/** Turns one XHTML document into paragraphs, and notes where pictures and element ids are. */
export const extractContent = (document: Document, path: string): Content => {
  const content: Content = { blocks: [], images: [], anchors: new Map(), types: new Set(), linked: 0 };
  const typed: { types: string[]; end: number }[] = [];
  let buffer = '';
  let heading = 0;
  /** Kept apart, because searching a long buffer again for every picture would block the server. */
  let hasText = false;
  let isLink = false;
  let linkLength = 0;

  const flush = () => {
    const before = content.blocks.length;
    for (const part of buffer.split(/\n[ \t]*\n/)) {
      const text = part.split('\n').map(collapseSpace).filter(Boolean).join('\n');
      if (text) content.blocks.push({ text, heading });
    }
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
  const stack: ({ node: AnyNode } | { endLink: true } | { close: number; types: string[] })[] = [
    ...document.children,
  ]
    .reverse()
    .map((node) => ({ node }));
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
    const { node } = next;
    if (isText(node)) {
      if (isLink) linkLength += collapseSpace(node.data).length;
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

    if (BLOCK.has(name)) {
      flush();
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
