/** Room of one character of a label, and between two labels. A bit generous. */
const CHARACTER = 9;
const GAP = 6;

export interface Label {
  /** The centre, in pixels from the start of the line. */
  x: number;
  text: string;
}

interface Group {
  first: Label;
  last: Label;
}

const labelOf = ({ first, last }: Group, width: number): Label & { half: number } => {
  const text = first === last ? first.text : `${first.text}\u2013${last.text}`;
  const half = (text.length * CHARACTER) / 2;
  return { text, half, x: Math.max(half, Math.min(width - half, (first.x + last.x) / 2)) };
};

/**
 * Every label stands right above its mark. Marks that are too close for a label each share one, like "28–33".
 * Takes the marks in reading order.
 */
export const clueLabels = (marks: readonly Label[], width: number): Label[] => {
  const groups: Group[] = [];
  for (const mark of marks) {
    let group: Group = { first: mark, last: mark };
    for (let before = groups.at(-1); before; before = groups.at(-1)) {
      const left = labelOf(before, width);
      const right = labelOf(group, width);
      if (left.x + left.half + GAP <= right.x - right.half) break;
      groups.pop();
      group = { first: before.first, last: group.last };
    }
    groups.push(group);
  }
  return groups.map((group) => {
    const { x, text } = labelOf(group, width);
    return { x, text };
  });
};
