import { ApiError } from '@epigraph/shared';
import type { Element } from 'domhandler';
import type { Archive } from './archive';
import {
  attribute,
  childElements,
  collapseSpace,
  decodeText,
  descendants,
  fragmentOf,
  localName,
  parseMarkup,
  resolvePath,
  textOf,
} from './markup';

const MAX_PACKAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOC_ENTRIES = 5000;
/** A book belongs to a few collections at most. */
const MAX_COLLECTIONS = 20;

/** Font obfuscation is not DRM: the text stays readable. */
const OBFUSCATION = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC']);

export interface ManifestItem {
  path: string;
  mime: string;
  properties: string[];
}

export interface SpineItem {
  /** Position among the content documents of the spine, which is how KOReader counts `DocFragment`. */
  index: number;
  path: string;
  linear: boolean;
}

export interface TocEntry {
  label: string;
  path: string | null;
  fragment: string | null;
  children: TocEntry[];
}

export interface Package {
  title: string;
  author: string | null;
  language: string | null;
  series: { name: string; number: number | null } | null;
  manifest: Map<string, ManifestItem>;
  spine: SpineItem[];
  toc: TocEntry[];
  coverPath: string | null;
  /** A picture that only has "cover" in its name. It can also be a picture from inside the story. */
  coverGuess: string | null;
}

const readXml = async (archive: Archive, path: string) =>
  parseMarkup(decodeText(await archive.read(path, MAX_PACKAGE_BYTES)), 'xml');

/** Throws epub_drm when anything besides fonts is scrambled in a way only a licence can undo. */
const rejectDrm = async (archive: Archive): Promise<void> => {
  if (!archive.has('META-INF/encryption.xml')) return;
  const document = await readXml(archive, 'META-INF/encryption.xml');
  for (const data of descendants(document, 'encrypteddata')) {
    const method = childElements(data, 'encryptionmethod')[0];
    const algorithm = method && attribute(method, 'Algorithm');
    if (!algorithm || !OBFUSCATION.has(algorithm)) throw new ApiError('epub_drm');
  }
};

const findOpf = async (archive: Archive): Promise<string> => {
  const document = await readXml(archive, 'META-INF/container.xml');
  const roots = [...descendants(document, 'rootfile')];
  const root =
    roots.find((element) => attribute(element, 'media-type') === 'application/oebps-package+xml') ?? roots[0];
  const path = root && attribute(root, 'full-path');
  if (!path) throw new ApiError('epub_invalid');
  return path;
};

const wholeNumber = (value: string | undefined): number | null => {
  const number = Number(value?.trim());
  return value && Number.isInteger(number) && number >= 1 && number < 10_000 ? number : null;
};

const seriesOf = (metas: Element[]): Package['series'] => {
  const calibre = (name: string) => {
    const meta = metas.find((element) => attribute(element, 'name') === name);
    return meta && attribute(meta, 'content');
  };
  const collections = metas.filter((meta) => attribute(meta, 'property') === 'belongs-to-collection');
  for (const meta of collections.slice(0, MAX_COLLECTIONS)) {
    const refines = metas.filter((element) => attribute(element, 'refines') === `#${attribute(meta, 'id')}`);
    const value = (property: string) => {
      const found = refines.find((element) => attribute(element, 'property') === property);
      return found && textOf(found);
    };
    const name = textOf(meta).slice(0, 200);
    if (name && (value('collection-type') ?? 'series') === 'series') {
      return { name, number: wholeNumber(value('group-position')) };
    }
  }
  const name = collapseSpace(calibre('calibre:series') ?? '').slice(0, 200);
  return name ? { name, number: wholeNumber(calibre('calibre:series_index')) } : null;
};

const navEntries = (list: Element, base: string, budget: { left: number }): TocEntry[] =>
  childElements(list, 'li').flatMap((item) => {
    const link = childElements(item).find((child) => ['a', 'span'].includes(localName(child.name)));
    const nested = childElements(item, 'ol')[0];
    const children = nested ? navEntries(nested, base, budget) : [];
    if (!link || budget.left <= 0) return children;
    budget.left -= 1;
    const href = attribute(link, 'href');
    const path = href === undefined ? null : resolvePath(base, href);
    return [{ label: textOf(link).slice(0, 500), path, fragment: href ? fragmentOf(href) : null, children }];
  });

const ncxEntries = (parent: Element, base: string, budget: { left: number }): TocEntry[] =>
  childElements(parent, 'navpoint').flatMap((point) => {
    const children = ncxEntries(point, base, budget);
    if (budget.left <= 0) return children;
    budget.left -= 1;
    const label = childElements(point, 'navlabel')[0];
    const content = childElements(point, 'content')[0];
    const href = content && attribute(content, 'src');
    const path = href === undefined ? null : resolvePath(base, href);
    return [
      {
        label: label ? textOf(label).slice(0, 500) : '',
        path,
        fragment: href ? fragmentOf(href) : null,
        children,
      },
    ];
  });

const readNav = async (archive: Archive, path: string): Promise<TocEntry[]> => {
  const document = parseMarkup(decodeText(await archive.read(path, MAX_PACKAGE_BYTES)), 'html');
  const navs = [...descendants(document, 'nav')];
  const nav = navs.find((element) => element.attribs['epub:type']?.split(/\s+/).includes('toc')) ?? navs[0];
  const list = nav && descendants(nav, 'ol').next().value;
  return list ? navEntries(list, path, { left: MAX_TOC_ENTRIES }) : [];
};

const readNcx = async (archive: Archive, path: string): Promise<TocEntry[]> => {
  const map = descendants(await readXml(archive, path), 'navmap').next().value;
  return map ? ncxEntries(map, path, { left: MAX_TOC_ENTRIES }) : [];
};

export const readPackage = async (archive: Archive): Promise<Package> => {
  await rejectDrm(archive);
  const opfPath = await findOpf(archive);
  const document = await readXml(archive, opfPath);
  const section = (name: string): Element => {
    const found = descendants(document, name).next().value;
    if (!found) throw new ApiError('epub_invalid');
    return found;
  };

  const metadata = section('metadata');
  const metas = [...descendants(metadata, 'meta')];
  const first = (name: string) => {
    for (const element of descendants(metadata, name)) {
      const text = textOf(element);
      if (text) return text.slice(0, 500);
    }
    return null;
  };

  const manifest = new Map<string, ManifestItem>();
  for (const item of childElements(section('manifest'), 'item')) {
    const id = attribute(item, 'id');
    const href = attribute(item, 'href');
    // Remote resources are allowed by the format and never loaded here.
    if (!id || !href || /^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
    const path = resolvePath(opfPath, href);
    if (path === null) throw new ApiError('epub_invalid');
    manifest.set(id, {
      path,
      mime: (attribute(item, 'media-type') ?? '').toLowerCase(),
      properties: attribute(item, 'properties')?.split(/\s+/) ?? [],
    });
  }

  const spineElement = section('spine');
  const spine: SpineItem[] = [];
  const seen = new Set<string>();
  for (const reference of childElements(spineElement, 'itemref')) {
    const item = manifest.get(attribute(reference, 'idref') ?? '');
    if (!item || !/html|xml/.test(item.mime) || !archive.has(item.path) || seen.has(item.path)) continue;
    seen.add(item.path);
    spine.push({ index: spine.length, path: item.path, linear: attribute(reference, 'linear') !== 'no' });
  }
  if (spine.length === 0) throw new ApiError('epub_invalid');

  const items = [...manifest.values()];
  const nav = items.find((item) => item.properties.includes('nav') && archive.has(item.path));
  const ncx =
    manifest.get(attribute(spineElement, 'toc') ?? '') ??
    items.find((item) => item.mime === 'application/x-dtbncx+xml');
  let toc = nav ? await readNav(archive, nav.path) : [];
  if (toc.length === 0 && ncx && archive.has(ncx.path)) toc = await readNcx(archive, ncx.path);

  const coverMeta = metas.find((element) => attribute(element, 'name') === 'cover');
  const cover =
    items.find((item) => item.properties.includes('cover-image')) ??
    manifest.get((coverMeta && attribute(coverMeta, 'content')) ?? '');
  const guess = [...manifest.entries()].find(
    ([id, item]) => item.mime.startsWith('image/') && /(?<![a-z])cover(?![a-z])/i.test(`${id} ${item.path}`),
  )?.[1];

  return {
    title: first('title') ?? '',
    author: first('creator'),
    language: first('language'),
    series: seriesOf(metas),
    manifest,
    spine,
    toc,
    coverPath: cover?.mime.startsWith('image/') ? cover.path : null,
    coverGuess: guess?.path ?? null,
  };
};
