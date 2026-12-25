import { z } from 'zod';
import { Id } from './ids';

/**
 * Diagrams are drawn by the app from checked facts. Every node and link was stated in a chapter the
 * reader has read. What the text leaves open is listed in `unknown` and is never drawn as a guess.
 * Node ids are local to one diagram.
 */

const NodeId = z.string().min(1).max(40);

const DiagramNode = z.object({
  id: NodeId,
  label: z.string().min(1).max(80),
  /** The card this node opens, when there is one. */
  cardId: Id.nullable(),
});

const Unknown = z.array(z.string().max(160)).max(6);

export const FamilyTreeDiagram = z.object({
  type: z.literal('family_tree'),
  people: z
    .array(DiagramNode.extend({ note: z.string().max(80).nullable() }))
    .min(2)
    .max(40),
  links: z
    .array(
      z.object({
        /** `from` is the parent, sibling or spouse of `to`. */
        kind: z.enum(['parent', 'sibling', 'spouse']),
        from: NodeId,
        to: NodeId,
        /** Exact word from the book when it says more than the kind, for example "adopted". */
        label: z.string().max(40).nullable(),
      }),
    )
    .min(1),
  unknown: Unknown,
});
export type FamilyTreeDiagram = z.infer<typeof FamilyTreeDiagram>;

export const PositionsDiagram = z.object({
  type: z.literal('positions'),
  /** Size of the grid that `col` and `row` refer to. Row 0 is the front or the top. */
  cols: z.int().min(1).max(12),
  rows: z.int().min(1).max(12),
  /** What the top edge means, for example "front" or "towards the shore". */
  topLabel: z.string().max(40).nullable(),
  items: z
    .array(
      DiagramNode.extend({
        kind: z.enum(['person', 'group', 'object', 'place']),
        col: z.int().min(0).max(11),
        row: z.int().min(0).max(11),
      }),
    )
    .min(1)
    .max(40),
  moves: z.array(z.object({ from: NodeId, to: NodeId, label: z.string().max(60).nullable() })).max(20),
  unknown: Unknown,
});
export type PositionsDiagram = z.infer<typeof PositionsDiagram>;

export const TimelineDiagram = z.object({
  type: z.literal('timeline'),
  /** In story order, which can differ from reading order. */
  events: z
    .array(
      z.object({
        id: NodeId,
        label: z.string().min(1).max(120),
        /** Only what the book says, for example "nine winters ago". */
        when: z.string().max(60).nullable(),
        chapterId: Id,
        cardIds: z.array(Id).max(6),
      }),
    )
    .min(2)
    .max(20),
  unknown: Unknown,
});
export type TimelineDiagram = z.infer<typeof TimelineDiagram>;

export const DIRECTIONS = [
  'north',
  'northeast',
  'east',
  'southeast',
  'south',
  'southwest',
  'west',
  'northwest',
  'above',
  'below',
  'inside',
  'next_to',
] as const;
export const Direction = z.enum(DIRECTIONS);
export type Direction = z.infer<typeof Direction>;

export const PlacesDiagram = z.object({
  type: z.literal('places'),
  places: z.array(DiagramNode).min(2).max(30),
  links: z
    .array(
      z.object({
        /** `from` lies <direction> of `to`: from=harbour, direction=south, to=lighthouse. */
        from: NodeId,
        to: NodeId,
        /** Null when the text only says that the two are connected. */
        direction: Direction.nullable(),
        distance: z.string().max(60).nullable(),
      }),
    )
    .min(1),
  unknown: Unknown,
});
export type PlacesDiagram = z.infer<typeof PlacesDiagram>;

export const Diagram = z.discriminatedUnion('type', [
  FamilyTreeDiagram,
  PositionsDiagram,
  TimelineDiagram,
  PlacesDiagram,
]);
export type Diagram = z.infer<typeof Diagram>;
export type DiagramType = Diagram['type'];
