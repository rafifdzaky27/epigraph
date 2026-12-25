import { Navigate, useLocation, useParams, useSearchParams } from 'react-router';
import { useMysteries } from '../../data';
import { paths } from '../../routes';
import { useIsWide } from '../../ui';
import { AddMystery } from './AddMystery';
import { EmptyDetail, MysteryList, useViewParam } from './MysteryList';
import { MysteryPage } from './MysteryPage';

export const Mysteries = () => {
  const { bookId = '' } = useParams();
  const wide = useIsWide();
  const [params] = useSearchParams();
  const adding = params.has('new');
  const { view, query } = useViewParam();
  // A deleted mystery stays on the device for a moment. It must not be opened again.
  const gone = (useLocation().state as { gone?: string } | null)?.gone;
  const first = useMysteries(bookId, { view })?.find((mystery) => mystery.id !== gone);

  // Beside the list there is always an open mystery, and the address names it.
  if (wide && !adding && first) {
    return <Navigate replace to={`${paths.mysteryDetail(bookId, first.id)}${query}`} />;
  }
  return (
    <MysteryPage
      bookId={bookId}
      title={adding ? 'New mystery' : 'Mysteries'}
      back={adding ? { label: 'Mysteries', to: `${paths.mysteries(bookId)}${query}` } : undefined}
    >
      {adding ? (
        <AddMystery bookId={bookId} />
      ) : wide ? (
        <EmptyDetail bookId={bookId} />
      ) : (
        <MysteryList bookId={bookId} />
      )}
    </MysteryPage>
  );
};
