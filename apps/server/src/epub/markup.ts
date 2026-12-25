import { posix } from 'node:path';
import { ApiError } from '@epigraph/shared';
import {
  type AnyNode,
  type Document,
  DomHandler,
  type Element,
  hasChildren,
  isTag,
  isText,
} from 'domhandler';
import { Parser } from 'htmlparser2';

/** Real documents stay far below both. The parser gets slow on extreme nesting. */
const MAX_DEPTH = 256;
const MAX_ELEMENTS = 200_000;

class BoundedHandler extends DomHandler {
  private depth = 0;
  private elements = 0;

  override onopentag(name: string, attribs: Record<string, string>): void {
    this.depth += 1;
    this.elements += 1;
    if (this.depth > MAX_DEPTH || this.elements > MAX_ELEMENTS) throw new ApiError('epub_invalid');
    super.onopentag(name, attribs);
  }

  override onclosetag(): void {
    this.depth -= 1;
    super.onclosetag();
  }
}

/** Lenient parsing. Entity definitions of a DTD are never read and nothing is loaded. */
export const parseMarkup = (source: string, kind: 'xml' | 'html'): Document => {
  const handler = new BoundedHandler();
  const options = kind === 'xml' ? { xmlMode: true } : { recognizeSelfClosing: true, decodeEntities: true };
  new Parser(handler, options).end(source);
  return handler.root;
};

export const decodeText = (data: Buffer): string => {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
  const declared = /^\s*<\?xml[^>]*\bencoding=["']([\w-]+)["']/.exec(
    data.subarray(0, 200).toString('latin1'),
  );
  try {
    return new TextDecoder(declared?.[1] ?? 'utf-8').decode(data);
  } catch {
    return new TextDecoder('utf-8').decode(data);
  }
};

/** The tag or attribute name without its namespace prefix. */
export const localName = (name: string): string => name.slice(name.indexOf(':') + 1).toLowerCase();

export const attribute = (element: Element, name: string): string | undefined => {
  const direct = element.attribs[name];
  if (direct !== undefined) return direct;
  const key = Object.keys(element.attribs).find((candidate) => localName(candidate) === name);
  return key === undefined ? undefined : element.attribs[key];
};

export const childElements = (node: AnyNode, name?: string): Element[] =>
  hasChildren(node)
    ? node.children.filter(
        (child): child is Element => isTag(child) && (!name || localName(child.name) === name),
      )
    : [];

/** Every element below `root` in document order. */
export function* descendants(root: AnyNode, name?: string): Generator<Element> {
  const stack = childElements(root).reverse();
  let element = stack.pop();
  while (element) {
    if (!name || localName(element.name) === name) yield element;
    for (const child of childElements(element).reverse()) stack.push(child);
    element = stack.pop();
  }
}

export const collapseSpace = (text: string): string =>
  text
    .replace(/[\u00ad\u200b\ufeff]/g, '')
    .replace(/[\s\u00a0]+/g, ' ')
    .trim();

export const textOf = (root: AnyNode): string => {
  const parts: string[] = [];
  const stack: AnyNode[] = [root];
  let node = stack.pop();
  while (node) {
    if (isText(node)) parts.push(node.data);
    else if (hasChildren(node)) {
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i] as AnyNode);
    }
    node = stack.pop();
  }
  return collapseSpace(parts.join(''));
};

export const fragmentOf = (href: string): string | null => {
  const at = href.indexOf('#');
  if (at < 0 || at === href.length - 1) return null;
  const fragment = href.slice(at + 1);
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
};

/**
 * The archive name that a link in the file `base` points to. Null for links that leave the archive: other
 * schemes, other hosts and paths above the root.
 */
export const resolvePath = (base: string, href: string): string | null => {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null;
  let path = href.split(/[?#]/, 1)[0] ?? '';
  if (!path) return base;
  try {
    path = decodeURIComponent(path);
  } catch {
    // A stray percent sign is part of the name.
  }
  const joined = posix.normalize(
    path.startsWith('/') ? path.slice(1) : posix.join(posix.dirname(base), path),
  );
  return joined === '..' || joined.startsWith('../') ? null : joined;
};
