import type { Id, SeriesInLibrary, SuggestedSeries } from '@epigraph/shared';
import { useEffect, useState } from 'react';
import type { BookImport } from '../../data';
import type { Suggestion } from './SeriesStep';

/**
 * The series of the library, and what the internet says about a book whose file does not name its series and number.
 * `series` is null until the list is there. Set `isNeeded` to false to ask nobody.
 */
export const useSeries = (
  books: BookImport,
  bookId: Id,
  inFile: SuggestedSeries | null,
  { isNeeded = true } = {},
): { series: SeriesInLibrary[] | null; suggested: Suggestion | null; isLooking: boolean } => {
  const [series, setSeries] = useState<SeriesInLibrary[] | null>(null);
  const [found, setFound] = useState<SuggestedSeries | null | undefined>(undefined);
  const mayAsk = isNeeded && (inFile === null || inFile.number === null);

  useEffect(() => {
    if (!isNeeded) return;
    let current = true;
    books.series().then(
      (list) => current && setSeries(list),
      // Without the list the series from the file, a new one and none can still be chosen.
      () => current && setSeries([]),
    );
    return () => {
      current = false;
    };
  }, [books, isNeeded]);

  useEffect(() => {
    if (!mayAsk) return;
    let current = true;
    books.findSeries(bookId).then(
      (answer) => current && setFound(answer),
      () => current && setFound(null),
    );
    return () => {
      current = false;
    };
  }, [books, bookId, mayAsk]);

  const suggested: Suggestion | null = found
    ? { ...found, from: 'internet' }
    : inFile && { ...inFile, from: 'file' };
  return { series, suggested, isLooking: mayAsk && found === undefined };
};
