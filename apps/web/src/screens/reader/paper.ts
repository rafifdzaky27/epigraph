/** Pixels as a canvas gives them: four bytes each, red, green, blue and opacity. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** From this lightness on a pixel is paper. Below 255 because a JPEG is never quite white. */
const PAPER = 235;
/** Beside the paper a darker pixel is part of the drawing, and a lighter one is an edge between both. */
const INK = 150;
/** So many pixels beside the paper can be such an edge. */
const EDGE = 2;
/** A drawing on paper has it nearly all around, and a fair part of the picture is paper. */
const LEAST_BORDER = 0.8;
const LEAST_PAPER = 0.1;
/** A part of a drawing that is darker than this on the whole cannot be seen on a dark page. */
const DARK = 100;
/** Up to this share of the picture a part can be a letter, whose holes are paper too. */
const LETTER = 0.03;

/**
 * Makes the white paper around a drawing transparent, in place, so that it lies on the page of any theme. White
 * inside the drawing stays, because only paper that touches the border counts. On a dark page the parts that are only
 * ink turn light, such as letters. False when the picture has no paper around it, such as a painting.
 */
export const removePaper = ({ data, width, height }: Pixels, isPageDark: boolean): boolean => {
  const size = width * height;
  const lightness = (at: number) => Math.min(data[at * 4] ?? 0, data[at * 4 + 1] ?? 0, data[at * 4 + 2] ?? 0);
  const opacity = (at: number) => data[at * 4 + 3] ?? 0;
  const isPaper = (at: number) => lightness(at) >= PAPER;

  const isTaken = new Uint8Array(size);
  /** Takes the pixels beside `at` that are free and wanted. */
  const takeBeside = (at: number, into: number[], isWanted?: (next: number) => boolean) => {
    const x = at % width;
    for (const next of [at - width, at + width, x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1]) {
      if (next < 0 || next >= size || isTaken[next] || (isWanted && !isWanted(next))) continue;
      isTaken[next] = 1;
      into.push(next);
    }
  };

  const border = new Set<number>();
  for (let x = 0; x < width; x += 1) border.add(x).add(size - 1 - x);
  for (let y = 0; y < height; y += 1) border.add(y * width).add(y * width + width - 1);
  const paper = [...border].filter((at) => opacity(at) > 250 && isPaper(at));
  if (paper.length < LEAST_BORDER * border.size) return false;
  for (const at of paper) isTaken[at] = 1;
  // The list grows while it is walked through.
  for (const at of paper) takeBeside(at, paper, isPaper);
  if (paper.length < LEAST_PAPER * size) return false;

  let beside = paper;
  for (let step = 0; step < EDGE; step += 1) {
    const edge: number[] = [];
    for (const at of beside) takeBeside(at, edge);
    for (const at of edge) {
      // The colour of the drawing without the white that shines through at its edge.
      const share = Math.min(1, (255 - lightness(at)) / (255 - INK));
      for (let byte = at * 4; byte < at * 4 + 3; byte += 1)
        data[byte] = 255 - (255 - (data[byte] ?? 0)) / share;
      data[at * 4 + 3] = 255 * share;
    }
    beside = edge;
  }
  for (const at of paper) data[at * 4 + 3] = 0;
  if (!isPageDark) return true;

  isTaken.fill(0);
  for (const at of paper) isTaken[at] = 1;
  for (let first = 0; first < size; first += 1) {
    if (isTaken[first]) continue;
    isTaken[first] = 1;
    const part = [first];
    for (const at of part) takeBeside(at, part);
    const isLetter = part.length < LETTER * size;
    let seen = 0;
    let light = 0;
    for (const at of part) {
      if (isLetter && isPaper(at)) continue;
      seen += opacity(at);
      light += opacity(at) * lightness(at);
    }
    if (light >= DARK * seen) continue;
    for (const at of part) {
      const colour = [data[at * 4] ?? 0, data[at * 4 + 1] ?? 0, data[at * 4 + 2] ?? 0];
      // Turns the lightness around and keeps the hue.
      const turned = 255 - Math.max(...colour) - Math.min(...colour);
      for (const [index, value] of colour.entries()) data[at * 4 + index] = value + turned;
    }
  }
  return true;
};
