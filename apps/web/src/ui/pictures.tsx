import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { type ReactNode, type SyntheticEvent, useState } from 'react';
import { Link } from 'react-router';
import { Button, Tap, type Target } from './buttons';
import { cx } from './helpers';
import styles from './pictures.module.css';
import { Portrait } from './portrait';
import { ConfirmSheet, SafeAnswers } from './sheet';
import { safeSource } from './source-link';

/** The blurred background of the book, fixed behind every screen. The picture is tiny and already blurred. */
export const Atmosphere = ({ backdrop }: { backdrop: string | null }) => (
  <div className={styles.atmosphere} aria-hidden>
    {backdrop && <img src={backdrop} alt="" />}
  </div>
);

/** Without a network a browser draws a broken frame. An empty place of the same size is calmer. */
const hidesWhenBroken = {
  onError: ({ currentTarget }: SyntheticEvent<HTMLImageElement>) => {
    currentTarget.style.visibility = 'hidden';
  },
  onLoad: ({ currentTarget }: SyntheticEvent<HTMLImageElement>) => {
    currentTarget.style.visibility = '';
  },
};

export interface FadingPictureProps {
  src: string;
  /** Empty when the text beside it says the same. */
  alt: string;
  /**
   * `home`: hero of Book home, behind the title on phones and at the left side on wide screens.
   * `card`: card detail, at the top on phones and at the right side on wide screens.
   * `inset`: an updated card on Book home, 260 high.
   */
  variant: 'home' | 'card' | 'inset';
  /** The part of the picture to keep when it is cropped, for example "50% 30%". */
  focus?: string;
}

/**
 * A picture without edges. `home` and `card` are placed absolutely: on wide screens put them into `behind`
 * of `Page`, on phones at the start of its content. `inset` takes its place in the text.
 */
export const FadingPicture = ({ src, alt, variant, focus = '50% 50%' }: FadingPictureProps) => (
  <div className={cx(styles.fading, styles[`${variant}Picture`])}>
    <img src={src} alt={alt} style={{ objectPosition: focus }} {...hidesWhenBroken} />
  </div>
);

/** The whole cover above the title of Book home, when no other picture was chosen. */
export const CoverPicture = ({ src, alt }: { src: string; alt: string }) => (
  <img src={src} alt={alt} className={styles.cover} />
);

/** The name of a card on its picture. */
export const PictureNameButton = ({ name, to }: { name: string; to: string }) => (
  <Link to={to} className={cx('glass', styles.nameButton)}>
    <span>{name}</span>
    <CaretRightIcon size={16} weight="bold" aria-hidden />
  </Link>
);

export interface InlinePictureProps {
  src: string;
  /** Real size of the picture, so that the text does not jump while it loads. */
  width: number;
  height: number;
  alt: string;
  caption: string;
  /** For example "AI generated", or the name of the artist. */
  source: string;
  /** Scenes are cropped to one shape. Maps and sketches from the book are always shown whole. */
  kind: 'scene' | 'book';
  /** Beside the caption, such as like and dislike. */
  children?: ReactNode;
  onOpen(): void;
}

export const InlinePicture = ({
  src,
  width,
  height,
  alt,
  caption,
  source,
  kind,
  children,
  onOpen,
}: InlinePictureProps) => (
  <figure className={styles.inline}>
    <button
      type="button"
      onClick={onOpen}
      aria-label={alt || caption ? `Open picture: ${alt || caption}` : `Open picture, ${source}`}
      className={kind === 'book' ? styles.bookPicture : styles.scene}
      // An upright picture gets a taller frame, because people in it would lose their heads.
      style={
        kind === 'book' ? { maxWidth: width } : { aspectRatio: Math.min(1.6, Math.max(1, width / height)) }
      }
    >
      <img src={src} width={width} height={height} alt="" {...hidesWhenBroken} />
    </button>
    <figcaption>
      <span>
        {caption && <span className={styles.caption}>{caption}</span>}
        <span className={styles.credit}>{source}</span>
      </span>
      {children}
    </figcaption>
  </figure>
);

/** Keeps the place of a picture that is still being searched. */
export const PicturePlaceholder = () => (
  <div className={styles.inline}>
    <div className={styles.kept} />
    <p className={cx('t-small', styles.keptLine)}>
      <ImageIcon size={20} aria-hidden />
      Finding a picture
    </p>
  </div>
);

export interface PictureTileProps {
  /** Leave it out for a picture that could not be loaded. */
  src?: string | undefined;
  alt: string;
  /** For example the artist, "AI generated" or "Hidden". */
  line: string;
  /** The page the picture comes from. */
  sourceUrl?: string | null | undefined;
  /** Blurred and dimmed. `src` must already be the blurred copy. */
  hidden?: boolean;
  selected?: boolean;
  /** `inside` while choosing one, `badge` for the picture in use. */
  mark?: 'inside' | 'badge';
  /** 130 high, or as high as it is wide. */
  shape?: 'wide' | 'square';
  onSelect(): void;
}

export const PictureTile = ({
  src,
  alt,
  line,
  sourceUrl,
  hidden,
  selected,
  mark = 'inside',
  shape = 'wide',
  onSelect,
}: PictureTileProps) => (
  <div className={styles.tile}>
    <button
      type="button"
      aria-pressed={selected}
      aria-label={hidden ? 'Hidden picture. May contain spoilers' : alt}
      onClick={onSelect}
      className={cx(
        styles.tileArea,
        shape === 'square' && styles.square,
        hidden && styles.tileHidden,
        selected && (mark === 'badge' ? styles.inUse : styles.selected),
      )}
    >
      {src ? (
        <img src={src} alt="" loading="lazy" {...hidesWhenBroken} />
      ) : (
        <ImageIcon size={28} aria-hidden />
      )}
      {hidden && <EyeSlashIcon size={28} className={styles.tileSign} aria-hidden />}
      {selected && mark === 'badge' && (
        <span className={styles.badge}>
          <CheckIcon size={16} weight="bold" aria-hidden />
        </span>
      )}
    </button>
    <p className={styles.tileLine}>{line}</p>
    {sourceUrl && <SourceSite href={sourceUrl} />}
  </div>
);

const SourceSite = ({ href }: { href: string }) => {
  const safe = safeSource(href);
  return (
    safe && (
      <a href={safe} target="_blank" rel="noreferrer" className={styles.sourceSite}>
        Source
      </a>
    )
  );
};

/** Two columns on phones, more where there is room. For picture and card tiles. */
export const TileGrid = ({ children }: { children: ReactNode }) => (
  <div className={styles.tileGrid}>{children}</div>
);

export interface GalleryPictureProps {
  /** Its first letter stands in for a picture that cannot be loaded. */
  name: string;
  src: string;
  alt: string;
  source: string;
  /** Blurred copy only. A tap asks first. */
  hidden?: boolean;
  /** A scene is wide, a portrait is square. */
  wide?: boolean;
  /** Opens the picture. For a hidden one it runs after the reader confirmed. */
  onOpen(): void;
}

export const GalleryPicture = ({ name, src, alt, source, hidden, wide, onOpen }: GalleryPictureProps) => (
  <div className={cx(styles.gallery, wide && styles.wideTile)}>
    {hidden ? (
      <SpoilerCover src={src} variant="gallery" onReveal={onOpen} />
    ) : (
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open picture: ${alt}`}
        className={styles.galleryArea}
      >
        <Portrait name={name} imageUrl={src} className={styles.galleryPicture} />
      </button>
    )}
    <p className="t-small">{hidden ? 'Hidden' : source}</p>
  </div>
);

export const AddPictureTile = (props: Target) => (
  <Tap target={props} className={styles.addPicture}>
    <svg className={styles.dashes} aria-hidden="true">
      <rect x="0.75" y="0.75" rx="15.25" />
    </svg>
    <PlusIcon size={22} weight="bold" aria-hidden />
    <span>Add picture</span>
  </Tap>
);

export interface SpoilerCoverProps {
  /** The blurred copy. The clear picture must not be in the browser yet. */
  src: string;
  /** `hero` fills the place of a main picture and asks there. The others ask in a sheet. */
  variant: 'hero' | 'gallery';
  onReveal(): void;
}

/** Hides a picture that may be a spoiler until the reader confirms. */
export const SpoilerCover = ({ src, variant, onReveal }: SpoilerCoverProps) => {
  const [asking, setAsking] = useState(false);
  const reveal = () => {
    setAsking(false);
    onReveal();
  };
  const keep = () => setAsking(false);
  if (variant === 'gallery') {
    return (
      <>
        <button
          type="button"
          className={cx(styles.galleryArea, styles.tileHidden)}
          aria-label="Hidden picture. May contain spoilers"
          onClick={() => setAsking(true)}
        >
          <img src={src} alt="" />
          <EyeSlashIcon size={28} className={styles.tileSign} aria-hidden />
        </button>
        <ConfirmSheet
          open={asking}
          title="Show this picture?"
          text="It may contain spoilers."
          revealLabel="Show"
          onSafe={keep}
          onReveal={reveal}
        />
      </>
    );
  }
  return (
    <div className={styles.hiddenHero}>
      <img src={src} alt="" />
      {asking ? (
        <HeroQuestion onKeep={keep} onReveal={reveal} />
      ) : (
        <div className={styles.heroMessage}>
          <EyeSlashIcon size={30} aria-hidden />
          <p>May contain spoilers</p>
          <Button variant="outline" onClick={() => setAsking(true)}>
            Show picture
          </Button>
        </div>
      )}
    </div>
  );
};

const HeroQuestion = ({ onKeep, onReveal }: { onKeep(): void; onReveal(): void }) => (
  // biome-ignore lint/a11y/noStaticElementInteractions: Escape is a shortcut for the button inside.
  <div
    className={styles.heroMessage}
    ref={(element) => element?.querySelector('button')?.focus()}
    onKeyDown={(event) => event.key === 'Escape' && onKeep()}
  >
    <h2 className="t-heading">Show this picture?</h2>
    <p className="t-body">It may contain spoilers.</p>
    <SafeAnswers safeLabel="Keep hidden" revealLabel="Show" onSafe={onKeep} onReveal={onReveal} />
  </div>
);

export interface ReferencesUsedProps {
  references: readonly { id: string; imageUrl: string; artist: string | null; sourceUrl: string | null }[];
}

/** The pictures that a generated one was made from. */
export const ReferencesUsed = ({ references }: ReferencesUsedProps) =>
  references.length === 0 ? null : (
    <div className={styles.references}>
      <h3>References used</h3>
      <ul>
        {references.map(({ id, imageUrl, artist, sourceUrl }) => (
          <li key={id}>
            <img src={imageUrl} alt="" width={64} height={64} loading="lazy" />
            <span>
              <span className={styles.artist}>{artist ?? 'Unknown artist'}</span>
              {sourceUrl && <SourceSite href={sourceUrl} />}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
