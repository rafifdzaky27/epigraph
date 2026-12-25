import type { FamilyTreeDiagram } from '@epigraph/shared';
import { useMemo } from 'react';
import { cx, type Target } from '../ui';
import { Lines, ScrollBox, Surface } from './Drawing';
import styles from './diagrams.module.css';
import { layoutFamily } from './family-layout';
import { LineLabel, MaybeTap, type OpenCard, WithCard } from './Node';

export interface FamilyTreeProps extends Pick<FamilyTreeDiagram, 'people' | 'links'> {
  label: string;
  /** The person whose tree it is. */
  subjectId?: string | undefined;
  onOpenCard?: OpenCard;
}

export const FamilyTree = ({ people, links, label, subjectId, onOpenCard }: FamilyTreeProps) => {
  const { width, height, boxes, lines, labels } = useMemo(() => layoutFamily(people, links), [people, links]);
  const subject = subjectId === undefined ? undefined : boxes.get(subjectId);
  return (
    <ScrollBox label={label} contentWidth={width} focusX={subject && subject.x + subject.w / 2}>
      <Surface width={width} height={height} lines={<Lines segments={lines} kind="tree" />}>
        {labels.map(({ box, text }) => (
          <LineLabel key={`${text}${box.x}${box.y}`} box={box} soft>
            {text}
          </LineLabel>
        ))}
        {people.map((person) => {
          const box = boxes.get(person.id);
          if (!box) return null;
          const content = (opens: Target | null) => (
            <MaybeTap
              opens={opens}
              className={cx(styles.person, person.id === subjectId && styles.subjectPerson)}
            >
              <span className={styles.personName}>{person.label}</span>
              {person.note && <span className={styles.personNote}>{person.note}</span>}
            </MaybeTap>
          );
          return (
            <div
              key={person.id}
              className={styles.personBox}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            >
              <WithCard cardId={person.cardId} onOpenCard={onOpenCard}>
                {content}
              </WithCard>
            </div>
          );
        })}
      </Surface>
    </ScrollBox>
  );
};
