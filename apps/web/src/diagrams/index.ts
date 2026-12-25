import type { Diagram } from '@epigraph/shared';

export interface DiagramViewProps {
  diagram: Diagram;
  /** Read out and shown below the drawing. */
  caption: string;
  /** Called when the reader taps a node that has a card. */
  onOpenCard?: (cardId: string) => void;
}

export { DiagramView } from './DiagramView';
