import { ApiError, type Id, normalizeText, SeriesPlace, type SuggestedSeries } from '@epigraph/shared';
import { z } from 'zod';
import type { Services } from '../services';

/** The reader waits for the answer, and can always type it. */
const TIMEOUT_MS = 8_000;

interface Book {
  title: string;
  author: string | null;
}

const placeOf = (value: string | undefined): number | null =>
  value?.trim() ? (SeriesPlace.safeParse(Number(value)).data ?? null) : null;

/** Files add a subtitle or the series to the title: "Harbour Light: A Novel", "Harbour Light (Harrow Quay)". */
const plainTitle = (title: string): string => title.replace(/\s*[:(].*$/u, '').trim() || title.trim();

const isSameTitle = (a: string, b: string) => normalizeText(plainTitle(a)) === normalizeText(plainTitle(b));

/** Catalogues write "J. A. Doe" and "Jane Doe", so the last name decides. */
const isSameAuthor = (a: string, b: string): boolean => {
  const last = (name: string) => normalizeText(name).split(' ').at(-1);
  return last(a) === last(b);
};

const Cell = z.object({ value: z.string() }).optional();
const Rows = z.object({
  results: z.object({
    bindings: z.array(z.object({ title: Cell, series: Cell, place: Cell, author: Cell })),
  }),
});

const askJson = async (url: URL): Promise<unknown> => {
  const response = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'book-series-lookup/1.0' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`Status ${response.status}`);
  return response.json();
};

/** Free and open. It knows most series, but often not the place of a novella. */
const askWikidata = async (address: string, { title, author }: Book): Promise<SuggestedSeries | null> => {
  const url = new URL(address);
  url.searchParams.set('format', 'json');
  url.searchParams.set(
    'query',
    `SELECT ?title ?series ?place ?author WHERE {
      SERVICE wikibase:mwapi {
        bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch";
          mwapi:search ${JSON.stringify(plainTitle(title))}; mwapi:language "en".
        ?book wikibase:apiOutputItem mwapi:item.
      }
      ?book p:P179 ?part. ?part ps:P179 ?of. ?book wdt:P50 ?by.
      ?book rdfs:label ?title. ?of rdfs:label ?series. ?by rdfs:label ?author.
      FILTER(LANG(?title) = "en" && LANG(?series) = "en" && LANG(?author) = "en")
      OPTIONAL { ?part pq:P1545 ?place }
    } LIMIT 20`,
  );
  const found = Rows.parse(await askJson(url)).results.bindings.filter(
    (row) =>
      isSameTitle(row.title?.value ?? '', title) &&
      (author === null || isSameAuthor(row.author?.value ?? '', author)),
  );
  const best = found.find((row) => placeOf(row.place?.value) !== null) ?? found[0];
  return best?.series ? { name: best.series.value, number: placeOf(best.place?.value) } : null;
};

const Page = z.object({ title: z.string().nullish().catch(null), content: z.string().nullish().catch(null) });
const Pages = z.object({ results: z.array(Page.catch({ title: null, content: null })) });

/** "Harbour Light (Harrow Quay, #2.5)", as book sites write it. */
const IN_SERIES = /\(([^()#]{2,100}?),?\s*(?:#|book\s+)(\d{1,4}(?:\.\d{1,2})?)\)/giu;

/** The series in the titles of web pages about the book. Only what stands right behind its own title counts. */
export const seriesInPages = (texts: string[], title: string): SuggestedSeries | null => {
  const own = ` ${normalizeText(plainTitle(title))}`;
  const votes = new Map<string, { series: SuggestedSeries; count: number }>();
  for (const text of texts) {
    for (const match of text.matchAll(IN_SERIES)) {
      const number = placeOf(match[2]);
      const name = match[1]?.trim();
      const before = text.slice(0, match.index);
      if (!name || number === null) continue;
      // The part in front may hold a subtitle.
      if (![before, plainTitle(before)].some((part) => ` ${normalizeText(part)}`.endsWith(own))) continue;
      const key = `${normalizeText(name).replace(/^the /, '')} ${number}`;
      const vote = votes.get(key) ?? { series: { name, number }, count: 0 };
      vote.count += 1;
      votes.set(key, vote);
    }
  }
  return [...votes.values()].sort((a, b) => b.count - a.count)[0]?.series ?? null;
};

const askWeb = async (address: string, { title, author }: Book): Promise<SuggestedSeries | null> => {
  const url = new URL('search', address.endsWith('/') ? address : `${address}/`);
  url.search = new URLSearchParams({
    q: `"${plainTitle(title)}" ${author ?? ''} goodreads series`.replace(/\s+/g, ' '),
    categories: 'general',
    format: 'json',
  }).toString();
  const { results } = Pages.parse(await askJson(url));
  return seriesInPages(
    results.flatMap((page) => [page.title, page.content]).filter((text) => typeof text === 'string'),
    title,
  );
};

/**
 * Looks up which series a book belongs to, and its place. Only the title and the author leave the server, and nothing
 * about other books comes back. A service that does not answer is no error: the reader can type the series.
 */
export const findSeries = async (
  { db, config }: Services,
  ownerId: Id,
  bookId: Id,
): Promise<SuggestedSeries | null> => {
  const book = db
    .prepare<[Id, Id], Book>(
      'SELECT title, author FROM books WHERE id = ? AND owner_id = ? AND deleted_at IS NULL',
    )
    .get(bookId, ownerId);
  if (!book) throw new ApiError('not_found');
  const quietly = async (ask: Promise<SuggestedSeries | null>) => {
    try {
      return await ask;
    } catch (error) {
      console.warn(`A book catalogue did not answer: ${error instanceof Error ? error.message : 'unknown'}`);
      return null;
    }
  };
  const { wikidataUrl } = config;
  const { searxngUrl } = config.pictures;
  const known = wikidataUrl ? await quietly(askWikidata(wikidataUrl, book)) : null;
  if (known?.number != null || !searxngUrl) return known;
  return (await quietly(askWeb(searxngUrl, book))) ?? known;
};
