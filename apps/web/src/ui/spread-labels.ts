/**
 * Moves the centres of labels apart so that they never overlap and stay inside the line. When there are
 * more labels than fit, some are left out (null) at even distances.
 */
export const spreadLabels = (centres: readonly number[], width: number, space: number): (number | null)[] => {
  const room = Math.max(1, Math.floor(width / space));
  const step = Math.ceil(centres.length / room);
  const kept = centres.map((_, i) => i).filter((i) => i % step === 0);
  const placed = new Map<number, number>();
  let from = space / 2;
  for (const i of kept) {
    const x = Math.max(from, centres[i] as number);
    placed.set(i, x);
    from = x + space;
  }
  let to = width - space / 2;
  for (const i of kept.toReversed()) {
    const x = Math.min(to, placed.get(i) as number);
    placed.set(i, x);
    to = x - space;
  }
  return centres.map((_, i) => placed.get(i) ?? null);
};
