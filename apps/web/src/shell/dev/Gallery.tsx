import { type Book, newId } from '@epigraph/shared';
import {
  allOrds,
  fixtureCardId,
  fixtureDataUrl,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { ChecksIcon } from '@phosphor-icons/react/dist/csr/Checks';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { useEffect, useState } from 'react';
import { applyTheme } from '../../theme';
import {
  ActionSheet,
  AddPictureTile,
  AddSlot,
  Atmosphere,
  BottomNav,
  Button,
  CardRow,
  CardTile,
  ChapterEntry,
  ChapterRow,
  ChapterSource,
  ChoiceRow,
  ClueQuote,
  ConfirmSheet,
  CoverPicture,
  CurrentBook,
  EmptyState,
  FacingBook,
  FadingPicture,
  GalleryPicture,
  IconButton,
  InlinePicture,
  ListItem,
  ListRow,
  MyNotes,
  NoteRow,
  Page,
  PartHead,
  PictureNameButton,
  PicturePlaceholder,
  PictureTile,
  PictureViewer,
  QuestionField,
  QuietLine,
  ReadingLine,
  RecapPoint,
  ReferencesUsed,
  RichTextView,
  type RowChapter,
  RowList,
  SceneRow,
  ScreenTitle,
  SearchField,
  Section,
  Setting,
  Sheet,
  Shelf,
  SideNav,
  SkeletonLines,
  SpineBook,
  SpoilerCover,
  StatusBanner,
  StatusMessage,
  Switch,
  Tabs,
  TextField,
  TextLink,
  TileGrid,
  useIsWide,
  useLayout,
} from '../../ui';

const { book: bookId } = fixtureIds;
const card = fixtureCardId('Tessa Venn');
const mystery = fixtureMysteryId(LAMP_MYSTERY);
const here = '/dev/ui';
const cover = fixtureDataUrl('cover');
const portrait = fixtureDataUrl('portrait');
const map = fixtureDataUrl('map');
const blur = fixtureDataUrl('blur');
const book = tinyNovelRows({ read: allOrds(9) }).find((row) => row.type === 'book')?.data as Book;
const nothing = () => undefined;

const chapter = (number: number, more: Partial<RowChapter> = {}): RowChapter => ({
  kind: 'chapter',
  number,
  ord: number,
  title: `Title number ${number}`,
  titleHidden: false,
  read: true,
  recapState: 'ready',
  ...more,
});

const TEXT = 'Tessa Venn asks who lit the lamp, and the text goes on for a second line of prose.';
const at = (phrase: string) => ({ start: TEXT.indexOf(phrase), end: TEXT.indexOf(phrase) + phrase.length });
const RICH = {
  text: TEXT,
  marks: [
    { ...at('Tessa Venn'), target: 'card' as const, targetId: card },
    { ...at('who lit the lamp'), target: 'mystery' as const, targetId: mystery },
    { ...at('second line'), target: 'card' as const, targetId: newId() },
  ],
};

type Dialog = 'sheet' | 'tall' | 'confirm' | 'actions' | 'viewer' | null;
type Theme = 'default' | 'cover';
type Filter = 'open' | 'solved' | 'mine';
type Hero = 'none' | 'home' | 'card';

const connection = (state: 'online' | 'offline' | 'login', storage: 'device' | 'memory' = 'device') => ({
  state,
  storage,
  retry: nothing,
  signIn: nothing,
});

/** Every shared component in every state, with the invented novel. */
const Gallery = () => {
  const [theme, setTheme] = useState<Theme>('cover');
  const [hero, setHero] = useState<Hero>('none');
  const [filter, setFilter] = useState<Filter>('open');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [text, setText] = useState('');
  const [question, setQuestion] = useState('');
  const [on, setOn] = useState(true);
  const [open, setOpen] = useState(true);
  const [ticked, setTicked] = useState(true);
  const phone = useLayout() === 'phone';
  const wide = useIsWide();
  const close = () => setDialog(null);

  useEffect(() => {
    applyTheme({ palette: theme === 'cover' ? book.palette : null });
  }, [theme]);

  const picture = hero !== 'none' && <FadingPicture variant={hero} src={portrait} alt="" />;
  return (
    <>
      <Atmosphere backdrop={theme === 'cover' ? book.backdrop : null} />
      {phone ? <BottomNav active="home" bookId={bookId} /> : <SideNav active="chapters" bookId={bookId} />}
      <Page
        title="Components"
        back={{ label: 'Library', to: '/' }}
        listLabel="Examples"
        list={
          <>
            <ListItem title="Current row" detail="With a detail" current to={here} />
            <ListItem title="Another row" detail="With a detail" isNew current={false} to={here} />
            <ListItem title="With a picture" imageUrl={portrait} current={false} to={here} />
            <ListItem title="Title only" current={false} to={here} />
          </>
        }
        behind={wide && picture}
        dock={
          <QuestionField
            placeholder="Ask about what you have read"
            value={question}
            onChange={setQuestion}
            onSubmit={nothing}
          />
        }
      >
        {!wide && picture}
        <ScreenTitle detail="Every shared component">Components</ScreenTitle>
        <Tabs
          label="Theme"
          options={[
            { value: 'default', label: 'Default' },
            { value: 'cover', label: 'From the cover' },
          ]}
          value={theme}
          onChange={setTheme}
        />
        <Tabs
          label="Main picture"
          options={[
            { value: 'none', label: 'No picture' },
            { value: 'home', label: 'Book home' },
            { value: 'card', label: 'Card detail' },
          ]}
          value={hero}
          onChange={setHero}
        />

        <Section title="Status banner">
          <StatusBanner connection={connection('offline')} />
          <StatusBanner connection={connection('login')} />
          <StatusBanner connection={connection('online', 'memory')} />
          <StatusBanner
            connection={connection('online')}
            ai={{ state: 'usage_limit', resetsAt: new Date(2026, 0, 5, 18, 40).toISOString() }}
          />
          <StatusBanner connection={connection('online')} ai={{ state: 'login_required', resetsAt: null }} />
          <StatusBanner connection={connection('online')} ai={{ state: 'access_denied', resetsAt: null }} />
          <StatusBanner connection={connection('online')} ai={{ state: 'unavailable', resetsAt: null }} />
        </Section>

        <Section title="Buttons">
          <Button variant="main" icon={ChecksIcon} onClick={nothing}>
            Mark chapter 10 as read
          </Button>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <Button variant="small" onClick={nothing}>
              Small
            </Button>
            <Button variant="outline" icon={PencilSimpleIcon} onClick={nothing}>
              Outline
            </Button>
            <Button variant="outline" disabled onClick={nothing}>
              Disabled
            </Button>
            <IconButton icon={XIcon} label="Close" onClick={nothing} />
          </div>
          <Button variant="outline" fullWidth onClick={nothing}>
            Outline, full width
          </Button>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 24px' }}>
            <TextLink to={here}>Link onward</TextLink>
            <TextLink href="https://example.com">Outside link</TextLink>
            <TextLink expanded={open} onClick={() => setOpen(!open)}>
              Opens in place
            </TextLink>
            <ChapterSource to={here} label="Chapter 9" />
          </div>
        </Section>

        <Section title="Text with marks">
          <RecapPoint>
            <p>
              <RichTextView value={RICH} bookId={bookId} />
            </p>
            <InlinePicture
              kind="scene"
              src={portrait}
              width={400}
              height={500}
              alt="A figure"
              caption="A scene, cropped"
              source="AI generated"
              onOpen={() => setDialog('viewer')}
            />
          </RecapPoint>
          <RecapPoint>
            <p>The next point keeps the place of a picture.</p>
            <PicturePlaceholder />
          </RecapPoint>
          <InlinePicture
            kind="book"
            src={map}
            width={640}
            height={480}
            alt="A map"
            caption="A map, shown whole"
            source="From the book"
            onOpen={() => setDialog('viewer')}
          />
        </Section>

        <Section title="Fields">
          <SearchField placeholder="Search cards" value={text} onChange={setText} />
          <TextField label="Name of the series" value={text} onChange={setText} problem="Enter a name." />
          <TextField label="Note" multiline value={text} onChange={setText} />
          <Tabs
            label="Filter"
            size="row"
            options={[
              { value: 'open', label: 'Open' },
              { value: 'solved', label: 'Solved' },
              { value: 'mine', label: 'Mine' },
            ]}
            value={filter}
            onChange={setFilter}
          />
          <div>
            <ChoiceRow
              group="demo"
              name="First choice"
              detail="With a detail"
              checked={on}
              onSelect={() => setOn(true)}
            />
            <ChoiceRow group="demo" name="Second choice" checked={!on} onSelect={() => setOn(false)} />
            <Setting
              name="Show unread titles"
              detail="They can contain spoilers"
              trailing={<Switch label="Show unread titles" checked={on} onChange={setOn} />}
            />
            <Setting name="Pictures today" detail="Resets at 07:00" trailing="3 of 20" />
          </div>
        </Section>

        <Section title="Rows">
          <RowList>
            <ListRow key="a" title="Who lit the lamp?" detail="4 clues, last in Chapter 9" isNew to={here} />
            <ListRow key="b" title="A row without a detail" to={here} />
            <CardRow
              key="c"
              name="Tessa Venn"
              sentence="One sentence about her, long enough to wrap."
              to={here}
            />
            <ClueQuote key="d" quote="The lamp was warm." to={here} label="Chapter 4" />
          </RowList>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}></div>
          <SceneRow title="A scene that opens">What happens in the scene.</SceneRow>
          <div>
            <ChapterEntry to={here} label="Chapter 9">
              What changed there.
            </ChapterEntry>
            <ChapterEntry to={here} label="Chapter 4" last>
              What was known first.
            </ChapterEntry>
          </div>
          <NoteRow
            text="A note about a mystery"
            link={{ kind: 'mystery', label: 'Who lit the lamp?', to: here }}
            onOpen={nothing}
          />
        </Section>
        <MyNotes notes={[]} onAdd={nothing} onOpen={nothing} />

        <Section title="Chapters">
          <div>
            <PartHead
              title="Part 1"
              range="Chapters 1 to 8"
              open={open}
              ticked={ticked}
              onToggleOpen={() => setOpen(!open)}
              onToggleTick={() => setTicked(!ticked)}
            />
            <ChapterRow chapter={chapter(1)} recapTo={here} onToggle={nothing} onMore={nothing} />
            <ChapterRow chapter={chapter(2, { recapState: 'running' })} onToggle={nothing} />
            <ChapterRow chapter={chapter(3, { recapState: 'queued' })} onToggle={nothing} />
            <ChapterRow chapter={chapter(4, { recapState: 'failed' })} onToggle={nothing} onRetry={nothing} />
            <ChapterRow
              chapter={chapter(5, { read: false, title: null, titleHidden: true })}
              skipped
              onToggle={nothing}
            />
            <ChapterRow chapter={chapter(6, { recapState: 'none' })} onToggle={nothing} />
            <ChapterRow
              chapter={chapter(7, { read: false, title: null, titleHidden: true })}
              onToggle={nothing}
              onShowTitle={() => setDialog('confirm')}
            />
            <ChapterRow chapter={chapter(8, { read: false })} onToggle={nothing} />
          </div>
          <ReadingLine read={9} total={15} label="Chapter 9 of 15" />
          <ReadingLine read={9} total={15} searching={[2, 5]} label="Searching Chapters 2 to 5" />
          <ReadingLine
            read={9}
            total={75}
            label="Clues in Chapters 1, 2, 3 and 8"
            clues={[1, 2, 2, 3, 8].map((position) => ({ position, label: `${position}` }))}
          />
        </Section>

        <Section title="Messages">
          <StatusMessage
            icon={HourglassMediumIcon}
            primary={{ label: 'Update', onClick: nothing }}
            secondary={{ label: 'Not now', onClick: nothing }}
          >
            Chapter 9 is being summarised.
          </StatusMessage>
          <QuietLine icon={EyeSlashIcon} action={{ label: 'Review', onClick: nothing }}>
            2 pictures are hidden
          </QuietLine>
          <SkeletonLines />
          <EmptyState title="No cards yet." detail="They appear with the first recap." />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {(['sheet', 'tall', 'confirm', 'actions', 'viewer'] as const).map((name) => (
              <Button key={name} variant="outline" onClick={() => setDialog(name)}>
                Open {name}
              </Button>
            ))}
          </div>
        </Section>

        <Section title="Books and cards">
          <Shelf>
            <CurrentBook book={book} series="Book 1 of Harrow Quay" position="Chapter 9 of 15" to={here} />
            <FacingBook book={book} position="Chapter 9 of 15" to={here} />
            <FacingBook book={{ ...book, cover: null }} position="Chapter 9 of 15" to={here} />
            <SpineBook book={{ ...book, chaptersRead: 0 }} position="Not started" to={here} />
            <SpineBook
              book={{
                ...book,
                id: newId(),
                title: 'A Much Longer Title Than Most Books Have',
                palette: null,
              }}
              position="Not started"
              to={here}
            />
            <AddSlot to={here} />
          </Shelf>
          <TileGrid>
            <CardTile name="Tessa Venn" imageUrl={portrait} updated to={here} />
            <CardTile name="Harrow Quay" to={here} />
          </TileGrid>
        </Section>

        <Section title="Pictures">
          <CoverPicture src={cover} alt="Cover" />
          <div style={{ position: 'relative' }}>
            <FadingPicture variant="inset" src={portrait} alt="" />
            <div style={{ position: 'absolute', bottom: 12 }}>
              <PictureNameButton name="Tessa Venn" to={here} />
            </div>
          </div>
          <TileGrid>
            <PictureTile src={portrait} alt="A figure" line="AI generated" selected onSelect={nothing} />
            <PictureTile
              src={portrait}
              alt="A figure"
              line="Example Artist"
              sourceUrl="https://example.com"
              mark="badge"
              selected
              onSelect={nothing}
            />
            <PictureTile src={blur} alt="" line="Hidden" hidden onSelect={() => setDialog('confirm')} />
            <PictureTile alt="No picture" line="Not loaded" onSelect={nothing} />
            <GalleryPicture
              name="Someone"
              src={portrait}
              alt="A figure"
              source="AI generated"
              onOpen={nothing}
            />
            <GalleryPicture name="Someone" src={blur} alt="" source="" hidden onOpen={nothing} />
            <AddPictureTile to={here} />
          </TileGrid>
          <ReferencesUsed
            references={[
              { id: 'a', imageUrl: portrait, artist: 'Example Artist', sourceUrl: 'https://example.com' },
              { id: 'b', imageUrl: portrait, artist: null, sourceUrl: null },
            ]}
          />
          <SpoilerCover src={blur} variant="hero" onReveal={nothing} />
        </Section>
      </Page>

      <Sheet
        open={dialog === 'sheet' || dialog === 'tall'}
        size={dialog === 'tall' ? 'tall' : 'content'}
        onClose={close}
        title="Change picture"
      >
        <TextField label="Link" value={text} onChange={setText} focusFirst />
      </Sheet>
      <ConfirmSheet
        open={dialog === 'confirm'}
        title="Show the title of Chapter 7?"
        text="You have not read it yet, so it may contain a spoiler."
        revealLabel="Show"
        onSafe={close}
        onReveal={close}
      />
      <ActionSheet
        open={dialog === 'actions'}
        onClose={close}
        title="Chapter 6"
        actions={[
          { icon: XIcon, label: 'Untick this chapter', onSelect: nothing },
          { icon: ChecksIcon, label: 'Tick everything up to here', onSelect: nothing },
        ]}
      />
      {dialog === 'viewer' && (
        <PictureViewer
          pictures={['A map of the harbour', 'The same map again'].map((caption) => ({
            id: caption,
            src: map,
            width: 640,
            height: 480,
            alt: 'A map',
            caption,
            source: 'Example Artist',
            sourceUrl: 'https://example.com',
            actions: (
              <>
                <Button variant="main" onClick={close}>
                  Open card
                </Button>
                <Button variant="outline" compact onClick={close}>
                  Change picture
                </Button>
              </>
            ),
          }))}
          onClose={close}
        />
      )}
    </>
  );
};

export default Gallery;
