import type { Id } from '@epigraph/shared';
import type { ReactNode } from 'react';
import { useBook } from '../../data';
import { paths } from '../../routes';
import { EmptyState, Page, type PageProps, TextLink } from '../../ui';
import { MysteryColumn } from './MysteryList';

/** The frame that the list, the form and an open mystery share. */
export const MysteryPage = ({
  bookId,
  currentId,
  title,
  back,
  dock,
  children,
}: {
  bookId: Id;
  currentId?: Id | undefined;
  title: string;
  back?: PageProps['back'];
  dock?: ReactNode;
  children: ReactNode;
}) => {
  const book = useBook(bookId);
  if (book === undefined) return null;
  if (book === null) {
    return (
      <Page title={title}>
        <EmptyState
          title="This book is not here."
          action={<TextLink to={paths.library()}>Go to the library</TextLink>}
        />
      </Page>
    );
  }
  return (
    <Page
      title={title}
      back={back}
      dock={dock}
      list={<MysteryColumn bookId={bookId} currentId={currentId} />}
      listLabel="Mysteries"
    >
      {children}
    </Page>
  );
};
