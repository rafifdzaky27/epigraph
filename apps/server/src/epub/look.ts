import type { Element } from 'domhandler';
import { localName } from './markup';

/**
 * The little of CSS that changes how a novel reads: slanted and bold words, small capitals, centred lines, and
 * the empty space or missing indent that tells a new scene. Many files say these only in their style sheet.
 */
export interface Look {
  italic?: boolean;
  bold?: boolean;
  caps?: boolean;
  raise?: 'super' | 'sub' | null;
  align?: 'start' | 'center' | 'end';
  /** The first line of a paragraph starts further in. */
  indent?: boolean;
  /** The four below are not handed down to children. Lengths are in lines of text, about. */
  above?: number;
  below?: number;
  inset?: number;
  hidden?: boolean;
}

export type LookOf = (element: Element) => Look;

/** Bounds the work on a file made of nothing but rules. */
const MAX_RULES = 5000;
const TAGS: Record<string, Look> = {
  i: { italic: true },
  em: { italic: true },
  cite: { italic: true },
  b: { bold: true },
  strong: { bold: true },
  sup: { raise: 'super' },
  sub: { raise: 'sub' },
  center: { align: 'center' },
  blockquote: { inset: 1 },
};

/** A length in `em`. Shares of the page are small in practice, and so is the em that stands for them. */
const lengthOf = (value: string | undefined): number | undefined => {
  const match = /^(-?[\d.]+)(em|rem|ex|px|pt|%|)$/.exec(value ?? '');
  if (!match) return undefined;
  const size = Number(match[1]);
  const unit = { em: 1, rem: 1, ex: 0.5, px: 1 / 16, pt: 1 / 12, '%': 0.25, '': 0 }[match[2] as string] ?? 0;
  return Number.isFinite(size) ? size * unit : undefined;
};

const readDeclarations = (source: string): Look => {
  const look: Look = {};
  const set = <K extends keyof Look>(key: K, value: Look[K] | undefined) => {
    if (value !== undefined) look[key] = value as Look[K];
  };
  for (const declaration of source.split(';')) {
    const at = declaration.indexOf(':');
    if (at < 0) continue;
    const name = declaration.slice(0, at).trim().toLowerCase();
    const value = declaration
      .slice(at + 1)
      .replace(/!important/i, '')
      .trim()
      .toLowerCase();
    switch (name) {
      case 'font-style':
        look.italic = value === 'italic' || value === 'oblique';
        break;
      case 'font-weight':
        look.bold = value === 'bold' || value === 'bolder' || Number(value) >= 600;
        break;
      case 'font-variant':
      case 'font-variant-caps':
        look.caps = value.includes('small-caps');
        break;
      case 'vertical-align':
        if (value === 'super' || value === 'sub') look.raise = value;
        break;
      case 'text-align':
        look.align = value === 'center' ? 'center' : value === 'right' || value === 'end' ? 'end' : 'start';
        break;
      case 'text-indent':
        set('indent', lengthOf(value) === undefined ? undefined : (lengthOf(value) as number) > 0);
        break;
      case 'margin':
      case 'padding': {
        const [top, right = top, bottom = top, left = right] = value.split(/\s+/).map(lengthOf);
        set('above', top);
        set('below', bottom);
        set('inset', left);
        break;
      }
      case 'margin-top':
      case 'padding-top':
        set('above', Math.max(lengthOf(value) ?? 0, name === 'padding-top' ? (look.above ?? 0) : 0));
        break;
      case 'margin-bottom':
      case 'padding-bottom':
        set('below', Math.max(lengthOf(value) ?? 0, name === 'padding-bottom' ? (look.below ?? 0) : 0));
        break;
      case 'margin-left':
        set('inset', lengthOf(value));
        break;
      case 'display':
        look.hidden = value === 'none';
        break;
      case 'visibility':
        if (value === 'hidden') look.hidden = true;
        break;
    }
  }
  return look;
};

/** One element or class, or both together. Longer selectors are rare in novels and are left out. */
const SELECTOR = /^([a-z][a-z0-9]*|\*)?((?:\.[\w-]+)*)$/i;

/** Reads the style sheets of a book, in their order. The result tells what an element looks like by itself. */
export const readLooks = (sheets: readonly string[]): LookOf => {
  const rules: { tag: string | null; classes: string[]; look: Look; weight: number }[] = [];
  for (const sheet of sheets) {
    const source = sheet.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@(?:import|charset|namespace)[^;]*;/g, '');
    // Rules inside `@media` are for other devices. Their inner braces do not match this.
    for (const [, prelude, body] of source.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const look = readDeclarations(body as string);
      if (Object.keys(look).length === 0) continue;
      for (const selector of (prelude as string).split(',')) {
        const match = SELECTOR.exec(selector.trim());
        if (!match || (!match[1] && !match[2]) || rules.length >= MAX_RULES) continue;
        const tag = match[1] && match[1] !== '*' ? match[1].toLowerCase() : null;
        const classes = (match[2] ?? '').split('.').filter(Boolean);
        rules.push({ tag, classes, look, weight: classes.length * 2 + (tag ? 1 : 0) });
      }
    }
  }
  rules.sort((a, b) => a.weight - b.weight);

  // Novels use a handful of combinations tens of thousands of times.
  const known = new Map<string, Look>();
  return (element) => {
    const tag = localName(element.name);
    const names = element.attribs.class ?? '';
    const key = `${tag} ${names}`;
    let look = known.get(key);
    if (!look) {
      const own = new Set(names.split(/\s+/));
      look = { ...TAGS[tag] };
      for (const rule of rules) {
        if (rule.tag !== null && rule.tag !== tag) continue;
        if (rule.classes.every((name) => own.has(name))) Object.assign(look, rule.look);
      }
      known.set(key, look);
    }
    const { style } = element.attribs;
    return style ? { ...look, ...readDeclarations(style) } : look;
  };
};
