import { strToU8, zipSync } from 'fflate';
import { BOOK_AUTHOR, BOOK_TITLE, chapters, type FixtureChapter, PART_TITLES, SERIES_NAME } from './chapters';
import { fixtureImage } from './images';

/**
 * Builds the novel as an EPUB file in memory.
 *
 * Both versions contain a title page, a copyright page, a page per part, a closing "About the Author" page,
 * a cover, a sketch inside Chapter 3, a map on the page of Part Two (between two chapters) and a small
 * ornament in every chapter. They differ where real files differ:
 * - EPUB 3: `nav.xhtml`, one file per chapter, table of contents entries like "1: The Ledger" and "I-1: …".
 * - EPUB 2: `toc.ncx`, entries like "Chapter 1. The Ledger", and Chapters 11 and 12 share one file
 *   and are told apart by an anchor.
 */
export interface EpubOptions {
  version?: 2 | 3;
  /** Adds the encryption file of a DRM scheme, for the "locked" state. */
  drm?: boolean;
  /** The number in the series, as the file writes it. */
  place?: string;
  title?: string;
}

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const page = (title: string, body: string) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${escapeXml(title)}</title></head>
<body>
${body}
</body>
</html>`;

const heading = (chapter: FixtureChapter): string => {
  if (chapter.kind === 'prologue') return 'Prologue';
  return chapter.kind === 'interlude' ? `Interlude ${chapter.number}` : `Chapter ${chapter.number}`;
};

const section = (chapter: FixtureChapter): string => {
  const body = chapter.paragraphs.map((text) => `<p>${escapeXml(text)}</p>`);
  if (chapter.ord === 3) {
    body.splice(1, 0, '<figure><img src="images/bird.png" alt="Sketch of a tall bird"/></figure>');
  }
  return `<section id="c${chapter.ord}">
<h1>${heading(chapter)}</h1>
<h2>${escapeXml(chapter.title)}</h2>
<div><img src="images/ornament.png" alt=""/></div>
${body.join('\n')}
</section>`;
};

const tocLabel = (chapter: FixtureChapter, version: 2 | 3): string => {
  if (chapter.kind === 'prologue') return `Prologue: ${chapter.title}`;
  if (version === 2) return `${heading(chapter)}. ${chapter.title}`;
  return `${chapter.kind === 'interlude' ? 'I-' : ''}${chapter.number}: ${chapter.title}`;
};

interface TocEntry {
  label: string;
  href: string;
  children: TocEntry[];
}

const PART_WORDS = ['', 'One', 'Two'];

export const buildTinyNovelEpub = ({
  version = 3,
  drm = false,
  place = '1',
  title: bookTitle = BOOK_TITLE,
}: EpubOptions = {}): Uint8Array => {
  const pages: { id: string; href: string; html: string }[] = [];
  const add = (id: string, title: string, body: string) => {
    pages.push({ id, href: `${id}.xhtml`, html: page(title, body) });
  };
  const toc: TocEntry[] = [];
  const parts = new Map<number, TocEntry>();

  add('cover', 'Cover', '<div><img src="images/cover.png" alt="Cover"/></div>');
  add('title', bookTitle, `<h1>${bookTitle}</h1><p>${BOOK_AUTHOR}</p>`);
  add('copyright', 'Copyright', '<p>Written for automated tests. No rights reserved.</p>');
  toc.push({ label: 'Title Page', href: 'title.xhtml', children: [] });

  for (const chapter of chapters) {
    if (chapter.part !== null && !parts.has(chapter.part)) {
      const title = PART_TITLES[chapter.part] as string;
      const name = `Part ${PART_WORDS[chapter.part]}`;
      const map =
        chapter.part === 2 ? '<figure><img src="images/map.png" alt="Map of the bay"/></figure>' : '';
      add(`part${chapter.part}`, title, `<h1>${name}</h1><h2>${title}</h2>${map}`);
      const entry = { label: `${name}: ${title}`, href: `part${chapter.part}.xhtml`, children: [] };
      parts.set(chapter.part, entry);
      toc.push(entry);
    }
    const previous = pages.at(-1);
    if (version === 2 && chapter.ord === 14 && previous) {
      previous.html = previous.html.replace('</body>', `${section(chapter)}\n</body>`);
    } else {
      add(`chapter${chapter.ord}`, chapter.title, section(chapter));
    }
    const file = pages.at(-1)?.href as string;
    const anchored = version === 2 && chapter.ord >= 13;
    const entry = {
      label: tocLabel(chapter, version),
      href: anchored ? `${file}#c${chapter.ord}` : file,
      children: [],
    };
    (chapter.part === null ? toc : (parts.get(chapter.part) as TocEntry).children).push(entry);
  }
  add('about', 'About the Author', '<h1>About the Author</h1><p>There is no author.</p>');
  toc.push({ label: 'About the Author', href: 'about.xhtml', children: [] });

  const images = ['cover', 'bird', 'map', 'ornament'] as const;
  const coverProperty = version === 3 ? ' properties="cover-image"' : '';
  const manifest = [
    ...pages.map(({ id, href }) => `<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`),
    ...images.map(
      (name) =>
        `<item id="img-${name}" href="images/${name}.png" media-type="image/png"${name === 'cover' ? coverProperty : ''}/>`,
    ),
    version === 3
      ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
      : '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
  ];
  const extraMetadata =
    version === 3
      ? `<meta property="belongs-to-collection" id="series">${SERIES_NAME}</meta>
<meta refines="#series" property="collection-type">series</meta>
<meta refines="#series" property="group-position">${place}</meta>
<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>`
      : `<meta name="cover" content="img-cover"/>
<meta name="calibre:series" content="${SERIES_NAME}"/>
<meta name="calibre:series_index" content="${place === '1' ? '1.0' : place}"/>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="${version}.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:epigraph:tiny-novel:${version}</dc:identifier>
<dc:title>${bookTitle}</dc:title>
<dc:creator>${BOOK_AUTHOR}</dc:creator>
<dc:language>en</dc:language>
${extraMetadata}
</metadata>
<manifest>
${manifest.join('\n')}
</manifest>
<spine${version === 2 ? ' toc="ncx"' : ''}>
${pages.map(({ id }) => `<itemref idref="${id}"/>`).join('\n')}
</spine>
</package>`;

  const navList = (entries: TocEntry[]): string => {
    const items = entries.map(
      ({ label, href, children }) =>
        `<li><a href="${href}">${escapeXml(label)}</a>${children.length > 0 ? navList(children) : ''}</li>`,
    );
    return `<ol>${items.join('\n')}</ol>`;
  };
  let order = 0;
  const navPoints = (entries: TocEntry[]): string =>
    entries
      .map(({ label, href, children }) => {
        order += 1;
        return `<navPoint id="n${order}" playOrder="${order}"><navLabel><text>${escapeXml(label)}</text></navLabel><content src="${href}"/>${navPoints(children)}</navPoint>`;
      })
      .join('\n');

  const files: Record<string, Uint8Array> = {
    'META-INF/container.xml': strToU8(
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    ),
    'OEBPS/content.opf': strToU8(opf),
  };
  if (version === 3) {
    files['OEBPS/nav.xhtml'] = strToU8(
      page('Contents', `<nav epub:type="toc"><h1>Contents</h1>${navList(toc)}</nav>`),
    );
  } else {
    files['OEBPS/toc.ncx'] = strToU8(
      `<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>${bookTitle}</text></docTitle><navMap>${navPoints(toc)}</navMap></ncx>`,
    );
  }
  for (const { href, html } of pages) files[`OEBPS/${href}`] = strToU8(html);
  for (const name of images) files[`OEBPS/images/${name}.png`] = fixtureImage(name);
  if (drm) {
    files['META-INF/rights.xml'] = strToU8('<rights xmlns="http://ns.adobe.com/adept"/>');
    files['META-INF/encryption.xml'] = strToU8(
      '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#"><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><CipherData><CipherReference URI="OEBPS/chapter0.xhtml"/></CipherData></EncryptedData></encryption>',
    );
  }
  // The specification wants `mimetype` first and uncompressed. A fixed time gives the same bytes every time.
  return zipSync(
    { mimetype: [strToU8('application/epub+zip'), { level: 0 }], ...files },
    { level: 6, mtime: new Date(2026, 0, 1) },
  );
};
