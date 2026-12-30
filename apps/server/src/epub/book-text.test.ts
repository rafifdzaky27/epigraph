import { buildTinyNovelEpub, chapters, chapterText } from '@epigraph/shared/fixtures/tiny-novel';
import { afterAll, describe, expect, it } from 'vitest';
import { parseEpub, readEpubPicture, readEpubText, type TextPiece } from './index';
import { sampleEpub, temporaryFolder, writeTo } from './test-epub';

const { folder, remove } = temporaryFolder();
afterAll(remove);

const css = `
/* A comment { with: braces } */
@import url("other.css");
p, .body { margin: 0; text-indent: 1.5em }
.first { text-indent: 0 }
.space { margin-top: 1.4em; text-indent: 0 }
.empty { height: 1em }
.it { font-style: italic }
span.sc { font-variant: small-caps }
.off { display: none }
.letter { margin: 1em 2em }
.end { text-align: right }
@media print { .body { font-style: italic } }`;

/** The pieces of one chapter with this body. */
const read = async (body: string): Promise<TextPiece[]> => {
  const filler = `<p>${'They waited for the tide, and it took its time. '.repeat(8)}</p>`.repeat(4);
  const path = writeTo(
    folder,
    sampleEpub({
      pages: { 'one.xhtml': `<h1>Chapter 1</h1>${filler}<h1>Chapter 2</h1>${body}` },
      files: {
        'book/content.opf': `<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>S</dc:title></metadata>
<manifest><item id="p0" href="one.xhtml" media-type="application/xhtml+xml"/>
<item id="css" href="style.css" media-type="text/css"/><item id="map" href="map.png" media-type="image/png"/></manifest>
<spine><itemref idref="p0"/></spine></package>`,
        'book/style.css': css,
      },
    }),
  );
  return (await readEpubText(path))[1]?.pieces ?? [];
};
const styled = (piece: TextPiece | undefined) =>
  piece?.type === 'text'
    ? piece.styles.map(({ start, end, style }) => [piece.text.slice(start, end), style])
    : [];
const textOf = (piece: TextPiece) => (piece.type === 'text' ? piece.text : piece.type);

describe.each([2, 3] as const)('the fixture novel as EPUB %i', (version) => {
  it('has the same words as the import, with the pictures in their places', async () => {
    const path = writeTo(folder, buildTinyNovelEpub({ version }));
    const text = await readEpubText(path);
    const { chapters: rows } = await parseEpub(path);
    expect(text.map(({ ord, spineIndex, anchor }) => [ord, spineIndex, anchor])).toEqual(
      rows.map(({ ord, spineIndex, anchor }) => [ord, spineIndex, anchor]),
    );
    for (const chapter of chapters) {
      const words = text[chapter.ord]?.pieces.filter((piece) => piece.type === 'text').map(textOf);
      expect(words?.join('\n\n')).toBe(chapterText(chapter));
    }
    const kinds = text.map(({ pieces }) => pieces.map(({ type }) => type));
    expect(kinds[3]?.slice(0, 3)).toEqual(['text', 'picture', 'text']);
    // The map stands on the page of Part Two, before its first chapter. The cover is nowhere.
    const pictures = text.flatMap(({ ord, pieces }) =>
      pieces.flatMap((piece) => (piece.type === 'picture' ? [[ord, piece.href.split('/').at(-1)]] : [])),
    );
    const partTwo = chapters.find(({ part }) => part === 2)?.ord;
    expect(pictures).toEqual([
      [3, 'bird.png'],
      [partTwo, 'map.png'],
    ]);
    const map = await readEpubPicture(path, 'OEBPS/images/map.png');
    expect(map?.mime).toBe('image/png');
    expect(await readEpubPicture(path, 'OEBPS/images/none.png')).toBeNull();
  });
});

describe('the look of the text', () => {
  it('finds slanted, bold and small words at their places after spaces were joined', async () => {
    const [first, second, third] = await read(
      `<p>He   said <i>never\n again</i>, and <span class="it">meant</span> it.</p>
       <p class="it">All <b>of it</b></p>
       <p><span class="sc">The Quay</span> x<sup>2</sup> a<i> </i>b <i>one</i> <i>two</i></p>`,
    );
    expect(first && textOf(first)).toBe('He said never again, and meant it.');
    expect(styled(first)).toEqual([
      ['never again', 'italic'],
      ['meant', 'italic'],
    ]);
    expect(styled(second)).toEqual([
      ['All of it', 'italic'],
      ['of it', 'bold'],
    ]);
    expect(styled(third)).toEqual([
      ['The Quay', 'caps'],
      ['2', 'super'],
      ['one two', 'italic'],
    ]);
  });

  it('knows the break between two scenes in all its forms, and only between texts', async () => {
    const pieces = await read(
      `<hr/><p class="first">One</p><p>* * *</p><p>Two</p><hr/><p>Three</p>
       <div><img src="line.png" alt=""/></div><p class="space">Four</p><p class="empty">&#160;</p><p>Five</p>
       <p class="off">hidden</p><p>• • •</p>`,
    );
    expect(
      pieces.map((piece) => (piece.type === 'text' && piece.gap ? `gap ${piece.text}` : textOf(piece))),
    ).toEqual(['One', 'break', 'Two', 'break', 'Three', 'gap Four', 'gap Five']);
    expect(pieces.map((piece) => piece.type === 'text' && piece.flush)).toEqual([
      true,
      false,
      false,
      false,
      false,
      true,
      false,
    ]);
  });

  it('sets letters in, and keeps the side that a line stands on', async () => {
    const pieces = await read(
      `<p>Before</p><blockquote><p>Dear Pim</p></blockquote><div class="letter"><p>Come home</p>
       <p class="end">Father</p></div><p style="text-align: center">After</p>`,
    );
    expect(
      pieces.map((piece) => piece.type === 'text' && [piece.text, piece.inset, piece.align, piece.gap]),
    ).toEqual([
      ['Before', false, 'start', false],
      ['Dear Pim', true, 'start', false],
      ['Come home', true, 'start', true],
      ['Father', true, 'end', false],
      ['After', false, 'center', true],
    ]);
  });
});
