import { MARGINS, type ReaderSettings, SIZES, SPACINGS } from './settings';

/** The size of the pages for one window and one set of settings, in whole pixels. */
export interface Layout {
  /** Changes when the text has to be laid out again. */
  key: string;
  /** Pages side by side. */
  across: 1 | 2;
  /** Width of the text of one page. */
  width: number;
  /** Height of the text, a whole number of lines. */
  height: number;
  /** Beside the text, at both edges of the window. */
  margin: number;
  /** Between two pages. */
  gap: number;
  /** From one turn to the next. */
  step: number;
  fontSize: number;
  lineHeight: number;
}

const MARGIN_SIZES = {
  phone: [20, 32, 44],
  large: [56, 88, 130],
} as const;

/** Lines longer than this are hard to follow. In widths of the letter m. */
const MAX_LINE = 34;
/** Two pages need room for lines of this length. */
const MIN_LINE = 15;

export const layoutOf = (window: { width: number; height: number }, settings: ReaderSettings): Layout => {
  const isPhone = window.width < 700;
  const fontSize = ((isPhone ? 19.5 : 20) * (SIZES[settings.size] ?? 100)) / 100;
  const lineHeight = Math.round(fontSize * (SPACINGS[settings.spacing] ?? 1.5));
  const wanted = MARGIN_SIZES[isPhone ? 'phone' : 'large'][settings.margins] ?? MARGIN_SIZES.phone[1];
  const longest = Math.floor(fontSize * MAX_LINE);

  const half = Math.floor((window.width - 3 * wanted) / 2);
  const isWide = window.width >= 960 && window.width > window.height * 1.1;
  const across = settings.move === 'pages' && isWide && half >= fontSize * MIN_LINE ? 2 : 1;
  const width = Math.max(120, Math.min(longest, across === 2 ? half : window.width - 2 * wanted));
  // Half of the pixels that are left over would stand on each side. The next page must stay out of sight.
  const margin = Math.max(0, Math.floor((window.width - across * width) / (across + 1)));
  const gap = across === 2 ? window.width - 2 * width - 2 * margin + 1 : 2 * margin + 2;
  const lines = Math.max(3, Math.floor(window.height / lineHeight));
  return {
    key: [settings.move, settings.font, across, width, lines, fontSize, lineHeight].join(' '),
    across,
    width,
    height: lines * lineHeight,
    margin,
    gap,
    step: across * (width + gap),
    fontSize,
    lineHeight,
  };
};

/** The name shown for the margins. */
export const marginName = (settings: ReaderSettings): string => MARGINS[settings.margins] ?? 'Normal';
