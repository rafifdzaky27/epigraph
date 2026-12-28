import type { Block, Id, PictureBlock, RichText } from '@epigraph/shared';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { imageSource, useImage, useRecap } from '../../data';
import { DiagramView } from '../../diagrams';
import { paths } from '../../routes';
import {
  ChapterSource,
  credit,
  InlinePicture,
  PictureViewer,
  QuietLine,
  RichTextView,
  TextLink,
  useNamedTexts,
} from '../../ui';
import { useChapterName } from '../chapter-name';
import styles from './message.module.css';

const Picture = ({ block, bookId }: { block: PictureBlock; bookId: Id }) => {
  const image = useImage(block.imageId);
  const [open, setOpen] = useState(false);
  if (!image) return null;
  if (image.blurOnly) {
    return <QuietLine icon={EyeSlashIcon}>A picture is hidden because it may contain a spoiler.</QuietLine>;
  }
  const source = credit(image);
  const picture = {
    src: imageSource(image, 'screen'),
    width: image.width,
    height: image.height,
    alt: image.description ?? block.caption,
    caption: block.caption,
    source,
  };
  return (
    <>
      <InlinePicture
        {...picture}
        kind={image.origin === 'book' ? 'book' : 'scene'}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <PictureViewer
          pictures={[
            {
              ...picture,
              id: image.id,
              sourceUrl: image.sourceUrl,
              actions: block.cardId && (
                <TextLink to={paths.cardDetail(bookId, block.cardId)}>Open card</TextLink>
              ),
            },
          ]}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
};

/** A link to the recap of the chapter. The chapter can belong to an earlier book of the series. */
const Source = ({ chapterId }: { chapterId: Id }) => {
  const chapter = useRecap(chapterId)?.chapter;
  const label = useChapterName(chapter);
  return chapter && label ? (
    <ChapterSource to={paths.chapterRecap(chapter.bookId, chapter.id)} label={label} />
  ) : null;
};

const NO_TEXT: RichText = { text: '', marks: [] };

export const Answer = ({ blocks, bookId }: { blocks: Block[]; bookId: Id }) => {
  const navigate = useNavigate();
  const texts = useNamedTexts(
    bookId,
    useMemo(() => blocks.map((block) => (block.type === 'text' ? block.body : NO_TEXT)), [blocks]),
  );
  const sources = [
    ...new Set(
      blocks.flatMap((block) =>
        block.type === 'picture' ? [] : block.sources.map((item) => item.chapterId),
      ),
    ),
  ];
  return (
    <>
      {blocks.map((block, index) => {
        if (block.type === 'text') {
          return (
            <p key={block.id} className="t-recap">
              <RichTextView value={texts[index] ?? block.body} bookId={bookId} />
            </p>
          );
        }
        if (block.type === 'picture') return <Picture key={block.id} block={block} bookId={bookId} />;
        return (
          <DiagramView
            key={block.id}
            diagram={block.diagram}
            caption={block.caption}
            onOpenCard={(cardId) => navigate(paths.cardDetail(bookId, cardId))}
          />
        );
      })}
      {sources.length > 0 && (
        <div className={styles.sources}>
          <span className="t-small">{sources.length === 1 ? 'Source' : 'Sources'}</span>
          {sources.map((chapterId) => (
            <Source key={chapterId} chapterId={chapterId} />
          ))}
        </div>
      )}
    </>
  );
};
