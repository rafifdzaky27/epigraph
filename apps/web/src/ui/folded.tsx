import { Children, type ReactNode, useState } from 'react';
import { TextLink } from './buttons';
import { RowList } from './rows';

/** What the reader opened is still open when they come back, so that the place they left is there too. */
const opened = new Set<string>();

export interface FoldedProps {
  /** Tells this place from others in the app. */
  id: string;
  /** Says what is inside and how much, for example "22 earlier chapters". */
  label: string;
  children: ReactNode;
}

/** Things that most readers do not need at once, behind one control that stays in place. */
export const Folded = ({ id, label, children }: FoldedProps) => {
  const [open, setOpen] = useState(opened.has(id));
  const toggle = () => {
    if (open) opened.delete(id);
    else opened.add(id);
    setOpen(!open);
  };
  return (
    <>
      <div>
        <TextLink expanded={open} onClick={toggle}>
          {label}
        </TextLink>
      </div>
      {open && children}
    </>
  );
};

export interface FoldedRowsProps {
  id: string;
  /** What the rows are, for example "mysteries". */
  name: string;
  /** How many are always visible. */
  shown: number;
  children: ReactNode;
}

/** The first rows of a list, and the others folded. Give every child a key. */
export const FoldedRows = ({ id, name, shown, children }: FoldedRowsProps) => {
  const rows = Children.toArray(children);
  const more = rows.length - shown;
  // A control takes as much room as the one row it would hide.
  if (more <= 1) return <RowList>{rows}</RowList>;
  return (
    <>
      <RowList>{rows.slice(0, shown)}</RowList>
      <Folded id={id} label={`${more} more ${name}`}>
        <RowList>{rows.slice(shown)}</RowList>
      </Folded>
    </>
  );
};
