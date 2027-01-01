import type {
  Book,
  BookDraft,
  Bookmark,
  BookStory,
  BookText,
  BookUsage,
  Card,
  CardKind,
  Chapter,
  ConfirmBook,
  EntityMap,
  ErrorCode,
  Id,
  Image,
  ImageVariant,
  Mystery,
  Note,
  OpInput,
  PictureComplaint,
  PictureRequest,
  PictureTarget,
  Question,
  ReadingPlace,
  ReadingPosition,
  Recap,
  Relationship,
  Series,
  SeriesChoice,
  SeriesInLibrary,
  ServerStatus,
  Session,
  Settings,
  SuggestedSeries,
  SyncType,
  Timestamp,
} from '@epigraph/shared';

/**
 * What every screen may use. Screens import only from `src/data` and never call `fetch` or Dexie.
 *
 * Reading hooks answer from the device. `undefined` means that the device has not answered yet, which takes
 * a few milliseconds, so screens show nothing for it. `null` means that there is no such row for the reader.
 */
export type Loadable<T> = T | undefined;

export interface LibraryView {
  books: Book[];
  series: Series[];
}

export interface RecapView {
  chapter: Chapter;
  /** Null while it is not ready. `chapter.recapState` says why. */
  recap: Recap | null;
}

/** One line of "Previously on", from the summaries of the latest recaps in reading order. */
export interface PreviouslyItem {
  chapter: Chapter;
  summary: string;
}

/** What happened in an earlier book of the series. */
export interface EarlierStory {
  book: Book;
  story: BookStory;
}

/** A leading character who is not in the latest chapters. */
export interface LeftBehindItem extends PreviouslyItem {
  card: Card;
}

/** A place in the recaps that holds the words of a search. */
export interface StoryItem {
  chapter: Chapter;
  text: string;
}

export interface CardFilter {
  kind?: CardKind;
  /** Words in any order. Looks at names, aliases and summaries, and puts the best matches first. */
  search?: string;
}

export interface CardView {
  card: Card;
  /** `same_as` links are included, so that the screen can lead from a mask to the person. */
  relationships: { relationship: Relationship; other: Card; direction: 'from' | 'to' }[];
  mysteries: Mystery[];
  notes: Note[];
}

/** A picture of a recap that shows a card among others. */
export interface CardPicture {
  image: Image;
  /** Empty for a picture of the card itself. */
  caption: string;
}

export interface CardScene extends CardPicture {
  chapter: Chapter;
}

export interface MysteryFilter {
  view?: 'open' | 'solved' | 'mine';
}

export interface MysteryView {
  mystery: Mystery;
  cards: Card[];
  notes: Note[];
}

export interface NoteView {
  note: Note;
  /** Null when the target is hidden or gone. Then the note is shown without a link. */
  target: { label: string; to: string } | null;
}

export interface NoteFilter {
  targetId?: Id;
  search?: string;
}

export interface AskView {
  /** About the book and the others of its series, oldest first. */
  questions: Question[];
  /** From `seriesScopeLabel`. Null when nothing is read, and then asking is not possible. */
  scope: string | null;
  /** The read chapters of the whole series, in its order. */
  read: Chapter[];
  suggestions: string[];
  /** Sends the question. Resolves when the server has stored it, not when it is answered. */
  ask(text: string): Promise<Question>;
  /** Stops a question without an answer. It stays as `failed` with `ai_cancelled`. */
  cancel(questionId: Id): Promise<void>;
  /** Asks a failed or held question again, with the chapters that are ticked now. */
  retry(questionId: Id): Promise<void>;
}

export interface Suggestion {
  position: ReadingPosition;
  /** The chapter the other app is in. */
  chapter: Chapter;
  /** The unread chapters before it. Empty when only the chapter that is open there is unread. */
  toTick: Chapter[];
}

/** Changes made on the device. Applied at once and sent in the background, also after a restart. */
export interface Ops {
  dispatch(op: OpInput): void;
  /** Operations that the server has not confirmed yet. */
  pending: number;
}

/**
 * Text of the reader that the server did not take, for example a note on something that another device has
 * deleted. It stays on this device until `forget`, so that the reader can copy it.
 */
export interface RefusedText {
  id: Id;
  kind: 'note' | 'mystery' | 'theory' | 'answer' | 'clue' | 'name' | 'aliases' | 'summary';
  text: string;
  writtenAt: Timestamp;
}

/** `login` means that the reader has to sign in again. All stored data stays readable. */
/**
 * `offline`: no answer at all. `down`: the network is there and the server is not. `fault`: the server or this app
 * has failed, so a better connection would not help.
 */
export type ConnectionState = 'online' | 'offline' | 'down' | 'fault' | 'login';

export interface Connection {
  state: ConnectionState;
  syncing: boolean;
  lastSyncAt: string | null;
  /**
   * `memory` means that the browser cannot store anything new, for example on a full disk. Everything works,
   * but unsent changes are lost when the page closes, so the interface says so and offers to load it again.
   */
  storage: 'device' | 'memory';
  retry(): void;
  /** Opens `/auth/renew` and returns to the current screen. */
  signIn(): void;
}

export interface PicturePicker {
  /** The newest search and the newest generation for the target. */
  search: Loadable<PictureRequest | null>;
  generation: Loadable<PictureRequest | null>;
  startSearch(options?: { fresh?: boolean }): Promise<void>;
  /** `instead` names the disliked picture and what is wrong with it. */
  generate(options?: { anotherAngle?: boolean; instead?: PictureComplaint & { imageId: Id } }): Promise<void>;
  reveal(candidateId: Id): Promise<void>;
  choose(candidateId: Id, as: 'hero' | 'gallery'): Promise<Image>;
  pasteLink(url: string, artist: string | null): Promise<Image>;
}

/** Everything of Add book. These calls need the network and throw `ApiError`. */
export interface BookImport {
  upload(file: File, onProgress: (share: number) => void, signal?: AbortSignal): Promise<BookDraft>;
  /** With the `ord` of ticked chapters, their titles come too. */
  loadDraft(bookId: Id, readOrds?: readonly number[]): Promise<BookDraft>;
  discard(bookId: Id): Promise<void>;
  /** Takes a book of the library away, on every device. */
  remove(bookId: Id): Promise<void>;
  confirm(bookId: Id, input: ConfirmBook): Promise<void>;
  /** What the AI did for a book so far. */
  usage(bookId: Id): Promise<BookUsage>;
  series(): Promise<SeriesInLibrary[]>;
  /** Asks free catalogues on the internet. Null when none of them knows. */
  findSeries(bookId: Id): Promise<SuggestedSeries | null>;
  changeSeries(bookId: Id, series: SeriesChoice): Promise<void>;
}

/**
 * The hooks behind `src/data`. `fixture/` implements them with the invented novel. The real version reads
 * Dexie. Both have to keep these signatures.
 */
export interface BookTextView {
  /** Undefined until it is on the device. */
  text: Loadable<BookText>;
  /** Why it could not be loaded. */
  error: ErrorCode | null;
  retry(): void;
}

export interface DataHooks {
  useSession(): Loadable<Session | null>;
  useLibrary(): Loadable<LibraryView>;
  useBook(bookId: Id): Loadable<Book | null>;
  /** In reading order. */
  useChapters(bookId: Id): Loadable<Chapter[]>;
  useRecap(chapterId: Id): Loadable<RecapView | null>;
  /** The latest three read chapters with a recap, oldest first. */
  usePreviously(bookId: Id): Loadable<PreviouslyItem[]>;
  /** "The story so far" of the earlier books in the series, the first one first. */
  useStorySoFar(bookId: Id): Loadable<EarlierStory[]>;
  useLeftBehind(bookId: Id): Loadable<LeftBehindItem[]>;
  /** What the recaps tell about these words. */
  useStory(bookId: Id, search: string): Loadable<StoryItem[]>;
  /** By name. */
  useCards(bookId: Id, filter?: CardFilter): Loadable<Card[]>;
  /** Cards that changed since the reader last opened them, those of the latest chapter first. */
  useUpdatedCards(bookId: Id, limit: number): Loadable<Card[]>;
  useCard(cardId: Id): Loadable<CardView | null>;
  /** The latest chapter comes first. Pictures of the card itself are not repeated. */
  useCardScenes(cardId: Id): Loadable<CardScene[]>;
  /** All clear pictures of a card, to look through one after the other. */
  useCardPictures(cardId: Id): Loadable<CardPicture[]>;
  useRelationships(bookId: Id): Loadable<{ cards: Card[]; relationships: Relationship[] }>;
  /** The ones touched last come first. */
  useMysteries(bookId: Id, filter?: MysteryFilter): Loadable<Mystery[]>;
  useMystery(mysteryId: Id): Loadable<MysteryView | null>;
  /** Changed last comes first. */
  useNotes(bookId: Id, filter?: NoteFilter): Loadable<NoteView[]>;
  useAsk(bookId: Id): Loadable<AskView>;
  /** The text of all chapters. It is loaded once and then read from the device. */
  useBookText(bookId: Id): BookTextView;
  /** Where the reader stopped, on whichever device that was last. Null before the first page. */
  usePlace(bookId: Id): Loadable<ReadingPlace | null>;
  /** In reading order. */
  useBookmarks(bookId: Id): Loadable<Bookmark[]>;
  /** What another reading app suggests, or null. */
  useSuggestion(bookId: Id): Loadable<Suggestion | null>;
  useImage(imageId: Id | null): Loadable<Image | null>;
  /** Pictures of a book that may become its hero picture. */
  useBookImages(bookId: Id): Loadable<Image[]>;
  useSettings(): Loadable<Settings>;
  useStatus(): Loadable<ServerStatus>;
  /** Unfinished and failed jobs, and `Try again`. */
  useJobs(): Loadable<{ jobs: ServerStatus['jobs']; retry(jobId: Id): Promise<void> }>;
  useOps(): Ops;
  /** Oldest first, and empty nearly always. */
  useRefusedTexts(): { texts: RefusedText[]; forget(id: Id): Promise<void> };
  useConnection(): Connection;
  usePicturePicker(target: PictureTarget): PicturePicker;
  useBookImport(): BookImport;
  /** Asks for one hidden title. The chapter row changes when it arrives. */
  useRevealTitle(): (chapterId: Id) => Promise<void>;
  /** Makes a new key for reading apps. It is shown once. */
  useCreateKosyncKey(): () => Promise<{ serverUrl: string; username: string; password: string }>;
}

/** Address of a stored picture. A picture that may be a spoiler always gives its blurred copy. */
export type ImageSource = (image: Pick<Image, 'files'>, variant: ImageVariant) => string;

/** Address of a picture inside the text of a book. */
export type BookPictureSource = (text: Pick<BookText, 'bookId' | 'version'>, file: number) => string;

/** All rows of one book on the device, by type and id. */
export type DeviceRows = { [T in SyncType]: Map<Id, EntityMap[T]> };
