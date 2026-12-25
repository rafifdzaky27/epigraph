import type { ReactNode } from 'react';
import { Link } from 'react-router';
import styles from './books.module.css';
import { Portrait } from './portrait';

export interface CardTileProps {
  name: string;
  imageUrl?: string | undefined;
  updated?: boolean;
  to: string;
}

/** A picture and a name. What the book says about them is one tap away. */
export const CardTile = ({ name, imageUrl, updated, to }: CardTileProps) => (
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
    </span>
  </Link>
);

/** Takes `li` elements with a `CardTile`. */
export const CardGrid = ({ children }: { children: ReactNode }) => (
  <ul className={styles.grid}>{children}</ul>
);
