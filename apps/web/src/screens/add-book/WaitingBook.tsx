import { FilePlusIcon } from '@phosphor-icons/react/dist/csr/FilePlus';
import { useBookImport, useLibrary } from '../../data';
import { paths } from '../../routes';
import { StatusMessage } from '../../ui';
import { useChoices, useWaitingBook } from './waiting';

/** Leads back to a book that was uploaded and never saved. */
export const WaitingBook = () => {
  const books = useBookImport();
  const library = useLibrary();
  const waiting = useWaitingBook();
  const choices = useChoices(waiting.value?.id ?? '');
  if (!waiting.value || library?.books.some((book) => book.id === waiting.value?.id)) return null;
  const { id, title } = waiting.value;
  return (
    <StatusMessage
      icon={FilePlusIcon}
      primary={{ label: 'Continue', to: paths.addBook(id) }}
      secondary={{
        label: 'Remove',
        onClick: () => {
          choices.clear();
          waiting.clear();
          // What stays on the server is used again when the same file is chosen.
          books.discard(id).catch(() => undefined);
        },
      }}
    >
      {`You have not finished adding ${title}.`}
    </StatusMessage>
  );
};
