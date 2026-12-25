import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureImage } from '@epigraph/shared/fixtures/tiny-novel';
import { strToU8, zipSync } from 'fflate';

/** Small hand-made EPUB files for the shapes that the fixture novel does not have. */

export const temporaryFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), 'epigraph-epub-'));
  return { folder, remove: () => rmSync(folder, { recursive: true, force: true }) };
};

export const writeTo = (folder: string, data: Uint8Array): string => {
  const path = join(folder, `${Math.random().toString(36).slice(2)}.epub`);
  writeFileSync(path, data);
  return path;
};

export interface Sample {
  /** File name to the content of its body. The order is the spine. */
  pages: Record<string, string>;
  /** `[label, href]`. Without it the book has no table of contents. */
  toc?: [string, string][];
  /** Extra or replaced archive entries. */
  files?: Record<string, string>;
}

export const sampleEpub = ({ pages, toc, files = {} }: Sample): Uint8Array => {
  const names = Object.keys(pages);
  const xhtml = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title/></head>
<body>${body}</body></html>`;
  const entries: Record<string, string> = {
    'META-INF/container.xml':
      '<container><rootfiles><rootfile full-path="book/content.opf"/></rootfiles></container>',
    'book/content.opf': `<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Sample</dc:title></metadata>
<manifest>${names.map((name, i) => `<item id="p${i}" href="${name}" media-type="application/xhtml+xml"/>`).join('')}
${toc ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ''}
<item id="map" href="map.png" media-type="image/png"/></manifest>
<spine>${names.map((_, i) => `<itemref idref="p${i}"/>`).join('')}</spine></package>`,
    ...Object.fromEntries(Object.entries(pages).map(([name, body]) => [`book/${name}`, xhtml(body)])),
  };
  if (toc) {
    const items = toc.map(([label, href]) => `<li><a href="${href}">${label}</a></li>`).join('');
    entries['book/nav.xhtml'] = xhtml(`<nav><ol>${items}</ol></nav>`);
  }
  const zip = Object.fromEntries(
    Object.entries({ ...entries, ...files }).map(([name, text]) => [name, strToU8(text)]),
  );
  return zipSync({ ...zip, 'book/map.png': fixtureImage('map') });
};
