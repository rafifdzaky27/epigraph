import { Link } from 'react-router';
import styles from './books.module.css';
import { cx } from './helpers';

export interface CardTileProps {
  name: string;
  sentence: string;
  /** Without a picture the text is larger. That is a finished look, not a missing picture. */
  imageUrl?: string | undefined;
  updated?: boolean;
  to: string;
}

export const CardTile = ({ name, sentence, imageUrl, updated, to }: CardTileProps) => (
  <Link to={to} className={cx(styles.card, !imageUrl && styles.textCard)}>
    {imageUrl && <img src={imageUrl} alt="" loading="lazy" />}
    <span className={styles.cardName}>
      {name}
      {updated && (
        <span className={styles.updated}>
          <span className="visually-hidden">Updated</span>
        </span>
      )}
    </span>
    <span className={styles.sentence}>{sentence}</span>
  </Link>
);
