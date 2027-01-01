import sharp from 'sharp';

export interface Point {
  x: number;
  y: number;
}
/** The corners of something flat in a photo, clockwise from its own top left. */
export type Corners = [Point, Point, Point, Point];

const lengthOf = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Width divided by height, from the mean of opposite sides. */
export const ratioOf = ([topLeft, topRight, bottomRight, bottomLeft]: Corners): number =>
  (lengthOf(topLeft, topRight) + lengthOf(bottomLeft, bottomRight)) /
  (lengthOf(topLeft, bottomLeft) + lengthOf(topRight, bottomRight));

/** True when the corners go round clockwise without a dent, so that they can be a flat thing seen from its front. */
export const isFlatShape = (corners: Corners): boolean =>
  corners.every((point, index) => {
    const next = corners[(index + 1) % 4] as Point;
    const after = corners[(index + 2) % 4] as Point;
    return (next.x - point.x) * (after.y - next.y) - (next.y - point.y) * (after.x - next.x) > 0;
  });

/** By how many degrees the corner that differs most is off a right angle. */
export const slantOf = (corners: Corners): number =>
  Math.max(
    ...corners.map((point, index) => {
      const [next, before] = [corners[(index + 1) % 4] as Point, corners[(index + 3) % 4] as Point];
      const angle =
        Math.atan2(before.y - point.y, before.x - point.x) - Math.atan2(next.y - point.y, next.x - point.x);
      return Math.abs((((angle * 180) / Math.PI + 360) % 360) - 90);
    }),
  );

/** Where a point of the unit square lies in the photo, seen in perspective. */
const projection = ([a, b, c, d]: Corners): ((u: number, v: number) => Point) => {
  const [dx1, dx2, dx3] = [b.x - c.x, d.x - c.x, a.x - b.x + c.x - d.x];
  const [dy1, dy2, dy3] = [b.y - c.y, d.y - c.y, a.y - b.y + c.y - d.y];
  const size = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / size;
  const h = (dx1 * dy3 - dx3 * dy1) / size;
  return (u, v) => {
    const depth = g * u + h * v + 1;
    return {
      x: ((b.x - a.x + g * b.x) * u + (d.x - a.x + h * d.x) * v + a.x) / depth,
      y: ((b.y - a.y + g * b.y) * u + (d.y - a.y + h * d.y) * v + a.y) / depth,
    };
  };
};

/** Cuts out what lies between the corners, in pixels of `data`, as an upright WebP picture of this size. */
export const straighten = async (
  data: Uint8Array,
  corners: Corners,
  { width, height }: { width: number; height: number },
): Promise<Buffer> => {
  const { data: from, info } = await sharp(data)
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = projection(corners);
  const to = Buffer.alloc(width * height * 3);
  const inside = (value: number, size: number) => Math.min(size - 1, Math.max(0, value));
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const point = at((column + 0.5) / width, (row + 0.5) / height);
      const x = inside(point.x - 0.5, info.width);
      const y = inside(point.y - 0.5, info.height);
      const [left, top] = [Math.floor(x), Math.floor(y)];
      const [right, bottom] = [inside(left + 1, info.width), inside(top + 1, info.height)];
      for (let colour = 0; colour < 3; colour++) {
        const pixel = (px: number, py: number) => from[(py * info.width + px) * 3 + colour] as number;
        const upper = pixel(left, top) * (1 - (x - left)) + pixel(right, top) * (x - left);
        const lower = pixel(left, bottom) * (1 - (x - left)) + pixel(right, bottom) * (x - left);
        to[(row * width + column) * 3 + colour] = Math.round(upper * (1 - (y - top)) + lower * (y - top));
      }
    }
  }
  return sharp(to, { raw: { width, height, channels: 3 } })
    .webp({ quality: 84 })
    .toBuffer();
};
