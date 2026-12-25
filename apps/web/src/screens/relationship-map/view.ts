export interface View {
  x: number;
  y: number;
  scale: number;
}

export interface Size {
  width: number;
  height: number;
}

/** The smallest text of the map is 14 px, so this keeps it above 10 px. Less than that cuts people off at the edge on a tablet. */
const READABLE = 0.75;
export const MAX_SCALE = 2.5;
const LARGEST_FIT = 1.3;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Keeps the drawing in the frame. What is smaller than the frame stays in the middle. */
export const keepInside = ({ x, y, scale }: View, frame: Size, content: Size): View => {
  const axis = (value: number, space: number, size: number) =>
    size * scale <= space ? (space - size * scale) / 2 : clamp(value, space - size * scale, 0);
  return {
    scale,
    x: axis(x, frame.width, content.width),
    y: axis(y, frame.height, content.height),
  };
};

const wholeScale = (frame: Size, content: Size) =>
  Math.min(frame.width / content.width, frame.height / content.height);

/** Zooming out by hand may go below the readable size, until everything is visible. */
export const minScale = (frame: Size, content: Size): number =>
  Math.min(READABLE, wholeScale(frame, content));

/** The height a drawing needs at the width of the frame, but no more than there is. */
export const paneHeight = (width: number, content: Size, available: number): number =>
  Math.min(available, Math.max(320, content.height * clamp(width / content.width, READABLE, LARGEST_FIT)));

const centreOn = (point: { x: number; y: number }, scale: number, frame: Size, content: Size): View =>
  keepInside(
    { scale, x: frame.width / 2 - point.x * scale, y: frame.height / 2 - point.y * scale },
    frame,
    content,
  );

/** The whole drawing when it stays readable, or else the part around `focus`. */
export const fit = (frame: Size, content: Size, focus: { x: number; y: number }): View =>
  centreOn(focus, clamp(wholeScale(frame, content), READABLE, LARGEST_FIT), frame, content);

/** Changes the size and keeps the place under `at` where it is. */
export const zoomAt = (
  view: View,
  factor: number,
  at: { x: number; y: number },
  frame: Size,
  content: Size,
): View => {
  const scale = clamp(view.scale * factor, minScale(frame, content), MAX_SCALE);
  const change = scale / view.scale;
  return keepInside(
    { scale, x: at.x - (at.x - view.x) * change, y: at.y - (at.y - view.y) * change },
    frame,
    content,
  );
};

export const overflows = ({ scale }: View, frame: Size, content: Size): boolean =>
  content.width * scale > frame.width + 1 || content.height * scale > frame.height + 1;
