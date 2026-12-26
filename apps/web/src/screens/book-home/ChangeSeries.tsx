import type { Book } from '@epigraph/shared';
import { BooksIcon } from '@phosphor-icons/react/dist/csr/Books';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useState } from 'react';
import { useBookImport } from '../../data';
import { Button, Sheet, SkeletonLines, StatusMessage } from '../../ui';
import { type SeriesInput, seriesChoice } from '../add-book/draft';
import { SeriesStep } from '../add-book/SeriesStep';
import { useSeries } from '../add-book/use-series';
import { problemText } from '../settings/problem';

const now = ({ seriesId, seriesNumber }: Book): SeriesInput => ({
  choice: seriesId ? 'existing' : 'none',
  seriesId,
  name: '',
  number: String(seriesNumber ?? 1),
});

const Choice = ({ book, onDone }: { book: Book; onDone(): void }) => {
  // Kept from the first render, so that the effects inside do not run again.
  const [books] = useState(useBookImport());
  const [value, setValue] = useState(now(book));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Whoever placed the book already knows better than a catalogue.
  const { series, suggested, isLooking } = useSeries(books, book.id, null);
  const save = async () => {
    const choice = seriesChoice(value);
    if (!choice || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      await books.changeSeries(book.id, choice);
      onDone();
    } catch (error) {
      setProblem(problemText(error));
      setSaving(false);
    }
  };
  if (!series) return <SkeletonLines />;
  return (
    <>
      {problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>}
      <SeriesStep
        bookId={book.id}
        suggested={suggested}
        isLooking={isLooking}
        series={series}
        value={value}
        onChange={setValue}
        onContinue={() => void save()}
        action={saving ? 'Saving' : 'Save'}
      />
    </>
  );
};

/** For a book that was added without its series, or with a wrong number. */
export const ChangeSeries = ({ book }: { book: Book }) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = () => setIsOpen(false);
  return (
    <>
      <Button variant="outline" icon={BooksIcon} onClick={() => setIsOpen(true)}>
        {book.seriesId ? 'Change series' : 'Add to a series'}
      </Button>
      <Sheet open={isOpen} onClose={close} title="Series" size="tall">
        <Choice book={book} onDone={close} />
      </Sheet>
    </>
  );
};
