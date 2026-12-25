import { chapterHeading, chapterLabel } from '@epigraph/shared';
import { useParams } from 'react-router';
import { useChapters, useConnection, useRecap } from '../../data';
import { paths } from '../../routes';
import { Button, EmptyState, Page, ScreenTitle, SkeletonLines } from '../../ui';
import { ChapterNotes } from './ChapterNotes';
import styles from './chapter-recap.module.css';
import { Neighbours } from './Neighbours';
import { RecapContent } from './RecapContent';
import { RecapList } from './RecapList';
import { RecapStatus } from './RecapStatus';

export const ChapterRecap = () => {
  const { bookId = '', chapterId = '' } = useParams();
  const view = useRecap(chapterId);
  const chapters = useChapters(bookId);
  const { syncing, state } = useConnection();
  const chapter = view?.chapter;
  const body = view?.recap?.body;
  const title = chapter?.read ? chapter.title : null;
  return (
    <Page
      title={chapter ? (title ? chapterHeading(chapter) : chapterLabel(chapter)) : 'Chapter'}
      back={{ label: 'Chapters', to: paths.chapters(bookId) }}
      list={<RecapList bookId={bookId} chapterId={chapterId} chapters={chapters ?? []} />}
      listLabel="Chapter list"
      banner={view && !body ? 'all' : 'connection'}
    >
      {view && chapter && (
        // The key starts every chapter afresh: closed scenes and no open picture.
        <div key={chapter.id}>
          <ScreenTitle>
            {chapterLabel(chapter)}
            {title && (
              <>
                , <br />
                {title}
              </>
            )}
          </ScreenTitle>
          {view.recap && body && chapter.read ? (
            <RecapContent bookId={bookId} recap={view.recap} body={body} />
          ) : (
            <div className={styles.status}>
              <RecapStatus bookId={bookId} view={view} />
            </div>
          )}
          <ChapterNotes bookId={bookId} chapterId={chapter.id} />
          <Neighbours bookId={bookId} chapterId={chapter.id} chapters={chapters ?? []} />
        </div>
      )}
      {view === null &&
        (syncing ? (
          <SkeletonLines />
        ) : (
          <>
            <ScreenTitle>Chapter</ScreenTitle>
            <div className={styles.missing}>
              <EmptyState
                title={
                  state === 'online' ? 'This chapter does not exist.' : 'This chapter is not on this device.'
                }
                action={
                  <Button variant="outline" to={paths.chapters(bookId)}>
                    Open chapters
                  </Button>
                }
              />
            </div>
          </>
        ))}
    </Page>
  );
};
