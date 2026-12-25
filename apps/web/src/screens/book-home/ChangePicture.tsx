import type { Book, Chapter, Id, Image } from '@epigraph/shared';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { type ReactNode, useState } from 'react';
import { imageSource, useBookImages, useChapters, useOps } from '../../data';
import { paths } from '../../routes';
import { Button, ConfirmSheet, PictureTile, Sheet, TileGrid } from '../../ui';
import { captionOf } from '../image-picker/labels';
import styles from './book-home.module.css';

const lineOf = (image: Image, chapters: readonly Chapter[]): string =>
  image.origin === 'fanart' || image.origin === 'link'
    ? (image.artist ?? image.sourceName ?? 'Unknown artist')
    : captionOf(image, chapters);

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className={styles.group}>
    <h3 className="t-name">{title}</h3>
    {children}
  </section>
);

interface ChangePictureProps {
  book: Book;
  open: boolean;
  onClose(): void;
}

/** A tap changes the page at once, so there is nothing to save. */
export const ChangePicture = ({ book, open, onClose }: ChangePictureProps) => {
  const images = useBookImages(book.id)?.filter((image) => image.id !== book.cover?.imageId) ?? [];
  const chapters = useChapters(book.id) ?? [];
  const { dispatch } = useOps();
  const [asking, setAsking] = useState<Id | null>(null);
  const choose = (imageId: Id | null) =>
    dispatch({ type: 'book.set_hero', payload: { bookId: book.id, imageId } });

  const tile = (image: Image) => {
    const inUse = book.hero?.imageId === image.id;
    const caption = image.blurOnly ? 'Hidden' : lineOf(image, chapters);
    return (
      <PictureTile
        key={image.id}
        src={imageSource(image, image.origin === 'book' ? 'screen' : 'thumb')}
        alt={image.description ?? caption}
        line={inUse ? `${caption}, in use` : caption}
        // The page of a hidden picture would show it.
        sourceUrl={image.blurOnly ? null : image.sourceUrl}
        hidden={image.blurOnly}
        selected={inUse}
        mark="badge"
        onSelect={() => (image.blurOnly ? setAsking(image.id) : choose(image.id))}
      />
    );
  };
  const fromBook = images.filter((image) => image.origin === 'book');
  const saved = images.filter((image) => image.origin === 'fanart' || image.origin === 'link');
  const generated = images.filter((image) => image.origin === 'ai');

  return (
    <>
      <Sheet open={open} onClose={onClose} title="Change picture" size="tall">
        <div className={styles.groups}>
          {book.cover && (
            <Group title="Cover">
              <div className={styles.coverTile}>
                <PictureTile
                  src={imageSource(book.cover, 'thumb')}
                  alt="Cover"
                  line={book.hero ? 'Cover' : 'Cover, in use'}
                  selected={!book.hero}
                  mark="badge"
                  onSelect={() => choose(null)}
                />
              </div>
            </Group>
          )}
          {fromBook.length > 0 && (
            <Group title="From the book">
              <div className={styles.whole}>
                <TileGrid>{fromBook.map(tile)}</TileGrid>
              </div>
            </Group>
          )}
          {saved.length > 0 && (
            <Group title="Saved references">
              <TileGrid>{saved.map(tile)}</TileGrid>
            </Group>
          )}
          {generated.length > 0 && (
            <Group title="AI generated">
              <TileGrid>{generated.map(tile)}</TileGrid>
            </Group>
          )}
          <div>
            <Button variant="outline" icon={PlusIcon} to={paths.imagePicker(book.id)}>
              Add picture
            </Button>
          </div>
        </div>
      </Sheet>
      <ConfirmSheet
        open={asking !== null}
        title="Show this picture?"
        text="It may contain spoilers."
        revealLabel="Show"
        onSafe={() => setAsking(null)}
        onReveal={() => {
          if (asking) dispatch({ type: 'held.reveal', payload: { targetType: 'image', targetId: asking } });
          setAsking(null);
        }}
      />
    </>
  );
};
