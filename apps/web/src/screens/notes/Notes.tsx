import { type Id, newId } from '@epigraph/shared';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useBook, useNotes, useOps } from '../../data';
import type { NoteView } from '../../data/types';
import { paths } from '../../routes';
import {
  Button,
  EmptyState,
  ListItem,
  NoteRow,
  Page,
  RowList,
  ScreenTitle,
  SearchField,
  TextLink,
  useIsWide,
} from '../../ui';
import { type NoteLink, useNoteDraft } from './draft';
import { NoteEditor, parseLink } from './NoteEditor';
import styles from './notes.module.css';
import { RefusedTexts } from './RefusedTexts';

const rowLink = ({ note, target }: NoteView) =>
  target
    ? // A note about the book shows the same open book as one about a chapter.
      { ...target, kind: note.targetType === 'book' ? ('chapter' as const) : note.targetType }
    : undefined;

const linkOf = ({ note }: NoteView): NoteLink => ({ type: note.targetType, id: note.targetId });

const NoMatch = ({ search, onClear }: { search: string; onClear(): void }) => (
  <EmptyState
    title={`No note matches “${search}”.`}
    action={
      <Button variant="outline" onClick={onClear}>
        Clear search
      </Button>
    }
  />
);

/**
 * The address says what is open: `?note=<id>` edits a note, `?target=<type>:<id>` writes a new one about
 * that thing and `?new=1` writes one about the book. Other screens link here with the first two.
 */
export const Notes = () => {
  const { bookId = '' } = useParams();
  const [params] = useSearchParams();
  const { key, state } = useLocation();
  // The device stores a change a moment after it was made. The address says what is on its way.
  const change = state as { made?: Id; gone?: Id } | null;
  const navigate = useNavigate();
  const wide = useIsWide();
  const book = useBook(bookId);
  const notes = useNotes(bookId);
  const [search, setSearch] = useState('');
  const found = useNotes(bookId, { search });
  const { dispatch } = useOps();

  const noteId = params.get('note');
  const target = parseLink(params.get('target'));
  const aboutBook: NoteLink = { type: 'book', id: bookId };
  const draft = useNoteDraft(noteId, target ?? aboutBook);
  const isWaiting = useNoteDraft(null, aboutBook).value !== null;
  const writing = !noteId && (target !== null || params.has('new'));
  const editing = noteId !== null || writing;
  // Whoever came from another screen goes back there when done.
  const cameToEdit = useRef(editing && key !== 'default');

  if (book === undefined || notes === undefined) return null;
  if (book === null) {
    return (
      <Page title="Notes">
        <EmptyState
          title="This book is not here."
          action={<TextLink to={paths.library()}>Go to the library</TextLink>}
        />
      </Page>
    );
  }

  const list = paths.notes(bookId);
  const addAddress = `${list}?new=1`;
  const addLabel = isWaiting ? 'Continue note' : 'Add note';
  const first = notes.find((row) => row.note.id !== change?.gone);
  if (wide && !editing && first) return <Navigate replace to={`${list}?note=${first.note.id}`} />;

  const view = noteId ? (notes.find((row) => row.note.id === noteId) ?? null) : null;
  const leave = () => (key === 'default' ? navigate(list, { replace: true }) : navigate(-1));
  const save = (text: string, link: NoteLink) => {
    const id: Id = view?.note.id ?? newId();
    if (view) {
      const was = draft.value?.was ?? view.note.text;
      dispatch({ type: 'note.edit', payload: { noteId: id, text, was } });
    } else {
      dispatch({
        type: 'note.add',
        payload: { noteId: id, bookId, targetType: link.type, targetId: link.id, text },
      });
    }
    draft.clear();
    // Beside the list the saved note stays open.
    if (wide && !cameToEdit.current) navigate(`${list}?note=${id}`, { replace: true, state: { made: id } });
    else leave();
  };
  const remove = () => {
    if (!view) return;
    draft.clear();
    if (cameToEdit.current || !wide) leave();
    else navigate(list, { replace: true, state: { gone: view.note.id } });
    dispatch({ type: 'note.delete', payload: { noteId: view.note.id } });
  };

  const searchField = <SearchField value={search} onChange={setSearch} placeholder="Search notes" />;
  const column = notes.length > 0 && (
    <>
      <div className={styles.columnHead}>
        <h2 className="t-heading">Notes</h2>
        {searchField}
        <div>
          <Button variant="outline" icon={PlusIcon} to={addAddress}>
            {addLabel}
          </Button>
        </div>
      </div>
      {found?.map((row) => (
        <ListItem
          key={row.note.id}
          title={<span className={styles.firstLine}>{row.note.text}</span>}
          detail={row.target?.label}
          current={row.note.id === noteId}
          to={`${list}?note=${row.note.id}`}
        />
      ))}
      {found?.length === 0 && <NoMatch search={search} onClear={() => setSearch('')} />}
    </>
  );

  return (
    <Page
      title={editing ? (view ? 'Edit note' : 'New note') : 'Notes'}
      // Beside the list another note is one tap away. Whoever came to write one needs the way back.
      close={
        editing && (!wide || cameToEdit.current || notes.length === 0)
          ? { label: 'Close', onClick: leave }
          : undefined
      }
      list={column || undefined}
      listLabel="Notes"
      column={notes.length === 0 && !editing ? 'left' : 'reading'}
    >
      {noteId && !view && !draft.value ? (
        noteId !== change?.made &&
        noteId !== change?.gone && (
          <EmptyState
            title="This note is no longer here."
            action={<TextLink to={list}>See all notes</TextLink>}
          />
        )
      ) : editing ? (
        <NoteEditor
          key={params.toString()}
          bookId={bookId}
          view={view}
          draft={draft}
          isGone={noteId !== null && view === null}
          initialLink={view ? linkOf(view) : (target ?? aboutBook)}
          onSave={save}
          onDelete={remove}
        />
      ) : (
        <>
          <ScreenTitle>Notes</ScreenTitle>
          <RefusedTexts />
          {notes.length === 0 ? (
            <div className={styles.body}>
              <EmptyState
                title="No notes yet."
                detail="Write one on any chapter, card or mystery. They all come together here."
                action={
                  <Button variant="outline" fullWidth icon={PlusIcon} to={addAddress}>
                    {addLabel}
                  </Button>
                }
              />
            </div>
          ) : (
            <div className={styles.body}>
              {searchField}
              {found?.length === 0 ? (
                <NoMatch search={search} onClear={() => setSearch('')} />
              ) : (
                <RowList gap={20}>
                  {found?.map((row) => (
                    <NoteRow
                      key={row.note.id}
                      text={row.note.text}
                      link={rowLink(row)}
                      onOpen={() => navigate(`${list}?note=${row.note.id}`)}
                    />
                  ))}
                </RowList>
              )}
              <Button variant="outline" fullWidth icon={PlusIcon} to={addAddress}>
                {addLabel}
              </Button>
            </div>
          )}
        </>
      )}
      {editing && <RefusedTexts />}
    </Page>
  );
};
