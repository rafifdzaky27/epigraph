import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TextLink } from './buttons';
import styles from './picture-viewer.module.css';
import { Modal } from './sheet';
import { safeSource } from './source-link';

export interface PictureViewerProps {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
  /** For example "AI generated", or the name of the artist. */
  source: string;
  sourceUrl?: string | null | undefined;
  /** Buttons below the caption, for example "Open card". */
  children?: ReactNode;
  onClose(): void;
}

const OVERVIEW_WIDTH = 150;

/** One picture over everything. A tap switches between the whole picture and its largest size. */
export const PictureViewer = ({
  src,
  width,
  height,
  alt,
  caption,
  source,
  sourceUrl,
  children,
  onClose,
}: PictureViewerProps) => {
  const link = safeSource(sourceUrl);
  const area = useRef<HTMLDivElement>(null);
  /** The point that was tapped, as a share of the picture. Null while the whole picture is shown. */
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const [frame, setFrame] = useState({ left: 0, top: 0, width: 1, height: 1 });

  useLayoutEffect(() => {
    const element = area.current;
    if (!element || !zoom) return;
    element.scrollLeft = zoom.x * width - element.clientWidth / 2;
    element.scrollTop = zoom.y * height - element.clientHeight / 2;
  }, [zoom, width, height]);

  useEffect(() => {
    const element = area.current;
    if (!element || !zoom) return;
    const update = () =>
      setFrame({
        left: element.scrollLeft / width,
        top: element.scrollTop / height,
        width: Math.min(1, element.clientWidth / width),
        height: Math.min(1, element.clientHeight / height),
      });
    update();
    element.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      element.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [zoom, width, height]);

  const percent = (value: number) => `${value * 100}%`;
  return (
    <Modal onClose={onClose} label={caption || alt || 'Picture'} className={styles.viewer}>
      <div className={styles.bar}>
        <button type="button" onClick={onClose}>
          <XIcon size={20} weight="bold" aria-hidden />
          Close
        </button>
      </div>
      <div ref={area} className={zoom ? styles.zoomed : styles.whole}>
        <button
          type="button"
          aria-label={zoom ? 'Show the whole picture' : 'Show the largest size'}
          onClick={(event) => {
            if (zoom) return setZoom(null);
            const box = event.currentTarget.getBoundingClientRect();
            // A key press has no position. Then the middle is shown.
            const pointed = event.detail > 0 && box.width > 0;
            setZoom({
              x: pointed ? (event.clientX - box.left) / box.width : 0.5,
              y: pointed ? (event.clientY - box.top) / box.height : 0.5,
            });
          }}
        >
          <img src={src} alt={alt} width={width} height={height} />
        </button>
      </div>
      <div className={styles.info}>
        {caption && <p className="t-name">{caption}</p>}
        {zoom ? (
          <div className={styles.overview}>
            <div style={{ width: OVERVIEW_WIDTH }}>
              <img src={src} alt="" width={width} height={height} />
              <span
                style={{
                  left: percent(frame.left),
                  top: percent(frame.top),
                  width: percent(frame.width),
                  height: percent(frame.height),
                }}
              />
            </div>
            <p className="t-small">
              <strong>Largest size</strong>
              Drag to move. Tap to see the whole picture.
            </p>
          </div>
        ) : (
          <>
            <div className={styles.credit}>
              <span>{source}</span>
              {link && <TextLink href={link}>Source</TextLink>}
            </div>
            {children && <div className={styles.actions}>{children}</div>}
          </>
        )}
      </div>
    </Modal>
  );
};
