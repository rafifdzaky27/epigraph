import type { ChapterBody } from './chapters';
import type { Block, BlockLook, ContentImage } from './content';
import type { ParsedChapter } from './index';
import type { PictureSize } from './pictures';

/** One piece of a page: a paragraph, the sign between two scenes, or a picture. */
export type TextPiece =
  | {
      type: 'text';
      text: string;
      styles: BlockLook['styles'];
      align: BlockLook['align'];
      heading: boolean;
      /** Set further in, such as a letter. */
      inset: boolean;
      /** Empty space above it. */
      gap: boolean;
      /** The first line starts at the margin, other than in most paragraphs of the book. */
      flush: boolean;
    }
  | { type: 'break' }
  | { type: 'picture'; href: string; alt: string | null; width: number; height: number };

export interface ChapterText extends Pick<ParsedChapter, 'ord' | 'title' | 'spineIndex' | 'anchor'> {
  subtitles: string[];
  pieces: TextPiece[];
}

/** Stars or lines that stand for a break. A row of dots can be what somebody says. */
const BREAK_SIGN = /^[*•·◆◇❖⁂✦✧~#—–\-\s]+$/u;
/** This much more space than most paragraphs have, above or at the side, is meant to be seen. */
const EXTRA_SPACE = 0.7;
const PLAIN: BlockLook = {
  styles: [],
  align: 'start',
  indent: true,
  inset: 0,
  above: 0,
  hidden: false,
};

const lookOf = (block: Block): BlockLook => block.look ?? PLAIN;

/** What most paragraphs of the book do, so that only the others stand out. */
const usual = (bodies: readonly ChapterBody[]) => {
  const looks = bodies
    .flatMap(({ blocks }) => blocks.filter((block) => block.heading === 0 && block.text.length > 60))
    .map(lookOf)
    .filter(({ align }) => align === 'start');
  const middle = (lengths: number[]) => lengths.sort((a, b) => a - b)[Math.floor(lengths.length / 2)] ?? 0;
  return {
    above: middle(looks.map(({ above }) => above)),
    inset: middle(looks.map(({ inset }) => inset)),
    isIndented: looks.filter(({ indent }) => indent).length * 2 >= looks.length,
  };
};

export const toChapterTexts = (
  { chapters, bodies }: { chapters: readonly ParsedChapter[]; bodies: readonly ChapterBody[] },
  sizes: ReadonlyMap<string, PictureSize>,
): ChapterText[] => {
  const most = usual(bodies);
  const isPicture = ({ path }: ContentImage) => sizes.get(path)?.isOrnament === false;
  const picture = ({ path, alt }: ContentImage): TextPiece => {
    const { width, height } = sizes.get(path) as PictureSize;
    return { type: 'picture', href: path, alt, width, height };
  };

  return bodies.map((body) => {
    const pieces: TextPiece[] = [...body.before, ...body.above].filter(isPicture).map(picture);
    /** A break needs text on both sides, and one sign is enough. */
    let isBroken = false;
    const text = () => pieces.some((piece) => piece.type === 'text');
    for (let at = 0; at <= body.blocks.length; at += 1) {
      for (const image of body.images) {
        if (image.after !== at || !sizes.has(image.path)) continue;
        if (isPicture(image)) pieces.push(picture(image));
        else isBroken = true;
      }
      if (body.rules.some((rule) => rule.after === at)) isBroken = true;
      const block = body.blocks[at];
      if (!block) continue;
      const look = lookOf(block);
      if (BREAK_SIGN.test(block.text)) {
        isBroken = true;
        continue;
      }
      if (look.hidden) continue;
      if (isBroken && text()) pieces.push({ type: 'break' });
      pieces.push({
        type: 'text',
        text: block.text,
        styles: look.styles,
        align: look.align,
        heading: block.heading > 0,
        inset: look.inset >= most.inset + EXTRA_SPACE,
        gap: !isBroken && text() && look.above >= most.above + EXTRA_SPACE,
        flush: most.isIndented && !look.indent,
      });
      isBroken = false;
    }
    const { ord, title, spineIndex, anchor } = chapters[body.ord] as ParsedChapter;
    return { ord, title, spineIndex, anchor, subtitles: body.subtitles, pieces };
  });
};
