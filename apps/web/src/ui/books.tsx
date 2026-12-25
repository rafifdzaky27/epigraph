import type { ReactNode } from 'react';
import { Link } from 'react-router';
import styles from './books.module.css';
import { Portrait } from './portrait';

export interface CardTileProps {
  name: string;
  imageUrl?: string | undefined;
  updated?: boolean;
  /** For example the other name that a search found. */
  detail?: string | undefined;
  to: string;
}

/** A picture and a name. What the book says about them is one tap away. */
export const CardTile = ({ name, imageUrl, updated, detail, to }: CardTileProps) => (
  <Link to={to} className={styles.card}>
    <span className={styles.frame}>
      <Portrait name={name} imageUrl={imageUrl} />
    </span>
    <span className={styles.cardName}>
      {name}
      {updated && (
        <span className={styles.updated}>
          <span className="visually-hidden">Updated</span>
        </span>
      )}
      {detail && <span className={styles.cardDetail}>{detail}</span>}
    </span>
  </Link>
);

/** Takes `li` elements with a `CardTile`. */
export const CardGrid = ({ children }: { children: ReactNode }) => (
  <ul className={styles.grid}>{children}</ul>
);
