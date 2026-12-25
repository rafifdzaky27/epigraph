import { createHash, randomBytes } from 'node:crypto';
import { ApiError, type ErrorCode } from '@epigraph/shared';
import { buildTinyNovelEpub, chapters, chapterText, PART_TITLES } from '@epigraph/shared/fixtures/tiny-novel';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { kosyncDocument, parseEpub } from './index';
import { type Sample, sampleEpub, temporaryFolder, writeTo } from './test-epub';

const { folder, remove } = temporaryFolder();
afterAll(remove);

const parse = (data: Uint8Array) => parseEpub(writeTo(folder, data));
const sample = (input: Sample) => parse(sampleEpub(input));
const rejects = async (data: Uint8Array, code: ErrorCode) => {
  const error = await parse(data).then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).code).toBe(code);
};

/** Long enough that no heuristic takes a section for a stray page. */
const prose = (word: string) => `<p>${`${word} and the tide came in. `.repeat(40)}</p>`;

describe.each([2, 3] as const)('the fixture novel as EPUB %i', (version) => {
  const book = () => parse(buildTinyNovelEpub({ version }));

  it('finds every chapter with its number, title, part and clean text', async () => {
    const { chapters: found, series, title } = await book();
    expect([title, series]).toEqual(['The Lamp on Gull Rock', { name: 'Harrow Quay', number: 1 }]);
    const story = found.filter((chapter) => chapter.included);
    expect(
      story.map(({ ord, kind, number, title, part, partTitle }) => ({
        ord,
        kind,
        number,
        title,
        part,
        partTitle,
      })),
    ).toEqual(
      chapters.map(({ ord, kind, number, title, part }) => ({
        ord,
        kind,
        number,
        title,
        part,
        partTitle: part === null ? null : PART_TITLES[part],
      })),
    );
    expect(story.map((chapter) => chapter.text)).toEqual(chapters.map(chapterText));
    expect(found.filter((chapter) => !chapter.included).map((chapter) => chapter.title)).toEqual([
      'About the Author',
    ]);
  });

  it('keeps the cover and the two pictures, each with the chapter that unlocks it', async () => {
    const { images } = await book();
    expect(images.map((image) => [image.href, image.isCover, image.chapterOrd])).toEqual([
      ['OEBPS/images/cover.png', true, null],
      ['OEBPS/images/bird.png', false, 3],
      ['OEBPS/images/map.png', false, 8],
    ]);
  });

  it('gives the spine file and anchor of every chapter', async () => {
    const found = (await book()).chapters;
    // Cover, title page and copyright page come first in the spine.
    expect(found[0]).toMatchObject({ spineIndex: 3, anchor: null });
    const shared = version === 2;
    expect(found[14]?.spineIndex).toBe(shared ? found[13]?.spineIndex : (found[13]?.spineIndex ?? 0) + 1);
    expect([found[13]?.anchor, found[14]?.anchor]).toEqual(shared ? ['c13', 'c14'] : [null, null]);
  });
});

describe('other shapes', () => {
  it('joins a chapter split over files and splits several chapters in one file', async () => {
    const book = await sample({
      pages: {
        'a.xhtml': `<h1>Chapter 1</h1>${prose('alpha')}`,
        'b.xhtml': prose('bravo'),
        'c.xhtml': `<h2 id="two">II</h2>${prose('charlie')}<h2 id="three">III</h2>${prose('delta')}`,
      },
      toc: [
        ['Chapter 1', 'a.xhtml'],
        ['Chapter 2', 'c.xhtml#two'],
        ['Chapter 3', 'c.xhtml#three'],
      ],
    });
    expect(book.chapters.map((c) => [c.number, c.spineIndex, c.text.split(' ')[0]])).toEqual([
      [1, 0, 'alpha'],
      [2, 2, 'charlie'],
      [3, 2, 'delta'],
    ]);
    expect(book.chapters[0]?.text).toContain('bravo');
  });

  it('finds chapters by their headings without a table of contents', async () => {
    const book = await sample({
      pages: {
        'copy.xhtml': '<p>Copyright © someone. All rights reserved.</p>',
        'all.xhtml': `<h2>Prologue</h2>${prose('alpha')}<h2>Chapter One</h2><h3>Low Water</h3>${prose('bravo')}
<h2>Interlude 1</h2>${prose('charlie')}<h2>Epilogue</h2>${prose('delta')}`,
        'next.xhtml': `<h1>Excerpt from the Next Book</h1>${prose('echo')}`,
      },
    });
    expect(book.chapters.map((c) => [c.kind, c.number, c.title, c.included])).toEqual([
      ['prologue', null, null, true],
      ['chapter', 1, 'Low Water', true],
      ['interlude', 1, null, true],
      ['epilogue', null, null, true],
      ['other', null, 'Excerpt from the Next Book', false],
    ]);
    // A preview that the table does not list must not end up inside the last chapter.
    expect(book.chapters[3]?.text).not.toContain('echo');
  });

  it('takes sections with their own names as chapters when nothing is numbered', async () => {
    const book = await sample({
      pages: { 'a.xhtml': prose('alpha'), 'b.xhtml': prose('bravo') },
      toc: [
        ['The Harbour', 'a.xhtml'],
        ['The Rock', 'b.xhtml'],
      ],
    });
    expect(book.chapters.map((c) => [c.kind, c.number, c.title, c.included])).toEqual([
      ['chapter', null, 'The Harbour', true],
      ['chapter', null, 'The Rock', true],
    ]);
  });

  it('gives a picture between two chapters to the later one', async () => {
    const picture = '<img src="map.png" alt="Map"/>';
    const toc: [string, string][] = [
      ['Chapter 1', 'a.xhtml'],
      ['Chapter 2', 'c.xhtml'],
    ];
    const ord = async (pages: Record<string, string>) =>
      (await sample({ pages, toc })).images.map((image) => image.chapterOrd);
    const one = `<h1>Chapter 1</h1>${prose('alpha')}`;
    const two = `<h1>Chapter 2</h1>${prose('bravo')}`;
    expect(await ord({ 'a.xhtml': one, 'b.xhtml': picture, 'c.xhtml': two })).toEqual([1]);
    expect(await ord({ 'a.xhtml': one + picture, 'c.xhtml': two })).toEqual([1]);
    expect(await ord({ 'a.xhtml': one, 'c.xhtml': picture + two })).toEqual([1]);
    expect(await ord({ 'a.xhtml': one, 'c.xhtml': two + picture })).toEqual([1]);
  });

  it('reads broken markup and HTML entities and never a script', async () => {
    const book = await sample({
      pages: {
        'a.xhtml': `<h1>Chapter 1</h1><p>Salt&nbsp;and <em>lamp<p>oil<br/>wick<script>alert(1)</script><a id="x"/>`,
      },
    });
    expect(book.chapters[0]?.text).toBe('Salt and lamp\n\noil\nwick');
  });
});

describe('files that are refused', () => {
  const edit = (change: (files: Record<string, Uint8Array>) => void) => {
    const files = unzipSync(buildTinyNovelEpub());
    change(files);
    return zipSync(files);
  };
  const encryption = (algorithm: string, target: string) =>
    strToU8(`<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData>
<EncryptionMethod Algorithm="${algorithm}"/><CipherData><CipherReference URI="${target}"/></CipherData>
</EncryptedData></encryption>`);

  it('tells DRM apart from obfuscated fonts', async () => {
    await rejects(buildTinyNovelEpub({ drm: true }), 'epub_drm');
    const fonts = edit((files) => {
      files['META-INF/encryption.xml'] = encryption('http://www.idpf.org/2008/embedding', 'OEBPS/f.otf');
    });
    expect((await parse(fonts)).chapters.length).toBeGreaterThan(0);
  });

  it('refuses damaged files and other archives', async () => {
    const good = buildTinyNovelEpub();
    await rejects(strToU8('not a zip'), 'epub_invalid');
    await rejects(good.subarray(0, good.length - 200), 'epub_invalid');
    await rejects(zipSync({ 'word/document.xml': strToU8('<a/>') }), 'epub_invalid');
    // One changed byte in a stored entry is caught by its checksum.
    const stored = zipSync(unzipSync(good), { level: 0 });
    const at = Buffer.from(stored).indexOf('Odile Venn');
    stored[at] = 0x30;
    await rejects(stored, 'epub_invalid');
  });

  it('refuses archives that unpack to far too much', async () => {
    const huge = edit((files) => {
      files['OEBPS/huge.bin'] = new Uint8Array(70 * 1024 * 1024);
    });
    await rejects(huge, 'file_too_large');
    const many = edit((files) => {
      for (let i = 0; i < 10_001; i++) files[`x/${i}`] = new Uint8Array();
    });
    await rejects(many, 'file_too_large');
  });

  it('refuses paths that leave the archive and absurd nesting', async () => {
    await rejects(
      edit((files) => {
        files['../outside.txt'] = strToU8('x');
      }),
      'epub_invalid',
    );
    await rejects(
      sampleEpub({
        pages: { 'a.xhtml': prose('alpha') },
        files: {
          'book/content.opf':
            '<package><metadata/><manifest><item id="a" href="../../etc/passwd" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>',
        },
      }),
      'epub_invalid',
    );
    await rejects(sampleEpub({ pages: { 'a.xhtml': '<div>'.repeat(100_000) } }), 'epub_invalid');
  });

  it('stays quick on a file made of nothing but headings', async () => {
    const page = '<h2 id="x">Chapter 1</h2>'.repeat(90_000);
    const started = performance.now();
    expect((await sample({ pages: { 'a.xhtml': page } })).chapters).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(5000);
  }, 120_000);

  it('stays quick on thousands of pictures between spaces', async () => {
    const page = `<h1>Chapter 1</h1><p>${'<img src="x"/> '.repeat(190_000)}</p><p>text</p>`;
    const started = performance.now();
    expect((await sample({ pages: { 'a.xhtml': page } })).chapters).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(5000);
  }, 120_000);

  it('says when there is nothing to read', async () => {
    await rejects(sampleEpub({ pages: { 'a.xhtml': '<img src="map.png"/>' } }), 'epub_no_chapters');
  });
});

describe('kosyncDocument', () => {
  it('hashes the samples that KOReader hashes', async () => {
    const data = randomBytes(20_000);
    const expected = createHash('md5');
    for (const offset of [0, 1024, 4096, 16_384]) expected.update(data.subarray(offset, offset + 1024));
    expect(await kosyncDocument(writeTo(folder, data))).toBe(expected.digest('hex'));
  });
});

describe('harder tables of contents', () => {
  it('splits by file when the table only lists the pages before the story', async () => {
    const book = await sample({
      pages: {
        'cover.xhtml': '<img src="map.png"/>',
        'title.xhtml': '<h1>Sample</h1>',
        'a.xhtml': `<h2>1</h2>${prose('alpha')}`,
        'b.xhtml': `<h2>2</h2>${prose('bravo')}`,
      },
      toc: [
        ['Cover', 'cover.xhtml'],
        ['Title Page', 'title.xhtml'],
      ],
    });
    expect(book.chapters.map((c) => [c.number, c.included])).toEqual([
      [1, true],
      [2, true],
    ]);
  });

  it('does not take the name of a part as the name of its first chapter', async () => {
    const book = await sample({
      pages: {
        'a.xhtml': `<h1>Part One</h1><h2>The Long Ebb</h2><h2 id="one">Chapter 1</h2>${prose('alpha')}`,
        'b.xhtml': `<h2>Chapter 2</h2><h3>Low Water</h3>${prose('bravo')}`,
      },
      toc: [
        ['Chapter 1', 'a.xhtml'],
        ['Chapter 2', 'b.xhtml'],
      ],
    });
    expect(book.chapters.map((c) => [c.title, c.part, c.partTitle])).toEqual([
      [null, 1, 'The Long Ebb'],
      ['Low Water', 1, 'The Long Ebb'],
    ]);
  });

  it('knows a prelude with a name and an interlude group', async () => {
    const book = await sample({
      pages: { 'a.xhtml': prose('alpha'), 'b.xhtml': prose('bravo'), 'c.xhtml': prose('charlie') },
      toc: [
        ['Prelude to the Flood', 'a.xhtml'],
        ['1: Salt', 'b.xhtml'],
        ['I-1. Green Wax', 'c.xhtml'],
      ],
    });
    expect(book.chapters.map((c) => [c.kind, c.number, c.title])).toEqual([
      ['prelude', null, 'Prelude to the Flood'],
      ['chapter', 1, 'Salt'],
      ['interlude', 1, 'Green Wax'],
    ]);
  });

  it('reads an interlude whose I is written as a one', async () => {
    const kinds = async (last: string) => {
      const book = await sample({
        pages: { 'a.xhtml': prose('alpha'), 'b.xhtml': prose('bravo'), 'c.xhtml': prose('charlie') },
        toc: [
          ['1: Salt', 'a.xhtml'],
          ['1-1: Green Wax', 'b.xhtml'],
          [last, 'c.xhtml'],
        ],
      });
      return book.chapters.slice(1).map((c) => [c.kind, c.number, c.title]);
    };
    expect(await kinds('1-2: Red Wax')).toEqual([
      ['interlude', 1, 'Green Wax'],
      ['interlude', 2, 'Red Wax'],
    ]);
    expect((await kinds('2-1: Red Wax'))[0]?.[0]).not.toBe('interlude');
  });
});

describe('chapters that must not run into each other', () => {
  /** Kind, number, title, whether it counts, and the words of `prose` in its text. */
  const outline = async (input: Sample) =>
    (await sample(input)).chapters.map((c) => [
      c.kind,
      c.number,
      c.title,
      c.included,
      [...new Set(c.text.match(/[a-z]+(?= and the tide)/g))].join(' '),
    ]);
  const page = (heading: string, word: string) => `<h2>${heading}</h2>${prose(word)}`;

  it('splits a file by its headings when the table has no fragments or wrong ones', async () => {
    const pages = {
      'a.xhtml': page('1', 'alpha') + page('2', 'bravo'),
      'b.xhtml': page('3', 'charlie') + page('4', 'delta'),
    };
    const expected = [
      ['chapter', 1, 'Salt', true, 'alpha'],
      ['chapter', 2, 'Oil', true, 'bravo'],
      ['chapter', 3, 'Wick', true, 'charlie'],
      ['chapter', 4, 'Glass', true, 'delta'],
    ];
    const toc = (links: string[]): [string, string][] =>
      ['1. Salt', '2. Oil', '3. Wick', '4. Glass'].map((label, i) => [label, links[i] as string]);
    expect(await outline({ pages, toc: toc(['a.xhtml', 'a.xhtml', 'b.xhtml', 'b.xhtml']) })).toEqual(
      expected,
    );
    const missing = toc(['a.xhtml#w', 'a.xhtml#x', 'b.xhtml#y', 'b.xhtml#z']);
    expect(await outline({ pages, toc: missing })).toEqual(expected);
  });

  it('finds names in the text when the table has no fragments', async () => {
    const pages = {
      'a.xhtml': page('Salt', 'alpha') + page('Oil', 'bravo'),
      'b.xhtml': `<p>Wick</p>${prose('charlie')}<p>GLASS</p>${prose('delta')}`,
    };
    const toc: [string, string][] = [
      ['Salt', 'a.xhtml'],
      ['Oil', 'a.xhtml'],
      ['Wick', 'b.xhtml'],
      ['Glass', 'b.xhtml'],
    ];
    expect(await outline({ pages, toc })).toEqual([
      ['chapter', null, 'Salt', true, 'alpha'],
      ['chapter', null, 'Oil', true, 'bravo'],
      ['chapter', null, 'Wick', true, 'charlie'],
      ['chapter', null, 'Glass', true, 'delta'],
    ]);
  });

  it('counts plain numbers as chapters when the table lists only parts', async () => {
    const pages = {
      'o.xhtml': page('Prologue', 'oscar'),
      'p.xhtml': '<h1>Part One</h1><h2>The Ebb</h2>',
      'a.xhtml': page('1', 'alpha'),
      'b.xhtml': page('2', 'bravo'),
      'q.xhtml': '<h1>Part Two</h1>',
      'c.xhtml': page('3', 'charlie'),
    };
    const toc: [string, string][] = [
      ['Prologue', 'o.xhtml'],
      ['Part One', 'p.xhtml'],
      ['Part Two', 'q.xhtml'],
    ];
    expect(await outline({ pages, toc })).toEqual([
      ['prologue', null, null, true, 'oscar'],
      ['chapter', 1, null, true, 'alpha'],
      ['chapter', 2, null, true, 'bravo'],
      ['chapter', 3, null, true, 'charlie'],
    ]);
  });

  it('finds a second interlude that the table leaves out', async () => {
    const pages = {
      'a.xhtml': page('Chapter 1', 'alpha'),
      'i.xhtml': page('Interlude', 'india'),
      'b.xhtml': page('Chapter 2', 'bravo'),
      'j.xhtml': page('Interlude', 'juliet'),
    };
    const toc: [string, string][] = [
      ['Chapter 1', 'a.xhtml'],
      ['Interlude', 'i.xhtml'],
      ['Chapter 2', 'b.xhtml'],
    ];
    expect((await outline({ pages, toc })).map((row) => row[4])).toEqual([
      'alpha',
      'india',
      'bravo',
      'juliet',
    ]);
  });

  it('gives the heading above an anchor to the chapter of that anchor', async () => {
    const text = `<h2>Chapter 1: Salt</h2>${prose('alpha')}<h2>Chapter 2</h2><h3>Oil</h3><p id="two">${'So. '.repeat(50)}</p>`;
    const book = await sample({
      pages: { 'a.xhtml': text + prose('bravo') },
      toc: [
        ['Chapter 1', 'a.xhtml'],
        ['Chapter 2', 'a.xhtml#two'],
      ],
    });
    expect(book.chapters.map((c) => [c.number, c.title])).toEqual([
      [1, 'Salt'],
      [2, 'Oil'],
    ]);
    expect(book.chapters[0]?.text).not.toMatch(/Oil|Chapter 2/);
  });

  it('never reads a contents page as a chapter', async () => {
    const names = ['Salt', 'Oil', 'Wick', 'Glass', 'Bell', 'Rope', 'Net', 'Bird'];
    const pages = {
      'a.xhtml': page('Chapter 1: Salt', 'alpha'),
      'b.xhtml': page('Chapter 2: Oil', 'bravo'),
    };
    const numbered = names.map((name, i) => `<p>Chapter ${i + 1}: ${name}</p>`).join('');
    const linked = names.map((name) => `<p><a href="a.xhtml">${name}</a></p>`).join('');
    for (const contents of [numbered, linked]) {
      expect(await outline({ pages: { 'c.xhtml': contents, ...pages } })).toEqual([
        ['chapter', 1, 'Salt', true, 'alpha'],
        ['chapter', 2, 'Oil', true, 'bravo'],
      ]);
    }
  });
});

describe('pages that only look like something else', () => {
  it('keeps a chapter of short lines that all link to a note', async () => {
    const lines = Array.from(
      { length: 12 },
      (_, i) => `<p>Line ${i} of the talk.<a href="n.xhtml#${i}">${i}</a></p>`,
    );
    const book = await sample({
      pages: {
        'a.xhtml': `<h1>Chapter 1</h1>${prose('alpha')}`,
        'b.xhtml': `<h1>Chapter 2</h1>${lines.join('')}`,
        'c.xhtml': `<h1>Chapter 3</h1>${prose('charlie')}`,
      },
    });
    expect(book.chapters.map((c) => c.number)).toEqual([1, 2, 3]);
  });

  it('keeps the name of a part that shares a file with its first chapter', async () => {
    const book = await sample({
      pages: {
        'a.xhtml': `<h1>Part One</h1><h2>The Ebb</h2><h2>1</h2>${prose('alpha')}`,
        'b.xhtml': `<h1>Part Two</h1><h2>The Flood</h2><p id="two">2</p>${prose('bravo')}`,
      },
      toc: [
        ['Part One', 'a.xhtml'],
        ['1. Salt', 'a.xhtml'],
        ['Part Two', 'b.xhtml'],
        ['2. Oil', 'b.xhtml#two'],
      ],
    });
    expect(book.chapters.map((c) => [c.number, c.title, c.part, c.partTitle])).toEqual([
      [1, 'Salt', 1, 'The Ebb'],
      [2, 'Oil', 2, 'The Flood'],
    ]);
  });
});

describe('ordinary books with typed sections and long headings', () => {
  const epigraph = '<section epub:type="epigraph"><p>Salt keeps what oil forgets.</p></section>';
  const notes = '<section epub:type="footnotes"><p>1 A note.</p></section>';
  const kinds = async (input: Sample) =>
    (await sample(input)).chapters.map((c) => [c.kind, c.number, c.title, c.included]);

  it('keeps chapters that hold an epigraph or footnotes', async () => {
    const pages = {
      'a.xhtml': `<section epub:type="chapter"><h1>The Harbour</h1>${epigraph}${prose('alpha')}</section>`,
      'b.xhtml': `<h1>The Rock</h1>${prose('bravo')}${notes}`,
    };
    const toc: [string, string][] = [
      ['The Harbour', 'a.xhtml'],
      ['The Rock', 'b.xhtml'],
    ];
    expect(await kinds({ pages, toc })).toEqual([
      ['chapter', null, 'The Harbour', true],
      ['chapter', null, 'The Rock', true],
    ]);
    const headed = {
      'a.xhtml': `<h1>Chapter 1</h1>${epigraph}${prose('alpha')}`,
      'b.xhtml': `<h1>Chapter 2</h1>${prose('bravo')}${notes}`,
    };
    expect(await kinds({ pages: headed })).toEqual([
      ['chapter', 1, null, true],
      ['chapter', 2, null, true],
    ]);
  });

  it('joins the files of a chapter around its epigraph page and its footnotes', async () => {
    const book = await sample({
      pages: {
        'a1.xhtml': '<h1>Chapter 1</h1>',
        'a2.xhtml': epigraph,
        'a3.xhtml': prose('alpha'),
        'a4.xhtml': prose('bravo') + notes,
        'e.xhtml': epigraph,
        'b.xhtml': `<h1>Chapter 2</h1>${prose('charlie')}`,
      },
      toc: [
        ['Chapter 1', 'a1.xhtml'],
        ['Chapter 2', 'b.xhtml'],
      ],
    });
    const story = book.chapters.filter((c) => c.included);
    expect(story.map((c) => c.number)).toEqual([1, 2]);
    expect(story[0]?.text).toMatch(/alpha[\s\S]*bravo/);
    // The epigraph page right before a chapter does not belong to the chapter before it.
    expect(story[0]?.text.match(/what oil forgets/g)).toHaveLength(1);
  });

  it('reads headings that run over several lines, and numbers above a hundred in words', async () => {
    const book = await sample({
      pages: {
        'o.xhtml': `<h1>Prologue<br/>The Storm</h1>${prose('oscar')}`,
        'a.xhtml': `<h1>CHAPTER ONE<br/>A LONG<br/>EBB</h1>${prose('alpha')}`,
        'b.xhtml': `<h1>CHAPTER<br/>TWO</h1>${prose('bravo')}`,
        'c.xhtml': `<h1>Chapter One Hundred</h1>${prose('charlie')}`,
        'd.xhtml': `<h1>Chapter One Hundred and Twenty-One: Oil</h1>${prose('delta')}`,
      },
    });
    expect(book.chapters.map((c) => [c.kind, c.number, c.title])).toEqual([
      ['prologue', null, 'The Storm'],
      ['chapter', 1, 'A LONG EBB'],
      ['chapter', 2, null],
      ['chapter', 100, null],
      ['chapter', 121, 'Oil'],
    ]);
  });

  it('leaves out acknowledgments without a heading and the captions of maps', async () => {
    const pages = {
      'k.xhtml': `<p>ACKNOWLEDGMENTS</p>${prose('kilo')}`,
      'a.xhtml': `<h1>Chapter 1</h1>${prose('alpha')}`,
      'm.xhtml': '<p>Map of the harbour, drawn by the harbour master.</p>',
      'b.xhtml': `<h1>Chapter 2</h1>${prose('bravo')}`,
    };
    const story = (await sample({ pages })).chapters.filter((c) => c.included);
    expect(story.map((c) => c.number)).toEqual([1, 2]);
  });

  it('finds files whose names keep their escapes inside the archive', async () => {
    const pages = {
      'a%201.xhtml': `<h1>Chapter 1</h1>${prose('alpha')}`,
      'b.xhtml': `<h1>Chapter 2</h1>${prose('b')}`,
    };
    expect((await kinds({ pages })).map((row) => row[1])).toEqual([1, 2]);
  });
});

describe('a cover that the file does not declare', () => {
  const opf = (
    id: string,
  ) => `<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>S</dc:title></metadata>
<manifest><item id="t" href="t.xhtml" media-type="application/xhtml+xml"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>
<item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="${id}" href="map.png" media-type="image/png"/></manifest>
<spine><itemref idref="t"/><itemref idref="a"/><itemref idref="b"/></spine></package>`;
  const picture = '<img src="map.png"/>';
  const pages = (title: string, second: string) => ({
    't.xhtml': title,
    'a.xhtml': `<h1>Chapter 1</h1>${prose('alpha')}`,
    'b.xhtml': `<h1>Chapter 2</h1>${prose('bravo')}${second}${prose('bravo')}`,
  });
  const images = async (id: string, title: string, second: string) =>
    (await sample({ pages: pages(title, second), files: { 'book/content.opf': opf(id) } })).images.map(
      (image) => [image.isCover, image.chapterOrd],
    );

  it('is never a picture from inside a later chapter', async () => {
    expect(await images('discovery', '<h1>S</h1>', picture)).toEqual([[false, 1]]);
    expect(await images('undercover-2', '<h1>S</h1>', picture)).toEqual([[false, 1]]);
    expect(await images('hard-cover', '<h1>S</h1>', picture)).toEqual([[false, 1]]);
    expect(await images('cover', `<h1>S</h1>${picture}`, '')).toEqual([[true, null]]);
    expect(await images('cover', '<h1>S</h1>', '')).toEqual([[true, null]]);
  });
});
