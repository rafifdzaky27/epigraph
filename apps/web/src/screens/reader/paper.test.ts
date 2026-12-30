import { describe, expect, it } from 'vitest';
import { type Pixels, removePaper } from './paper';

const GREY = { '.': 255, ',': 245, g: 130, '#': 0 } as const;

/** A picture from rows of characters: `.` and `,` are paper, `g` is stone and `#` is ink. */
const draw = (rows: string[]): Pixels => {
  const marks = rows.join('').split('') as (keyof typeof GREY)[];
  const data = new Uint8ClampedArray(marks.flatMap((mark) => [GREY[mark], GREY[mark], GREY[mark], 255]));
  return { data, width: rows[0]?.length ?? 0, height: rows.length };
};
const at = ({ data, width }: Pixels, x: number, y: number) => {
  const start = (y * width + x) * 4;
  return { grey: data[start], opacity: data[start + 3] };
};

describe('removePaper', () => {
  const rows = [
    '............',
    '.,ggggggg...',
    '..g.....g...',
    '..g.....g...',
    '..ggggggg...',
    '............',
    '.........#..',
    '............',
  ];

  it('takes the paper around a drawing away and keeps the white inside', () => {
    const picture = draw(rows);
    expect(removePaper(picture, false)).toBe(true);
    expect(at(picture, 0, 0).opacity).toBe(0);
    expect(at(picture, 1, 1).opacity).toBe(0);
    expect(at(picture, 2, 1)).toEqual({ grey: 130, opacity: 255 });
    expect(at(picture, 9, 6)).toEqual({ grey: 0, opacity: 255 });
  });

  it('turns ink light on a dark page, and leaves stone as it is', () => {
    const picture = draw(rows);
    expect(removePaper(picture, true)).toBe(true);
    expect(at(picture, 9, 6)).toEqual({ grey: 255, opacity: 255 });
    expect(at(picture, 2, 1)).toEqual({ grey: 130, opacity: 255 });
  });

  it('leaves a picture alone that fills its page', () => {
    const picture = draw(['gggg', 'g..g', 'g..g', 'gggg']);
    const before = [...picture.data];
    expect(removePaper(picture, true)).toBe(false);
    expect([...picture.data]).toEqual(before);
  });
});
